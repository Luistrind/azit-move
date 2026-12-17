// Confirmação do veículo antes da formalização — fluxo único (doc 02 §31.7,
// decisão Luís 2026-12-16). A análise aprova a pessoa sobre uma BASE (carro do
// estoque ou modelo de referência da lista de espera); depois, TODA proposta
// confirma o carro antes de gerar contrato. Mesmo carro e mesmo preço confirma
// direto; carro ou preço diferente vai para a Central (`confirmacao_veiculo`).
// Situação é calculada (Regra 7); regras e textos vivem aqui uma vez (Regra 16).

export type SituacaoVeiculoProposta = 'aguardando_confirmacao' | 'aguardando_aprovacao' | 'confirmado';

export const ROTULO_SITUACAO_VEICULO: Record<SituacaoVeiculoProposta, string> = {
  aguardando_confirmacao: 'Aguardando confirmação do veículo',
  aguardando_aprovacao: 'Veículo aguardando aprovação',
  confirmado: 'Veículo confirmado',
};

/** Tipo de operação no motor de aprovação (catálogo de alçadas). */
export const TIPO_OPERACAO_CONFIRMACAO_VEICULO = 'confirmacao_veiculo';

/** Motivo obrigatório quando o carro muda (§31.7 item 3). */
export const MOTIVOS_TROCA_VEICULO = [
  { chave: 'cliente_pediu', rotulo: 'Cliente pediu outro carro' },
  { chave: 'carro_indisponivel', rotulo: 'Carro vendido ou indisponível' },
  { chave: 'problema_carro', rotulo: 'Problema no carro' },
  { chave: 'carro_chegou', rotulo: 'Carro chegou (lista de espera)' },
  { chave: 'outro', rotulo: 'Outro' },
] as const;

export type MotivoTrocaVeiculo = (typeof MOTIVOS_TROCA_VEICULO)[number]['chave'];

export function rotuloMotivoTrocaVeiculo(chave: string, texto?: string | null): string {
  const m = MOTIVOS_TROCA_VEICULO.find((x) => x.chave === chave);
  const base = m?.rotulo ?? chave;
  return texto?.trim() ? `${base}: ${texto.trim()}` : base;
}

/**
 * Situação do veículo de uma proposta aprovada.
 * - aguardando_aprovacao: há pedido na Central (vale também para troca depois de confirmado)
 * - confirmado: carro confirmado (direto ou aprovado)
 * - aguardando_confirmacao: aprovada, ainda sem carro confirmado
 */
export function situacaoVeiculoProposta(p: { veiculoConferidoEm: Date | string | null; pedidoPendente: boolean }): SituacaoVeiculoProposta {
  if (p.pedidoPendente) return 'aguardando_aprovacao';
  if (p.veiculoConferidoEm) return 'confirmado';
  return 'aguardando_confirmacao';
}

/**
 * Confirmação direta (sem Central): o carro escolhido é o carro da proposta
 * (a base, ou o já confirmado) e o preço de venda não mudou desde o valor com
 * que a condição foi calculada. Valores em centavos.
 */
export function confirmacaoVeiculoDireta(p: {
  ativoEscolhidoId: string;
  ativoDaPropostaId: string | null;
  valorVendaAtual: number | null;
  valorAvistaAprovado: number | null;
}): boolean {
  if (!p.ativoDaPropostaId || p.ativoEscolhidoId !== p.ativoDaPropostaId) return false;
  if (p.valorVendaAtual == null || p.valorAvistaAprovado == null) return false;
  return p.valorVendaAtual === p.valorAvistaAprovado;
}
