import { describe, expect, it } from 'vitest';
import { ativoNaCampanha, ehSemanaInicial, rotuloPlanoParcelas, planoSemanasIniciais, valorGlobalContrato } from './campanha';
import { gerarCronograma } from './cronograma';

describe('campanha com semanas iniciais (doc 02 §4-A.3, 10/12)', () => {
  it('48 meses com 8 semanas: parcela normal em 46 meses, 209 no total (201 normais)', () => {
    expect(planoSemanasIniciais({ prazoMeses: 48, semanasIniciais: 8 })).toEqual({
      mesesRestantes: 46,
      numeroParcelasTotal: 209,
      numeroParcelasNormais: 201,
    });
  });

  it('modo legado usa o fator de prazo da versão', () => {
    expect(planoSemanasIniciais({ prazoMeses: 12, semanasIniciais: 8, fatorPrazoSemanal: 4.345 }).numeroParcelasTotal).toBe(52);
  });

  it('recusa semanas fora do múltiplo de 4 e prazo que não comporta as semanas', () => {
    expect(() => planoSemanasIniciais({ prazoMeses: 48, semanasIniciais: 6 })).toThrow();
    expect(() => planoSemanasIniciais({ prazoMeses: 2, semanasIniciais: 8 })).toThrow();
  });

  it('valor global = entrada + N × fixo + normais (exemplo do Mobi de R$ 70 mil)', () => {
    expect(valorGlobalContrato({ valorEntrada: 199000, numeroParcelas: 209, valorParcela: 83591, semanasIniciais: 8, valorSemanaInicial: 48990 })).toBe(17392711);
    // sem campanha: a conta de sempre
    expect(valorGlobalContrato({ valorEntrada: 399000, numeroParcelas: 209, valorParcela: 80498 })).toBe(399000 + 209 * 80498);
  });

  it('cronograma: N primeiras no valor fixo, demais normais, soma fecha no saldo', () => {
    const saldo = 8 * 48990 + 201 * 83591;
    const c = gerarCronograma({ numeroParcelas: 209, valorParcela: 83591, valorTotal: saldo, dataPrimeiraParcela: '2026-12-14', periodicidade: 'semanal', inicial: { quantidade: 8, valor: 48990 } });
    expect(c).toHaveLength(209);
    expect(c.slice(0, 8).every((p) => p.valorNominal === 48990)).toBe(true);
    expect(c[8].valorNominal).toBe(83591);
    expect(c[8].display).toBe('9/209');
    expect(c.reduce((s, p) => s + p.valorNominal, 0)).toBe(saldo);
    expect(ehSemanaInicial(8, 8)).toBe(true);
    expect(ehSemanaInicial(9, 8)).toBe(false);
    expect(ehSemanaInicial(1, null)).toBe(false);
  });

  it('cronograma recusa semanas iniciais que ocupam o contrato inteiro', () => {
    expect(() => gerarCronograma({ numeroParcelas: 8, valorParcela: 1, valorTotal: 8, dataPrimeiraParcela: '2026-12-14', periodicidade: 'semanal', inicial: { quantidade: 8, valor: 1 } })).toThrow();
  });

  it('ativo entra pelo modelo, sem caixa nem acento', () => {
    expect(ativoNaCampanha('Mobi', { descricao: 'Fiat MOBI LIKE 1.0 2024' })).toBe(true);
    expect(ativoNaCampanha('mobi', { marca: 'Fiat', modelo: 'Mobi Like' })).toBe(true);
    expect(ativoNaCampanha('Mobi', { descricao: 'Fiat Argo Drive 1.0' })).toBe(false);
    expect(ativoNaCampanha('  ', { descricao: 'Fiat Mobi' })).toBe(false);
    expect(ativoNaCampanha(null, { descricao: 'Fiat Mobi' })).toBe(false);
  });

  it('rótulo do plano mostra as duas fases', () => {
    expect(rotuloPlanoParcelas({ numeroParcelas: 209, valorParcela: 83591, semanasIniciais: 8, valorSemanaInicial: 48990 }).replace(/\s/g, ' ')).toBe('8× R$ 489,90 + 201× R$ 835,91');
    expect(rotuloPlanoParcelas({ numeroParcelas: 209, valorParcela: 80498 }).replace(/\s/g, ' ')).toBe('209× R$ 804,98');
  });
});
