import { Injectable, Logger, NotFoundException, OnModuleInit, UnprocessableEntityException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, SituacaoProtesto as SituacaoProtestoDb } from '@prisma/client';
import { promises as fs } from 'fs';
import { join } from 'path';
import { SituacaoProtesto } from '@azit/types';
import {
  ehSemanaInicial,
  avaliarProtesto, dataCalendarioUTC, dataHojeBrasil, diasCalendarioEntre, encargoHojeDaFatura, formatCNPJ, formatCPF, formatCurrency, isoParaBR,
  itensDoProtesto, semanasDeAtraso, somarDiasISO, DIAS_PROTESTO_DISPONIVEL, type AvaliacaoProtesto,
} from '@azit/utils';
import { PrismaService } from '../../database/prisma.service';
import { AssinaturaService, type EventoZapSign } from '../assinatura/assinatura.service';
import { ZapSignService } from '../assinatura/zapsign.service';
import { DossieService } from '../dossie/dossie.service';
import { htmlHistorico, type CabecalhoDossie } from '../dossie/dossie-html';
import { comNavegador, htmlParaPdf, juntarSimples } from '../dossie/pdf';
import { dataPorExtenso, htmlDemonstrativo, htmlImagemDocumento, type DadosDemonstrativo } from './protesto-html';
import { htmlNotificacao, NOTIFICANTE, type DadosNotificacao } from './notificacao-html';
import { qualificarParte } from '../funil/formalizacao.service';

// Notificação extrajudicial e protesto na CENPROT (doc 02 §35, decisões Luís
// 01/12/2026). F1: notificação REGISTRADA pelo operador (feita fora do
// sistema). F2 (07/12): notificação GERADA pelo sistema e assinada pela Azit
// na ZapSign — só serve ao protesto depois de assinada. O sistema monta o demonstrativo, colhe a assinatura da Azit na
// ZapSign e junta o anexo único nas 6 peças da advogada. O envio à CENPROT é
// manual (o Luís, com o certificado); a tela entrega os três campos prontos.

const UPLOADS = join(process.cwd(), 'uploads');
const DIR_PROTESTOS = join(UPLOADS, 'protestos');
const DIR_EMPRESA = join(UPLOADS, 'empresa');
const DIR_ATIVOS = join(UPLOADS, 'ativos');

const PAGA = ['PAGA', 'PAGA_EM_ATRASO', 'PAGA_ANTECIPADA'];
const EM_ANDAMENTO: SituacaoProtestoDb[] = ['AGUARDANDO_ASSINATURA', 'AGUARDANDO_DOCUMENTOS', 'A_ENVIAR', 'ENVIADO'];
const ENCERRADAS: SituacaoProtestoDb[] = ['PAGO_CARTORIO', 'CANCELADO'];
const cent = (d: Prisma.Decimal | null | undefined): number => (d ? Math.round(Number(d.toString()) * 100) : 0);
const ehPdf = (b: Buffer) => b.subarray(0, 4).toString() === '%PDF';
const dataDb = (iso: string) => new Date(`${iso}T00:00:00.000Z`); // coluna DATE: dia de calendário
// "CPF 973.225.127-15" / "CNPJ 57.265.780/0001-19" — o cadastro guarda só os dígitos (homolog 01/12).
export function documentoDoDevedor(cpfCnpj: string): string {
  const d = cpfCnpj.replace(/\D/g, '');
  return d.length === 14 ? `CNPJ ${formatCNPJ(d)}` : d.length === 11 ? `CPF ${formatCPF(d)}` : `CPF/CNPJ ${cpfCnpj}`;
}

export interface ItemCongelado { parcelaId: string; contrato: string; item: string; vencimento: string; valor: number }
export interface Atualizacao { data: string; multa: number; atualizacao: number; total: number }
export interface SignatarioDemo { papel: string; nome: string; signerToken: string; signUrl: string }

// Transições manuais permitidas (§35.6). Chave = destino; valor = de onde pode vir.
const TRANSICOES: Partial<Record<SituacaoProtestoDb, SituacaoProtestoDb[]>> = {
  ENVIADO: ['A_ENVIAR'],
  PROTESTADO: ['ENVIADO'],
  PAGO_CARTORIO: ['ENVIADO', 'PROTESTADO'],
  CANCELADO: ['AGUARDANDO_ASSINATURA', 'AGUARDANDO_DOCUMENTOS', 'A_ENVIAR', 'ENVIADO', 'PROTESTADO'],
};

@Injectable()
export class ProtestoService implements OnModuleInit {
  private readonly logger = new Logger(ProtestoService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly dossie: DossieService,
    private readonly assinatura: AssinaturaService,
    private readonly zapSign: ZapSignService,
  ) {}

  onModuleInit() {
    // O webhook da ZapSign é um só (§21): o demonstrativo e a notificação assinados chegam por ele.
    this.assinatura.registrarDocumentoExterno((e) => this.processarEventoZapSign(e));
    this.assinatura.registrarDocumentoExterno((e) => this.processarEventoNotificacao(e));
  }

  private decodificar(conteudo: string): Buffer {
    return Buffer.from(conteudo.includes(',') ? conteudo.split(',')[1] : conteudo, 'base64');
  }

  // ---------------------------------------------------------------------------
  // Quem pode ser protestado (§35.2)
  // ---------------------------------------------------------------------------

  private avaliar(parcelas: { dataVencimento: Date; status: string | null; acordoId: string | null }[], hoje: string): AvaliacaoProtesto {
    return avaliarProtesto(
      parcelas.map((p) => ({
        vencimento: dataCalendarioUTC(p.dataVencimento),
        aberta: p.status === null && p.acordoId === null,
        paga: PAGA.includes(p.status ?? ''),
      })),
      hoje,
    );
  }

