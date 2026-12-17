import { Injectable } from '@nestjs/common';
import {
  agregarVisaoCarteira,
  agregarVisaoMensal,
  dataCalendarioUTC,
  dataHojeBrasil,
  estadoFaturaVisao,
  explicarVariacaoTeto,
  inicioDiaUTC,
  periodoDoMes,
  recebimentosDaFatura,
  somarDiasISO,
  FaturaVisao,
  GrupoVariacaoTeto,
  RecebimentoVisao,
  VariacaoTeto,
  VisaoCarteira,
  VisaoMensal,
  TipoContrato,
  parteDaEntradaNoCaixaDoDia,
} from '@azit/utils';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { SELECT_TIPO_CONTRATO, tiposDosContratos } from '../contrato/tipo-contrato';
import { EstadoVisaoQuery } from './dto/visao-carteira.dto';

// Visão da carteira por período (doc 02 §27, decisão Luís 30/10/2026).
// Este service só CARREGA (a) as faturas do período por VENCIMENTO, com o
// contexto de produto (item → parcela → item contratado → contrato), e (b) os
// RECEBIMENTOS do período por DATA DE PAGAMENTO — faturas pagas de qualquer
// vencimento + entradas de contrato/acordo (lançamentos da conta) — e entrega
// tudo à agregação única em @azit/utils (`agregarVisaoCarteira`, Regra 16).
// Cartões, por produto, mês a mês, comparação e lista de clientes saem daqui —
// nenhuma tela refaz.

// Cliente ATIVO (conta com contrato em status ATIVO) sem fatura contável no
// período — a tela diz quem é e quando vem a próxima fatura, para o número de
// "clientes" do teto nunca parecer que falta gente (doc 02 §27.10).
export interface ClienteSemFatura {
  contaId: string;
  titularId: string;
  titular: string;
  proximaFatura: string | null; // YYYY-MM-DD — primeiro vencimento contável depois do período
}

export interface VisaoPeriodo extends VisaoCarteira {
  periodo: { de: string; ate: string };
  hoje: string;
  ativos: { clientes: number; semFatura: ClienteSemFatura[] };
}

// Variação do teto entre dois meses, com o nome de cada cliente (doc 02 §27.10).
export interface ContaVariacaoNomeada { contaId: string; titularId: string; titular: string; valor: number; faturas: number }
export interface VariacaoTetoNomeada extends Omit<VariacaoTeto, 'grupos'> {
  grupos: (Omit<GrupoVariacaoTeto, 'contas'> & { contas: ContaVariacaoNomeada[] })[];
}

// Status de fatura que contam no teto (os mesmos de `estadoFaturaVisao` ≠ 'fora').
const STATUS_CONTAVEIS = ['ABERTA', 'FECHADA', 'PAGA', 'PAGA_EM_ATRASO'] as const;

export interface ClienteVisao {
  contaId: string;
  titularId: string;
  titular: string;
  valor: number; // centavos no estado, dentro do período (recebidas: o que entrou)
  faturas: number; // recebidas: recebimentos (faturas + entradas)
  maisAntiga: string; // YYYY-MM-DD — vencimento mais antigo no estado (recebidas: primeiro pagamento)
  ultimoPagamento?: string; // YYYY-MM-DD — só em recebidas
  bloqueada: boolean;
}

interface Conta {
  contaId: string;
  titularId: string;
  titular: string;
  bloqueada: boolean;
}

// `id` e `criadaEm` servem à foto do início do mês (doc 02 §27.12).
export type FaturaCarregada = FaturaVisao & Conta & { id: string; criadaEm: string; dataPagamento: string | null };
type RecebimentoCarregado = RecebimentoVisao & Conta;

const SELECT_CONTA = {
  select: {
    titularId: true,
    titular: { select: { nome: true } },
    contratosCredito: { select: { veiculoBloqueadoEm: true } },
  },
} as const;

const SELECT_FATURA = {
  id: true,
  createdAt: true,
  contaId: true,
  status: true,
  dataVencimento: true,
  dataPagamento: true,
  valorTotal: true,
  valorPago: true,
  conta: SELECT_CONTA,
  itensFatura: {
    select: {
      tipo: true,
      descricao: true,
      valor: true,
      parcela: {
        select: {
          itemContratado: { select: { origem: true, contrato: { select: SELECT_TIPO_CONTRATO } } },
        },
      },
    },
  },
} satisfies Prisma.FaturaSelect;

