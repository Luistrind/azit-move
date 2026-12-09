import { Prisma } from '@prisma/client';
import { bancoFrouxo } from './azit.fixture-spec';
import { NovacaoDecomposicaoService } from './novacao-decomposicao.service';

// Troca de veículo na novação com depreciação do devolvido (doc 02 §7.7b,
// decisão Luís 09/12): entra = FIPE do mês 100%; sai = FIPE do mês × % pelo
// tempo com o carro (entrega → simulação). Antes: valor de cadastro cheio dos dois.

const dia = (iso: string) => new Date(`${iso}T12:00:00.000Z`);
beforeAll(() => { jest.useFakeTimers({ now: new Date('2026-12-09T15:00:00.000Z'), doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] }); });
afterAll(() => { jest.useRealTimers(); });

const sai = { id: 'a-sai', descricao: 'HYUNDAI HB20S 2024', valorVenda: new Prisma.Decimal('80000.00'), marca: 'HYUNDAI', modelo: 'HB20S 1.0 COMFORT', fipeModelo: 'HB20S Comfort 1.0 Flex 12V Mec.', anoModelo: 2024, anoFabricacao: 2023 };
const entra = { id: 'a-entra', descricao: 'FIAT ARGO 2025', status: 'DISPONIVEL', marca: 'FIAT', modelo: 'ARGO DRIVE 1.0', fipeModelo: null, anoModelo: 2025, anoFabricacao: 2025 };

function montar(opts: { contratos: Array<{ entradaPagaEm: Date | null; dataAssinatura: Date }>; fipe?: Record<string, { ok: boolean; valor?: number; motivo?: string }> }) {
  const findManyContratos = jest.fn().mockResolvedValue(opts.contratos);
  const { db } = bancoFrouxo({
    contratoCredito: { findFirst: jest.fn().mockResolvedValue({ catalogoVersaoRef: null, ativo: sai }), findMany: findManyContratos },
    ativo: { findFirst: jest.fn().mockResolvedValue(entra) },
  });
  const fipeValores = opts.fipe ?? { 'HB20S Comfort 1.0 Flex 12V Mec.': { ok: true, valor: 7_500_000 }, 'ARGO DRIVE 1.0': { ok: true, valor: 8_200_000 } };
  const consultar = jest.fn(async (v: { modelo: string }) => {
    const f = fipeValores[v.modelo];
    return f?.ok
      ? { ok: true, fipe: { valor: f.valor, codigoFipe: '000-0', modeloFipe: v.modelo, anoModelo: 2024, combustivel: 'Flex', referencia: 'dezembro de 2026', alternativas: [] } }
      : { ok: false, motivo: f?.motivo ?? 'sem modelo' };
  });
  const catalogo = {
    novacao: jest.fn().mockResolvedValue({ ativo: true, taxaMensal: 0.017, taxaInicialPct: 0.02, taxaInicialMinima: 399000, entradaMinimaPct: 0.01, prazoMaximoMeses: 60, comissaoRecorrenteMensal: 0 }),
    maxParcelasReembolso: jest.fn().mockReturnValue(208),
    protecaoEssencialSemanalExata: jest.fn().mockResolvedValue(5000),
    protecaoPorPeriodoExata: jest.fn().mockReturnValue(5000),
  };
  const service = new NovacaoDecomposicaoService({ db } as never, catalogo as never, {} as never, { consultar } as never);
  jest.spyOn(service, 'decomporConta').mockResolvedValue({
    titularId: 't', titularNome: 'Cliente', dataBase: '2026-12-09', frequenciaHerdada: 'semanal',
    contratos: [{ id: 'c1', temAtivo: true, status: 'ATIVO' }],
    parteVeiculo: { vencido: 0, futuro: 3_000_000, deAcordos: 0, total: 3_000_000 },
    demaisProdutos: { total: 0, porProduto: {} }, totalGeral: 3_000_000, memoria: { componentes: [], acordos: [], ignorados: [] },
  } as never);
  return { service, consultar, findManyContratos };
}

const simular = (s: NovacaoDecomposicaoService) => s.simular('conta-1', { prazoMeses: 48, trocaAtivoId: 'a-entra', dataPrimeiraParcela: '2026-12-21' });

describe('NOVAÇÃO — troca de veículo com depreciação do devolvido (§7.7b, 09/12)', () => {
  it('carro com o cliente há 8 meses: sai por 80% da FIPE do mês; entra pela FIPE cheia', async () => {
    const { service } = montar({ contratos: [{ entradaPagaEm: dia('2026-04-09'), dataAssinatura: dia('2026-04-01') }] });
    const r = await simular(service);
    expect(r.troca).toMatchObject({
      saiValor: 6_000_000, entraValor: 8_200_000, ajuste: 2_200_000,
      saiFipe: { valor: 7_500_000, referencia: 'dezembro de 2026' },
      depreciacao: { entrega: '2026-04-09', simulacao: '2026-12-09', mesesCompletos: 8, percentual: 0.8, faixa: 'mais de 6 até 12 meses' },
    });
    expect(r.saldoBase).toBe(3_000_000 + 2_200_000);
  });

  it('cadeia de novações sem troca: conta da entrega do 1º contrato com aquele carro (piso 60%)', async () => {
    const { service, findManyContratos } = montar({
      contratos: [
        { entradaPagaEm: null, dataAssinatura: dia('2026-10-13') }, // contrato novado (atual)
        { entradaPagaEm: dia('2025-03-10'), dataAssinatura: dia('2025-03-01') }, // original
      ],
    });
    const r = await simular(service);
    expect(r.troca?.depreciacao).toMatchObject({ entrega: '2025-03-10', percentual: 0.6, faixa: 'mais de 18 meses' });
    expect(r.troca?.saiValor).toBe(4_500_000);
    expect(findManyContratos.mock.calls[0][0].where).toMatchObject({ contaId: 'conta-1', ativoId: 'a-sai', OR: [{ status: { not: 'ENCERRADO' } }, { motivoEncerramento: 'NOVACAO' }] });
  });

  it('usa o modelo FIPE já casado no cadastro (fipeModelo) e, sem ele, o modelo do cadastro', async () => {
    const { service, consultar } = montar({ contratos: [{ entradaPagaEm: dia('2026-09-01'), dataAssinatura: dia('2026-09-01') }] });
    await simular(service);
    expect(consultar).toHaveBeenCalledWith({ marca: 'HYUNDAI', modelo: 'HB20S Comfort 1.0 Flex 12V Mec.', anoModelo: 2024 });
    expect(consultar).toHaveBeenCalledWith({ marca: 'FIAT', modelo: 'ARGO DRIVE 1.0', anoModelo: 2025 });
  });

  it('sem FIPE do mês, a simulação para com o motivo (nada de valor de cadastro)', async () => {
    const { service } = montar({
      contratos: [{ entradaPagaEm: dia('2026-09-01'), dataAssinatura: dia('2026-09-01') }],
      fipe: { 'HB20S Comfort 1.0 Flex 12V Mec.': { ok: false, motivo: 'consulta à FIPE falhou: timeout' }, 'ARGO DRIVE 1.0': { ok: true, valor: 8_200_000 } },
    });
    await expect(simular(service)).rejects.toMatchObject({ response: { erro: 'fipe_indisponivel' } });
  });
});
