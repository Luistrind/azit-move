import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Queue } from 'bullmq';
import { Prisma, SituacaoRecebimentoCartao } from '@prisma/client';
import {
  agruparComprasAsaas,
  avaliarEntradaPagaFora,
  centavosParaReaisString,
  cobrancaAsaasPaga,
  CompraAsaas,
  dataCalendarioUTC,
  dataHojeBrasil,
  entradaAVista,
  FUSO_NEGOCIO,
  inicioDiaUTC,
  PagamentoAsaasDaEntrada,
  situacaoParcelaCartao,
} from '@azit/utils';
import { PrismaService } from '../../database/prisma.service';
import { AsaasService } from '../asaas/asaas.service';
import { AsaasLeituraService } from '../asaas/asaas-leitura.service';
import { NotificacaoService } from '../notificacao/notificacao.service';
import { QUEUE_NAMES } from '../queues/queues.module';
import { FormalizacaoService } from './formalizacao.service';

// ============================================================
// Entrada paga FORA da cobrança do sistema (doc 02 §4-A.3, decisão Luís
// 10/12/2026 — caso Wanderson, contrato 2026120004).
//
// O cliente pagou a entrada no Asaas por uma cobrança feita à mão (ex.: cartão
// em 4×). Em vez de gerar outra cobrança, o operador escolhe essa COMPRA entre
// as cobranças pagas do CPF do titular. O efeito é o mesmo do pagamento da
// cobrança da entrada (dia zero, cronograma, lançamento pelo valor da entrada,
// com a data do pagamento no Asaas). Cada parcela vira um RECEBIMENTO DE CARTÃO,
// acompanhado até o crédito cair (a Azit não antecipa): o aviso de crédito do
// Asaas marca creditada; estorno/chargeback marca estornada e avisa a Carteira.
// As regras (agrupar, valer como entrada) moram em @azit/utils (Regra 16).
// ============================================================

const cent = (v: Prisma.Decimal | null | undefined) => Math.round(Number(v?.toString() ?? '0') * 100);
const SITUACAO_DB: Record<string, SituacaoRecebimentoCartao> = { confirmado: 'CONFIRMADO', creditado: 'CREDITADO', estornado: 'ESTORNADO' };

export interface CompraCandidata extends CompraAsaas {
  valida: boolean;
  motivo: string | null;
  acrescimo: number;
}

@Injectable()
export class EntradaPagaForaService {
  private readonly logger = new Logger(EntradaPagaForaService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly asaas: AsaasService,
    private readonly leitura: AsaasLeituraService,
    private readonly formalizacao: FormalizacaoService,
    private readonly notificacao: NotificacaoService,
    @InjectQueue(QUEUE_NAMES.ATIVAR_CONTRATO)
    private readonly fila: Queue,
  ) {}

  // Contrato apto a receber a entrada: o mesmo portão de "gerar cobrança da
  // entrada" e, além disso, entrada ainda não paga e maior que zero.
  private async contratoAguardandoEntrada(contratoId: string) {
    const contrato = await this.prisma.db.contratoCredito.findFirst({
      where: { id: contratoId, deletedAt: null },
      select: {
        id: true, numero: true, status: true, propostaPacoteId: true, ativoId: true,
        assinaturaTitularEm: true, assinaturaAzitEm: true,
        valorEntrada: true, entradaParcelada: true, entradaPagaEm: true, entradaCobrancaAsaasId: true, entradaCartaoParcelamentoId: true,
        entradaCartaoConfirmadoEm: true,
        conta: { select: { titular: { select: { cpfCnpj: true, nome: true } } } },
      },
    });
    if (!contrato) throw new NotFoundException({ erro: 'nao_encontrado', mensagem: 'Contrato não encontrado' });
    if (contrato.entradaPagaEm) {
      throw new UnprocessableEntityException({ erro: 'entrada_ja_paga', mensagem: 'A entrada deste contrato já está paga.' });
    }
    // Entrada dividida com o cartão já aprovado (16/12): falta só o Pix do restante.
    if (contrato.entradaCartaoConfirmadoEm) {
      throw new UnprocessableEntityException({ erro: 'cartao_ja_aprovado', mensagem: 'O cartão da entrada dividida já foi aprovado — falta só o Pix do restante.' });
    }
    const entradaCobrada = entradaAVista(cent(contrato.valorEntrada), contrato.entradaParcelada);
    if (entradaCobrada <= 0) {
      throw new UnprocessableEntityException({ erro: 'sem_entrada', mensagem: 'Este contrato não tem entrada a pagar.' });
    }
    await this.formalizacao.validarProntoParaEntrada(contrato);
    return { ...contrato, entradaCobrada };
  }

