import { z } from 'zod';

// Criação de ContratoCredito + cronograma (Doc 2 §8.1, Doc 7 itens 3.1–3.4).
// Valores monetários em CENTAVOS inteiros. O item de financiamento âncora é
// derivado destes termos; itens recorrentes (proteção/taxa) são opcionais e NÃO
// geram parcela (cobrados em fatura — Bloco 4).
const itemRecorrenteSchema = z.object({
  descricao: z.string().trim().min(1),
  credor: z.enum(['azit', 'investidor', 'terceiro']).default('azit'),
  credorId: z.string().min(1).optional(),
  valor: z.coerce.number().int().min(0),
  periodicidade: z.enum(['semanal', 'quinzenal', 'mensal']).optional(),
  dataFim: z.coerce.date().optional(),
});

export const criarContratoSchema = z.object({
  contaId: z.string().min(1, 'contaId é obrigatório'),
  // Opcional desde 12/09 (doc 02 §19): Reembolso Parcelado é obrigação da conta
  // sem ativo — capital da estrutura do produto.
  ativoId: z.string().min(1).optional(),
  numero: z.string().trim().min(1).optional(), // gerado se ausente
  dataAssinatura: z.coerce.date(),
  dataPrimeiraParcela: z.coerce.date(),
  valorTotal: z.coerce.number().int().min(0),
  valorEntrada: z.coerce.number().int().min(0).default(0),
  entradaParcelada: z.boolean().optional(), // entrada dividida em intermediárias (60/40)
  numeroParcelas: z.coerce.number().int().min(1),
  valorParcelaInicial: z.coerce.number().int().min(0),
  // Campanha com semanas iniciais (doc 02 §4-A.3, 10/12): parcelas 1..N no
  // valor fixo; valorParcelaInicial vale da N+1 em diante.
  ofertaFixaId: z.string().min(1).optional(),
  semanasIniciais: z.coerce.number().int().min(1).optional(),
  valorSemanaInicial: z.coerce.number().int().min(0).optional(),
  periodicidade: z.enum(['semanal', 'quinzenal', 'mensal']).default('semanal'),
  // Opcional: default 'assinatura' aplicado no service (mantém os chamadores existentes intactos).
  modalidade: z.enum(['assinatura', 'compra_parcelada', 'compra_vista']).optional(),
  indiceReajuste: z.string().trim().min(1).optional(),
  descricaoFinanciamento: z.string().trim().min(1).default('Parcelamento do veículo'),
  credor: z.enum(['azit', 'investidor', 'terceiro']).default('azit'),
  credorId: z.string().min(1).optional(),
  taxaMultaAtraso: z.coerce.number().min(0).optional(),
  taxaJurosAtraso: z.coerce.number().min(0).optional(),
  taxaDescontoQuitacao: z.coerce.number().min(0).max(1).optional(),
  itensRecorrentes: z.array(itemRecorrenteSchema).optional(),
});

export type CriarContratoDto = z.infer<typeof criarContratoSchema>;
