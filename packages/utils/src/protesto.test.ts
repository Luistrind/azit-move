import { describe, expect, it } from 'vitest';
import { DIAS_PROTESTO_DISPONIVEL, avaliarProtesto, itensDoProtesto, semanasDeAtraso } from './protesto';

const aberta = (vencimento: string) => ({ vencimento, aberta: true, paga: false });
const paga = (vencimento: string) => ({ vencimento, aberta: false, paga: true });

describe('avaliarProtesto (doc 02 §35.2)', () => {
  it('31 dias de atraso na mais antiga, sem pagar as mais recentes → entra', () => {
    const r = avaliarProtesto([paga('2026-10-19'), aberta('2026-10-26'), aberta('2026-11-02'), aberta('2026-11-09')], '2026-11-26');
    expect(r).toEqual({ disponivel: true, diasAtraso: 31, maisAntiga: '2026-10-26', pagouMaisRecente: false, ultimaPaga: '2026-10-19', semPagarDesde: '2026-10-26', diasSemPagar: 31 });
    expect(DIAS_PROTESTO_DISPONIVEL).toBe(31);
  });

  it('30 dias ainda não entra', () => {
    expect(avaliarProtesto([aberta('2026-10-27')], '2026-11-26').disponivel).toBe(false);
  });

  it('modelo antigo: deixou a antiga para trás mas pagou uma mais recente → fora', () => {
    const r = avaliarProtesto([aberta('2026-09-01'), paga('2026-11-17'), aberta('2026-11-24')], '2026-12-01');
    expect(r.diasAtraso).toBe(91);
    expect(r.pagouMaisRecente).toBe(true);
    expect(r.semPagarDesde).toBe('2026-11-24');
    expect(r.diasSemPagar).toBe(7);
    expect(r.disponivel).toBe(false);
  });

  it('caso Max (07/12): buraco antigo, pagou as seguintes e parou há meses → volta à regra', () => {
    const r = avaliarProtesto(
      [aberta('2026-02-25'), paga('2026-03-04'), paga('2026-04-15'), aberta('2026-05-27'), aberta('2026-06-03'), aberta('2026-12-02')],
      '2026-12-07',
    );
    expect(r.maisAntiga).toBe('2026-02-25');
    expect(r.diasAtraso).toBe(285);
    expect(r.pagouMaisRecente).toBe(true);
    expect(r.ultimaPaga).toBe('2026-04-15');
    expect(r.semPagarDesde).toBe('2026-05-27');
    expect(r.diasSemPagar).toBe(194);
    expect(r.disponivel).toBe(true);
  });

  it('pagou as recentes, mas a 1ª depois da última paga só tem 30 dias → ainda fora', () => {
    const r = avaliarProtesto([aberta('2026-08-01'), paga('2026-10-30'), aberta('2026-11-06')], '2026-12-06');
    expect(r.diasSemPagar).toBe(30);
    expect(r.disponivel).toBe(false);
  });

  it('nunca pagou nada → conta da mais antiga', () => {
    const r = avaliarProtesto([aberta('2026-10-01'), aberta('2026-10-08')], '2026-11-01');
    expect(r.ultimaPaga).toBeNull();
    expect(r.semPagarDesde).toBe('2026-10-01');
    expect(r.diasSemPagar).toBe(31);
    expect(r.disponivel).toBe(true);
  });

  it('parcela que vence hoje não conta como vencida; sem vencida → nada', () => {
    expect(avaliarProtesto([aberta('2026-12-01')], '2026-12-01')).toEqual({ disponivel: false, diasAtraso: 0, maisAntiga: null, pagouMaisRecente: false, ultimaPaga: null, semPagarDesde: null, diasSemPagar: 0 });
  });
});

describe('itensDoProtesto (doc 02 §35.3)', () => {
  const itens = [
    { id: 'p3', vencimento: '2026-11-23', valor: 99700 },
    { id: 'p1', vencimento: '2026-11-09', valor: 99700 },
    { id: 'p2', vencimento: '2026-11-16', valor: 99700 },
    { id: 'rp', vencimento: '2026-11-30', valor: 15000 },
    { id: 'p4', vencimento: '2026-12-07', valor: 99700 },
  ];

  it('tudo o que venceu até a data da notificação (inclusive), em ordem; vencimento = último incluído', () => {
    const r = itensDoProtesto(itens, '2026-11-30');
    expect(r.itens.map((i) => i.id)).toEqual(['p1', 'p2', 'p3', 'rp']);
    expect(r.valor).toBe(99700 * 3 + 15000);
    expect(r.vencimento).toBe('2026-11-30');
  });

  it('o que já está noutro protesto não entra de novo', () => {
    const r = itensDoProtesto(itens, '2026-11-30', new Set(['p1', 'p2']));
    expect(r.itens.map((i) => i.id)).toEqual(['p3', 'rp']);
    expect(r.valor).toBe(99700 + 15000);
  });

  it('nada até o corte → valor 0 e sem vencimento', () => {
    expect(itensDoProtesto(itens, '2026-11-01')).toEqual({ itens: [], valor: 0, vencimento: null });
  });
});

describe('semanasDeAtraso (doc 02 §35.1)', () => {
  it('semanas completas desde a mais antiga em aberto', () => {
    expect(semanasDeAtraso('2026-02-25', '2026-12-07')).toBe(40); // Max: 285 dias
    expect(semanasDeAtraso('2026-10-26', '2026-11-30')).toBe(5); // Elizabete: 35 dias
    expect(semanasDeAtraso('2026-11-25', '2026-11-30')).toBe(0);
  });
  it('sem parcela vencida → 0', () => {
    expect(semanasDeAtraso(null, '2026-12-07')).toBe(0);
    expect(semanasDeAtraso('2026-12-07', '2026-12-07')).toBe(0);
  });
});