  async paraProtestar() {
    const hoje = dataHojeBrasil();
    const limite = dataDb(somarDiasISO(hoje, -DIAS_PROTESTO_DISPONIVEL));
    const contratos = await this.prisma.db.contratoCredito.findMany({
      where: {
        status: 'ATIVO', ativoId: { not: null }, deletedAt: null,
        parcelas: { some: { status: null, acordoId: null, deletedAt: null, dataVencimento: { lte: limite } } },
      },
      select: {
        id: true, numero: true, recuperacaoIniciadaEm: true,
        conta: { select: { titular: { select: { id: true, nome: true } } } },
        ativo: { select: { descricao: true, placa: true } },
        parcelas: { where: { deletedAt: null }, select: { dataVencimento: true, status: true, acordoId: true } },
        notificacoesExtrajudiciais: { where: { deletedAt: null }, orderBy: { dataNotificacao: 'desc' }, select: { id: true, dataNotificacao: true, origem: true, assinadaEm: true, protestos: { where: { situacao: { not: 'CANCELADO' } }, select: { id: true } } } },
        protestos: { where: { situacao: { in: EM_ANDAMENTO } }, select: { id: true, situacao: true, notificacao: { select: { id: true, dataNotificacao: true } } } },
      },
    });
    const lista: LinhaParaProtestar[] = [];
    const fora: { contratoId: string; numero: string; titular: string; diasAtraso: number; diasSemPagar: number; semPagarDesde: string | null }[] = [];
    for (const c of contratos) {
      const av = this.avaliar(c.parcelas, hoje);
      if (av.diasAtraso < DIAS_PROTESTO_DISPONIVEL) continue;
      if (!av.disponivel) {
        fora.push({ contratoId: c.id, numero: c.numero, titular: c.conta.titular.nome, diasAtraso: av.diasAtraso, diasSemPagar: av.diasSemPagar, semPagarDesde: av.semPagarDesde });
        continue;
      }
      // Gerada pelo sistema só vale depois da assinatura da Azit (§35.1, F2).
      const livre = c.notificacoesExtrajudiciais.find((n) => n.protestos.length === 0 && valeParaProtesto(n)) ?? null;
      const emAssinatura = c.notificacoesExtrajudiciais.find((n) => !valeParaProtesto(n)) ?? null;
      const andamento = c.protestos[0] ?? null;
      // Com protesto em andamento, a coluna mostra a notificação DELE (homolog 01/12: aparecia "—").
      const notifLinha = andamento ? andamento.notificacao : livre;
      lista.push({
        contratoId: c.id,
        numero: c.numero,
        titularId: c.conta.titular.id,
        titular: c.conta.titular.nome,
        veiculo: c.ativo ? `${c.ativo.descricao} · ${c.ativo.placa ?? '—'}` : '—',
        diasAtraso: av.diasAtraso,
        maisAntiga: av.maisAntiga,
        semPagarDesde: av.semPagarDesde,
        diasSemPagar: av.diasSemPagar,
        emRecuperacao: !!c.recuperacaoIniciadaEm,
        notificacao: notifLinha ? { id: notifLinha.id, data: dataCalendarioUTC(notifLinha.dataNotificacao) } : null,
        protestoEmAndamento: andamento ? { id: andamento.id, situacao: SituacaoProtesto[andamento.situacao] } : null,
        etapa: andamento ? 'em_andamento' : livre ? 'pronto' : emAssinatura ? 'notificacao_em_assinatura' : 'falta_notificacao',
      });
    }
    lista.sort((a, b) => b.diasAtraso - a.diasAtraso);
    return { hoje, diasMinimos: DIAS_PROTESTO_DISPONIVEL, lista, fora };
  }

  // Bloco "Recuperação e protesto" da ficha do contrato (§35.7).
  async doContrato(contratoId: string) {
    const c = await this.prisma.db.contratoCredito.findFirst({
      where: { id: contratoId },
      select: { id: true, status: true, ativoId: true, parcelas: { where: { deletedAt: null }, select: { dataVencimento: true, status: true, acordoId: true } } },
    });
    if (!c) throw new NotFoundException({ erro: 'nao_encontrado', mensagem: 'Contrato não encontrado' });
    const [notificacoes, protestos] = await Promise.all([
      this.prisma.db.notificacaoExtrajudicial.findMany({ where: { contratoId, deletedAt: null }, orderBy: { dataNotificacao: 'desc' }, include: { protestos: { where: { situacao: { not: 'CANCELADO' } }, select: { id: true } } } }),
      this.prisma.db.protesto.findMany({ where: { contratoId }, orderBy: { createdAt: 'desc' }, include: { contrato: { select: { numero: true, conta: { select: { titular: { select: { id: true, nome: true } } } }, ativo: { select: { placa: true } } } } } }),
    ]);
    const nomes = await this.nomesUsuarios([...notificacoes.map((n) => n.criadoPor), ...protestos.map((p) => p.criadoPor)]);
    const avaliacao = this.avaliar(c.parcelas, dataHojeBrasil());
    const emAssinatura = notificacoes.some((n) => !valeParaProtesto(n));
    return {
      podeRegistrarNotificacao: c.status === 'ATIVO' && !!c.ativoId,
      // Gerar pede parcela vencida em aberto e nenhuma outra gerada esperando assinatura.
      podeGerarNotificacao: c.status === 'ATIVO' && !!c.ativoId && avaliacao.diasAtraso > 0 && !emAssinatura,
      avaliacao: { ...avaliacao, diasMinimos: DIAS_PROTESTO_DISPONIVEL },
      notificacoes: notificacoes.map((n) => ({
        id: n.id,
        origem: n.origem,
        data: dataCalendarioUTC(n.dataNotificacao),
        enviadaEm: n.enviadaEm ? dataCalendarioUTC(n.enviadaEm) : null,
        arquivoNome: n.arquivoNome,
        observacao: n.observacao,
        registradaPor: nomes.get(n.criadoPor) ?? null,
        registradaEm: n.createdAt.toISOString(),
        usada: n.protestos.length > 0,
        // Gerada pelo sistema (§35.1, F2): situação da assinatura e o débito que ela informa.
        situacao: n.origem !== 'gerada' ? 'registrada' : n.assinadaEm ? 'assinada' : 'aguardando_assinatura',
        valePara: valeParaProtesto(n),
        assinadaEm: n.assinadaEm?.toISOString() ?? null,
        valor: n.valor ? cent(n.valor) : null,
        semanasAtraso: n.semanasAtraso,
        simulado: n.simulado,
        signatario: ((n.signatarios as unknown as SignatarioDemo[] | null) ?? [])[0]?.nome ?? null,
        linkAssinatura: n.origem === 'gerada' && !n.assinadaEm && !n.simulado ? (((n.signatarios as unknown as SignatarioDemo[] | null) ?? [])[0]?.signUrl ?? null) : null,
      })),
      protestos: protestos.map((p) => this.mapear(p, nomes.get(p.criadoPor) ?? null)),
    };
  }

  // ---------------------------------------------------------------------------
  // Notificação extrajudicial registrada (§35.1 — feita fora do sistema)
  // ---------------------------------------------------------------------------

