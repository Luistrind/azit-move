import { Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  aprovacaoExpirada,
  centavosParaReaisString,
  confirmacaoVeiculoDireta,
  fatorValorDesdeSemanal,
  formatCurrency,
  reaisParaCentavos,
  rotuloAtivo,
  rotuloMotivoTrocaVeiculo,
  rotuloVeiculoProposta,
  TIPO_OPERACAO_CONFIRMACAO_VEICULO,
  type FrequenciaSimulacao,
} from '@azit/utils';
import { PrismaService } from '../../database/prisma.service';
import { ativoOferecivel, statusAoSoltarReserva } from '../ativo/preparacao.regras';
import { AprovacaoService, type AprovacaoEfetivacao } from '../aprovacao/aprovacao.service';
import { Camada1Service } from '../bureau/camada1.service';
import { CatalogoFonteService } from '../catalogo/catalogo-fonte.service';
import { SimulacaoService } from './simulacao.service';
import { PropostaService } from './proposta.service';

const cent = (d: Prisma.Decimal | null | undefined): number | null => (d == null ? null : reaisParaCentavos(d.toString()));
const reais = (c: number): string => centavosParaReaisString(c);

// O que a Central decide: o carro escolhido e a condição recalculada com ele,
// ao lado dos valores aprovados (o "antes" fica aqui para o dossiê e a trilha).
export interface AjusteVeiculo {
  ativoId: string;
  ativoRotulo: string;
  baseRotulo: string;
  valorAvista: number;
  valorAvistaAprovado: number | null;
  valorFipeReferencia: number | null;
  parcelaBase: number;
  adicionalProtecao: number;
  valorParcela: number;
  numeroParcelas: number;
  valorEntrada: number;
  parcelaAprovada: number;
  numeroParcelasAprovado: number;
  adicionalProtecaoAprovado: number;
  foraParametroAprovado: boolean;
  foraParametro: boolean;
  foraParametroMotivo: string | null;
  motivo: string;
  motivoTexto: string | null;
  camada1Renovada: string | null;
  calculadoEm: string;
  pedidoPor: string;
  aprovacaoId?: string;
  status?: 'pendente' | 'aprovada' | 'reprovada' | 'cancelada';
}

