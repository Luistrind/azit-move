import { describe, expect, it } from 'vitest';
import {
  agruparComprasAsaas,
  avaliarEntradaPagaFora,
  cobrancaCartaoEntrada,
  MAX_PARCELAS_CARTAO_ENTRADA,
  PagamentoAsaasDaEntrada,
  situacaoParcelaCartao,
  TARIFA_CARTAO_ASAAS,
} from './entrada-paga-fora';

// Caso real que originou a regra (Wanderson, 10/12/2026): entrada de R$ 1.990
// paga em 26/11 no cartão, 4 × R$ 515,61 = R$ 2.062,44.
const cartao4x = (status: string[] = ['CONFIRMED', 'CONFIRMED', 'CONFIRMED', 'CONFIRMED']): PagamentoAsaasDaEntrada[] =>
  ['2026-11-26', '2026-12-26', '2027-01-26', '2027-02-26'].map((venc, i) => ({
    id: `pay_${i + 1}`,
    installment: 'inst_1',
    installmentNumber: i + 1,
    value: 515.61,
    netValue: 498.1,
    status: status[i],
    billingType: 'CREDIT_CARD',
    dueDate: venc,
    confirmedDate: '2026-11-26',
    estimatedCreditDate: venc,
    creditDate: status[i] === 'RECEIVED' ? venc : null,
    paymentDate: status[i] === 'RECEIVED' ? venc : null,
    description: 'Entrada da placa SYC4C69',
    invoiceUrl: 'https://www.asaas.com/i/x',
  }));

describe('entrada paga fora da cobrança do sistema (doc 02 §4-A.3)', () => {
  it('parcelamento vira UMA compra com as 4 parcelas, total e dia do pagamento', () => {
    const [c, ...resto] = agruparComprasAsaas(cartao4x(), new Set());
    expect(resto).toHaveLength(0);
    expect(c.chave).toBe('inst_1');
    expect(c.parcelamento).toBe(true);
    expect(c.total).toBe(206244);
    expect(c.pagoEm).toBe('2026-11-26');
    expect(c.parcelas.map((p) => [p.numero, p.valor, p.valorLiquido, p.previsaoCredito, p.situacao])).toEqual([
      [1, 51561, 49810, '2026-11-26', 'confirmado'],
      [2, 51561, 49810, '2026-12-26', 'confirmado'],
      [3, 51561, 49810, '2027-01-26', 'confirmado'],
      [4, 51561, 49810, '2027-02-26', 'confirmado'],
    ]);
  });

  it('vale como entrada: tudo confirmado e total ≥ entrada; o excedente é acréscimo do cartão', () => {
    const [c] = agruparComprasAsaas(cartao4x(), new Set());
    expect(avaliarEntradaPagaFora(c, 199000)).toEqual({ valida: true, motivo: null, acrescimo: 7244 });
  });

  it('parcela creditada conta como paga e já nasce creditada', () => {
    const [c] = agruparComprasAsaas(cartao4x(['RECEIVED', 'CONFIRMED', 'CONFIRMED', 'CONFIRMED']), new Set());
    expect(c.parcelas[0]).toMatchObject({ situacao: 'creditado', creditadoEm: '2026-11-26' });
    expect(avaliarEntradaPagaFora(c, 199000).valida).toBe(true);
  });

  it('recusa: total abaixo da entrada (a entrada só vale inteira)', () => {
    const [c] = agruparComprasAsaas(cartao4x(), new Set());
    expect(avaliarEntradaPagaFora(c, 250000)).toMatchObject({ valida: false, acrescimo: 0 });
  });

  it('recusa: parcela ainda em aberto ou estornada', () => {
    const [aberta] = agruparComprasAsaas(cartao4x(['CONFIRMED', 'PENDING', 'CONFIRMED', 'CONFIRMED']), new Set());
    expect(avaliarEntradaPagaFora(aberta, 199000).valida).toBe(false);
    const [estornada] = agruparComprasAsaas(cartao4x(['CONFIRMED', 'CHARGEBACK_REQUESTED', 'CONFIRMED', 'CONFIRMED']), new Set());
    expect(avaliarEntradaPagaFora(estornada, 199000).motivo).toMatch(/estornada/);
  });

  it('fica fora: compra já ligada a algo no sistema, cobrança apagada e compra sem nada pago', () => {
    expect(agruparComprasAsaas(cartao4x(), new Set(['pay_3']))).toHaveLength(0);
    expect(agruparComprasAsaas(cartao4x(), new Set(['inst_1']))).toHaveLength(0);
    const aberta: PagamentoAsaasDaEntrada = { id: 'pay_x', value: 100, status: 'PENDING', dueDate: '2026-12-20' };
    const apagada: PagamentoAsaasDaEntrada = { id: 'pay_y', value: 100, status: 'RECEIVED', dueDate: '2026-12-20', deleted: true };
    expect(agruparComprasAsaas([aberta, apagada], new Set())).toHaveLength(0);
  });

  it('cobrança avulsa (Pix) é uma compra de 1 parcela, já creditada', () => {
    const [c] = agruparComprasAsaas([{ id: 'pay_pix', value: 1990, status: 'RECEIVED', billingType: 'PIX', dueDate: '2026-11-20', paymentDate: '2026-11-20' }], new Set());
    expect(c).toMatchObject({ chave: 'pay_pix', parcelamento: false, total: 199000, pagoEm: '2026-11-20' });
    expect(c.parcelas[0].situacao).toBe('creditado');
  });

  it('situação de parcela pelo status do Asaas', () => {
    expect(situacaoParcelaCartao('CONFIRMED')).toBe('confirmado');
    expect(situacaoParcelaCartao('RECEIVED')).toBe('creditado');
    expect(situacaoParcelaCartao('REFUNDED')).toBe('estornado');
    expect(situacaoParcelaCartao('CHARGEBACK_DISPUTE')).toBe('estornado');
  });
});