  async registrarNotificacao(contratoId: string, dto: { nome: string; conteudo: string; dataNotificacao: string; enviadaEm?: string; observacao?: string }, usuarioId: string) {
    const c = await this.prisma.db.contratoCredito.findFirst({ where: { id: contratoId }, select: { id: true, numero: true, status: true, ativoId: true, recuperacaoIniciadaEm: true } });
    if (!c) throw new NotFoundException({ erro: 'nao_encontrado', mensagem: 'Contrato não encontrado' });
    if (c.status !== 'ATIVO' || !c.ativoId) {
      throw new UnprocessableEntityException({ erro: 'estado_invalido', mensagem: 'A notificação extrajudicial é de contrato ativo com veículo (rescindido ou encerrado já não se notifica)' });
    }
    const hoje = dataHojeBrasil();
    if (dto.dataNotificacao > hoje) throw new UnprocessableEntityException({ erro: 'data_futura', mensagem: 'A data da notificação não pode ser no futuro' });
    if (dto.enviadaEm && dto.enviadaEm > hoje) throw new UnprocessableEntityException({ erro: 'data_futura', mensagem: 'A data de envio não pode ser no futuro' });
    const buffer = this.decodificar(dto.conteudo);
    if (buffer.length < 100 || !ehPdf(buffer)) throw new UnprocessableEntityException({ erro: 'nao_e_pdf', mensagem: 'A notificação precisa ser o PDF enviado ao cliente' });

    const n = await this.prisma.db.notificacaoExtrajudicial.create({
      data: {
        contratoId, origem: 'registrada', dataNotificacao: dataDb(dto.dataNotificacao), enviadaEm: dto.enviadaEm ? dataDb(dto.enviadaEm) : null,
        arquivoRef: '', arquivoNome: dto.nome, observacao: dto.observacao?.trim() || null, criadoPor: usuarioId,
      },
    });
    const ref = `notificacao-${n.id}.pdf`;
    await fs.mkdir(DIR_PROTESTOS, { recursive: true });
    await fs.writeFile(join(DIR_PROTESTOS, ref), buffer);
    await this.prisma.db.notificacaoExtrajudicial.update({ where: { id: n.id }, data: { arquivoRef: ref } });
    await this.prisma.db.logAuditoria.create({
      data: { usuarioId, acao: 'notificacao_extrajudicial_registrada', entidade: 'contrato', entidadeId: contratoId, depois: { notificacaoId: n.id, data: dto.dataNotificacao, enviadaEm: dto.enviadaEm ?? null, arquivo: dto.nome } },
    });
    // A notificação É o início da recuperação (§35.1 / §29.1): sem carimbo ainda, ganha agora.
    if (!c.recuperacaoIniciadaEm) {
      const em = new Date(`${dto.dataNotificacao}T12:00:00-03:00`);
      await this.prisma.db.contratoCredito.update({ where: { id: contratoId }, data: { recuperacaoIniciadaEm: em } });
      await this.prisma.db.logAuditoria.create({
        data: { usuarioId, acao: 'recuperacao_iniciada', entidade: 'contrato', entidadeId: contratoId, depois: { recuperacaoIniciadaEm: em.toISOString(), origem: 'notificacao_extrajudicial', notificacaoId: n.id } },
      });
    }
    return this.doContrato(contratoId);
  }

  async arquivoNotificacao(notificacaoId: string): Promise<{ nome: string; buffer: Buffer }> {
    const n = await this.prisma.db.notificacaoExtrajudicial.findFirst({ where: { id: notificacaoId, deletedAt: null } });
    if (!n) throw new NotFoundException({ erro: 'nao_encontrado', mensagem: 'Notificação não encontrada' });
    return { nome: n.arquivoNome, buffer: await fs.readFile(join(DIR_PROTESTOS, n.arquivoRef)) };
  }

  // ---------------------------------------------------------------------------
  // Notificação GERADA pelo sistema (§35.1, F2 — Luís 07/12): o texto da
  // notificação de 30/11 com as cláusulas certas, o débito do dia (parcelas
  // do carro vencidas + encargo, Regra 16) e a assinatura da Azit na ZapSign.
  // O envio ao cliente é do operador, com o PDF assinado (WhatsApp automático
  // espera o modelo da Meta); a data de envio é registrada depois.
  // ---------------------------------------------------------------------------

  async gerarNotificacao(contratoId: string, usuarioId: string) {
    const c = await this.prisma.db.contratoCredito.findFirst({
      where: { id: contratoId },
      select: {
        id: true, numero: true, status: true, dataAssinatura: true, taxaMultaAtraso: true, taxaJurosAtraso: true,
        conta: { select: { titular: { select: { nome: true, cpfCnpj: true, rg: true, estadoCivil: true, profissao: true, endereco: true, bairro: true, cidade: true, estado: true, cep: true, whatsapp: true, email: true } } } },
        ativo: { select: { descricao: true, marca: true, modelo: true, placa: true, cor: true, anoFabricacao: true, anoModelo: true, renavam: true, chassi: true } },
      },
    });
    if (!c) throw new NotFoundException({ erro: 'nao_encontrado', mensagem: 'Contrato não encontrado' });
    if (c.status !== 'ATIVO' || !c.ativo) {
      throw new UnprocessableEntityException({ erro: 'estado_invalido', mensagem: 'A notificação extrajudicial é de contrato ativo com veículo (rescindido ou encerrado já não se notifica)' });
    }
    const pendente = await this.prisma.db.notificacaoExtrajudicial.findFirst({ where: { contratoId, deletedAt: null, origem: 'gerada', assinadaEm: null }, select: { id: true } });
    if (pendente) throw new UnprocessableEntityException({ erro: 'notificacao_em_assinatura', mensagem: 'Já há uma notificação gerada esperando a assinatura da Azit — assine ou cancele antes de gerar outra' });

    // O débito do dia: só a dívida do CARRO (as parcelas do cronograma deste contrato).
    const hoje = dataHojeBrasil();
    const abertas = await this.prisma.db.parcela.findMany({
      where: { contratoId: c.id, deletedAt: null, status: null, acordoId: null },
      select: { dataVencimento: true, valorNominal: true, valorPago: true },
    });
    const vencidas = abertas
      .map((p) => ({ vencimento: dataCalendarioUTC(p.dataVencimento), valor: Math.max(0, cent(p.valorNominal) - cent(p.valorPago)) }))
      .filter((p) => p.vencimento < hoje && p.valor > 0)
      .sort((a, b) => (a.vencimento < b.vencimento ? -1 : a.vencimento > b.vencimento ? 1 : 0));
    if (!vencidas.length) throw new UnprocessableEntityException({ erro: 'sem_atraso', mensagem: 'Não há parcela do carro vencida e em aberto para notificar' });
    const enc = encargoHojeDaFatura(
      vencidas.map((p) => ({
        valor: p.valor, diasAtraso: diasCalendarioEntre(p.vencimento, hoje),
        taxaMultaPercent: Number(c.taxaMultaAtraso.toString()), taxaJurosMensalPercent: Number(c.taxaJurosAtraso.toString()),
      })),
      { saldo: 0, diasAtraso: 0 },
    );
    const debito = vencidas.reduce((s, p) => s + p.valor, 0) + enc.multa + enc.atualizacao;
    const semanas = semanasDeAtraso(vencidas[0].vencimento, hoje);

    const n = await this.prisma.db.notificacaoExtrajudicial.create({
      data: {
        contratoId, origem: 'gerada', dataNotificacao: dataDb(hoje), arquivoRef: '', arquivoNome: `Notificação extrajudicial — contrato ${c.numero}.pdf`,
        valor: new Prisma.Decimal(debito).div(100), semanasAtraso: semanas, criadoPor: usuarioId,
      },
    });
    try {
      const t = c.conta.titular;
      const a = c.ativo;
      const dados: DadosNotificacao = {
        data: dataPorExtenso(hoje),
        notificado: qualificarParte({ ...t, cpfCnpj: documentoDoDevedor(t.cpfCnpj).replace(/^\S+ /, '') }), // só o número, com máscara
        contrato: { numero: c.numero, dataExtenso: dataPorExtenso(dataCalendarioUTC(c.dataAssinatura)) },
        veiculo: {
          descricao: a.descricao,
          marcaModelo: [a.marca, a.modelo].filter(Boolean).join(' ') || a.descricao,
          placa: a.placa ?? '—',
          cor: a.cor ?? '—',
          anoModelo: a.anoFabricacao && a.anoModelo ? `${a.anoFabricacao}/${a.anoModelo}` : String(a.anoModelo ?? a.anoFabricacao ?? '—'),
          renavam: a.renavam ?? '—',
          chassi: a.chassi ?? '—',
        },
        semanasAtraso: semanas,
        debito,
      };
      const pdf = await comNavegador((nav) => htmlParaPdf(nav, htmlNotificacao(dados)));
      const ref = `notificacao-${n.id}.pdf`;
      await fs.mkdir(DIR_PROTESTOS, { recursive: true });
      await fs.writeFile(join(DIR_PROTESTOS, ref), pdf);

      const params = await this.assinatura.obterParametros();
      const doc = await this.zapSign.criarDocumentoPdf({
        nome: `Notificação extrajudicial — contrato ${c.numero}`,
        pdf,
        externalId: `notificacao:${n.id}`,
        pasta: '/notificacoes/',
        signatarios: [{
          papel: 'azit', nome: params.azitNome || NOTIFICANTE.nome, cpf: params.azitCpf || undefined, telefone: params.azitWhatsapp || undefined,
          ordem: 1, envioWhatsapp: params.envioAutomaticoWhatsapp, qualificacao: 'notificante',
        }],
      });
      await this.prisma.db.notificacaoExtrajudicial.update({
        where: { id: n.id },
        data: { arquivoRef: ref, docToken: doc.docToken, signatarios: doc.signatarios as unknown as Prisma.InputJsonValue, simulado: doc.simulado },
      });
    } catch (e) {
      // Sem PDF na ZapSign a notificação não existe: desfaz e conta o porquê.
      await this.prisma.db.notificacaoExtrajudicial.delete({ where: { id: n.id } });
      this.logger.error(`Notificação do contrato ${c.numero} falhou: ${(e as Error).message}`);
      throw new UnprocessableEntityException({ erro: 'notificacao_falhou', mensagem: `Não foi possível gerar a notificação ou enviá-la à ZapSign: ${(e as Error).message}` });
    }
    await this.prisma.db.logAuditoria.create({
      data: { usuarioId, acao: 'notificacao_gerada', entidade: 'contrato', entidadeId: contratoId, depois: { notificacaoId: n.id, data: hoje, debito, semanasAtraso: semanas, parcelas: vencidas.length } },
    });
    this.logger.log(`Notificação ${n.id} do contrato ${c.numero}: ${formatCurrency(debito)}, ${semanas} semana(s)`);
    return this.doContrato(contratoId);
  }

