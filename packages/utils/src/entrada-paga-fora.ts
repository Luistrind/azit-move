import { cobrancaAsaasEstornada } from './conferencia-asaas';
import { cobrancaAsaasPaga } from './migracao-legado';

// ============================================================
// Entrada paga FORA da cobrança do sistema (doc 02 §4-A.3, decisão Luís
// 10/12/2026 — caso Wanderson, contrato 2026120004). Uma conta só (Regra 16):
// o backend agrupa as cobranças do Asaas em COMPRAS e decide se a compra vale
// como entrada; a tela só exibe.
//
// Compra = parcelamento do Asaas (campo `installment`) ou cobrança avulsa. Vale
// como entrada quando TODAS as parcelas estão pagas (no cartão, CONFIRMED já é
// pago — o crédito cai mês a mês) e o total cobre a entrada cobrada. O que passa
// da entrada é acréscimo do cartão: só registrado, nunca crédito do cliente.
// ============================================================

export interface PagamentoAsaasDaEntrada {
  id: string;
  installment?: string | null;
  installmentNumber?: number | null;
  value: number; // reais, como a API devolve
  netValue?: number | null;
  status: string;
  billingType?: string | null;
  dueDate: string; // YYYY-MM-DD
  paymentDate?: string | null;
  clientPaymentDate?: string | null;
  confirmedDate?: string | null;
  creditDate?: string | null;
  estimatedCreditDate?: string | null;
  description?: string | null;
  invoiceUrl?: string | null;
  deleted?: boolean | null;
}

export type SituacaoParcelaCartao = 'confirmado' | 'creditado' | 'estornado';

export interface ParcelaDaCompra {
  pagamentoId: string;
  numero: number;
  valor: number; // centavos cobrados do cliente
  valorLiquido: number | null; // centavos que a Azit recebe (taxa do Asaas descontada)
  vencimento: string;
  previsaoCredito: string | null; // YYYY-MM-DD
  creditadoEm: string | null;
  situacao: SituacaoParcelaCartao;
  statusAsaas: string;
}

export interface CompraAsaas {
  chave: string; // id do parcelamento, ou da cobrança avulsa
  parcelamento: boolean;
  forma: string | null; // CREDIT_CARD | PIX | BOLETO …
  descricao: string | null;
  linkFatura: string | null;
  pagoEm: string | null; // YYYY-MM-DD — o dia em que o cliente pagou (a 1ª confirmação)
  total: number; // centavos
  parcelas: ParcelaDaCompra[];
}

export interface AvaliacaoEntradaPagaFora {
  valida: boolean;
  motivo: string | null; // por que não vale (null quando vale)
  acrescimo: number; // centavos acima da entrada (acréscimo do cartão)
}

const RECEBIDO_EM_CONTA: ReadonlySet<string> = new Set(['RECEIVED', 'RECEIVED_IN_CASH', 'DUNNING_RECEIVED']);
const centavos = (reais: number | null | undefined) => (typeof reais === 'number' ? Math.round(reais * 100) : null);
const dia = (v: string | null | undefined) => (v ? v.slice(0, 10) : null);

// Situação de uma parcela a partir do status do Asaas: estornada (estorno ou
// chargeback), creditada (dinheiro na conta) ou confirmada (paga, crédito por vir).
export function situacaoParcelaCartao(status: string): SituacaoParcelaCartao {
  if (cobrancaAsaasEstornada(status)) return 'estornado';
  if (RECEBIDO_EM_CONTA.has(status)) return 'creditado';
  return 'confirmado';
}

function parcela(p: PagamentoAsaasDaEntrada): ParcelaDaCompra {
  const situacao = situacaoParcelaCartao(p.status);
  return {
    pagamentoId: p.id,
    numero: p.installmentNumber ?? 1,
    valor: centavos(p.value) ?? 0,
    valorLiquido: centavos(p.netValue),
    vencimento: dia(p.dueDate) ?? '',
    previsaoCredito: dia(p.creditDate) ?? dia(p.estimatedCreditDate),
    creditadoEm: situacao === 'creditado' ? dia(p.creditDate) ?? dia(p.paymentDate) : null,
    situacao,
    statusAsaas: p.status,
  };
}

