import { Prisma } from '@prisma/client';
import { EntradaPagaForaService } from './entrada-paga-fora.service';

// Doc 02 §4-A.3 (Luís 10/12/2026): entrada paga fora da cobrança do sistema.
// Caso real: Wanderson, entrada R$ 1.990, pagou 4 × R$ 515,61 no cartão em 26/11.

const parcelasCartao = (status = 'CONFIRMED') =>
  ['2026-11-26', '2026-12-26', '2027-01-26', '2027-02-26'].map((venc, i) => ({
    id: `pay_${i + 1}`,
    customer: 'cus_1',
    installment: 'inst_1',
    installmentNumber: i + 1,
    value: 515.61,
    netValue: 498.1,
    status,
    billingType: 'CREDIT_CARD',
    dueDate: venc,
    confirmedDate: '2026-11-26',
    estimatedCreditDate: venc,
    description: 'Entrada da placa SYC4C69',
  }));

function montar(opts: { cobrancas?: unknown[]; usados?: string[]; entradaCobrancaAsaasId?: string | null; cobrancaSistema?: { status: string } | null; ativacao?: unknown; removeu?: boolean } = {}) {
  const contrato = {
    id: 'ct-1', numero: '2026120004', status: 'AGUARDANDO_ASSINATURA', propostaPacoteId: 'p-1', ativoId: 'a-1',
    assinaturaTitularEm: new Date(), assinaturaAzitEm: new Date(),
    valorEntrada: new Prisma.Decimal('1990'), entradaParcelada: false, entradaPagaEm: null,
    entradaCobrancaAsaasId: opts.entradaCobrancaAsaasId ?? null,
    conta: { titular: { cpfCnpj: '13257795718', nome: 'Wanderson Santos da Silva' } },
  };
  const usados = new Set(opts.usados ?? []);
  const vazio = () => jest.fn().mockResolvedValue([]);
  const recebimentoCartao = {
    create: jest.fn().mockResolvedValue({}),
    deleteMany: jest.fn().mockResolvedValue({}),
    findMany: jest.fn().mockResolvedValue([]),
    findUnique: jest.fn(),
    update: jest.fn().mockResolvedValue({}),
  };
  const db = {
    contratoCredito: { findFirst: jest.fn().mockResolvedValue(contrato), findMany: vazio(), update: jest.fn().mockResolvedValue({}) },
    fatura: { findMany: jest.fn(async ({ where }: { where: { asaasChargeId: { in: string[] } } }) => where.asaasChargeId.in.filter((i) => usados.has(i)).map((asaasChargeId) => ({ asaasChargeId }))) },
    lancamentoConta: { findMany: vazio() },
    acordo: { findMany: vazio() },
    novacao: { findMany: vazio() },
    rescisaoContrato: { findMany: vazio() },
    cobrancaLegada: { findMany: vazio() },
    pagamentoFatura: { findMany: vazio() },
    recebimentoCartao,
    logAuditoria: { create: jest.fn().mockResolvedValue({}) },
  };
  Object.assign(db, { $transaction: jest.fn(async (fn: (tx: unknown) => unknown) => fn(db)) });
  const leitura = {
    ambiente: 'producao',
    listarClientesPorCpfCnpj: jest.fn().mockResolvedValue([{ id: 'cus_1' }]),
    listarCobrancas: jest.fn().mockResolvedValue(opts.cobrancas ?? parcelasCartao()),
    lerCobranca: jest.fn().mockResolvedValue(opts.cobrancaSistema ?? null),
  };
  const asaas = { removerCobranca: jest.fn().mockResolvedValue(opts.removeu ?? true) };
  const formalizacao = {
    validarProntoParaEntrada: jest.fn().mockResolvedValue(undefined),
    ativarPacotePorPagamento: jest.fn().mockResolvedValue(opts.ativacao ?? { contratoId: 'ct-1', numero: '2026120004', status: 'ativo', cronogramaGerado: true, contratosAtivados: 1 }),
  };
  const notificacao = { emitir: jest.fn().mockResolvedValue(undefined) };
  const fila = { add: jest.fn().mockResolvedValue({}) };
  const service = new EntradaPagaForaService({ db } as never, asaas as never, leitura as never, formalizacao as never, notificacao as never, fila as never);
  return { service, db, leitura, asaas, formalizacao, notificacao, recebimentoCartao, fila };
}