  // Notificação assinada pela Azit (webhook da ZapSign, na fila — Regra 4).
  async processarEventoNotificacao(e: EventoZapSign): Promise<boolean> {
    const id = e.external_id?.startsWith('notificacao:') ? e.external_id.slice('notificacao:'.length) : null;
    if (!e.token && !id) return false;
    const n = await this.prisma.db.notificacaoExtrajudicial.findFirst({
      where: e.token ? { docToken: e.token } : { id: id! },
      include: { contrato: { select: { id: true, numero: true, recuperacaoIniciadaEm: true } } },
    });
    if (!n) return false;
    if (n.assinadaEm || n.deletedAt) return true; // idempotente / cancelada
    if (e.event_type === 'doc_refused') {
      await this.prisma.db.notificacaoExtrajudicial.update({ where: { id: n.id }, data: { observacao: `Assinatura recusada: ${e.rejected_reason ?? 'sem motivo informado'}` } });
      return true;
    }
    if (e.event_type !== 'doc_signed') return true;

    let buffer: Buffer;
    if (n.simulado || !n.docToken) {
      buffer = await fs.readFile(join(DIR_PROTESTOS, n.arquivoRef)); // homologação sem ZapSign
    } else {
      const det = await this.zapSign.detalharDocumento(n.docToken);
      if (!det.signedFileUrl) throw new Error(`ZapSign ainda sem o PDF assinado da notificação ${n.id}`); // a fila tenta de novo
      buffer = await this.zapSign.baixarArquivo(det.signedFileUrl); // o link expira em 60 min — baixa já
    }
    const ref = `notificacao-${n.id}-assinada.pdf`;
    await fs.writeFile(join(DIR_PROTESTOS, ref), buffer);
    await this.prisma.db.notificacaoExtrajudicial.update({
      where: { id: n.id },
      data: { arquivoRef: ref, arquivoNome: `Notificação extrajudicial — contrato ${n.contrato.numero} (assinada).pdf`, assinadaEm: new Date() },
    });
    await this.prisma.db.logAuditoria.create({ data: { acao: 'notificacao_assinada', entidade: 'contrato', entidadeId: n.contratoId, depois: { notificacaoId: n.id, simulado: n.simulado } } });
    // A notificação É o início da recuperação (§35.1 / §29.1): sem carimbo ainda, ganha agora.
    if (!n.contrato.recuperacaoIniciadaEm) {
      const em = new Date(`${dataCalendarioUTC(n.dataNotificacao)}T12:00:00-03:00`);
      await this.prisma.db.contratoCredito.update({ where: { id: n.contratoId }, data: { recuperacaoIniciadaEm: em } });
      await this.prisma.db.logAuditoria.create({
        data: { acao: 'recuperacao_iniciada', entidade: 'contrato', entidadeId: n.contratoId, depois: { recuperacaoIniciadaEm: em.toISOString(), origem: 'notificacao_extrajudicial', notificacaoId: n.id } },
      });
    }
    return true;
  }

  // Homologação sem ZapSign: simula a assinatura da Azit na notificação (rota /dev, fora de produção).
  async simularAssinaturaNotificacao(notificacaoId: string) {
    const n = await this.prisma.db.notificacaoExtrajudicial.findFirst({ where: { id: notificacaoId, deletedAt: null } });
    if (!n) throw new NotFoundException({ erro: 'nao_encontrado', mensagem: 'Notificação não encontrada' });
    if (!n.simulado) throw new UnprocessableEntityException({ erro: 'nao_simulado', mensagem: 'Esta notificação está na ZapSign de verdade — assine por lá' });
    await this.processarEventoNotificacao({ event_type: 'doc_signed', external_id: `notificacao:${n.id}` });
    return this.doContrato(n.contratoId);
  }

  // Gerada e ainda sem assinatura: cancela na ZapSign e some da ficha (gerada errada, débito mudou).
  async cancelarNotificacao(notificacaoId: string, usuarioId: string) {
    const n = await this.prisma.db.notificacaoExtrajudicial.findFirst({ where: { id: notificacaoId, deletedAt: null } });
    if (!n) throw new NotFoundException({ erro: 'nao_encontrado', mensagem: 'Notificação não encontrada' });
    if (n.origem !== 'gerada' || n.assinadaEm) {
      throw new UnprocessableEntityException({ erro: 'estado_invalido', mensagem: 'Só a notificação gerada pelo sistema e ainda não assinada pode ser cancelada' });
    }
    if (n.docToken && !n.simulado) {
      try { await this.zapSign.cancelarDocumento(n.docToken); } catch (e) { this.logger.warn(`ZapSign não cancelou a notificação ${n.id}: ${(e as Error).message}`); }
    }
    await this.prisma.db.notificacaoExtrajudicial.update({ where: { id: n.id }, data: { deletedAt: new Date() } });
    await this.prisma.db.logAuditoria.create({ data: { usuarioId, acao: 'notificacao_cancelada', entidade: 'contrato', entidadeId: n.contratoId, depois: { notificacaoId: n.id } } });
    return this.doContrato(n.contratoId);
  }