// Agrupa as cobranças em compras. Fica fora: cobrança apagada, compra em que
// alguma cobrança já está ligada a algo no sistema (`jaUsados`) e compra sem
// nenhuma parcela paga. Mais recente primeiro.
export function agruparComprasAsaas(pagamentos: PagamentoAsaasDaEntrada[], jaUsados: ReadonlySet<string>): CompraAsaas[] {
  const grupos = new Map<string, PagamentoAsaasDaEntrada[]>();
  for (const p of pagamentos) {
    if (p.deleted) continue;
    const chave = p.installment || p.id;
    grupos.set(chave, [...(grupos.get(chave) ?? []), p]);
  }
  const compras: CompraAsaas[] = [];
  for (const [chave, itens] of grupos) {
    if (itens.some((p) => jaUsados.has(p.id)) || jaUsados.has(chave)) continue;
    if (!itens.some((p) => cobrancaAsaasPaga(p.status))) continue;
    const ordenados = [...itens].sort((a, b) => (a.installmentNumber ?? 1) - (b.installmentNumber ?? 1) || a.dueDate.localeCompare(b.dueDate));
    const datas = ordenados
      .map((p) => dia(p.confirmedDate) ?? dia(p.clientPaymentDate) ?? dia(p.paymentDate))
      .filter((d): d is string => !!d)
      .sort();
    compras.push({
      chave,
      parcelamento: !!ordenados[0].installment,
      forma: ordenados[0].billingType ?? null,
      descricao: ordenados[0].description ?? null,
      linkFatura: ordenados[0].invoiceUrl ?? null,
      pagoEm: datas[0] ?? null,
      total: ordenados.reduce((s, p) => s + (centavos(p.value) ?? 0), 0),
      parcelas: ordenados.map(parcela),
    });
  }
  return compras.sort((a, b) => (b.pagoEm ?? '').localeCompare(a.pagoEm ?? ''));
}

// A compra vale como entrada? Todas as parcelas pagas (nenhuma em aberto ou
// estornada) e total ≥ entrada cobrada (doc 02 §4-A.3: entrada só vale inteira).
export function avaliarEntradaPagaFora(
  compra: CompraAsaas,
  entradaCobrada: number,
  statusPorPagamento: Readonly<Record<string, string>> = {},
): AvaliacaoEntradaPagaFora {
  const acrescimo = Math.max(0, compra.total - entradaCobrada);
  const status = (p: ParcelaDaCompra) => statusPorPagamento[p.pagamentoId] ?? p.statusAsaas;
  if (compra.parcelas.some((p) => situacaoParcelaCartao(status(p)) === 'estornado')) {
    return { valida: false, motivo: 'Há parcela estornada ou em chargeback nesta compra.', acrescimo };
  }
  if (compra.parcelas.some((p) => !cobrancaAsaasPaga(status(p)))) {
    return { valida: false, motivo: 'Nem todas as parcelas desta compra estão pagas no Asaas.', acrescimo };
  }
  if (compra.total < entradaCobrada) {
    return { valida: false, motivo: 'O valor pago é menor que a entrada do contrato (a entrada só vale inteira).', acrescimo: 0 };
  }
  return { valida: true, motivo: null, acrescimo };
}

// ============================================================
// Entrada cobrada NO CARTÃO pelo sistema (doc 02 §4-A.3, decisão Luís 14/12/2026).
// O cliente paga o acréscimo do cartão: o total é calculado para a Azit receber a
// entrada cheia, líquida da tarifa do Asaas. A API do Asaas não repassa esse custo
// sozinha — a conta mora aqui (Regra 16).
// ============================================================

export const MAX_PARCELAS_CARTAO_ENTRADA = 12;

// PADRÃO PROVISÓRIO (Regra 12): tarifas públicas do Asaas para cartão de crédito,
// a confirmar com o contrato da conta. Substituível — só esta tabela muda.
// O caso Wanderson (R$ 1.990 em 4×, cobrado R$ 2.062,44 pelo painel) confere com 2–6×.
export const TARIFA_CARTAO_ASAAS: ReadonlyArray<{ ate: number; percentual: number; fixaCentavos: number }> = [
  { ate: 1, percentual: 2.99, fixaCentavos: 49 },
  { ate: 6, percentual: 3.49, fixaCentavos: 49 },
  { ate: 12, percentual: 3.99, fixaCentavos: 49 },
];