  // Cobranças do Asaas de TODOS os cadastros com o CPF do titular.
  private async pagamentosDoCpf(cpfCnpj: string): Promise<PagamentoAsaasDaEntrada[]> {
    const clientes = await this.leitura.listarClientesPorCpfCnpj(cpfCnpj);
    const todas: PagamentoAsaasDaEntrada[] = [];
    for (const c of clientes) {
      if (c.deleted) continue;
      todas.push(...((await this.leitura.listarCobrancas(c.id)) as unknown as PagamentoAsaasDaEntrada[]));
    }
    return todas;
  }

  // Ids do Asaas que já pertencem a alguma coisa no sistema — a compra que
  // toca qualquer um deles não é oferecida (doc 02 §4-A.3, item 2).
  private async idsJaUsados(ids: string[]): Promise<Set<string>> {
    if (ids.length === 0) return new Set();
    const db = this.prisma.db;
    const em = { in: ids };
    const listas = await Promise.all([
      db.fatura.findMany({ where: { asaasChargeId: em }, select: { asaasChargeId: true } }).then((r) => r.map((x) => x.asaasChargeId)),
      db.lancamentoConta.findMany({ where: { asaasChargeId: em }, select: { asaasChargeId: true } }).then((r) => r.map((x) => x.asaasChargeId)),
      db.contratoCredito.findMany({ where: { entradaCobrancaAsaasId: em }, select: { entradaCobrancaAsaasId: true } }).then((r) => r.map((x) => x.entradaCobrancaAsaasId)),
      db.contratoCredito.findMany({ where: { entradaPixAsaasId: em }, select: { entradaPixAsaasId: true } }).then((r) => r.map((x) => x.entradaPixAsaasId)),
      db.acordo.findMany({ where: { asaasChargeIdEntrada: em }, select: { asaasChargeIdEntrada: true } }).then((r) => r.map((x) => x.asaasChargeIdEntrada)),
      db.novacao.findMany({ where: { asaasChargeIdRecebimento: em }, select: { asaasChargeIdRecebimento: true } }).then((r) => r.map((x) => x.asaasChargeIdRecebimento)),
      db.rescisaoContrato.findMany({ where: { cobrancaChargeId: em }, select: { cobrancaChargeId: true } }).then((r) => r.map((x) => x.cobrancaChargeId)),
      db.cobrancaLegada.findMany({ where: { asaasPaymentId: em }, select: { asaasPaymentId: true } }).then((r) => r.map((x) => x.asaasPaymentId)),
      db.pagamentoFatura.findMany({ where: { gatewayPaymentId: em }, select: { gatewayPaymentId: true } }).then((r) => r.map((x) => x.gatewayPaymentId)),
      db.recebimentoCartao.findMany({ where: { asaasPaymentId: em }, select: { asaasPaymentId: true } }).then((r) => r.map((x) => x.asaasPaymentId)),
    ]);
    return new Set(listas.flat().filter((x): x is string => !!x));
  }

  private async comprasDoContrato(contrato: { conta: { titular: { cpfCnpj: string } }; entradaCobrada: number }): Promise<CompraCandidata[]> {
    const pagamentos = await this.pagamentosDoCpf(contrato.conta.titular.cpfCnpj);
    const usados = await this.idsJaUsados(pagamentos.map((p) => p.id));
    return agruparComprasAsaas(pagamentos, usados).map((c) => ({ ...c, ...avaliarEntradaPagaFora(c, contrato.entradaCobrada) }));
  }