  // Data em que o PDF assinado foi enviado ao cliente (WhatsApp/e-mail da cláusula 1.1).
  async registrarEnvio(notificacaoId: string, dto: { enviadaEm: string }, usuarioId: string) {
    const n = await this.prisma.db.notificacaoExtrajudicial.findFirst({ where: { id: notificacaoId, deletedAt: null } });
    if (!n) throw new NotFoundException({ erro: 'nao_encontrado', mensagem: 'Notificação não encontrada' });
    if (!valeParaProtesto(n)) throw new UnprocessableEntityException({ erro: 'notificacao_sem_assinatura', mensagem: 'Envie ao cliente depois da assinatura da Azit' });
    if (dto.enviadaEm > dataHojeBrasil()) throw new UnprocessableEntityException({ erro: 'data_futura', mensagem: 'A data de envio não pode ser no futuro' });
    if (dto.enviadaEm < dataCalendarioUTC(n.dataNotificacao)) throw new UnprocessableEntityException({ erro: 'data_invalida', mensagem: 'O envio não pode ser antes da data da notificação' });
    await this.prisma.db.notificacaoExtrajudicial.update({ where: { id: n.id }, data: { enviadaEm: dataDb(dto.enviadaEm) } });
    await this.prisma.db.logAuditoria.create({ data: { usuarioId, acao: 'notificacao_enviada', entidade: 'contrato', entidadeId: n.contratoId, depois: { notificacaoId: n.id, enviadaEm: dto.enviadaEm } } });
    return this.doContrato(n.contratoId);
  }

  // ---------------------------------------------------------------------------
  // Preparar o protesto: itens, demonstrativo e assinatura (§35.3–§35.4)
  // ---------------------------------------------------------------------------