// Confirmação do veículo antes da formalização — fluxo único (doc 02 §31.7,
// decisão Luís 16/12). Substitui a atribuição + conferência da análise do
// §31.4: toda proposta aprovada confirma o carro; mesmo carro e mesmo preço
// confirma direto, carro ou preço diferente vai para a Central.
@Injectable()
export class ConfirmacaoVeiculoService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly aprovacao: AprovacaoService,
    private readonly camada1: Camada1Service,
    private readonly catalogoFonte: CatalogoFonteService,
    private readonly simulacao: SimulacaoService,
    private readonly proposta: PropostaService,
  ) {
    this.aprovacao.registrarEfetivador(TIPO_OPERACAO_CONFIRMACAO_VEICULO, {
      aprovada: (a) => this.efetivar(a),
      reprovada: (a) => this.desfazerPedido(a.referenciaId, a.payload as AjusteVeiculo, 'reprovada', a.decisorId),
    });
  }

  async pedidoPendente(propostaId: string) {
    return this.prisma.db.aprovacao.findFirst({
      where: { tipoOperacao: TIPO_OPERACAO_CONFIRMACAO_VEICULO, referenciaTipo: 'proposta', referenciaId: propostaId, status: 'PENDENTE' },
      select: { id: true, payload: true, createdAt: true },
    });
  }

  async confirmar(
    propostaId: string,
    dto: { ativoId: string; motivo?: string; motivoTexto?: string },
    usuarioId: string,
  ) {
    const p = await this.prisma.db.proposta.findFirst({
      where: { id: propostaId },
      include: {
        titular: { select: { id: true, nome: true, cpfCnpj: true } },
        ativo: { select: { id: true, descricao: true, placa: true } },
        referencia: true,
        analiseCadastro: { select: { id: true, liberadaEm: true } },
        parecer: { select: { data: true } },
        simulacao: { select: { id: true, valorAvista: true } },
      },
    });
    if (!p) throw new NotFoundException({ erro: 'nao_encontrado', mensagem: 'Proposta não encontrada' });
    if (!['APROVADA', 'EM_FORMALIZACAO'].includes(p.status) || p.contratoGeradoId) {
      throw new UnprocessableEntityException({ erro: 'estado_invalido', mensagem: 'Só se confirma o veículo de proposta aprovada e ainda sem contrato' });
    }
    if (await this.pedidoPendente(propostaId)) {
      throw new UnprocessableEntityException({
        erro: 'pedido_pendente',
        mensagem: 'Já há um pedido de confirmação do veículo na Central — aguarde a decisão ou cancele o pedido',
      });
    }
    const ativo = await this.prisma.db.ativo.findFirst({
      where: { id: dto.ativoId, deletedAt: null },
      select: { id: true, status: true, descricao: true, placa: true, valorVenda: true, reservadoPropostaId: true },
    });
    if (!ativo) throw new NotFoundException({ erro: 'nao_encontrado', mensagem: 'Ativo não encontrado' });
    const reservadoParaEla = ativo.status === 'RESERVADO' && ativo.reservadoPropostaId === propostaId;
    if (!reservadoParaEla && !ativoOferecivel(ativo.status)) {
      throw new UnprocessableEntityException(
        ativo.status === 'RESERVADO'
          ? { erro: 'reservado_outra', mensagem: 'Este carro está reservado para outra proposta — escolha outro' }
          : { erro: 'ativo_indisponivel', mensagem: 'O carro não está disponível (em contrato ou fora do estoque)' },
      );
    }

    // Aprovação vencida (§31.3): nova Camada 1 antes de seguir; reprovado barra.
    const camada1Renovada = await this.renovarCamada1SeVencida(p, usuarioId);

    const direta = confirmacaoVeiculoDireta({
      ativoEscolhidoId: ativo.id,
      ativoDaPropostaId: p.ativoId,
      valorVendaAtual: cent(ativo.valorVenda),
      valorAvistaAprovado: cent(p.simulacao?.valorAvista),
    });

    if (direta) {
      if (p.veiculoConferidoEm && reservadoParaEla) {
        throw new UnprocessableEntityException({ erro: 'ja_confirmado', mensagem: 'O veículo já está confirmado para esta proposta' });
      }
      const agora = new Date();
      await this.prisma.db.$transaction(async (tx) => {
        if (!reservadoParaEla) {
          await tx.ativo.update({ where: { id: ativo.id }, data: { status: 'RESERVADO', reservadoPropostaId: propostaId, reservadoEm: agora } });
        }
        await tx.proposta.update({
          where: { id: propostaId },
          data: { veiculoAtribuidoEm: p.veiculoAtribuidoEm ?? agora, veiculoConferidoEm: agora, veiculoConferidoPorId: usuarioId },
        });
      });
      await this.prisma.db.logAuditoria.create({
        data: {
          acao: 'veiculo_confirmado',
          entidade: 'proposta',
          entidadeId: propostaId,
          usuarioId,
          depois: { ativoId: ativo.id, ativo: rotuloAtivo(ativo), direta: true, camada1Renovada } as Prisma.InputJsonValue,
        },
      });
      return this.proposta.detalhe(propostaId);
    }

    // Carro ou preço diferente da base → Central (motivo obrigatório).
    if (!dto.motivo) {
      throw new UnprocessableEntityException({ erro: 'motivo_obrigatorio', mensagem: 'Informe o motivo da troca do veículo' });
    }
    if (dto.motivo === 'outro' && !dto.motivoTexto?.trim()) {
      throw new UnprocessableEntityException({ erro: 'motivo_obrigatorio', mensagem: 'Descreva o motivo da troca' });
    }
    const ajuste = await this.recalcular(p, ativo, {
      motivo: dto.motivo,
      motivoTexto: dto.motivoTexto?.trim() || null,
      camada1Renovada,
      usuarioId,
    });

    const agora = new Date();
    await this.prisma.db.$transaction(async (tx) => {
      if (!reservadoParaEla) {
        await tx.ativo.update({ where: { id: ativo.id }, data: { status: 'RESERVADO', reservadoPropostaId: propostaId, reservadoEm: agora } });
      }
      await tx.proposta.update({ where: { id: propostaId }, data: { veiculoAtribuidoEm: agora, conferenciaVeiculo: ajuste as unknown as Prisma.InputJsonValue } });
    });
    let aprovacaoId: string;
    try {
      const ap = await this.aprovacao.criar({
        tipoOperacao: TIPO_OPERACAO_CONFIRMACAO_VEICULO,
        referenciaTipo: 'proposta',
        referenciaId: propostaId,
        titularId: p.titular.id,
        valorCentavos: ajuste.valorAvista,
        resumo:
          `Confirmação do veículo — ${p.titular.nome}: ${ajuste.baseRotulo} → ${ajuste.ativoRotulo} · ` +
          `${ajuste.numeroParcelas}× ${formatCurrency(ajuste.valorParcela)} (aprovada ${ajuste.numeroParcelasAprovado}× ${formatCurrency(ajuste.parcelaAprovada)})` +
          `${ajuste.foraParametro ? ' · fora do parâmetro' : ''}`,
        payload: ajuste,
        solicitanteId: usuarioId,
      });
      aprovacaoId = ap.id;
    } catch (e) {
      // Sem pedido na Central, a reserva não fica presa.
      await this.soltar(propostaId, ativo.id, reservadoParaEla);
      throw e;
    }
    await this.prisma.db.aprovacao.update({ where: { id: aprovacaoId }, data: { payload: { ...ajuste, aprovacaoId } as unknown as Prisma.InputJsonValue } });
    await this.prisma.db.proposta.update({
      where: { id: propostaId },
      data: { conferenciaVeiculo: { ...ajuste, aprovacaoId, status: 'pendente' } as unknown as Prisma.InputJsonValue },
    });
    await this.prisma.db.logAuditoria.create({
      data: { acao: 'confirmacao_veiculo_pedida', entidade: 'proposta', entidadeId: propostaId, usuarioId, depois: { ...ajuste, aprovacaoId } as unknown as Prisma.InputJsonValue },
    });
    return this.proposta.detalhe(propostaId);
  }

  // O solicitante (ou quem pode confirmar) retira o pedido antes da decisão.
  async cancelarPedido(propostaId: string, usuarioId: string) {
    const pend = await this.pedidoPendente(propostaId);
    if (!pend) {
      throw new UnprocessableEntityException({ erro: 'sem_pedido', mensagem: 'Não há pedido de confirmação do veículo aguardando decisão' });
    }
    await this.prisma.db.aprovacao.update({ where: { id: pend.id }, data: { status: 'CANCELADA' } });
    await this.desfazerPedido(propostaId, pend.payload as unknown as AjusteVeiculo, 'cancelada', usuarioId);
    return this.proposta.detalhe(propostaId);
  }

  // Aprovada na Central: o carro escolhido vira o carro da proposta.
  private async efetivar(a: AprovacaoEfetivacao): Promise<string> {
    const aj = a.payload as AjusteVeiculo;
    const p = await this.prisma.db.proposta.findFirst({
      where: { id: a.referenciaId },
      select: { id: true, status: true, contratoGeradoId: true, ativoId: true, foraParametro: true, simulacao: { select: { id: true } } },
    });
    const ativo = await this.prisma.db.ativo.findFirst({ where: { id: aj.ativoId }, select: { status: true, reservadoPropostaId: true } });
    const elegivel =
      !!p && !p.contratoGeradoId && ['APROVADA', 'EM_FORMALIZACAO'].includes(p.status) &&
      ativo?.status === 'RESERVADO' && ativo.reservadoPropostaId === a.referenciaId;
    if (!p || !elegivel) {
      await this.desfazerPedido(a.referenciaId, aj, 'cancelada', a.decisorId);
      return 'A proposta mudou antes da decisão (contrato gerado, cancelada ou carro solto) — nada foi trocado.';
    }
    const agora = new Date();
    const anterior = p.ativoId && p.ativoId !== aj.ativoId ? p.ativoId : null;
    await this.prisma.db.$transaction(async (tx) => {
      if (anterior) {
        const statusVolta = await statusAoSoltarReserva(tx, anterior);
        await tx.ativo.updateMany({
          where: { id: anterior, status: 'RESERVADO', reservadoPropostaId: p.id },
          data: { status: statusVolta, reservadoPropostaId: null, reservadoEm: null },
        });
      }
      await tx.proposta.update({
        where: { id: p.id },
        data: {
          ativoId: aj.ativoId,
          valorParcela: reais(aj.valorParcela),
          adicionalProtecao: reais(aj.adicionalProtecao),
          numeroParcelas: aj.numeroParcelas,
          prazoSemanas: aj.numeroParcelas,
          // Fora do parâmetro com o carro novo: quem aprovou viu o aviso no
          // dossiê — o gate da formalização aceita esta aprovação.
          foraParametro: p.foraParametro || aj.foraParametro,
          veiculoConferidoEm: agora,
          veiculoConferidoPorId: a.decisorId,
          conferenciaVeiculo: { ...aj, aprovacaoId: a.id, status: 'aprovada' } as unknown as Prisma.InputJsonValue,
        },
      });
      // A base comercial passa a ser o carro confirmado (a simulação segue
      // CONVERTIDA; só o valor à vista e o ativo mudam — trilha na auditoria).
      if (p.simulacao) {
        await tx.simulacao.update({ where: { id: p.simulacao.id }, data: { valorAvista: reais(aj.valorAvista), ativoId: aj.ativoId } });
      }
    });
    await this.prisma.db.logAuditoria.create({
      data: {
        acao: 'proposta_veiculo_trocado',
        entidade: 'proposta',
        entidadeId: p.id,
        usuarioId: a.decisorId,
        depois: { ...aj, aprovacaoId: a.id, ativoAnteriorId: anterior } as unknown as Prisma.InputJsonValue,
      },
    });
    return `Veículo confirmado: ${aj.ativoRotulo} — a proposta segue para a formalização.`;
  }

  // Reprovado ou cancelado: o carro escolhido é solto (salvo se já era o
  // confirmado da proposta) e a proposta segue como estava.
  private async desfazerPedido(propostaId: string, aj: AjusteVeiculo | null, status: 'reprovada' | 'cancelada', usuarioId?: string) {
    const p = await this.prisma.db.proposta.findFirst({ where: { id: propostaId }, select: { ativoId: true, veiculoConferidoEm: true } });
    if (!p) return;
    if (aj?.ativoId) {
      const ehOConfirmado = !!p.veiculoConferidoEm && p.ativoId === aj.ativoId;
      await this.soltar(propostaId, aj.ativoId, ehOConfirmado);
    }
    await this.prisma.db.proposta.update({
      where: { id: propostaId },
      data: {
        ...(p.veiculoConferidoEm ? {} : { veiculoAtribuidoEm: null }),
        conferenciaVeiculo: aj ? ({ ...aj, status } as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
      },
    });
    await this.prisma.db.logAuditoria.create({
      data: { acao: `confirmacao_veiculo_${status}`, entidade: 'proposta', entidadeId: propostaId, usuarioId, depois: (aj ?? {}) as unknown as Prisma.InputJsonValue },
    });
  }

  private async soltar(propostaId: string, ativoId: string, manter: boolean) {
    if (manter) return;
    const statusVolta = await statusAoSoltarReserva(this.prisma.db, ativoId);
    await this.prisma.db.ativo.updateMany({
      where: { id: ativoId, status: 'RESERVADO', reservadoPropostaId: propostaId },
      data: { status: statusVolta, reservadoPropostaId: null, reservadoEm: null },
    });
  }

  private async renovarCamada1SeVencida(
    p: { id: string; titular: { cpfCnpj: string }; analiseCadastro: { liberadaEm: Date | null } | null; parecer: { data: Date } | null; updatedAt: Date },
    usuarioId: string,
  ): Promise<string | null> {
    const aprovadaEm = this.proposta.aprovadaEmDe(p);
    if (!aprovacaoExpirada(aprovadaEm)) return null;
    const r = await this.camada1.avaliar(p.titular.cpfCnpj);
    await this.prisma.db.proposta.update({
      where: { id: p.id },
      data: { camada1Status: r.status, camada1Resultado: JSON.parse(JSON.stringify(r)) as Prisma.InputJsonValue },
    });
    await this.prisma.db.logAuditoria.create({
      data: {
        acao: 'camada1_renovada_confirmacao_veiculo',
        entidade: 'proposta',
        entidadeId: p.id,
        usuarioId,
        depois: JSON.parse(JSON.stringify({ status: r.status, motivos: r.motivos, alertas: r.alertas })) as Prisma.InputJsonValue,
      },
    });
    if (r.status === 'reprovado') {
      throw new UnprocessableEntityException({
        erro: 'camada1_reprovada',
        mensagem: 'A aprovação venceu e a nova consulta de cadastro não permite seguir — a análise precisa reabrir o caso',
      });
    }
    return r.status;
  }

  // Mesmo motor, mesmos parâmetros versionados, mesmo prazo/frequência e a
  // MESMA ENTRADA EM REAIS (decisão Luís 16/12).
  private async recalcular(
    p: Prisma.PropostaGetPayload<{ include: { ativo: { select: { id: true; descricao: true; placa: true } }; referencia: true; simulacao: { select: { id: true; valorAvista: true } } } }>,
    ativo: { id: string; descricao: string; placa: string | null },
    extra: { motivo: string; motivoTexto: string | null; camada1Renovada: string | null; usuarioId: string },
  ): Promise<AjusteVeiculo> {
    const freq = (p.frequencia ?? 'SEMANAL').toLowerCase() as FrequenciaSimulacao;
    const valorEntrada = cent(p.valorEntrada) ?? 0;
    const r = await this.simulacao.recalcularCondicao({
      ativoId: ativo.id,
      valorEntrada,
      prazoMeses: p.prazoMeses ?? Math.max(1, Math.round(p.numeroParcelas / (freq === 'mensal' ? 1 : freq === 'quinzenal' ? 2 : 4))),
      frequencia: freq,
    });
    // Adicional de proteção (passo 8 do atendimento) recalculado sobre o valor do carro.
    let adicional = 0;
    if (p.planoProtecao !== 'essencial') {
      const essencial = await this.catalogoFonte.protecaoPlano(r.varianteCP, r.valorAvista, 'essencial');
      const escolhido = await this.catalogoFonte.protecaoPlano(r.varianteCP, r.valorAvista, p.planoProtecao as 'protecao' | 'completa');
      if (essencial && escolhido) {
        adicional = Math.max(0, Math.round((escolhido.semanalExata - essencial.semanalExata) * (p.frequencia ? fatorValorDesdeSemanal(p.frequencia) : 1)));
      }
    }
    return {
      ativoId: ativo.id,
      ativoRotulo: rotuloAtivo(ativo),
      baseRotulo: rotuloVeiculoProposta(p),
      valorAvista: r.valorAvista,
      valorAvistaAprovado: cent(p.simulacao?.valorAvista),
      valorFipeReferencia: p.referencia ? cent(p.referencia.valorFipe) : null,
      parcelaBase: r.parcelaBase,
      adicionalProtecao: adicional,
      valorParcela: r.parcelaBase + adicional,
      numeroParcelas: r.numeroParcelas,
      valorEntrada,
      parcelaAprovada: cent(p.valorParcela) ?? 0,
      numeroParcelasAprovado: p.numeroParcelas,
      adicionalProtecaoAprovado: cent(p.adicionalProtecao) ?? 0,
      foraParametroAprovado: p.foraParametro,
      foraParametro: r.foraParametroMotivo !== null,
      foraParametroMotivo: r.foraParametroMotivo,
      motivo: extra.motivo,
      motivoTexto: extra.motivoTexto,
      camada1Renovada: extra.camada1Renovada,
      calculadoEm: new Date().toISOString(),
      pedidoPor: extra.usuarioId,
    };
  }
}

export function rotuloMotivoDoAjuste(aj: { motivo?: string; motivoTexto?: string | null } | null | undefined): string | null {
  return aj?.motivo ? rotuloMotivoTrocaVeiculo(aj.motivo, aj.motivoTexto) : null;
}
