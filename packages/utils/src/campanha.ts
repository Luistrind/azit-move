// Campanha com semanas iniciais (doc 02 §4-A.3, decisão Luís 10/12 — Mobi:
// entrada R$ 1.990 + 8 semanas de R$ 489,90, depois a parcela normal).
// Funções PURAS, centavos. A precificação da parcela normal continua no motor
// vigente (precificarSimulacao) — aqui só a repartição do prazo e o total.
import { FATOR_PRAZO_SEMANAL, FATOR_VALOR_SEMANAL } from './calculations';
import { formatCurrency } from './formatters';

export interface PlanoSemanasIniciais {
  /** Prazo (meses) em que a parcela NORMAL é precificada: prazo − N÷4. */
  mesesRestantes: number;
  /** Nº total de parcelas do contrato — o mesmo de um contrato normal do prazo. */
  numeroParcelasTotal: number;
  /** Parcelas normais depois das N semanas (total − N). */
  numeroParcelasNormais: number;
}

/**
 * Reparte o prazo escolhido (que INCLUI as N semanas — regra 3/4 do §4-A.3):
 * as N semanas valem N÷4 meses pelo divisor comercial; o nº de parcelas é o do
 * prazo cheio (48 meses semanal = 209), das quais N são as de valor fixo.
 * `fatorPrazoSemanal` permite o modo legado (colunas da versão de parâmetros).
 */
export function planoSemanasIniciais(p: {
  prazoMeses: number;
  semanasIniciais: number;
  fatorPrazoSemanal?: number;
}): PlanoSemanasIniciais {
  const { prazoMeses, semanasIniciais } = p;
  if (!Number.isInteger(semanasIniciais) || semanasIniciais < FATOR_VALOR_SEMANAL || semanasIniciais % FATOR_VALOR_SEMANAL !== 0) {
    throw new Error(`semanasIniciais deve ser múltiplo de ${FATOR_VALOR_SEMANAL}`);
  }
  const mesesRestantes = prazoMeses - semanasIniciais / FATOR_VALOR_SEMANAL;
  if (!Number.isInteger(prazoMeses) || mesesRestantes < 1) {
    throw new Error('prazo menor que as semanas iniciais da campanha');
  }
  const numeroParcelasTotal = Math.max(1, Math.round(prazoMeses * (p.fatorPrazoSemanal ?? FATOR_PRAZO_SEMANAL)));
  return { mesesRestantes, numeroParcelasTotal, numeroParcelasNormais: numeroParcelasTotal - semanasIniciais };
}

/**
 * Valor global do contrato (regra 5 do §4-A.3): entrada + parcelas, com as N
 * primeiras no valor fixo quando houver campanha de semanas iniciais. Fonte
 * única do total — a formalização chama daqui (Regra 16).
 */
export function valorGlobalContrato(p: {
  valorEntrada: number;
  numeroParcelas: number;
  valorParcela: number;
  semanasIniciais?: number | null;
  valorSemanaInicial?: number | null;
}): number {
  const n0 = p.semanasIniciais && p.valorSemanaInicial != null ? p.semanasIniciais : 0;
  return p.valorEntrada + n0 * (p.valorSemanaInicial ?? 0) + (p.numeroParcelas - n0) * p.valorParcela;
}

/** A parcela `numero` (1-based) é uma das semanas de valor fixo da campanha? */
export function ehSemanaInicial(numero: number, semanasIniciais: number | null | undefined): boolean {
  return !!semanasIniciais && numero >= 1 && numero <= semanasIniciais;
}

const normalizar = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/**
 * O ativo entra na campanha pelo modelo (regra 2 do §4-A.3): o texto da
 * campanha (ex.: "Mobi") aparece na marca/modelo/descrição do carro, sem
 * diferenciar maiúsculas nem acentos.
 */
export function ativoNaCampanha(
  modeloContem: string | null | undefined,
  ativo: { marca?: string | null; modelo?: string | null; descricao?: string | null },
): boolean {
  const alvo = normalizar((modeloContem ?? '').trim());
  if (!alvo) return false;
  return normalizar([ativo.marca, ativo.modelo, ativo.descricao].filter(Boolean).join(' ')).includes(alvo);
}

/**
 * Plano de parcelas em uma linha para as telas: "209× R$ 835,91" ou, com
 * campanha de semanas iniciais, "8× R$ 489,90 + 201× R$ 835,91".
 */
export function rotuloPlanoParcelas(p: {
  numeroParcelas: number;
  valorParcela: number;
  semanasIniciais?: number | null;
  valorSemanaInicial?: number | null;
}): string {
  const fmt = (c: number) => formatCurrency(c);
  if (p.semanasIniciais && p.valorSemanaInicial != null) {
    return `${p.semanasIniciais}× ${fmt(p.valorSemanaInicial)} + ${p.numeroParcelas - p.semanasIniciais}× ${fmt(p.valorParcela)}`;
  }
  return `${p.numeroParcelas}× ${fmt(p.valorParcela)}`;
}