type FaturaRow = Prisma.FaturaGetPayload<{ select: typeof SELECT_FATURA }>;

// Para o caixa (§27.13): os pagamentos registrados da fatura, com o que a
// cascata pôs em encargo (multa/atualização).
const SELECT_FATURA_CAIXA = {
  ...SELECT_FATURA,
  pagamentos: {
    where: { valor: { gt: 0 } },
    orderBy: { dataPagamento: 'asc' },
    select: { dataPagamento: true, valor: true, alocacoes: { where: { tipoEncargo: { not: null } }, select: { valor: true } } },
  },
} satisfies Prisma.FaturaSelect;

@Injectable()
export class CarteiraVisaoService {
  constructor(private readonly prisma: PrismaService) {}

  private cent(v: unknown): number {
    return Math.round(Number(v?.toString() ?? '0') * 100);
  }

  async visao(de: string, ate: string): Promise<VisaoPeriodo> {
    const hoje = dataHojeBrasil();
    const [faturas, recebimentos, ativas] = await Promise.all([this.carregarFaturas(de, ate), this.carregarRecebimentos(de, ate), this.contasAtivas()]);
    // Ativos × clientes no teto: quem tem contrato ATIVO e nenhuma fatura contável no período.
    const noTeto = new Set(faturas.filter((f) => estadoFaturaVisao(f.status, f.vencimento, hoje) !== 'fora').map((f) => f.contaId));
    const sem = ativas.filter((c) => !noTeto.has(c.contaId));
    const proximas = sem.length
      ? await this.prisma.db.fatura.groupBy({
          by: ['contaId'],
          where: { deletedAt: null, contaId: { in: sem.map((c) => c.contaId) }, status: { in: [...STATUS_CONTAVEIS] }, dataVencimento: { gte: inicioDiaUTC(somarDiasISO(ate, 1)) } },
          _min: { dataVencimento: true },
        })
      : [];
    const proximaDe = new Map(proximas.map((x) => [x.contaId, x._min.dataVencimento ? dataCalendarioUTC(x._min.dataVencimento) : null]));
    const semFatura: ClienteSemFatura[] = sem
      .map((c) => ({ contaId: c.contaId, titularId: c.titularId, titular: c.titular, proximaFatura: proximaDe.get(c.contaId) ?? null }))
      .sort((a, b) => a.titular.localeCompare(b.titular, 'pt-BR'));
    return {
      ...agregarVisaoCarteira(faturas, hoje, { recebimentos, periodo: { de, ate } }),
      periodo: { de, ate },
      hoje,
      ativos: { clientes: ativas.length, semFatura },
    };
  }

  // Por que o teto muda de um mês para o outro (YYYY-MM): a decomposição é da
  // função única `explicarVariacaoTeto`; aqui só entram os nomes.
  async variacao(deMes: string, paraMes: string): Promise<VariacaoTetoNomeada> {
    const hoje = dataHojeBrasil();
    const pa = periodoDoMes(deMes);
    const pb = periodoDoMes(paraMes);
    const [a, b] = await Promise.all([this.carregarFaturas(pa.de, pa.ate), this.carregarFaturas(pb.de, pb.ate)]);
    const r = explicarVariacaoTeto(a, b, { de: deMes, para: paraMes }, hoje);
    const quem = new Map([...a, ...b].map((f) => [f.contaId, { titularId: f.titularId, titular: f.titular }]));
    return {
      ...r,
      grupos: r.grupos.map((g) => ({
        ...g,
        contas: g.contas.map((c) => ({ ...c, titularId: quem.get(c.contaId)?.titularId ?? '', titular: quem.get(c.contaId)?.titular ?? '—' })),
      })),
    };
  }

  // Contas com pelo menos um contrato em status ATIVO — o "cliente ativo" da tela.
  private async contasAtivas(): Promise<{ contaId: string; titularId: string; titular: string }[]> {
    const rows = await this.prisma.db.conta.findMany({
      // Mesmo recorte da grade de clientes (ContaService.carteira): titular não apagado.
      where: { titular: { deletedAt: null }, contratosCredito: { some: { status: 'ATIVO', deletedAt: null } } },
      select: { id: true, titularId: true, titular: { select: { nome: true } } },
    });
    return rows.map((c) => ({ contaId: c.id, titularId: c.titularId, titular: c.titular.nome }));
  }