  // GET — as compras pagas do CPF que podem ser a entrada, já avaliadas.
  async candidatas(contratoId: string) {
    const contrato = await this.contratoAguardandoEntrada(contratoId);
    const compras = await this.comprasDoContrato(contrato);
    return {
      contratoId: contrato.id,
      numero: contrato.numero,
      titular: contrato.conta.titular.nome,
      entradaCobrada: contrato.entradaCobrada,
      ambienteAsaas: this.leitura.ambiente,
      compras,
    };
  }

  // POST — registra a compra escolhida como a entrada do contrato e ativa.
  async registrar(contratoId: string, chave: string, usuarioId: string) {
    const contrato = await this.contratoAguardandoEntrada(contratoId);
    const compra = (await this.comprasDoContrato(contrato)).find((c) => c.chave === chave);
    if (!compra) {
      throw new UnprocessableEntityException({
        erro: 'compra_nao_encontrada',
        mensagem: 'Essa compra não está entre as cobranças pagas do CPF do titular no Asaas (ou já está ligada a outra coisa no sistema).',
      });
    }
    if (!compra.valida) throw new UnprocessableEntityException({ erro: 'compra_nao_vale', mensagem: compra.motivo ?? 'Essa compra não vale como entrada.' });

    // A cobrança da entrada que o SISTEMA emitiu e segue em aberto sai do Asaas
    // (o cliente não paga duas vezes). Se ela já foi paga, para tudo: são dois
    // pagamentos e a Carteira decide.
    const cobrancaAntiga = contrato.entradaCobrancaAsaasId;
    if (cobrancaAntiga) {
      const lida = await this.leitura.lerCobranca(cobrancaAntiga);
      if (lida && !lida.deleted && cobrancaAsaasPaga(lida.status)) {
        throw new UnprocessableEntityException({
          erro: 'cobranca_do_sistema_paga',
          mensagem: 'A cobrança da entrada gerada pelo sistema também foi paga — são dois pagamentos. Trate com a Carteira antes de registrar.',
        });
      }
      const removida = contrato.entradaCartaoParcelamentoId
        ? await this.asaas.removerParcelamento(contrato.entradaCartaoParcelamentoId)
        : await this.asaas.removerCobranca(cobrancaAntiga);
      if (lida && !lida.deleted && !removida) {
        throw new UnprocessableEntityException({
          erro: 'cobranca_nao_removida',
          mensagem: 'Não consegui remover no Asaas a cobrança da entrada que o sistema tinha gerado. Tente de novo em instantes.',
        });
      }
    }

    const primeira = compra.parcelas[0];
    await this.prisma.db.$transaction(async (tx) => {
      for (const data of this.recebimentosDaCompra(contrato.id, compra, usuarioId)) await tx.recebimentoCartao.create({ data });
      // A entrada passa a apontar para a compra: o lançamento ENTRADA_CONTRATO
      // do dia zero leva este id (rastreio até o Asaas). A cobrança do sistema
      // (Pix ou cartão) que existia já saiu do Asaas acima.
      await tx.contratoCredito.update({
        where: { id: contrato.id },
        data: { entradaCobrancaAsaasId: primeira.pagamentoId, entradaLinkPagamento: null, entradaCartaoParcelas: null, entradaCartaoTotal: null, entradaCartaoParcelamentoId: null },
      });
      await tx.logAuditoria.create({
        data: {
          usuarioId,
          acao: 'entrada_paga_fora_registrada',
          entidade: 'contrato_credito',
          entidadeId: contrato.id,
          antes: { entradaCobrancaAsaasId: cobrancaAntiga },
          depois: {
            compra: compra.chave,
            forma: compra.forma,
            descricao: compra.descricao,
            pagoEm: compra.pagoEm,
            totalPago: compra.total,
            entradaCobrada: contrato.entradaCobrada,
            acrescimoCartao: compra.acrescimo,
            parcelas: compra.parcelas.map((p) => ({ id: p.pagamentoId, numero: p.numero, valor: p.valor, status: p.statusAsaas })),
          },
        },
      });
    });

    // Dia zero pelo MESMO caminho do pagamento da cobrança da entrada.
    let r: Awaited<ReturnType<FormalizacaoService['ativarPacotePorPagamento']>>;
    try {
      r = await this.formalizacao.ativarPacotePorPagamento(contrato.id, compra.pagoEm ?? dataHojeBrasil(), {
        valorRecebido: compra.total,
        pagamentoId: primeira.pagamentoId,
      });
    } catch (e) {
      await this.desfazerRegistro(contrato.id, compra);
      throw e;
    }
    if (r.status !== 'ativo') {
      await this.desfazerRegistro(contrato.id, compra);
      throw new UnprocessableEntityException({ erro: 'nao_ativado', mensagem: `O contrato não foi ativado (${r.status}).` });
    }
    this.logger.log(`Entrada paga fora registrada — contrato ${contrato.numero}, compra ${compra.chave} (${compra.parcelas.length} parcela(s))`);
    return { ...r, compra: compra.chave, totalPago: compra.total, acrescimo: compra.acrescimo, parcelas: compra.parcelas.length };
  }

