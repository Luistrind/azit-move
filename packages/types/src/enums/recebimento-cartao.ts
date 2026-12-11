// Situação de cada parcela da entrada paga no cartão fora do sistema (doc 02
// §4-A.3, decisão Luís 10/12/2026) — chaves lower_snake como a API envia.
// A dívida do cliente já está quitada; aqui se acompanha o CAIXA da Azit.
export const SITUACAO_RECEBIMENTO_CARTAO_LABEL: Record<string, string> = {
  confirmado: 'A creditar',
  creditado: 'Creditada',
  estornado: 'Estornada',
};
