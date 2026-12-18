import { describe, expect, it } from 'vitest';
import {
  arquivoGrandeDemais,
  LIMITE_ARQUIVO_UPLOAD_BYTES,
  LIMITE_ARQUIVO_UPLOAD_MB,
  LIMITE_CORPO_REQUISICAO_BYTES,
} from './arquivo';

describe('limite de arquivo enviado (18/12)', () => {
  it('100 MB por arquivo', () => {
    expect(LIMITE_ARQUIVO_UPLOAD_MB).toBe(100);
    expect(LIMITE_ARQUIVO_UPLOAD_BYTES).toBe(100 * 1024 * 1024);
  });

  it('o corpo aceito pelo servidor comporta o maior arquivo em base64', () => {
    const base64 = Math.ceil(LIMITE_ARQUIVO_UPLOAD_BYTES / 3) * 4;
    const prefixo = 'data:application/pdf;base64,'.length;
    expect(LIMITE_CORPO_REQUISICAO_BYTES).toBeGreaterThan(base64 + prefixo + 4096);
  });

  it('no limite passa; um byte acima é barrado com a frase para o operador', () => {
    expect(arquivoGrandeDemais('a.pdf', LIMITE_ARQUIVO_UPLOAD_BYTES)).toBeNull();
    expect(arquivoGrandeDemais('extrato.pdf', 162.3 * 1024 * 1024)).toBe('extrato.pdf: grande demais (162,3 MB; limite 100 MB)');
  });
});