  // Mês a mês entre dois meses (YYYY-MM, inclusivos). Meses sem nada não vêm.
  async mensal(deMes: string, ateMes: string): Promise<VisaoMensal[]> {
    const hoje = dataHojeBrasil();
    const de = `${deMes}-01`;
    const [y, m] = ateMes.split('-').map(Number);
    const ate = somarDiasISO(`${m === 12 ? y + 1 : y}-${String(m === 12 ? 1 : m + 1).padStart(2, '0')}-01`, -1);
    const [faturas, recebimentos] = await Promise.all([this.carregarFaturas(de, ate), this.carregarRecebimentos(de, ate)]);
    return agregarVisaoMensal(faturas, hoje, recebimentos);
  }

  // Limites da carteira no tempo (doc 02 §27.11): o mês da primeira e o da última
  // fatura que conta para o teto — até onde o gráfico e as setas do período podem ir.
  async limites(): Promise<{ primeiroMes: string | null; ultimoMes: string | null }> {
    const r = await this.prisma.db.fatura.aggregate({
      where: { deletedAt: null, status: { in: [...STATUS_CONTAVEIS] } },
      _min: { dataVencimento: true },
      _max: { dataVencimento: true },
    });
    const mes = (d: Date | null) => (d ? dataCalendarioUTC(d).slice(0, 7) : null);
    return { primeiroMes: mes(r._min.dataVencimento), ultimoMes: mes(r._max.dataVencimento) };
  }

  // Clientes atrás de um cartão. Vencidas/a vencer: quem tem fatura naquele estado
  // com vencimento no período. Recebidas: quem PAGOU no período (caixa), de
  // qualquer vencimento — faturas e entradas.
  async clientes(de: string, ate: string, estado: EstadoVisaoQuery): Promise<ClienteVisao[]> {
    const hoje = dataHojeBrasil();
    const porConta = new Map<string, ClienteVisao>();
    const abrir = (c: Conta, data: string): ClienteVisao =>
      porConta.get(c.contaId) ?? { contaId: c.contaId, titularId: c.titularId, titular: c.titular, valor: 0, faturas: 0, maisAntiga: data, bloqueada: c.bloqueada };

    if (estado === 'recebidas') {
      for (const r of await this.carregarRecebimentos(de, ate)) {
        const c = abrir(r, r.dataPagamento);
        c.valor += r.valor;
        c.faturas += 1;
        if (r.dataPagamento < c.maisAntiga) c.maisAntiga = r.dataPagamento;
        if (!c.ultimoPagamento || r.dataPagamento > c.ultimoPagamento) c.ultimoPagamento = r.dataPagamento;
        porConta.set(c.contaId, c);
      }
      return [...porConta.values()].sort((a, b) => a.titular.localeCompare(b.titular, 'pt-BR'));
    }

    const alvo = estado === 'vencidas' ? 'vencida' : 'a_vencer';
    for (const f of await this.carregarFaturas(de, ate)) {
      if (estadoFaturaVisao(f.status, f.vencimento, hoje) !== alvo) continue;
      const c = abrir(f, f.vencimento);
      c.valor += f.valorTotal;
      c.faturas += 1;
      if (f.vencimento < c.maisAntiga) c.maisAntiga = f.vencimento;
      porConta.set(c.contaId, c);
    }
    // Vencidas: maior valor primeiro (quem mais pesa); demais, por nome.
    return [...porConta.values()].sort((a, b) =>
      estado === 'vencidas' ? b.valor - a.valor : a.titular.localeCompare(b.titular, 'pt-BR'),
    );
  }

  // Colunas de DATA (vencimento, pagamento) guardam meia-noite UTC do dia (03:00Z
  // nas gravadas em hora local) — por isso o intervalo vai de 00:00Z de `de` até
  // antes de 00:00Z do dia seguinte a `ate`, e o dia sai de `dataCalendarioUTC`,
  // nunca de aritmética local (Regra 15).
  private janela(de: string, ate: string) {
    return { gte: inicioDiaUTC(de), lt: inicioDiaUTC(somarDiasISO(ate, 1)) };
  }