describe('EntradaPagaForaService (doc 02 §4-A.3)', () => {
  it('lista a compra do cartão como UMA candidata válida, com o acréscimo do cartão', async () => {
    const { service } = montar();
    const r = await service.candidatas('ct-1');
    expect(r.entradaCobrada).toBe(199000);
    expect(r.compras).toHaveLength(1);
    expect(r.compras[0]).toMatchObject({ chave: 'inst_1', total: 206244, valida: true, acrescimo: 7244, pagoEm: '2026-11-26' });
  });

  it('compra que toca cobrança já ligada a algo no sistema não aparece', async () => {
    const { service } = montar({ usados: ['pay_2'] });
    expect((await service.candidatas('ct-1')).compras).toHaveLength(0);
  });

  it('registra: 4 recebimentos, entrada aponta para a 1ª parcela, auditoria e dia zero com a data do Asaas', async () => {
    const { service, db, formalizacao, recebimentoCartao } = montar();
    const r = await service.registrar('ct-1', 'inst_1', 'u-1');
    expect(recebimentoCartao.create).toHaveBeenCalledTimes(4);
    expect(recebimentoCartao.create.mock.calls[0][0].data).toMatchObject({
      contratoId: 'ct-1', asaasPaymentId: 'pay_1', asaasParcelamentoId: 'inst_1', parcela: 1, totalParcelas: 4,
      valor: '515.61', valorLiquido: '498.10', situacao: 'CONFIRMADO', registradoPor: 'u-1',
    });
    expect(db.contratoCredito.update).toHaveBeenCalledWith({ where: { id: 'ct-1' }, data: expect.objectContaining({ entradaCobrancaAsaasId: 'pay_1', entradaCartaoParcelamentoId: null }) });
    expect(db.logAuditoria.create.mock.calls[0][0].data).toMatchObject({ acao: 'entrada_paga_fora_registrada', depois: { totalPago: 206244, acrescimoCartao: 7244 } });
    expect(formalizacao.ativarPacotePorPagamento).toHaveBeenCalledWith('ct-1', '2026-11-26', { valorRecebido: 206244, pagamentoId: 'pay_1' });
    expect(r).toMatchObject({ status: 'ativo', totalPago: 206244, acrescimo: 7244, parcelas: 4 });
  });

  it('recusa compra que não cobre a entrada (entrada só vale inteira)', async () => {
    const pouco = parcelasCartao().slice(0, 1).map((p) => ({ ...p, installment: null, value: 1000 }));
    const { service, formalizacao } = montar({ cobrancas: pouco });
    await expect(service.registrar('ct-1', 'pay_1', 'u-1')).rejects.toMatchObject({ response: { erro: 'compra_nao_vale' } });
    expect(formalizacao.ativarPacotePorPagamento).not.toHaveBeenCalled();
  });

  it('cobrança da entrada do SISTEMA ainda em aberto sai do Asaas antes de registrar', async () => {
    const { service, asaas } = montar({ entradaCobrancaAsaasId: 'pay_sis', cobrancaSistema: { status: 'PENDING' } });
    await service.registrar('ct-1', 'inst_1', 'u-1');
    expect(asaas.removerCobranca).toHaveBeenCalledWith('pay_sis');
  });

  it('cobrança da entrada do SISTEMA já paga → para tudo (dois pagamentos)', async () => {
    const { service, recebimentoCartao } = montar({ entradaCobrancaAsaasId: 'pay_sis', cobrancaSistema: { status: 'RECEIVED' } });
    await expect(service.registrar('ct-1', 'inst_1', 'u-1')).rejects.toMatchObject({ response: { erro: 'cobranca_do_sistema_paga' } });
    expect(recebimentoCartao.create).not.toHaveBeenCalled();
  });

  it('ativação que não acontece desfaz o registro (a compra volta a ficar livre)', async () => {
    const { service, recebimentoCartao, db } = montar({ ativacao: { status: 'cancelado', contratosAtivados: 0 } });
    await expect(service.registrar('ct-1', 'inst_1', 'u-1')).rejects.toMatchObject({ response: { erro: 'nao_ativado' } });
    expect(recebimentoCartao.deleteMany).toHaveBeenCalled();
    expect(db.contratoCredito.update).toHaveBeenLastCalledWith({ where: { id: 'ct-1' }, data: { entradaCobrancaAsaasId: null } });
  });

  it('aviso de crédito marca creditada; chargeback marca estornada e avisa a Carteira', async () => {
    const { service, recebimentoCartao, notificacao } = montar();
    const reg = { id: 'rc-1', parcela: 2, totalParcelas: 4, valor: new Prisma.Decimal('515.61'), situacao: 'CONFIRMADO', contrato: { id: 'ct-1', numero: '2026120004' } };
    recebimentoCartao.findUnique.mockResolvedValue(reg);
    expect(await service.eventoDoAsaas('pay_2', 'PAYMENT_RECEIVED', '2026-12-26')).toEqual({ resultado: 'creditado' });
    expect(recebimentoCartao.update.mock.calls[0][0].data).toMatchObject({ situacao: 'CREDITADO', creditadoEm: new Date('2026-12-26T00:00:00.000Z') });
    expect(await service.eventoDoAsaas('pay_2', 'PAYMENT_CHARGEBACK_REQUESTED', null)).toEqual({ resultado: 'estornado' });
    expect(notificacao.emitir).toHaveBeenCalledWith(expect.objectContaining({ tipo: 'FALHA', area: 'CARTEIRA_COBRANCA' }));
    expect(await service.eventoDoAsaas('pay_2', 'PAYMENT_UPDATED', null)).toEqual({ resultado: 'ignorado' });
  });

  // Reserva do webhook (doc 02 §27.13): a conferência diária relê as parcelas
  // com crédito previsto até hoje e marca as que o Asaas já creditou.
  it('conferência diária: o cron só enfileira; o worker credita a parcela que o Asaas já pagou', async () => {
    const { service, recebimentoCartao, leitura, fila } = montar();
    await service.cronConferenciaCartao();
    expect(fila.add).toHaveBeenCalledWith('cartao-conferencia', expect.anything(), expect.objectContaining({ jobId: expect.stringMatching(/^cartao-conferencia-\d{4}-\d{2}-\d{2}$/) }));

    recebimentoCartao.findMany.mockResolvedValue([{ id: 'rc-1', asaasPaymentId: 'pay_1', valor: new Prisma.Decimal('515.61') }]);
    recebimentoCartao.findUnique.mockResolvedValue({ id: 'rc-1', parcela: 1, totalParcelas: 4, valor: new Prisma.Decimal('515.61'), situacao: 'CONFIRMADO', contrato: { id: 'ct-1', numero: '2026120004' } });
    leitura.lerCobranca.mockResolvedValue({ id: 'pay_1', status: 'RECEIVED', creditDate: '2026-12-28', netValue: 497.5 });
    const r = await service.conferirParcelasDoDia();
    expect(r).toMatchObject({ conferidas: 1, mudaram: 1 });
    expect(recebimentoCartao.findMany.mock.calls[0][0].where).toMatchObject({ situacao: 'CONFIRMADO' });
    expect(recebimentoCartao.update.mock.calls[0][0].data).toMatchObject({ situacao: 'CREDITADO', creditadoEm: new Date('2026-12-28T00:00:00.000Z'), valorLiquido: '497.50' });
  });
});