  // Um recebimento de cartão por parcela da compra.
  private recebimentosDaCompra(contratoId: string, compra: CompraAsaas, usuarioId: string | null): Prisma.RecebimentoCartaoUncheckedCreateInput[] {
    return compra.parcelas.map((p) => ({
      contratoId,
      asaasPaymentId: p.pagamentoId,
      asaasParcelamentoId: compra.parcelamento ? compra.chave : null,
      parcela: p.numero,
      totalParcelas: compra.parcelas.length,
      forma: compra.forma,
      valor: centavosParaReaisString(p.valor),
      valorLiquido: p.valorLiquido === null ? null : centavosParaReaisString(p.valorLiquido),
      previsaoCredito: p.previsaoCredito ? inicioDiaUTC(p.previsaoCredito) : null,
      situacao: SITUACAO_DB[p.situacao],
      creditadoEm: p.creditadoEm ? inicioDiaUTC(p.creditadoEm) : null,
      descricaoAsaas: compra.descricao,
      registradoPor: usuarioId,
    }));
  }

  // Ativação falhou depois de gravar: a compra volta a ficar livre para nova
  // tentativa (a cobrança do sistema, se havia, já saiu do Asaas — gera-se outra).
  // Na entrada cobrada no cartão PELO SISTEMA a cobrança é a dele e fica.
  private async desfazerRegistro(contratoId: string, compra: CompraAsaas, manterCobranca = false) {
    await this.prisma.db.$transaction(async (tx) => {
      await tx.recebimentoCartao.deleteMany({ where: { contratoId, asaasPaymentId: { in: compra.parcelas.map((p) => p.pagamentoId) } } });
      if (!manterCobranca) await tx.contratoCredito.update({ where: { id: contratoId }, data: { entradaCobrancaAsaasId: null } });
    });
  }

