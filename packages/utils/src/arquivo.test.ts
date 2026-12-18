import { describe, expect, it } from 'vitest';
import {
  arquivoGrandeDemais,
  LIMITE_ARQUIVO_UPLOAD_BYTES,
  LIMITE_ARQUIVO_UPLOAD_MB,
  LIMITE_CORPO_REQUISICAO_BYTES,
} from './arquivo';

describe('limite de arquivo enviado (18/12)', () => {
  it('50 MB por arquivo', () => {
    expect(LIMITE_ARQUIVO_UPLOAD_MB).toBe(50);
    expect(LIMITE_ARQUIVO_UPLOAD_BYTES).toBe(50 * 1024 * 1024);
  });

  it('o corpo aceito pelo servidor comporta o maior arquivo em base64', () => {
    const base64 = Math.ceil(LIMITE_ARQUIVO_UPLOAD_BYTES / 3) * 4;
    const prefixo = 'data:application/pdf;base64,'.length;
    expect(LIMITE_CORPO_REQUISICAO_BYTES).toBeGreaterThan(base64 + prefixo + 4096);
  });

  it('no limite passa; um byte acima é barrado com a frase para o operador', () => {
    expect(arquivoGrandeDemais('a.pdf', LIMITE_ARQUIVO_UPLOAD_BYTES)).toBeNull();
    expect(arquivoGrandeDemais('extrato.pdf', 62.3 * 1024 * 1024)).toBe('extrato.pdf: grande demais (62,3 MB; limite 50 MB)');
  });
});
