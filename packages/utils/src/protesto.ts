import { diasCalendarioEntre } from './datas';

// Protesto na CENPROT (doc 02 §35, decisões Luís 01/12/2026). Funções PURAS —
// datas 'YYYY-MM-DD' no fuso do negócio (Regra 15), valores em centavos.

/** Dias de atraso da parcela mais antiga a partir dos quais o contrato pode ser protestado (§35.2; casa com a cláusula 8.4). */
export const DIAS_PROTESTO_DISPONIVEL = 31;

export interface ParcelaParaProtesto {
  vencimento: string; // 'YYYY-MM-DD'
  aberta: boolean; // não paga e não coberta por acordo (status null, sem acordo)
  paga: boolean; // PAGA, PAGA_EM_ATRASO ou PAGA_ANTECIPADA
}

export interface AvaliacaoProtesto {
  disponivel: boolean;
  diasAtraso: number; // da parcela aberta mais antiga (0 = nada vencido)
  maisAntiga: string | null; // vencimento da parcela aberta mais antiga
  pagouMaisRecente: boolean; // pagou alguma parcela que venceu DEPOIS da mais antiga
  ultimaPaga: string | null; // vencimento da parcela paga mais recente
  semPagarDesde: string | null; // vencimento da 1ª parcela em aberto depois da última paga
  diasSemPagar: number; // dias desde semPagarDesde (0 = nada vencido depois da última paga)
}

/**
 * Entra na lista "Para protestar" (§35.2, ajuste Luís 07/12) quem está sem pagar
 * há DIAS_PROTESTO_DISPONIVEL dias ou mais, contando da PRIMEIRA parcela em
 * aberto depois da última paga. Quem paga a semana mais recente e deixa a antiga
 * para trás (modelo antigo de fatura) está pagando — o atraso depois da última
 * paga é curto, não entra. Se o pagamento das recentes também parou há 31 dias
 * ou mais (caso Max), volta à regra.
 */
export function avaliarProtesto(parcelas: ParcelaParaProtesto[], hoje: string): AvaliacaoProtesto {
  const vencidas = parcelas.filter((p) => p.aberta && p.vencimento < hoje).map((p) => p.vencimento).sort();
  const maisAntiga = vencidas[0] ?? null;
  const pagas = parcelas.filter((p) => p.paga).map((p) => p.vencimento).sort();
  const ultimaPaga = pagas[pagas.length - 1] ?? null;
  if (!maisAntiga) return { disponivel: false, diasAtraso: 0, maisAntiga: null, pagouMaisRecente: false, ultimaPaga, semPagarDesde: null, diasSemPagar: 0 };
  const diasAtraso = diasCalendarioEntre(maisAntiga, hoje);
  const pagouMaisRecente = ultimaPaga !== null && ultimaPaga > maisAntiga;
  const semPagarDesde = vencidas.find((v) => ultimaPaga === null || v > ultimaPaga) ?? null;
  const diasSemPagar = semPagarDesde ? diasCalendarioEntre(semPagarDesde, hoje) : 0;
  return {
    disponivel: diasSemPagar >= DIAS_PROTESTO_DISPONIVEL,
    diasAtraso,
    maisAntiga,
    pagouMaisRecente,
    ultimaPaga,
    semPagarDesde,
    diasSemPagar,
  };
}

export interface ItemProtestavel {
  id: string;
  vencimento: string; // 'YYYY-MM-DD'
  valor: number; // centavos em aberto (valor de face)
}

/**
 * O que entra no protesto (§35.3): tudo o que venceu ATÉ a data da notificação
 * (inclusive) e continua em aberto, menos o que já está num protesto anterior.
 * Campos da CENPROT: valor = soma em valor de face; vencimento = o da última
 * parcela incluída (a emissão é a data do contrato, fora daqui).
 */
export function itensDoProtesto<T extends ItemProtestavel>(
  itens: T[],
  dataCorte: string,
  jaProtestados: ReadonlySet<string> = new Set(),
): { itens: T[]; valor: number; vencimento: string | null } {
  const dentro = itens
    .filter((i) => i.vencimento <= dataCorte && i.valor > 0 && !jaProtestados.has(i.id))
    .sort((a, b) => (a.vencimento === b.vencimento ? 0 : a.vencimento < b.vencimento ? -1 : 1));
  return {
    itens: dentro,
    valor: dentro.reduce((s, i) => s + i.valor, 0),
    vencimento: dentro.length ? dentro[dentro.length - 1].vencimento : null,
  };
}

/**
 * Semanas de atraso citadas na notificação extrajudicial (§35.1): semanas
 * completas desde o vencimento da parcela mais antiga em aberto até o dia.
 */
export function semanasDeAtraso(maisAntiga: string | null, hoje: string): number {
  if (!maisAntiga || maisAntiga >= hoje) return 0;
  return Math.floor(diasCalendarioEntre(maisAntiga, hoje) / 7);
}
