// Limite de arquivo enviado pelo sistema (análise, atendimento, anexos).
// Uma fonte só (regra 16): a tela barra antes de sair do navegador e o servidor
// dimensiona o corpo da requisição a partir do mesmo número.
// Histórico: 22/09 20 MB (caso do 413 sem mensagem); 18/12 100 MB a pedido do
// Luís — extratos e PDFs escaneados da análise passavam de 20 MB.

const MB = 1024 * 1024;

/** Tamanho máximo de UM arquivo, em MB (o que a tela mostra ao operador). */
export const LIMITE_ARQUIVO_UPLOAD_MB = 100;

/** Tamanho máximo de UM arquivo, em bytes. */
export const LIMITE_ARQUIVO_UPLOAD_BYTES = LIMITE_ARQUIVO_UPLOAD_MB * MB;

/**
 * Corpo máximo aceito pelo servidor: o arquivo vai em base64 dentro do JSON
 * (cresce 4/3) mais folga para o prefixo data URL e os demais campos.
 */
export const LIMITE_CORPO_REQUISICAO_BYTES = Math.ceil((LIMITE_ARQUIVO_UPLOAD_BYTES * 4) / 3) + 5 * MB;

/** null se o arquivo cabe; senão a frase para o operador ("x.pdf: grande demais (162,3 MB; limite 100 MB)"). */
export function arquivoGrandeDemais(nome: string, tamanhoBytes: number): string | null {
  if (tamanhoBytes <= LIMITE_ARQUIVO_UPLOAD_BYTES) return null;
  const mb = (tamanhoBytes / MB).toFixed(1).replace('.', ',');
  return `${nome}: grande demais (${mb} MB; limite ${LIMITE_ARQUIVO_UPLOAD_MB} MB)`;
}