  // Entrada cobrada NO CARTÃO pelo sistema (doc 02 §4-A.3, decisão Luís 14/12):
  // o aviso de confirmação de uma parcela do parcelamento `ativacao:` chega pela
  // fila. Ativa na APROVAÇÃO do cartão — quando todas as parcelas estão
  // confirmadas — com a regra da entrada inteira aplicada ao TOTAL; cada parcela
  // vira recebimento de cartão. Idempotente: avisos das outras parcelas não repetem.
  async ativarPorCartaoDoSistema(contratoId: string, parcelamentoId: string) {
    const contrato = await this.prisma.db.contratoCredito.findFirst({
      where: { id: contratoId, deletedAt: null },
      select: {
        id: true, numero: true, valorEntrada: true, entradaParcelada: true, entradaPagaEm: true, entradaCartaoParcelamentoId: true,
        entradaCartaoValor: true, entradaCartaoConfirmadoEm: true, propostaPacoteId: true,
      },
    });
    if (!contrato) return { status: 'contrato_inexistente' };
    if (contrato.entradaCartaoParcelamentoId && contrato.entradaCartaoParcelamentoId !== parcelamentoId) {
      this.logger.warn(`ativacao ${contrato.numero}: aviso do parcelamento ${parcelamentoId}, mas a entrada é o ${contrato.entradaCartaoParcelamentoId} — ignorado`);
      return { status: 'parcelamento_de_outra_cobranca' };
    }
    const jaTem = await this.prisma.db.recebimentoCartao.count({ where: { contratoId: contrato.id } });
    if (contrato.entradaPagaEm && jaTem > 0) return { status: 'ja_ativo' };
    // Entrada dividida (16/12): o cartão aprovado NÃO ativa — gera o Pix do restante.
    if (contrato.entradaCartaoValor != null && contrato.entradaCartaoConfirmadoEm) return { status: 'cartao_ja_aprovado' };

    const pagamentos = (await this.leitura.listarCobrancasDoParcelamento(parcelamentoId)) as unknown as PagamentoAsaasDaEntrada[];
    const compra = agruparComprasAsaas(pagamentos, new Set()).find((c) => c.chave === parcelamentoId);
    if (!compra) return { status: 'aguardando_parcelas' };
    // Ainda há parcela sem confirmação: espera o próximo aviso (o cartão confirma
    // todas juntas; o Asaas manda um aviso por parcela).
    if (compra.parcelas.some((p) => !cobrancaAsaasPaga(p.statusAsaas) && situacaoParcelaCartao(p.statusAsaas) !== 'estornado')) {
      return { status: 'aguardando_parcelas' };
    }
    const entradaCobrada = entradaAVista(cent(contrato.valorEntrada), contrato.entradaParcelada);
    const primeira = compra.parcelas[0];
    const pagoEm = compra.pagoEm ?? dataHojeBrasil();
    if (contrato.entradaCartaoValor != null && !contrato.entradaPagaEm) {
      return this.aprovarCartaoDaEntradaDividida({ ...contrato, entradaCartaoValor: contrato.entradaCartaoValor }, compra, parcelamentoId, entradaCobrada, pagoEm);
    }
    const avaliacao = avaliarEntradaPagaFora(compra, entradaCobrada);

    // Contrato já ativo (ex.: aviso perdido e ativação por outro caminho): só
    // passa a acompanhar as parcelas.
    if (contrato.entradaPagaEm) {
      await this.prisma.db.recebimentoCartao.createMany({ data: this.recebimentosDaCompra(contrato.id, compra, null), skipDuplicates: true });
      return { status: 'ja_ativo' };
    }
    // Parcela estornada antes de ativar: nada ativa e a Carteira é avisada.
    if (compra.parcelas.some((p) => p.situacao === 'estornado')) {
      await this.notificacao.emitir({
        titulo: `Entrada no cartão estornada — contrato ${contrato.numero}`,
        corpo: 'Uma parcela do cartão da entrada foi estornada ou contestada antes da ativação. O contrato não foi ativado; confira no Asaas.',
        rota: `/contratos/${contrato.id}`,
        tipo: 'FALHA',
        area: 'CARTEIRA_COBRANCA',
      });
      return { status: 'estornado' };
    }
    // Abaixo da entrada: o caminho de sempre registra e avisa (nada ativa).
    if (!avaliacao.valida) {
      return this.formalizacao.ativarPacotePorPagamento(contrato.id, pagoEm, { valorRecebido: compra.total, pagamentoId: primeira.pagamentoId });
    }

    await this.prisma.db.$transaction(async (tx) => {
      await tx.recebimentoCartao.createMany({ data: this.recebimentosDaCompra(contrato.id, compra, null), skipDuplicates: true });
      await tx.logAuditoria.create({
        data: {
          usuarioId: null,
          acao: 'entrada_cartao_confirmada',
          entidade: 'contrato_credito',
          entidadeId: contrato.id,
          depois: {
            parcelamento: parcelamentoId,
            pagoEm,
            totalPago: compra.total,
            entradaCobrada,
            acrescimoCartao: avaliacao.acrescimo,
            parcelas: compra.parcelas.map((p) => ({ id: p.pagamentoId, numero: p.numero, valor: p.valor, status: p.statusAsaas })),
          },
        },
      });
    });
    let r: Awaited<ReturnType<FormalizacaoService['ativarPacotePorPagamento']>>;
    try {
      r = await this.formalizacao.ativarPacotePorPagamento(contrato.id, pagoEm, { valorRecebido: compra.total, pagamentoId: primeira.pagamentoId });
    } catch (e) {
      await this.desfazerRegistro(contrato.id, compra, true);
      throw e;
    }
    if (r.status !== 'ativo') await this.desfazerRegistro(contrato.id, compra, true);
    else this.logger.log(`Entrada no cartão confirmada — contrato ${contrato.numero}, ${compra.parcelas.length}× (total ${compra.total}c)`);
    return { ...r, totalPago: compra.total, acrescimo: avaliacao.acrescimo };
  }