  // Faturas cujo VENCIMENTO cai em [de, ate] — teto, pagas, vencidas, a vencer.
  private async carregarFaturas(de: string, ate: string): Promise<FaturaCarregada[]> {
    const rows = await this.prisma.db.fatura.findMany({
      where: { deletedAt: null, dataVencimento: this.janela(de, ate) },
      select: SELECT_FATURA,
    });
    return this.mapearFaturas(rows);
  }

  // Caixa (doc 02 §27.13, "como eu recebo"): o que entrou em [de, ate], de
  // qualquer vencimento — cada pagamento registrado da fatura no SEU dia (parcial
  // inclusive), fatura paga sem registro (legado) no dia da baixa, entradas de
  // contrato/acordo lançadas na conta e, da entrada paga no CARTÃO, cada parcela
  // no dia em que o Asaas creditou (líquido) — não no dia da compra.
  private async carregarRecebimentos(de: string, ate: string): Promise<RecebimentoCarregado[]> {
    const janela = this.janela(de, ate);
    const [faturas, lancamentos, creditadas] = await Promise.all([
      this.prisma.db.fatura.findMany({
        where: {
          deletedAt: null,
          OR: [
            { status: { in: ['PAGA', 'PAGA_EM_ATRASO'] }, dataPagamento: janela },
            { pagamentos: { some: { dataPagamento: janela, valor: { gt: 0 } } } },
          ],
        },
        select: SELECT_FATURA_CAIXA,
      }),
      this.prisma.db.lancamentoConta.findMany({
        where: { dataPagamento: janela },
        select: { contaId: true, contratoId: true, tipo: true, valor: true, dataPagamento: true, conta: SELECT_CONTA },
      }),
      this.prisma.db.recebimentoCartao.findMany({
        where: { forma: 'CREDIT_CARD', situacao: 'CREDITADO', creditadoEm: janela },
        select: { valor: true, valorLiquido: true, creditadoEm: true, contrato: { select: { contaId: true, conta: SELECT_CONTA } } },
      }),
    ]);
    // Entrada paga no cartão: o lançamento da conta sai do caixa (as parcelas
    // creditadas entram). Entrada DIVIDIDA (16/12): só a parte do cartão sai — o
    // Pix do restante conta no dia dele (a conta mora em @azit/utils).
    const contratosLancados = [...new Set(lancamentos.map((l) => l.contratoId).filter((id): id is string => !!id))];
    const comCartao = contratosLancados.length
      ? (await this.prisma.db.recebimentoCartao.findMany({
          where: { contratoId: { in: contratosLancados }, forma: 'CREDIT_CARD' },
          select: { contratoId: true },
          distinct: ['contratoId'],
        })).map((r) => r.contratoId)
      : [];
    const parteCartaoPorContrato = new Map<string, number | null>(
      comCartao.length
        ? (await this.prisma.db.contratoCredito.findMany({
            where: { id: { in: comCartao } },
            select: { id: true, entradaCartaoValor: true },
          })).map((c) => [c.id, c.entradaCartaoValor == null ? null : this.cent(c.entradaCartaoValor)])
        : [],
    );

    const mapeadas = await this.mapearFaturas(faturas);
    const doDia = (d: string) => d >= de && d <= ate;
    const recs: RecebimentoCarregado[] = [];
    for (const [i, f] of mapeadas.entries()) {
      const pagamentos = faturas[i].pagamentos.map((p) => ({
        data: dataCalendarioUTC(p.dataPagamento),
        valor: this.cent(p.valor),
        encargos: p.alocacoes.reduce((s, a) => s + this.cent(a.valor), 0),
      }));
      for (const r of recebimentosDaFatura(f, pagamentos)) {
        if (doDia(r.dataPagamento)) recs.push({ ...r, titularId: f.titularId, titular: f.titular, bloqueada: f.bloqueada });
      }
    }
    for (const c of creditadas) {
      recs.push({
        contaId: c.contrato.contaId,
        titularId: c.contrato.conta.titularId,
        titular: c.contrato.conta.titular.nome,
        bloqueada: c.contrato.conta.contratosCredito.some((x) => x.veiculoBloqueadoEm !== null),
        origem: 'entrada_contrato',
        dataPagamento: dataCalendarioUTC(c.creditadoEm!),
        valor: this.cent(c.valorLiquido ?? c.valor),
      });
    }
    for (const l of lancamentos) {
      let valor = this.cent(l.valor);
      if (l.tipo === 'ENTRADA_CONTRATO' && l.contratoId && parteCartaoPorContrato.has(l.contratoId)) {
        valor = parteDaEntradaNoCaixaDoDia(valor, parteCartaoPorContrato.get(l.contratoId) ?? null);
        if (valor <= 0) continue;
      }
      recs.push({
        contaId: l.contaId,
        titularId: l.conta.titularId,
        titular: l.conta.titular.nome,
        bloqueada: l.conta.contratosCredito.some((c) => c.veiculoBloqueadoEm !== null),
        origem: l.tipo === 'ENTRADA_ACORDO' ? 'entrada_acordo' : l.tipo === 'SALDO_RESCISAO' ? 'saldo_rescisao' : 'entrada_contrato',
        dataPagamento: dataCalendarioUTC(l.dataPagamento),
        valor,
      });
    }
    return recs;
  }