// Entrada cobrada no CARTÃO pelo sistema (doc 02 §4-A.3, decisão Luís 14/12):
// ativa na aprovação do cartão, pelo total do parcelamento.
describe('EntradaPagaForaService.ativarPorCartaoDoSistema (14/12)', () => {
  function montarSistema(status: string[], extra: { entradaPagaEm?: Date | null; jaTem?: number } = {}) {
    const m = montar();
    m.db.contratoCredito.findFirst.mockResolvedValue({
      id: 'ct-1', numero: '2026120004', valorEntrada: new Prisma.Decimal('1990'), entradaParcelada: false,
      entradaPagaEm: extra.entradaPagaEm ?? null, entradaCartaoParcelamentoId: 'inst_1',
    });
    Object.assign(m.recebimentoCartao, { count: jest.fn().mockResolvedValue(extra.jaTem ?? 0), createMany: jest.fn().mockResolvedValue({ count: 4 }) });
    Object.assign(m.leitura, { listarCobrancasDoParcelamento: jest.fn().mockResolvedValue(parcelasCartao().map((p, i) => ({ ...p, status: status[i] }))) });
    return m as typeof m & { recebimentoCartao: { count: jest.Mock; createMany: jest.Mock } };
  }

  it('todas confirmadas: recebimentos criados e contrato ativado pelo total do parcelamento', async () => {
    const { service, recebimentoCartao, formalizacao } = montarSistema(['CONFIRMED', 'CONFIRMED', 'CONFIRMED', 'CONFIRMED']);
    const r = await service.ativarPorCartaoDoSistema('ct-1', 'inst_1');
    expect(recebimentoCartao.createMany).toHaveBeenCalledWith(expect.objectContaining({ skipDuplicates: true }));
    expect(recebimentoCartao.createMany.mock.calls[0][0].data).toHaveLength(4);
    expect(formalizacao.ativarPacotePorPagamento).toHaveBeenCalledWith('ct-1', '2026-11-26', { valorRecebido: 206244, pagamentoId: 'pay_1' });
    expect(r).toMatchObject({ status: 'ativo', acrescimo: 7244 });
  });

  it('parcela ainda sem confirmação: espera o próximo aviso (não é entrada a menor)', async () => {
    const { service, formalizacao } = montarSistema(['CONFIRMED', 'PENDING', 'PENDING', 'PENDING']);
    expect(await service.ativarPorCartaoDoSistema('ct-1', 'inst_1')).toEqual({ status: 'aguardando_parcelas' });
    expect(formalizacao.ativarPacotePorPagamento).not.toHaveBeenCalled();
  });

  it('avisos das outras parcelas depois de ativado não repetem nada', async () => {
    const { service, formalizacao } = montarSistema(['CONFIRMED', 'CONFIRMED', 'CONFIRMED', 'CONFIRMED'], { entradaPagaEm: new Date(), jaTem: 4 });
    expect(await service.ativarPorCartaoDoSistema('ct-1', 'inst_1')).toEqual({ status: 'ja_ativo' });
    expect(formalizacao.ativarPacotePorPagamento).not.toHaveBeenCalled();
  });

  it('aviso de outro parcelamento (cobrança trocada) é ignorado', async () => {
    const { service, formalizacao } = montarSistema(['CONFIRMED', 'CONFIRMED', 'CONFIRMED', 'CONFIRMED']);
    expect(await service.ativarPorCartaoDoSistema('ct-1', 'inst_velho')).toEqual({ status: 'parcelamento_de_outra_cobranca' });
    expect(formalizacao.ativarPacotePorPagamento).not.toHaveBeenCalled();
  });
});