  async preparar(contratoId: string, dto: { notificacaoId: string }, usuarioId: string) {
    const c = await this.prisma.db.contratoCredito.findFirst({
      where: { id: contratoId },
      select: {
        id: true, numero: true, status: true, dataAssinatura: true, valorTotal: true, valorParcelaInicial: true, semanasIniciais: true, taxaMultaAtraso: true, taxaJurosAtraso: true,
        conta: { select: { titular: { select: { nome: true, cpfCnpj: true } } } },
        ativo: { select: { descricao: true, placa: true } },
        parcelas: { where: { deletedAt: null }, orderBy: { dataVencimento: 'asc' }, select: { numero: true, dataVencimento: true, status: true, acordoId: true, valorNominal: true } },
      },
    });
    if (!c) throw new NotFoundException({ erro: 'nao_encontrado', mensagem: 'Contrato não encontrado' });
    if (c.status !== 'ATIVO') throw new UnprocessableEntityException({ erro: 'estado_invalido', mensagem: 'Só contrato ativo é protestado (rescindido segue o acerto da rescisão)' });
    const hoje = dataHojeBrasil();
    const av = this.avaliar(c.parcelas, hoje);
    if (!av.disponivel) {
      throw new UnprocessableEntityException({
        erro: 'fora_da_regra',
        mensagem: av.pagouMaisRecente
          ? `O cliente pagou parcela mais recente que a atrasada e está sem pagar há ${av.diasSemPagar} dia(s) — o protesto é a partir de ${DIAS_PROTESTO_DISPONIVEL} sem pagar (§35.2)`
          : `A parcela mais antiga tem ${av.diasAtraso} dia(s) de atraso — o protesto é a partir de ${DIAS_PROTESTO_DISPONIVEL}`,
      });
    }
    const emAndamento = await this.prisma.db.protesto.findFirst({ where: { contratoId, situacao: { in: EM_ANDAMENTO } }, select: { id: true } });
    if (emAndamento) throw new UnprocessableEntityException({ erro: 'protesto_em_andamento', mensagem: 'Este contrato já tem um protesto em andamento' });
    const notif = await this.prisma.db.notificacaoExtrajudicial.findFirst({
      where: { id: dto.notificacaoId, contratoId, deletedAt: null },
      include: { protestos: { where: { situacao: { not: 'CANCELADO' } }, select: { id: true } } },
    });
    if (!notif) throw new UnprocessableEntityException({ erro: 'sem_notificacao', mensagem: 'Registre a notificação extrajudicial enviada ao cliente antes de protestar' });
    if (!valeParaProtesto(notif)) throw new UnprocessableEntityException({ erro: 'notificacao_sem_assinatura', mensagem: 'A notificação gerada pelo sistema ainda não foi assinada pela Azit na ZapSign' });
    if (notif.protestos.length) throw new UnprocessableEntityException({ erro: 'notificacao_usada', mensagem: 'Esta notificação já serviu a um protesto — o que venceu depois pede uma notificação nova' });
    const corte = dataCalendarioUTC(notif.dataNotificacao);

    // Só a dívida do CARRO (correção Luís 01/12): as parcelas do cronograma deste
    // contrato — reembolsos e outros contratos da conta não entram (título
    // separado) —, menos o que já foi protestado.
    const [abertas, anteriores] = await Promise.all([
      this.prisma.db.parcela.findMany({
        where: { contratoId: c.id, deletedAt: null, status: null, acordoId: null },
        select: {
          id: true, numero: true, totalParcelas: true, dataVencimento: true, valorNominal: true, valorPago: true, itemContratadoId: true,
          itemContratado: { select: { descricao: true } },
        },
      }),
      this.prisma.db.protesto.findMany({ where: { contratoId: c.id, situacao: { not: 'CANCELADO' } }, select: { parcelaIds: true } }),
    ]);
    const ja = new Set(anteriores.flatMap((p) => p.parcelaIds));
    const candidatos = abertas.map((p) => ({
      id: p.id,
      vencimento: dataCalendarioUTC(p.dataVencimento),
      valor: Math.max(0, cent(p.valorNominal) - cent(p.valorPago)),
      p,
    }));
    const sel = itensDoProtesto(candidatos, corte, ja);
    if (!sel.itens.length || !sel.vencimento) {
      throw new UnprocessableEntityException({ erro: 'nada_a_protestar', mensagem: `Nada vencido e em aberto até ${isoParaBR(corte)} (data da notificação) que ainda não tenha sido protestado` });
    }
    // Contrato com mais de um item no cronograma (ex.: parcelas de um acordo do
    // próprio contrato): o rótulo diz de qual item é a parcela.
    const variosItens = new Set(sel.itens.map(({ p }) => p.itemContratadoId)).size > 1;
    const itens: ItemCongelado[] = sel.itens.map(({ p, vencimento, valor }) => ({
      parcelaId: p.id,
      contrato: c.numero,
      item: `Parcela ${p.numero}/${p.totalParcelas}${variosItens ? ` — ${p.itemContratado.descricao}` : ''}`,
      vencimento,
      valor,
    }));
    // Atualização informativa até hoje: a função única de encargo (Regra 16).
    const enc = encargoHojeDaFatura(
      sel.itens.map(({ vencimento, valor }) => ({
        valor, diasAtraso: diasCalendarioEntre(vencimento, hoje),
        taxaMultaPercent: Number(c.taxaMultaAtraso.toString()), taxaJurosMensalPercent: Number(c.taxaJurosAtraso.toString()),
      })),
      { saldo: 0, diasAtraso: 0 },
    );
    const atualizacao: Atualizacao = { data: hoje, multa: enc.multa, atualizacao: enc.atualizacao, total: sel.valor + enc.multa + enc.atualizacao };
    const emissao = dataCalendarioUTC(c.dataAssinatura);

    const protesto = await this.prisma.db.protesto.create({
      data: {
        contratoId, notificacaoId: notif.id, situacao: 'AGUARDANDO_ASSINATURA',
        dataCorte: dataDb(corte), dataEmissao: dataDb(emissao), dataVencimento: dataDb(sel.vencimento),
        valor: new Prisma.Decimal(sel.valor).div(100), parcelaIds: itens.map((i) => i.parcelaId),
        itens: itens as unknown as Prisma.InputJsonValue, atualizacao: atualizacao as unknown as Prisma.InputJsonValue,
        demonstrativoRef: '', criadoPor: usuarioId,
      },
    });

    try {
      const recebedor = this.config.get<{ nome: string; cnpj: string }>('faturaRecebedor') ?? { nome: 'Azit Comércio de Veículos Ltda', cnpj: '57.265.780/0001-19' };
      // Campanha (doc 02 §4-A.3): parcela de referência = a normal, não a promocional.
      const primeira = c.parcelas.find((p) => !ehSemanaInicial(p.numero, c.semanasIniciais)) ?? c.parcelas[0];
      const dados: DadosDemonstrativo = {
        credor: { nome: recebedor.nome, cnpj: recebedor.cnpj },
        devedor: { nome: c.conta.titular.nome, documento: documentoDoDevedor(c.conta.titular.cpfCnpj) },
        contrato: {
          numero: c.numero, emissao: isoParaBR(emissao), valorTotal: cent(c.valorTotal),
          valorParcela: primeira ? cent(primeira.valorNominal) : cent(c.valorParcelaInicial),
          taxaMulta: Number(c.taxaMultaAtraso.toString()), taxaJuros: Number(c.taxaJurosAtraso.toString()),
        },
        veiculo: c.ativo ? `${c.ativo.descricao} · placa ${c.ativo.placa ?? '—'}` : '—',
        notificacao: isoParaBR(corte),
        itens: itens.map((i) => ({ item: i.item, vencimento: isoParaBR(i.vencimento), dias: diasCalendarioEntre(i.vencimento, hoje), valor: i.valor })),
        valor: sel.valor,
        vencimentoTitulo: isoParaBR(sel.vencimento),
        atualizacao: { ...atualizacao, data: isoParaBR(hoje) },
        localData: `Vitória/ES, ${dataPorExtenso(hoje)}`,
      };
      const pdf = await comNavegador((nav) => htmlParaPdf(nav, htmlDemonstrativo(dados)));
      const ref = `${protesto.id}-demonstrativo.pdf`;
      await fs.mkdir(DIR_PROTESTOS, { recursive: true });
      await fs.writeFile(join(DIR_PROTESTOS, ref), pdf);

      const params = await this.assinatura.obterParametros();
      const doc = await this.zapSign.criarDocumentoPdf({
        nome: `Demonstrativo de débito para protesto — contrato ${c.numero}`,
        pdf,
        externalId: `protesto:${protesto.id}`,
        pasta: '/protestos/',
        signatarios: [{
          papel: 'azit', nome: params.azitNome || recebedor.nome, cpf: params.azitCpf || undefined, telefone: params.azitWhatsapp || undefined,
          ordem: 1, envioWhatsapp: params.envioAutomaticoWhatsapp, qualificacao: 'credora',
        }],
      });
      await this.prisma.db.protesto.update({
        where: { id: protesto.id },
        data: { demonstrativoRef: ref, demonstrativoDocToken: doc.docToken, demonstrativoSignatarios: doc.signatarios as unknown as Prisma.InputJsonValue, demonstrativoSimulado: doc.simulado },
      });
    } catch (e) {
      // Sem demonstrativo na ZapSign o protesto não existe: desfaz e conta o porquê.
      await this.prisma.db.protesto.delete({ where: { id: protesto.id } });
      this.logger.error(`Preparação do protesto do contrato ${c.numero} falhou: ${(e as Error).message}`);
      throw new UnprocessableEntityException({ erro: 'demonstrativo_falhou', mensagem: `Não foi possível gerar o demonstrativo ou enviá-lo à ZapSign: ${(e as Error).message}` });
    }
    await this.prisma.db.logAuditoria.create({
      data: { usuarioId, acao: 'protesto_preparado', entidade: 'contrato', entidadeId: contratoId, depois: { protestoId: protesto.id, notificacaoId: notif.id, corte, valor: sel.valor, vencimento: sel.vencimento, itens: itens.length } },
    });
    this.logger.log(`Protesto ${protesto.id} do contrato ${c.numero}: ${itens.length} item(ns), ${formatCurrency(sel.valor)}`);
    return this.obter(protesto.id);
  }

  // ---------------------------------------------------------------------------
  // Demonstrativo assinado (webhook da ZapSign, na fila — Regra 4)
  // ---------------------------------------------------------------------------

  async processarEventoZapSign(e: EventoZapSign): Promise<boolean> {
    const id = e.external_id?.startsWith('protesto:') ? e.external_id.slice('protesto:'.length) : null;
    const p = await this.prisma.db.protesto.findFirst({
      where: e.token ? { demonstrativoDocToken: e.token } : id ? { id } : { id: '__nunca__' },
    });
    if (!p) return false;
    if (p.situacao !== 'AGUARDANDO_ASSINATURA') return true; // idempotente
    if (e.event_type === 'doc_refused') {
      await this.prisma.db.protesto.update({ where: { id: p.id }, data: { observacao: `Assinatura do demonstrativo recusada: ${e.rejected_reason ?? 'sem motivo informado'}` } });
      return true;
    }
    if (e.event_type !== 'doc_signed') return true; // visualização etc.

    let buffer: Buffer;
    if (p.demonstrativoSimulado || !p.demonstrativoDocToken) {
      buffer = await fs.readFile(join(DIR_PROTESTOS, p.demonstrativoRef)); // homologação sem ZapSign
    } else {
      const det = await this.zapSign.detalharDocumento(p.demonstrativoDocToken);
      if (!det.signedFileUrl) throw new Error(`ZapSign ainda sem o PDF assinado do demonstrativo ${p.id}`); // a fila tenta de novo
      buffer = await this.zapSign.baixarArquivo(det.signedFileUrl); // o link expira em 60 min — baixa já
    }
    const ref = `${p.id}-demonstrativo-assinado.pdf`;
    await fs.writeFile(join(DIR_PROTESTOS, ref), buffer);
    await this.prisma.db.protesto.update({ where: { id: p.id }, data: { demonstrativoAssinadoRef: ref, demonstrativoAssinadoEm: new Date(), situacao: 'AGUARDANDO_DOCUMENTOS' } });
    await this.prisma.db.logAuditoria.create({ data: { acao: 'protesto_demonstrativo_assinado', entidade: 'contrato', entidadeId: p.contratoId, depois: { protestoId: p.id, simulado: p.demonstrativoSimulado } } });
    await this.montarAnexo(p.id);
    return true;
  }

