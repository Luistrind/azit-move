import { Prisma } from '@prisma/client';
import { ContratoService } from './contrato.service';

// Campanha com semanas iniciais (doc 02 §4-A.3, Luís 10/12 — Mobi): no dia zero
// as N primeiras parcelas nascem no valor fixo e, na fatura, são UMA linha de
// valor promocional (sem separar carro × proteção); da N+1 em diante a parcela
// normal volta a mostrar a proteção como item próprio. Sem banco.

const dec = (v: number) => new Prisma.Decimal(v);

function montar(contrato: Record<string, unknown>, lembrete: { ativo: boolean; desligadoEm: Date | null } | null = null) {
  const itens: { tipo: string; descricao: string; valor: string; parcelaId?: string }[] = [];
  let parcelasGravadas: { numero: number; valorNominal: string }[] = [];
  let seq = 0;
  const tx = {
    parcela: {
      createMany: jest.fn().mockImplementation(async ({ data }) => { parcelasGravadas = data; }),
      findMany: jest.fn().mockImplementation(async () => parcelasGravadas.map((p) => ({ id: `p${p.numero}`, numero: p.numero }))),
      update: jest.fn().mockResolvedValue({}),
    },
    recebivel: { createMany: jest.fn().mockResolvedValue({}) },
    fatura: {
      aggregate: jest.fn().mockResolvedValue({ _max: { numero: 0 } }),
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockImplementation(async () => ({ id: `f${++seq}`, valorTotal: dec(0) })),
      update: jest.fn().mockResolvedValue({}),
    },
    itemFatura: { create: jest.fn().mockImplementation(async ({ data }) => { itens.push(data); }) },
    itemContratado: { findMany: jest.fn().mockResolvedValue([]) },
    contratoCredito: { update: jest.fn().mockResolvedValue({}) },
    conta: { findFirst: jest.fn().mockResolvedValue({ titularId: 't1' }) },
    lembreteTitular: { findUnique: jest.fn().mockResolvedValue(lembrete), create: jest.fn().mockResolvedValue({}), update: jest.fn() },
  };
  const prisma = {
    db: {
      contratoCredito: { findFirst: jest.fn().mockResolvedValue(contrato), update: jest.fn().mockResolvedValue({}) },
      parcela: { count: jest.fn().mockResolvedValue(0) },
      origemCapital: { findFirst: jest.fn().mockResolvedValue(null) },
      fatura: { findFirst: jest.fn().mockResolvedValue(null) },
      $transaction: jest.fn().mockImplementation((fn: (t: typeof tx) => Promise<void>) => fn(tx)),
    },
  };
  return { service: new ContratoService(prisma as never), itens, parcelas: () => parcelasGravadas, tx };
}

describe('Cronograma com semanas iniciais da campanha (doc 02 §4-A.3)', () => {
  // 12 parcelas: 8 × R$ 489,90 + 4 × R$ 835,91; proteção semanal de R$ 50.
  const contrato = {
    id: 'c1', contaId: 'conta-1', ativoId: null, numeroParcelas: 12, periodicidade: 'SEMANAL',
    valorTotal: dec(1990 + 8 * 489.9 + 4 * 835.91), valorEntrada: dec(1990), valorParcelaInicial: dec(835.91),
    semanasIniciais: 8, valorSemanaInicial: dec(489.9),
    dataPrimeiraParcela: new Date(Date.now() + 7 * 86_400_000), entradaParcelada: false,
    catalogoVersaoRef: JSON.stringify({ protS: 5000 }), snapshotJson: null,
    itensContratados: [{ id: 'item-1', descricao: 'Compra Parcelada Fiat Mobi', credor: 'AZIT' }],
  };

  it('as 8 primeiras nascem no valor fixo e as demais no valor normal; soma fecha no saldo', async () => {
    const { service, parcelas } = montar(contrato);
    await service.ativarComCronograma('c1');
    const ps = parcelas();
    expect(ps).toHaveLength(12);
    expect(ps.slice(0, 8).every((p) => p.valorNominal === '489.90')).toBe(true);
    expect(ps.slice(8).every((p) => p.valorNominal === '835.91')).toBe(true);
  });

  it('fatura: semana promocional é uma linha só; parcela normal separa carro e proteção', async () => {
    const { service, itens } = montar(contrato);
    await service.ativarComCronograma('c1');
    const daP1 = itens.filter((i) => i.parcelaId === 'p1');
    expect(daP1).toEqual([expect.objectContaining({ tipo: 'PRINCIPAL', valor: '489.90', descricao: expect.stringContaining('1/12 · valor promocional') })]);
    const daP9 = itens.filter((i) => i.parcelaId === 'p9');
    expect(daP9.map((i) => [i.tipo, i.valor])).toEqual([['PRINCIPAL', '785.91'], ['SERVICO', '50.00']]);
  });
});

describe('Lembrete de parcela nasce ligado no dia zero (doc 02 §28.3, 17/12)', () => {
  const contrato = {
    id: 'c2', contaId: 'conta-1', ativoId: null, numeroParcelas: 4, periodicidade: 'SEMANAL',
    valorTotal: dec(1000 + 4 * 500), valorEntrada: dec(1000), valorParcelaInicial: dec(500),
    semanasIniciais: null, valorSemanaInicial: null,
    dataPrimeiraParcela: new Date(Date.now() + 7 * 86_400_000), entradaParcelada: false,
    catalogoVersaoRef: null, snapshotJson: null,
    itensContratados: [{ id: 'item-1', descricao: 'Compra Parcelada', credor: 'AZIT' }],
  };

  it('sem registro: liga pelo sistema (sem operador)', async () => {
    const { service, tx } = montar(contrato);
    await service.ativarComCronograma('c2');
    expect(tx.lembreteTitular.create).toHaveBeenCalledWith({ data: { titularId: 't1', ativo: true, ligadoEm: expect.any(Date) } });
  });

  it('registro desligado só por causa do aviso do Asaas: liga', async () => {
    const { service, tx } = montar(contrato, { ativo: false, desligadoEm: null });
    await service.ativarComCronograma('c2');
    expect(tx.lembreteTitular.update).toHaveBeenCalledWith({ where: { titularId: 't1' }, data: { ativo: true, ligadoEm: expect.any(Date) } });
  });

  it('desligado à mão pelo operador: continua desligado', async () => {
    const { service, tx } = montar(contrato, { ativo: false, desligadoEm: new Date('2026-12-01T12:00:00Z') });
    await service.ativarComCronograma('c2');
    expect(tx.lembreteTitular.create).not.toHaveBeenCalled();
    expect(tx.lembreteTitular.update).not.toHaveBeenCalled();
  });
});
