import { diaDeColunaMista, isoParaBR } from '@azit/utils';
import { MOTIVO_ENCERRAMENTO_LABEL, StatusContratoCredito } from '@azit/types';

// Relatório de contratos da carteira (pedido Luís 10/12/2026): uma linha por
// contrato de Compra Parcelada de VEÍCULO — a mesma classificação da Carteira
// (`classificarContrato`, Regra 16), então Reembolso Parcelado, crédito avulso
// e Termo de novação ficam fora. Colunas escolhidas pelo Luís a partir da
// planilha que ele mantinha à mão (número, alienação, mês de aquisição, PopHub
// e lucro bruto ficaram de fora por decisão dele).
//
// Saída em CSV no padrão do Excel em português: separador ";", vírgula
// decimal, BOM no início (o controller põe) e datas DD/MM/AAAA no fuso do
// negócio (Regra 15).

export interface ContratoDoRelatorio {
  numero: string;
  status: keyof typeof StatusContratoCredito;
  motivoEncerramento: string | null;
  dataAssinatura: Date;
  valorTotal: { toFixed(casas: number): string } | null;
  titular: string;
  ativo: {
    descricao: string;
    marca: string | null;
    modelo: string | null;
    anoModelo: number | null;
    placa: string | null;
    valorVenda: { toFixed(casas: number): string } | null; // FIPE (doc 02 §26.11)
    valorAquisicao: { toFixed(casas: number): string } | null;
  };
}

export const CABECALHO_RELATORIO_CONTRATOS = [
  'Contrato',
  'Modelo',
  'Ano modelo',
  'Placa',
  'FIPE',
  'Valor aquisição',
  'Cliente',
  'Data',
  'Situação',
  'Valor contrato',
] as const;

// Valor monetário para o Excel: "66621,00" (sem milhar, vírgula decimal).
// Decimal do Prisma direto para texto — nada passa por float (Regra 10).
function valor(v: { toFixed(casas: number): string } | null): string {
  return v ? v.toFixed(2).replace('.', ',') : '';
}

// Campo de texto: ";" quebraria a coluna, aspas e quebras de linha também.
function texto(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return '';
  const s = String(v).replace(/\r?\n/g, ' ').trim();
  return /[;"]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function modeloDoAtivo(a: ContratoDoRelatorio['ativo']): string {
  const composto = [a.marca, a.modelo].filter((p) => p && p.trim()).join(' ').trim();
  return composto || a.descricao;
}

export function situacaoDoContrato(c: Pick<ContratoDoRelatorio, 'status' | 'motivoEncerramento'>): string {
  const fase = StatusContratoCredito[c.status] ?? c.status;
  if (c.status !== 'ENCERRADO' || !c.motivoEncerramento) return fase;
  const motivo = MOTIVO_ENCERRAMENTO_LABEL[c.motivoEncerramento.toLowerCase()] ?? c.motivoEncerramento;
  return `${fase} · ${motivo}`;
}

export function linhaDoRelatorio(c: ContratoDoRelatorio): string {
  return [
    texto(c.numero),
    texto(modeloDoAtivo(c.ativo)),
    texto(c.ativo.anoModelo),
    texto(c.ativo.placa),
    valor(c.ativo.valorVenda),
    valor(c.ativo.valorAquisicao),
    texto(c.titular),
    isoParaBR(diaDeColunaMista(c.dataAssinatura)),
    texto(situacaoDoContrato(c)),
    valor(c.valorTotal),
  ].join(';');
}

export function csvRelatorioContratos(contratos: ContratoDoRelatorio[]): string {
  return [CABECALHO_RELATORIO_CONTRATOS.join(';'), ...contratos.map(linhaDoRelatorio)].join('\r\n');
}