  // Homologação sem ZapSign: simula a assinatura da Azit (rota /dev, fora de produção).
  async simularAssinatura(protestoId: string) {
    const p = await this.prisma.db.protesto.findFirst({ where: { id: protestoId } });
    if (!p) throw new NotFoundException({ erro: 'nao_encontrado', mensagem: 'Protesto não encontrado' });
    if (!p.demonstrativoSimulado) throw new UnprocessableEntityException({ erro: 'nao_simulado', mensagem: 'Este demonstrativo está na ZapSign de verdade — assine por lá' });
    await this.processarEventoZapSign({ event_type: 'doc_signed', external_id: `protesto:${p.id}` });
    return this.obter(p.id);
  }

  // ---------------------------------------------------------------------------
  // Anexo único, na ordem da advogada (§35.5)
  // ---------------------------------------------------------------------------

  async montarAnexo(protestoId: string, usuarioId?: string) {
    const p = await this.prisma.db.protesto.findFirst({
      where: { id: protestoId },
      include: {
        notificacao: true,
        contrato: { select: { id: true, numero: true, propostaPacoteId: true, legadoCasoId: true, ativoId: true, conta: { select: { titular: { select: { nome: true, cpfCnpj: true } } } }, ativo: { select: { descricao: true, placa: true } } } },
      },
    });
    if (!p) throw new NotFoundException({ erro: 'nao_encontrado', mensagem: 'Protesto não encontrado' });
    if (!['AGUARDANDO_DOCUMENTOS', 'A_ENVIAR'].includes(p.situacao)) {
      throw new UnprocessableEntityException({ erro: 'estado_invalido', mensagem: `O anexo é montado depois do demonstrativo assinado e antes do envio (situação: ${SituacaoProtesto[p.situacao]})` });
    }
    const ler = async (caminho: string) => { try { return await fs.readFile(caminho); } catch { return null; } };
    const faltas: string[] = [];

    const contrato = await this.dossie.pdfDoContrato(p.contrato.id, p.contrato.propostaPacoteId, p.contrato.legadoCasoId);
    if (!contrato) faltas.push('Contrato assinado (PDF da ZapSign ou do legado) — não está no sistema');
    const social = await this.prisma.db.parametroEmpresa.findFirst();
    const socialPdf = social?.contratoSocialRef ? await ler(join(DIR_EMPRESA, social.contratoSocialRef)) : null;
    if (!socialPdf) faltas.push('Contrato social da Azit — anexe em Configuração › Documentos da empresa');
    const demonstrativo = p.demonstrativoAssinadoRef ? await ler(join(DIR_PROTESTOS, p.demonstrativoAssinadoRef)) : null;
    if (!demonstrativo) faltas.push('Demonstrativo de débito assinado');
    const notificacao = await ler(join(DIR_PROTESTOS, p.notificacao.arquivoRef));
    if (!notificacao) faltas.push('Notificação extrajudicial (arquivo não encontrado — registre de novo)');
    const crlvDoc = p.contrato.ativoId
      ? await this.prisma.db.ativoDocumento.findFirst({ where: { ativoId: p.contrato.ativoId, tipo: 'crlv', deletedAt: null }, orderBy: { createdAt: 'desc' } })
      : null;
    const crlv = crlvDoc ? await ler(join(DIR_ATIVOS, crlvDoc.id)) : null;
    const tipoCrlv = crlv ? (ehPdf(crlv) ? 'pdf' : crlv[0] === 0x89 ? 'image/png' : crlv[0] === 0xff && crlv[1] === 0xd8 ? 'image/jpeg' : null) : null;
    if (!crlv || !tipoCrlv) faltas.push(`CRLV do veículo ${p.contrato.ativo?.placa ?? ''} em nome da Azit — anexe em PDF ou foto nos documentos do veículo (tipo CRLV)`.replace('  ', ' '));

    if (faltas.length) {
      await this.prisma.db.protesto.update({ where: { id: p.id }, data: { situacao: 'AGUARDANDO_DOCUMENTOS', faltas: faltas as unknown as Prisma.InputJsonValue } });
      return this.obter(p.id);
    }

    const cab: CabecalhoDossie = {
      numero: p.contrato.numero,
      titular: p.contrato.conta.titular.nome,
      cpf: p.contrato.conta.titular.cpfCnpj,
      veiculo: p.contrato.ativo ? `${p.contrato.ativo.descricao} · placa ${p.contrato.ativo.placa ?? '—'}` : '—',
      emitidoEm: isoParaBR(dataHojeBrasil()),
    };
    const historico = await this.dossie.dadosHistorico(p.contrato.id, cab);
    const { pdf, paginas } = await comNavegador(async (nav) => {
      const pecaHistorico = await htmlParaPdf(nav, htmlHistorico(historico));
      const pecaCrlv = tipoCrlv === 'pdf'
        ? (crlv as Buffer)
        : await htmlParaPdf(nav, htmlImagemDocumento(`CRLV — placa ${p.contrato.ativo?.placa ?? ''}`, `data:${tipoCrlv};base64,${(crlv as Buffer).toString('base64')}`));
      // 1 contrato · 2 contrato social · 3 demonstrativo · 4 histórico · 5 notificação · 6 CRLV
      return juntarSimples([contrato!.buffer, socialPdf!, demonstrativo!, pecaHistorico, notificacao!, pecaCrlv]);
    });
    const ref = `${p.id}-anexo.pdf`;
    await fs.writeFile(join(DIR_PROTESTOS, ref), pdf);
    await this.prisma.db.protesto.update({
      where: { id: p.id },
      data: { anexoRef: ref, anexoPaginas: paginas, anexoGeradoEm: new Date(), faltas: Prisma.DbNull, situacao: 'A_ENVIAR' },
    });
    await this.prisma.db.logAuditoria.create({ data: { usuarioId, acao: 'protesto_anexo_gerado', entidade: 'contrato', entidadeId: p.contratoId, depois: { protestoId: p.id, paginas } } });
    return this.obter(p.id);
  }

  // ---------------------------------------------------------------------------
  // Andamento (§35.6) e leitura
  // ---------------------------------------------------------------------------