  // Entrada DIVIDIDA (doc 02 §4-A.3, decisão Luís 16/12): aprovado o cartão da
  // parte dele, cada parcela vira recebimento de cartão e o Pix do restante é
  // gerado — o pagamento do Pix é que ativa (dia zero). Uma vez só: o carimbo
  // entradaCartaoConfirmadoEm é a trava contra os avisos repetidos das parcelas.
  private async aprovarCartaoDaEntradaDividida(
    contrato: { id: string; numero: string; propostaPacoteId: string | null; entradaCartaoValor: Prisma.Decimal },
    compra: CompraAsaas,
    parcelamentoId: string,
    entradaCobrada: number,
    pagoEm: string,
  ) {
    const parteCartao = cent(contrato.entradaCartaoValor);
    const rota = contrato.propostaPacoteId ? `/propostas/${contrato.propostaPacoteId}` : `/contratos/${contrato.id}`;
    if (compra.parcelas.some((p) => p.situacao === 'estornado')) {
      await this.notificacao.emitir({
        titulo: `Cartão da entrada estornado — contrato ${contrato.numero}`,
        corpo: 'Uma parcela do cartão da entrada dividida foi estornada ou contestada antes da aprovação. O Pix do restante não foi gerado; confira no Asaas.',
        rota, tipo: 'FALHA', area: 'CARTEIRA_COBRANCA',
      });
      return { status: 'estornado' };
    }
    const avaliacao = avaliarEntradaPagaFora(compra, parteCartao);
    if (!avaliacao.valida) {
      await this.notificacao.emitir({
        titulo: `Cartão da entrada abaixo da parte combinada — contrato ${contrato.numero}`,
        corpo: `O cartão aprovou R$ ${centavosParaReaisString(compra.total)}, menos que a parte do cartão (R$ ${centavosParaReaisString(parteCartao)}). O Pix do restante não foi gerado; trate à mão.`,
        rota, tipo: 'FALHA', area: 'CARTEIRA_COBRANCA',
      });
      return { status: 'cartao_a_menor' };
    }
    const trava = await this.prisma.db.contratoCredito.updateMany({
      where: { id: contrato.id, entradaCartaoConfirmadoEm: null },
      data: { entradaCartaoConfirmadoEm: new Date() },
    });
    if (trava.count === 0) return { status: 'cartao_ja_aprovado' };
    await this.prisma.db.$transaction(async (tx) => {
      await tx.recebimentoCartao.createMany({ data: this.recebimentosDaCompra(contrato.id, compra, null), skipDuplicates: true });
      await tx.logAuditoria.create({
        data: {
          usuarioId: null,
          acao: 'entrada_cartao_confirmada',
          entidade: 'contrato_credito',
          entidadeId: contrato.id,
          depois: {
            dividida: true,
            parcelamento: parcelamentoId,
            pagoEm,
            totalPago: compra.total,
            parteCartao,
            restantePix: entradaCobrada - parteCartao,
            acrescimoCartao: avaliacao.acrescimo,
            parcelas: compra.parcelas.map((p) => ({ id: p.pagamentoId, numero: p.numero, valor: p.valor, status: p.statusAsaas })),
          },
        },
      });
    });
    try {
      await this.formalizacao.gerarPixRestanteEntrada(contrato.id);
    } catch (e) {
      // O cartão está aprovado e registrado; o Pix se gera de novo pela tela.
      const motivo = (e as { response?: { mensagem?: string } })?.response?.mensagem ?? (e as Error).message;
      this.logger.error(`Pix do restante da entrada do contrato ${contrato.numero} não foi gerado: ${motivo}`);
      await this.notificacao.emitir({
        titulo: `Cartão aprovado, mas o Pix do restante NÃO foi gerado — contrato ${contrato.numero}`,
        corpo: `Motivo: ${motivo}. Gere o Pix do restante pela proposta.`,
        rota, tipo: 'FALHA', area: 'COMERCIAL',
      });
      return { status: 'cartao_aprovado_sem_pix', totalPago: compra.total };
    }
    this.logger.log(`Entrada dividida: cartão aprovado — contrato ${contrato.numero}, Pix do restante gerado`);
    return { status: 'cartao_aprovado', totalPago: compra.total, acrescimo: avaliacao.acrescimo };
  }

