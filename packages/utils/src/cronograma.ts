// Geração do cronograma de parcelas (Doc 5 §11.3, Doc 7 item 3.3). Função PURA —
// sem banco. Compartilhada entre o backend (originação) e o seed.
//
// Regra de valor (decisão de domínio): parcelas 1..n-1 = valorParcela; a ÚLTIMA
// absorve o arredondamento para que a soma == valorTotal (fecha o razão ao centavo).
// Tudo em CENTAVOS inteiros. Reajuste IPCA é fluxo separado (não entra aqui).
import { DIA_MS } from './datas';

export type PeriodicidadeCronograma = 'semanal' | 'quinzenal' | 'mensal';

export interface ParametrosCronograma {
  numeroParcelas: number;
  valorParcela: number; // centavos — valor de cada parcela 1..n-1
  valorTotal: number; // centavos — soma alvo (ex: saldo devedor pós-entrada)
  dataPrimeiraParcela: Date | string;
  periodicidade: PeriodicidadeCronograma;
  // Campanha com semanas iniciais (doc 02 §4-A.3, 10/12): as `quantidade`
  // primeiras parcelas valem `valor` (valor fixo promocional); as demais,
  // valorParcela. A soma continua fechando em valorTotal (resíduo na última).
  inicial?: { quantidade: number; valor: number };
}

export interface ParcelaCronograma {
  numero: number;
  totalParcelas: number;
  display: string; // "14/157"
  valorNominal: number; // centavos
  dataVencimento: Date;
}

// Aritmética em UTC puro — determinística independente do fuso do servidor
// (casa com a convenção UTC-meia-noite das datas do sistema).
// Exportada (Regra 16, 20/10): é o ÚNICO passo de período do sistema — o
// cronograma nativo e a migração do legado (`avancarPeriodoISO`) andam por ela.
export function avancarVencimento(
  base: Date,
  indiceZero: number,
  periodicidade: PeriodicidadeCronograma,
): Date {
  if (periodicidade === 'semanal') {
    return new Date(base.getTime() + indiceZero * 7 * DIA_MS);
  }
  if (periodicidade === 'quinzenal') {
    return new Date(base.getTime() + indiceZero * 14 * DIA_MS);
  }
  // mensal: soma meses no calendário UTC, com clamp do dia ao fim do mês
  // (ex: 31/jan + 1 mês -> 28/fev).
  const ano = base.getUTCFullYear();
  const mes = base.getUTCMonth() + indiceZero;
  const dia = base.getUTCDate();
  const ultimoDiaDoMes = new Date(Date.UTC(ano, mes + 1, 0)).getUTCDate();
  return new Date(Date.UTC(ano, mes, Math.min(dia, ultimoDiaDoMes)));
}

export function gerarCronograma(p: ParametrosCronograma): ParcelaCronograma[] {
  const n = p.numeroParcelas;
  if (!Number.isInteger(n) || n < 1) {
    throw new Error('numeroParcelas deve ser inteiro >= 1');
  }
  const q = p.inicial?.quantidade ?? 0;
  if (!Number.isInteger(q) || q < 0 || q >= n) {
    throw new Error('inicial.quantidade deve ser inteiro entre 0 e numeroParcelas - 1');
  }
  const valorDe = (i: number) => (i <= q ? p.inicial!.valor : p.valorParcela);
  const base = new Date(p.dataPrimeiraParcela);
  let somaAnteriores = 0;
  for (let i = 1; i < n; i++) somaAnteriores += valorDe(i);
  const ultima = p.valorTotal - somaAnteriores;

  const parcelas: ParcelaCronograma[] = [];
  for (let i = 1; i <= n; i++) {
    parcelas.push({
      numero: i,
      totalParcelas: n,
      display: `${i}/${n}`,
      valorNominal: i < n ? valorDe(i) : ultima,
      dataVencimento: avancarVencimento(base, i - 1, p.periodicidade),
    });
  }
  return parcelas;
}