describe('cobrancaCartaoEntrada (doc 02 §4-A.3, 14/12)', () => {
  it('caso Wanderson: R$ 1.990 em 4× fica a centavos do que o painel do Asaas cobrou (R$ 2.062,44)', () => {
    const c = cobrancaCartaoEntrada(199000, 4);
    expect(c.total).toBe(206248); // arredonda para cima: a Azit nunca recebe menos que a entrada
    expect(Math.abs(c.total - 206244)).toBeLessThanOrEqual(5);
    expect(c.acrescimo).toBe(7248);
    expect(c.valorParcela * 3 + c.ultimaParcela).toBe(c.total);
  });

  it('o líquido depois da tarifa cobre a entrada em todas as faixas', () => {
    for (let n = 1; n <= MAX_PARCELAS_CARTAO_ENTRADA; n++) {
      const c = cobrancaCartaoEntrada(199000, n);
      const faixa = TARIFA_CARTAO_ASAAS.find((t) => n <= t.ate)!;
      const liquido = c.total - (c.total * faixa.percentual) / 100 - faixa.fixaCentavos;
      expect(liquido).toBeGreaterThanOrEqual(199000);
      expect(liquido - 199000).toBeLessThan(1);
    }
  });

  it('recusa parcelas fora de 1 a 12', () => {
    expect(() => cobrancaCartaoEntrada(199000, 0)).toThrow();
    expect(() => cobrancaCartaoEntrada(199000, 13)).toThrow();
  });
});

describe('entrada dividida entre cartão e Pix (doc 02 §4-A.3, 16/12)', () => {
  it('divide: acréscimo só na parte do cartão, o resto no Pix', async () => {
    const { entradaDividida, cobrancaCartaoEntrada } = await import('./entrada-paga-fora');
    const d = entradaDividida(199000, 100000, 4);
    expect(d.valorCartao).toBe(100000);
    expect(d.valorPix).toBe(99000);
    expect(d.cartao).toEqual(cobrancaCartaoEntrada(100000, 4));
    expect(d.cartao.total - d.valorCartao).toBe(d.cartao.acrescimo);
  });
  it('recusa parte zerada, tudo no cartão e partes abaixo de R$ 5', async () => {
    const { motivoEntradaDividida, entradaDividida } = await import('./entrada-paga-fora');
    expect(motivoEntradaDividida(199000, 0)).toMatch(/Informe/);
    expect(motivoEntradaDividida(199000, 199000)).toMatch(/menor que a entrada/);
    expect(motivoEntradaDividida(199000, 499)).toMatch(/cartão precisa ser de pelo menos/);
    expect(motivoEntradaDividida(199000, 198600)).toMatch(/Pix precisa ser de pelo menos/);
    expect(motivoEntradaDividida(199000, 150000)).toBeNull();
    expect(() => entradaDividida(199000, 0, 1)).toThrow();
  });
  it('o pagamento que ativa cobre só o restante depois do cartão aprovado', async () => {
    const { entradaDevidaNoPagamento } = await import('./entrada-paga-fora');
    expect(entradaDevidaNoPagamento(199000, null)).toBe(199000);
    expect(entradaDevidaNoPagamento(199000, 100000)).toBe(99000);
  });
  it('no caixa do dia entra só a parte que não foi cartão', async () => {
    const { parteDaEntradaNoCaixaDoDia } = await import('./entrada-paga-fora');
    expect(parteDaEntradaNoCaixaDoDia(199000, null)).toBe(0);
    expect(parteDaEntradaNoCaixaDoDia(199000, 100000)).toBe(99000);
  });
});