  // Recebimentos de cartão do contrato, com o resumo para a tela.
  async recebimentos(contratoId: string) {
    const lista = await this.prisma.db.recebimentoCartao.findMany({
      where: { contratoId },
      orderBy: [{ parcela: 'asc' }],
    });
    const iso = (d: Date | null) => (d ? dataCalendarioUTC(d) : null);
    const parcelas = lista.map((r) => ({
      id: r.id,
      pagamentoId: r.asaasPaymentId,
      parcela: r.parcela,
      totalParcelas: r.totalParcelas,
      forma: r.forma,
      valor: cent(r.valor),
      valorLiquido: r.valorLiquido === null ? null : cent(r.valorLiquido),
      previsaoCredito: iso(r.previsaoCredito),
      situacao: r.situacao.toLowerCase(),
      creditadoEm: iso(r.creditadoEm),
      estornadoEm: iso(r.estornadoEm),
      descricao: r.descricaoAsaas,
    }));
    const pendentes = parcelas.filter((p) => p.situacao === 'confirmado');
    // Entrada dividida (16/12): o cartão é só uma parte; o restante foi no Pix.
    const ct = await this.prisma.db.contratoCredito.findFirst({
      where: { id: contratoId },
      select: { valorEntrada: true, entradaParcelada: true, entradaCartaoValor: true },
    });
    const dividida = ct?.entradaCartaoValor != null
      ? { cartao: cent(ct.entradaCartaoValor), pix: entradaAVista(cent(ct.valorEntrada), ct.entradaParcelada) - cent(ct.entradaCartaoValor) }
      : null;
    const proxima = pendentes.map((p) => p.previsaoCredito).filter((d): d is string => !!d).sort()[0] ?? null;
    return {
      parcelas,
      resumo: parcelas.length === 0 ? null : {
        total: parcelas.reduce((s, p) => s + p.valor, 0),
        totalLiquido: parcelas.every((p) => p.valorLiquido !== null) ? parcelas.reduce((s, p) => s + (p.valorLiquido ?? 0), 0) : null,
        creditadas: parcelas.filter((p) => p.situacao === 'creditado').length,
        estornadas: parcelas.filter((p) => p.situacao === 'estornado').length,
        totalParcelas: parcelas.length,
        proximaPrevisao: proxima,
        aCreditar: pendentes.reduce((s, p) => s + (p.valorLiquido ?? p.valor), 0),
        dividida,
      },
    };
  }

  // "Conferir no Asaas": relê cada parcela ainda não creditada (aviso perdido).
  async conferir(contratoId: string) {
    const lista = await this.prisma.db.recebimentoCartao.findMany({ where: { contratoId, situacao: 'CONFIRMADO' } });
    const mudaram = await this.conferirNoAsaas(lista);
    return { ...(await this.recebimentos(contratoId)), conferidas: lista.length, mudaram };
  }

  // Relê cada parcela no Asaas e aplica crédito, estorno ou chargeback.
  private async conferirNoAsaas(lista: { id: string; asaasPaymentId: string; valor: Prisma.Decimal }[]) {
    let mudaram = 0;
    for (const r of lista) {
      const lida = await this.leitura.lerCobranca(r.asaasPaymentId);
      if (!lida) continue;
      const p = lida as unknown as PagamentoAsaasDaEntrada;
      const nova = situacaoParcelaCartao(p.status);
      const data = (p.creditDate ?? p.paymentDate ?? null)?.slice(0, 10) ?? null;
      if (await this.aplicarSituacao(r.id, nova, data, cent(r.valor), p)) mudaram += 1;
    }
    return mudaram;
  }