export interface CobrancaCartaoEntrada {
  parcelas: number;
  total: number; // centavos cobrados do cliente (o que vai em totalValue)
  valorParcela: number; // centavos de cada parcela (a última absorve o arredondamento)
  ultimaParcela: number;
  acrescimo: number; // total − entrada
}

export function cobrancaCartaoEntrada(entradaCentavos: number, parcelas: number): CobrancaCartaoEntrada {
  if (!Number.isInteger(parcelas) || parcelas < 1 || parcelas > MAX_PARCELAS_CARTAO_ENTRADA) {
    throw new Error(`Parcelas do cartão fora de 1 a ${MAX_PARCELAS_CARTAO_ENTRADA}: ${parcelas}`);
  }
  const faixa = TARIFA_CARTAO_ASAAS.find((t) => parcelas <= t.ate)!;
  const total = Math.ceil((entradaCentavos + faixa.fixaCentavos) / (1 - faixa.percentual / 100));
  const valorParcela = Math.floor(total / parcelas);
  return { parcelas, total, valorParcela, ultimaParcela: total - valorParcela * (parcelas - 1), acrescimo: total - entradaCentavos };
}

// ============================================================
// Entrada DIVIDIDA entre cartão e Pix (doc 02 §4-A.3, decisão Luís 16/12/2026).
// O operador informa quanto vai no cartão; o restante vai no Pix. Um link por
// vez: primeiro o cartão (com o acréscimo só sobre a parte dele); aprovado o
// cartão, o Pix do restante é gerado; o Pix pago é o dia zero.
// ============================================================

// PADRÃO PROVISÓRIO (Regra 12): menor valor de cada parte — o Asaas não emite
// cobrança abaixo de R$ 5,00. Substituível.
export const MINIMO_PARTE_ENTRADA_CENTAVOS = 500;

export interface EntradaDivididaCalculada {
  valorCartao: number; // centavos de face no cartão (sem o acréscimo)
  valorPix: number; // centavos do restante no Pix
  cartao: CobrancaCartaoEntrada; // cobrança do cartão (com o acréscimo)
}

// Motivo de a divisão não valer (null = vale).
export function motivoEntradaDividida(entradaCentavos: number, valorCartao: number): string | null {
  if (!Number.isInteger(valorCartao) || valorCartao <= 0) return 'Informe quanto vai no cartão.';
  if (valorCartao >= entradaCentavos) return 'A parte do cartão precisa ser menor que a entrada — para tudo no cartão, escolha "Cartão de crédito".';
  if (valorCartao < MINIMO_PARTE_ENTRADA_CENTAVOS) return 'A parte do cartão precisa ser de pelo menos R$ 5,00.';
  if (entradaCentavos - valorCartao < MINIMO_PARTE_ENTRADA_CENTAVOS) return 'O restante no Pix precisa ser de pelo menos R$ 5,00.';
  return null;
}

export function entradaDividida(entradaCentavos: number, valorCartao: number, parcelas: number): EntradaDivididaCalculada {
  const motivo = motivoEntradaDividida(entradaCentavos, valorCartao);
  if (motivo) throw new Error(motivo);
  return { valorCartao, valorPix: entradaCentavos - valorCartao, cartao: cobrancaCartaoEntrada(valorCartao, parcelas) };
}

// Quanto o pagamento que ativa o contrato precisa cobrir: a entrada inteira ou,
// com a parte do cartão já aprovada, só o restante (o Pix).
export function entradaDevidaNoPagamento(entradaCentavos: number, parteCartaoAprovada: number | null): number {
  return Math.max(0, entradaCentavos - (parteCartaoAprovada ?? 0));
}

// Recebido "como cai" (doc 02 §27.13): do lançamento da entrada de um contrato
// com cartão, só entra no caixa do dia o que não foi cartão — o cartão entra
// quando cada parcela é creditada. Sem divisão, o cartão cobriu tudo (zero).
export function parteDaEntradaNoCaixaDoDia(valorLancamento: number, parteCartao: number | null): number {
  return parteCartao === null ? 0 : Math.max(0, valorLancamento - parteCartao);
}
