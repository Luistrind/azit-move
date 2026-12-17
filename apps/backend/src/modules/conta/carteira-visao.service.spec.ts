import { Prisma } from '@prisma/client';
import { CarteiraVisaoService } from './carteira-visao.service';

// Recebido "como eu recebo" (doc 02 §27.13, decisão Luís 14/12/2026).
const conta = (nome: string) => ({ titularId: `t-${nome}`, titular: { nome }, contratosCredito: [] });
const dia = (d: string) => new Date(`${d}T00:00:00.000Z`);
const D = (v: string) => new Prisma.Decimal(v);

function montar() {
  const faturaParcial = {
    id: 'f-ale', createdAt: dia('2026-11-20'), contaId: 'c-ale', status: 'FECHADA',
    dataVencimento: dia('2026-12-06'), dataPagamento: null, valorTotal: D('818.85'), valorPago: D('631.00'),
    conta: conta('Alessandro'),
    itensFatura: [{ tipo: 'PRINCIPAL', descricao: 'Parcela', valor: D('818.85'), parcela: null }],
    pagamentos: [
      { dataPagamento: dia('2026-12-12'), valor: D('350.00'), alocacoes: [] },
      { dataPagamento: dia('2026-12-14'), valor: D('281.00'), alocacoes: [{ valor: D('9.35') }] },
    ],
  };
  const faturaLegado = {
    id: 'f-leg', createdAt: dia('2026-11-01'), contaId: 'c-leg', status: 'PAGA',
    dataVencimento: dia('2026-12-05'), dataPagamento: dia('2026-12-05'), valorTotal: D('997.00'), valorPago: D('997.00'),
    conta: conta('Legado'),
    itensFatura: [{ tipo: 'PRINCIPAL', descricao: 'Parcela', valor: D('997.00'), parcela: null }],
    pagamentos: [],
  };
  const db = {
    fatura: { findMany: jest.fn().mockResolvedValue([faturaParcial, faturaLegado]) },
    lancamentoConta: {
      findMany: jest.fn().mockResolvedValue([
        // entrada do Wanderson paga no cartão: sai do caixa
        { contaId: 'c-wan', contratoId: 'ct-wan', tipo: 'ENTRADA_CONTRATO', valor: D('1990.00'), dataPagamento: dia('2026-12-01'), conta: conta('Wanderson') },
        // entrada por Pix: continua no dia do pagamento
        { contaId: 'c-joa', contratoId: 'ct-joa', tipo: 'ENTRADA_CONTRATO', valor: D('1990.00'), dataPagamento: dia('2026-12-02'), conta: conta('Joao') },
        // entrada DIVIDIDA (16/12): R$ 1.000 no cartão + R$ 990 no Pix — só o Pix no dia
        { contaId: 'c-div', contratoId: 'ct-div', tipo: 'ENTRADA_CONTRATO', valor: D('1990.00'), dataPagamento: dia('2026-12-03'), conta: conta('Dividida') },
      ]),
    },
    recebimentoCartao: {
      findMany: jest.fn(async ({ where }: { where: { situacao?: string } }) =>
        where.situacao === 'CREDITADO'
          ? [{ valor: D('515.61'), valorLiquido: D('497.50'), creditadoEm: dia('2026-12-28'), contrato: { contaId: 'c-wan', conta: conta('Wanderson') } }]
          : [{ contratoId: 'ct-wan' }, { contratoId: 'ct-div' }],
      ),
    },
    contratoCredito: {
      findMany: jest.fn().mockResolvedValue([
        { id: 'ct-wan', entradaCartaoValor: null },
        { id: 'ct-div', entradaCartaoValor: D('1000.00') },
      ]),
    },
    aprovacao: { findMany: jest.fn().mockResolvedValue([]) },
  };
  return { service: new CarteiraVisaoService({ db } as never), db };
}

describe('CarteiraVisaoService — recebido como o dinheiro cai (doc 02 §27.13)', () => {
  it('parcial no seu dia, legado na baixa, cartão no crédito (líquido) e Pix no pagamento', async () => {
    const { service } = montar();
    const r = await service.clientes('2026-12-01', '2026-12-31', 'recebidas');
    const por = Object.fromEntries(r.map((c) => [c.titular, [c.valor, c.faturas]]));
    expect(por).toEqual({
      Alessandro: [63100, 2], // R$ 350,00 + R$ 281,00, fatura ainda em aberto
      Joao: [199000, 1], // entrada por Pix
      Dividida: [99000, 1], // só o Pix do restante; o cartão entra quando creditar
      Legado: [99700, 1],
      Wanderson: [49750, 1], // só a parcela creditada; os R$ 1.990,00 da compra saem
    });
  });

  it('a consulta traz fatura paga no período OU com pagamento registrado no período', async () => {
    const { service, db } = montar();
    await service.clientes('2026-12-01', '2026-12-31', 'recebidas');
    const where = db.fatura.findMany.mock.calls[0][0].where;
    expect(where.OR).toHaveLength(2);
    expect(where.OR[1]).toHaveProperty('pagamentos');
  });

  it('parcial fora do período não entra', async () => {
    const { service } = montar();
    const r = await service.clientes('2026-12-13', '2026-12-31', 'recebidas');
    expect(r.find((c) => c.titular === 'Alessandro')).toMatchObject({ valor: 28100, faturas: 1 });
  });
});