  // Foto do início do mês (doc 02 §27.12): o MESMO carregamento da visão, com a
  // marca de item de contrato nascido de novação (a ponte separa a novação).
  async faturasDoPeriodo(de: string, ate: string): Promise<FaturaCarregada[]> {
    const rows = await this.prisma.db.fatura.findMany({
      where: { deletedAt: null, dataVencimento: this.janela(de, ate) },
      select: SELECT_FATURA,
    });
    return this.mapearFaturas(rows, { comNovacao: true });
  }

  // Faturas pelo id, como estão AGORA (as da foto que saíram do mês). Apagadas não vêm.
  async faturasPorIds(ids: string[]): Promise<FaturaCarregada[]> {
    if (!ids.length) return [];
    const rows = await this.prisma.db.fatura.findMany({ where: { id: { in: ids }, deletedAt: null }, select: SELECT_FATURA });
    return this.mapearFaturas(rows, { comNovacao: true });
  }

  private async mapearFaturas(rows: FaturaRow[], opts: { comNovacao?: boolean } = {}): Promise<FaturaCarregada[]> {
    // Tipo de cada contrato envolvido — uma classificação por contrato, não por item.
    const contratos = new Map<string, Parameters<typeof tiposDosContratos>[1][number]>();
    for (const f of rows) for (const it of f.itensFatura) {
      const c = it.parcela?.itemContratado.contrato;
      if (c && !contratos.has(c.id)) contratos.set(c.id, c);
    }
    const tipos: Map<string, TipoContrato> = await tiposDosContratos(this.prisma.db, [...contratos.values()]);
    const idsContratos = [...contratos.keys()];
    const deNovacao = new Set<string>();
    if (opts.comNovacao && idsContratos.length) {
      const nv = await this.prisma.db.novacao.findMany({
        where: { OR: [{ contratoVeiculoId: { in: idsContratos } }, { contratoTermoId: { in: idsContratos } }] },
        select: { contratoVeiculoId: true, contratoTermoId: true },
      });
      for (const n of nv) for (const id of [n.contratoVeiculoId, n.contratoTermoId]) if (id) deNovacao.add(id);
    }

    return rows.map((f) => ({
      id: f.id,
      criadaEm: f.createdAt.toISOString(),
      contaId: f.contaId,
      titularId: f.conta.titularId,
      titular: f.conta.titular.nome,
      bloqueada: f.conta.contratosCredito.some((c) => c.veiculoBloqueadoEm !== null),
      status: f.status,
      vencimento: dataCalendarioUTC(f.dataVencimento),
      dataPagamento: f.dataPagamento ? dataCalendarioUTC(f.dataPagamento) : null,
      valorTotal: this.cent(f.valorTotal),
      valorPago: f.valorPago === null ? null : this.cent(f.valorPago),
      itens: f.itensFatura.map((it) => ({
        tipo: it.tipo,
        descricao: it.descricao,
        valor: this.cent(it.valor),
        origemItem: it.parcela?.itemContratado.origem ?? null,
        tipoContrato: it.parcela ? (tipos.get(it.parcela.itemContratado.contrato.id) ?? null) : null,
        ...(opts.comNovacao && it.parcela && deNovacao.has(it.parcela.itemContratado.contrato.id) ? { deNovacao: true } : {}),
      })),
    }));
  }
}