  async atualizarSituacao(protestoId: string, dto: { situacao: SituacaoProtestoDb; data: string; protocolo?: string; observacao?: string }, usuarioId: string) {
    const p = await this.prisma.db.protesto.findFirst({ where: { id: protestoId } });
    if (!p) throw new NotFoundException({ erro: 'nao_encontrado', mensagem: 'Protesto não encontrado' });
    const origens = TRANSICOES[dto.situacao];
    if (!origens || !origens.includes(p.situacao)) {
      throw new UnprocessableEntityException({ erro: 'transicao_invalida', mensagem: `De "${SituacaoProtesto[p.situacao]}" não se vai para "${SituacaoProtesto[dto.situacao]}"` });
    }
    if (dto.data > dataHojeBrasil()) throw new UnprocessableEntityException({ erro: 'data_futura', mensagem: 'A data não pode ser no futuro' });
    const data = dataDb(dto.data);
    const campos: Prisma.ProtestoUpdateInput =
      dto.situacao === 'ENVIADO' ? { enviadoEm: data, protocoloCenprot: dto.protocolo?.trim() || null }
      : dto.situacao === 'PROTESTADO' ? { protestadoEm: data }
      : { encerradoEm: data };
    if (dto.situacao === 'CANCELADO' && p.situacao === 'AGUARDANDO_ASSINATURA' && p.demonstrativoDocToken && !p.demonstrativoSimulado) {
      try { await this.zapSign.cancelarDocumento(p.demonstrativoDocToken); } catch (e) { this.logger.warn(`ZapSign não cancelou o demonstrativo ${p.id}: ${(e as Error).message}`); }
    }
    await this.prisma.db.protesto.update({
      where: { id: p.id },
      data: { ...campos, situacao: dto.situacao, ...(dto.observacao?.trim() ? { observacao: dto.observacao.trim() } : {}) },
    });
    await this.prisma.db.logAuditoria.create({
      data: { usuarioId, acao: 'protesto_situacao', entidade: 'contrato', entidadeId: p.contratoId, antes: { situacao: p.situacao }, depois: { protestoId: p.id, situacao: dto.situacao, data: dto.data, protocolo: dto.protocolo ?? null, observacao: dto.observacao ?? null } },
    });
    return this.obter(p.id);
  }

  async listar() {
    const lista = await this.prisma.db.protesto.findMany({
      orderBy: { createdAt: 'desc' },
      include: { contrato: { select: { numero: true, conta: { select: { titular: { select: { id: true, nome: true } } } }, ativo: { select: { placa: true } } } } },
    });
    const nomes = await this.nomesUsuarios(lista.map((p) => p.criadoPor));
    return lista.map((p) => this.mapear(p, nomes.get(p.criadoPor) ?? null));
  }

  async obter(protestoId: string) {
    const p = await this.prisma.db.protesto.findFirst({
      where: { id: protestoId },
      include: { contrato: { select: { numero: true, conta: { select: { titular: { select: { id: true, nome: true } } } }, ativo: { select: { placa: true } } } } },
    });
    if (!p) throw new NotFoundException({ erro: 'nao_encontrado', mensagem: 'Protesto não encontrado' });
    const nomes = await this.nomesUsuarios([p.criadoPor]);
    return this.mapear(p, nomes.get(p.criadoPor) ?? null);
  }

  async arquivo(protestoId: string, qual: 'demonstrativo' | 'anexo'): Promise<{ nome: string; buffer: Buffer }> {
    const p = await this.prisma.db.protesto.findFirst({ where: { id: protestoId }, include: { contrato: { select: { numero: true } } } });
    if (!p) throw new NotFoundException({ erro: 'nao_encontrado', mensagem: 'Protesto não encontrado' });
    const ref = qual === 'anexo' ? p.anexoRef : p.demonstrativoAssinadoRef ?? p.demonstrativoRef;
    if (!ref) throw new NotFoundException({ erro: 'sem_arquivo', mensagem: qual === 'anexo' ? 'O anexo ainda não foi montado' : 'Demonstrativo não encontrado' });
    return { nome: `protesto-${p.contrato.numero}-${qual}.pdf`, buffer: await fs.readFile(join(DIR_PROTESTOS, ref)) };
  }

  private async nomesUsuarios(ids: string[]) {
    const usuarios = await this.prisma.db.usuario.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true, nome: true } });
    return new Map(usuarios.map((u) => [u.id, u.nome]));
  }

  private mapear(
    p: Prisma.ProtestoGetPayload<{ include: { contrato: { select: { numero: true; conta: { select: { titular: { select: { id: true; nome: true } } } }; ativo: { select: { placa: true } } } } } }>,
    criadoPor: string | null,
  ) {
    const itens = (p.itens as unknown as ItemCongelado[]) ?? [];
    const signatarios = (p.demonstrativoSignatarios as unknown as SignatarioDemo[] | null) ?? [];
    return {
      id: p.id,
      contratoId: p.contratoId,
      contrato: { numero: p.contrato.numero, titularId: p.contrato.conta.titular.id, titular: p.contrato.conta.titular.nome, placa: p.contrato.ativo?.placa ?? null },
      situacao: SituacaoProtesto[p.situacao],
      situacaoChave: p.situacao,
      encerrado: ENCERRADAS.includes(p.situacao),
      dataCorte: dataCalendarioUTC(p.dataCorte),
      // Os três campos do formulário da CENPROT (áudio da advogada, 18/11).
      cenprot: { valor: cent(p.valor), emissao: dataCalendarioUTC(p.dataEmissao), vencimento: dataCalendarioUTC(p.dataVencimento) },
      itens,
      atualizacao: p.atualizacao as unknown as Atualizacao,
      demonstrativo: {
        assinadoEm: p.demonstrativoAssinadoEm?.toISOString() ?? null,
        simulado: p.demonstrativoSimulado,
        linkAssinatura: p.situacao === 'AGUARDANDO_ASSINATURA' && !p.demonstrativoSimulado ? (signatarios[0]?.signUrl ?? null) : null,
        signatario: signatarios[0]?.nome ?? null,
      },
      anexo: p.anexoRef ? { paginas: p.anexoPaginas, geradoEm: p.anexoGeradoEm?.toISOString() ?? null } : null,
      faltas: (p.faltas as unknown as string[] | null) ?? [],
      protocolo: p.protocoloCenprot,
      enviadoEm: p.enviadoEm ? dataCalendarioUTC(p.enviadoEm) : null,
      protestadoEm: p.protestadoEm ? dataCalendarioUTC(p.protestadoEm) : null,
      encerradoEm: p.encerradoEm ? dataCalendarioUTC(p.encerradoEm) : null,
      observacao: p.observacao,
      criadoEm: p.createdAt.toISOString(),
      criadoPor,
    };
  }
}

// Notificação registrada (feita fora) vale como está; a gerada pelo sistema, só assinada.
export function valeParaProtesto(n: { origem: string; assinadaEm: Date | null }): boolean {
  return n.origem !== 'gerada' || !!n.assinadaEm;
}

export interface LinhaParaProtestar {
  contratoId: string;
  numero: string;
  titularId: string;
  titular: string;
  veiculo: string;
  diasAtraso: number;
  maisAntiga: string | null;
  semPagarDesde: string | null; // 1ª parcela em aberto depois da última paga (§35.2, 07/12)
  diasSemPagar: number;
  emRecuperacao: boolean;
  notificacao: { id: string; data: string } | null; // notificação ainda não usada por um protesto
  protestoEmAndamento: { id: string; situacao: string } | null;
  etapa: 'falta_notificacao' | 'notificacao_em_assinatura' | 'pronto' | 'em_andamento';
}