// Entrada DIVIDIDA entre cartão e Pix (doc 02 §4-A.3, decisão Luís 16/12): o
// cartão aprovado NÃO ativa — registra os recebimentos e gera o Pix do restante;
// quem ativa é o pagamento do Pix.
describe('EntradaPagaForaService — entrada dividida (16/12)', () => {
  function montarDividida(opts: { valorCartao?: string; confirmadoEm?: Date | null; trava?: number; pixFalha?: boolean } = {}) {
    const m = montar();
    m.db.contratoCredito.findFirst.mockResolvedValue({
      id: 'ct-1', numero: '2026120004', valorEntrada: new Prisma.Decimal('1990'), entradaParcelada: false,
      entradaPagaEm: null, entradaCartaoParcelamentoId: 'inst_1', propostaPacoteId: 'p-1',
      entradaCartaoValor: new Prisma.Decimal(opts.valorCartao ?? '1500'), entradaCartaoConfirmadoEm: opts.confirmadoEm ?? null,
    });
    Object.assign(m.db.contratoCredito, { updateMany: jest.fn().mockResolvedValue({ count: opts.trava ?? 1 }) });
    Object.assign(m.recebimentoCartao, { count: jest.fn().mockResolvedValue(0), createMany: jest.fn().mockResolvedValue({ count: 4 }) });
    Object.assign(m.leitura, { listarCobrancasDoParcelamento: jest.fn().mockResolvedValue(parcelasCartao()) });
    Object.assign(m.formalizacao, {
      gerarPixRestanteEntrada: opts.pixFalha
        ? jest.fn().mockRejectedValue(Object.assign(new Error('x'), { response: { mensagem: 'Asaas fora do ar' } }))
        : jest.fn().mockResolvedValue({ valorPix: 49000 }),
    });
    return m as typeof m & {
      recebimentoCartao: { createMany: jest.Mock };
      db: { contratoCredito: { updateMany: jest.Mock } };
      formalizacao: { gerarPixRestanteEntrada: jest.Mock };
    };
  }

  it('cartão aprovado: recebimentos criados, Pix do restante gerado e nada ativado', async () => {
    const { service, recebimentoCartao, formalizacao, db } = montarDividida();
    const r = await service.ativarPorCartaoDoSistema('ct-1', 'inst_1');
    expect(db.contratoCredito.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'ct-1', entradaCartaoConfirmadoEm: null } }));
    expect(recebimentoCartao.createMany.mock.calls[0][0].data).toHaveLength(4);
    expect(formalizacao.gerarPixRestanteEntrada).toHaveBeenCalledWith('ct-1');
    expect(formalizacao.ativarPacotePorPagamento).not.toHaveBeenCalled();
    expect(r).toMatchObject({ status: 'cartao_aprovado' });
  });

  it('avisos das outras parcelas depois da aprovação não repetem nada', async () => {
    const { service, recebimentoCartao, formalizacao } = montarDividida({ confirmadoEm: new Date() });
    expect(await service.ativarPorCartaoDoSistema('ct-1', 'inst_1')).toEqual({ status: 'cartao_ja_aprovado' });
    expect(recebimentoCartao.createMany).not.toHaveBeenCalled();
    expect(formalizacao.gerarPixRestanteEntrada).not.toHaveBeenCalled();
  });

  it('dois avisos ao mesmo tempo: a trava deixa passar só um', async () => {
    const { service, recebimentoCartao, formalizacao } = montarDividida({ trava: 0 });
    expect(await service.ativarPorCartaoDoSistema('ct-1', 'inst_1')).toEqual({ status: 'cartao_ja_aprovado' });
    expect(recebimentoCartao.createMany).not.toHaveBeenCalled();
    expect(formalizacao.gerarPixRestanteEntrada).not.toHaveBeenCalled();
  });

  it('cartão abaixo da parte combinada: não aprova, avisa a Carteira', async () => {
    const { service, db, notificacao, formalizacao } = montarDividida({ valorCartao: '2500' });
    expect(await service.ativarPorCartaoDoSistema('ct-1', 'inst_1')).toEqual({ status: 'cartao_a_menor' });
    expect(db.contratoCredito.updateMany).not.toHaveBeenCalled();
    expect(formalizacao.gerarPixRestanteEntrada).not.toHaveBeenCalled();
    expect(notificacao.emitir).toHaveBeenCalledWith(expect.objectContaining({ area: 'CARTEIRA_COBRANCA', tipo: 'FALHA' }));
  });

  it('Pix do restante falhou: o cartão fica aprovado e o Comercial é avisado para gerar pela tela', async () => {
    const { service, recebimentoCartao, notificacao } = montarDividida({ pixFalha: true });
    const r = await service.ativarPorCartaoDoSistema('ct-1', 'inst_1');
    expect(r).toMatchObject({ status: 'cartao_aprovado_sem_pix' });
    expect(recebimentoCartao.createMany).toHaveBeenCalled();
    expect(notificacao.emitir).toHaveBeenCalledWith(expect.objectContaining({ area: 'COMERCIAL', tipo: 'FALHA', rota: '/propostas/p-1' }));
  });
});