  // Reserva do webhook (doc 02 §27.13): todo dia às 7h relê no Asaas as parcelas
  // ainda não creditadas cuja previsão de crédito já chegou. O agendamento SÓ
  // enfileira (Regra 4); o worker chama `conferirParcelasDoDia`.
  @Cron('0 7 * * *', { timeZone: FUSO_NEGOCIO })
  async cronConferenciaCartao(): Promise<void> {
    await this.fila.add('cartao-conferencia', { contratoId: '' }, { jobId: `cartao-conferencia-${dataHojeBrasil()}`, removeOnComplete: true, removeOnFail: 50 });
    this.logger.log('[cron] conferência diária das parcelas de cartão enfileirada');
  }

  async conferirParcelasDoDia() {
    const hoje = dataHojeBrasil();
    const lista = await this.prisma.db.recebimentoCartao.findMany({
      where: { situacao: 'CONFIRMADO', OR: [{ previsaoCredito: null }, { previsaoCredito: { lte: inicioDiaUTC(hoje) } }] },
      select: { id: true, asaasPaymentId: true, valor: true },
    });
    const mudaram = await this.conferirNoAsaas(lista);
    this.logger.log(`conferência das parcelas de cartão (${hoje}): ${lista.length} lida(s), ${mudaram} atualizada(s)`);
    return { dia: hoje, conferidas: lista.length, mudaram };
  }

  // Aviso do Asaas sobre uma parcela (fila, Regra 4): crédito, estorno ou chargeback.
  async eventoDoAsaas(pagamentoId: string, evento: string, data: string | null) {
    const r = await this.prisma.db.recebimentoCartao.findUnique({ where: { asaasPaymentId: pagamentoId } });
    if (!r) return { resultado: 'desconhecido' };
    let nova: 'creditado' | 'estornado' | null = null;
    if (evento === 'PAYMENT_RECEIVED') nova = 'creditado';
    else if (/REFUND|CHARGEBACK/.test(evento)) nova = 'estornado';
    if (!nova) return { resultado: 'ignorado' };
    const mudou = await this.aplicarSituacao(r.id, nova, data, cent(r.valor));
    return { resultado: mudou ? nova : 'sem_mudanca' };
  }

  private async aplicarSituacao(id: string, nova: 'confirmado' | 'creditado' | 'estornado', data: string | null, valor: number, lida?: PagamentoAsaasDaEntrada) {
    const r = await this.prisma.db.recebimentoCartao.findUnique({ where: { id }, include: { contrato: { select: { id: true, numero: true } } } });
    if (!r) return false;
    const alvo = SITUACAO_DB[nova];
    const extras = {
      ...(lida?.netValue != null ? { valorLiquido: centavosParaReaisString(Math.round(lida.netValue * 100)) } : {}),
      ...(lida?.estimatedCreditDate || lida?.creditDate ? { previsaoCredito: inicioDiaUTC((lida.creditDate ?? lida.estimatedCreditDate)!) } : {}),
    };
    if (r.situacao === alvo) {
      if (Object.keys(extras).length) await this.prisma.db.recebimentoCartao.update({ where: { id }, data: extras });
      return false;
    }
    if (r.situacao === 'ESTORNADO') return false; // estorno é final: não volta sozinho
    const dia = data ? inicioDiaUTC(data) : inicioDiaUTC(dataHojeBrasil());
    await this.prisma.db.recebimentoCartao.update({
      where: { id },
      data: {
        ...extras,
        situacao: alvo,
        ...(alvo === 'CREDITADO' ? { creditadoEm: dia } : {}),
        ...(alvo === 'ESTORNADO' ? { estornadoEm: dia } : {}),
      },
    });
    if (alvo === 'ESTORNADO') {
      await this.notificacao.emitir({
        titulo: `Estorno na entrada paga no cartão — contrato ${r.contrato.numero}`,
        corpo: `A parcela ${r.parcela}/${r.totalParcelas} (R$ ${centavosParaReaisString(valor)}) foi estornada ou contestada no Asaas. O contrato segue ativo; trate com o cliente.`,
        rota: `/contratos/${r.contrato.id}`,
        tipo: 'FALHA',
        area: 'CARTEIRA_COBRANCA',
      });
    }
    return true;
  }
}
