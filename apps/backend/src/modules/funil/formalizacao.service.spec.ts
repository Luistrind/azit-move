import { Prisma } from '@prisma/client';
import { FormalizacaoService } from './formalizacao.service';

// Pacote da proposta após uma reformalização (caso Tatiana, 27/10/2026): o
// contrato 2026100005 foi cancelado (ENCERRADO/CANCELAMENTO) e a proposta gerou
// o 2026100006. O cancelado não pode aparecer como "pendente" nem bloquear a
// cobrança da entrada do novo. Sem banco.

const dec = (reais: number) => new Prisma.Decimal(reais.toFixed(2));

const cancelado = {
  id: 'c-old', numero: '2026100005', status: 'ENCERRADO', valorEntrada: dec(3000), entradaParcelada: false,
  assinaturaTitularEm: null, assinaturaAzitEm: null, cronogramaGeradoEm: null, dataEncerramento: new Date('2026-10-27T14:00:00.000Z'),
  itensContratados: [{ descricao: 'Fiat Argo 2022' }],
};
const vivo = {
  id: 'c-new', numero: '2026100006', status: 'AGUARDANDO_ASSINATURA', valorEntrada: dec(3000), entradaParcelada: false,
  assinaturaTitularEm: new Date('2026-10-27T15:00:00.000Z'), assinaturaAzitEm: new Date('2026-10-27T15:30:00.000Z'), cronogramaGeradoEm: null,
  itensContratados: [{ descricao: 'Fiat Argo 2022' }],
};

function montar() {
  const prisma = {
    db: {
      contratoCredito: {
        // Simula o filtro do Prisma: devolve conforme o `status` pedido no where.
        findMany: jest.fn().mockImplementation(({ where }: { where: { status?: unknown } }) => {
          const todos = [cancelado, vivo];
          if (where.status === 'ENCERRADO') return Promise.resolve(todos.filter((c) => c.status === 'ENCERRADO'));
          if (where.status && typeof where.status === 'object' && 'not' in (where.status as object)) {
            return Promise.resolve(todos.filter((c) => c.status !== (where.status as { not: string }).not));
          }
          return Promise.resolve(todos);
        }),
        findFirst: jest.fn(),
      },
    },
  };
  const statusProposta = { sincronizar: jest.fn().mockResolvedValue(null) };
  const service = new FormalizacaoService(prisma as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never, statusProposta as never);
  return { service, prisma };
}

describe('FormalizacaoService.statusPacote — contrato cancelado sai do pacote (27/10)', () => {
  it('lista só o contrato vivo, fecha todasAssinaturas e cita o anterior cancelado', async () => {
    const { service, prisma } = montar();
    const r = await service.statusPacote('prop-1');

    expect(prisma.db.contratoCredito.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { propostaPacoteId: 'prop-1', status: { not: 'ENCERRADO' } } }));
    expect(r.contratos.map((c) => c.numero)).toEqual(['2026100006']);
    expect(r.ancoraId).toBe('c-new');
    expect(r.entrada).toBe(300_000);
    expect(r.todasAssinaturas).toBe(true);
    expect(r.cronogramaGerado).toBe(false);
    expect(r.contratosCancelados).toEqual([{ id: 'c-old', numero: '2026100005', canceladoEm: '2026-10-27T14:00:00.000Z' }]);
  });

  it('pacote só com cancelado (antes de reformalizar): lista vazia e nada assinado', async () => {
    const { service, prisma } = montar();
    prisma.db.contratoCredito.findMany.mockImplementation(({ where }: { where: { status?: unknown } }) =>
      Promise.resolve(where.status === 'ENCERRADO' ? [cancelado] : []));
    const r = await service.statusPacote('prop-1');
    expect(r.contratos).toEqual([]);
    expect(r.ancoraId).toBeNull();
    expect(r.todasAssinaturas).toBe(false);
    expect(r.contratosCancelados).toHaveLength(1);
  });
});

describe('FormalizacaoService.ativar — gate da entrada ignora contrato encerrado do pacote (27/10)', () => {
  function montarAtivar(pendente: { numero: string } | null, statusDoNovo = 'AGUARDANDO_ASSINATURA') {
    const { service, prisma } = montar();
    prisma.db.contratoCredito.findFirst.mockImplementation(({ where }: { where: { id?: string; propostaPacoteId?: string } }) => {
      if (where.id) return Promise.resolve({ ...vivo, status: statusDoNovo, propostaPacoteId: 'prop-1', ativoId: 'ativo-1', conta: { titular: {} } });
      return Promise.resolve(pendente);
    });
    return { service, prisma };
  }

  it('consulta pendentes SÓ entre os contratos vivos do pacote', async () => {
    // Nenhum pendente vivo, mas o contrato está ATIVO → o gate das assinaturas
    // passou e a rotina parou no gate seguinte (estado), provando o filtro.
    const { service, prisma } = montarAtivar(null, 'ATIVO');
    await expect(service.ativar('c-new')).rejects.toMatchObject({ response: { erro: 'estado_invalido' } });
    expect(prisma.db.contratoCredito.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        propostaPacoteId: 'prop-1',
        status: { not: 'ENCERRADO' },
        OR: [{ assinaturaTitularEm: null }, { assinaturaAzitEm: null }],
      },
    }));
  });

  it('contrato vivo sem assinatura ainda bloqueia a entrada', async () => {
    const { service } = montarAtivar({ numero: '2026100007' });
    await expect(service.ativar('c-new')).rejects.toMatchObject({ response: { erro: 'assinatura_pendente' } });
  });
});

// Entrada cobrada no CARTÃO pelo sistema (doc 02 §4-A.3, decisão Luís 14/12):
// o cliente paga o acréscimo do cartão; trocar a forma remove a cobrança anterior.
describe('FormalizacaoService.ativar — entrada no cartão (14/12)', () => {
  function montarCartao(anterior: { cobranca?: string | null; parcelamento?: string | null; removeu?: boolean } = {}) {
    const contrato = {
      id: 'c-1', numero: '2026120009', status: 'AGUARDANDO_ASSINATURA', propostaPacoteId: 'prop-1', ativoId: 'ativo-1',
      assinaturaTitularEm: new Date(), assinaturaAzitEm: new Date(),
      valorEntrada: dec(1990), entradaParcelada: false, dataPrevistaAtivacao: null,
      taxaMultaAtraso: dec(2), taxaJurosAtraso: dec(1),
      entradaCobrancaAsaasId: anterior.cobranca ?? null, entradaCartaoParcelamentoId: anterior.parcelamento ?? null,
      conta: { titular: { id: 't-1', nome: 'Cliente', cpfCnpj: '1', email: null, whatsapp: '27', asaasCustomerId: 'cus_1' } },
    };
    const prisma = { db: { contratoCredito: { findFirst: jest.fn().mockResolvedValue(contrato), update: jest.fn().mockResolvedValue({}) } } };
    const asaas = {
      clienteReutilizavel: jest.fn().mockReturnValue('cus_1'),
      criarCobranca: jest.fn().mockResolvedValue({ id: 'pay_1', status: 'PENDING', value: 0, simulada: false, invoiceUrl: 'https://asaas/i/x', parcelamentoId: 'inst_9' }),
      removerCobranca: jest.fn().mockResolvedValue(anterior.removeu ?? true),
      removerParcelamento: jest.fn().mockResolvedValue(anterior.removeu ?? true),
    };
    const notificacao = { emitir: jest.fn().mockResolvedValue(undefined) };
    const service = new FormalizacaoService(prisma as never, {} as never, asaas as never, {} as never, {} as never, notificacao as never, {} as never, {} as never);
    jest.spyOn(service, 'validarProntoParaEntrada').mockResolvedValue(undefined);
    return { service, prisma, asaas };
  }

  it('cartão em 4×: parcelamento no Asaas pelo total com o acréscimo e tudo guardado no contrato', async () => {
    const { service, asaas, prisma } = montarCartao();
    const r = await service.ativar('c-1', { forma: 'CARTAO', parcelas: 4 });
    expect(asaas.criarCobranca).toHaveBeenCalledWith(expect.objectContaining({ externalReference: 'ativacao:c-1', valor: 206248, formaPagamento: 'CREDIT_CARD', parcelas: 4 }));
    expect(asaas.criarCobranca.mock.calls[0][0]).not.toHaveProperty('jurosPct');
    expect(prisma.db.contratoCredito.update.mock.calls[0][0].data).toMatchObject({
      entradaCobrancaAsaasId: 'pay_1', entradaLinkPagamento: 'https://asaas/i/x', entradaCartaoParcelas: 4, entradaCartaoTotal: '2062.48', entradaCartaoParcelamentoId: 'inst_9',
    });
    expect(r).toMatchObject({ cartao: { parcelas: 4, total: 206248, acrescimo: 7248 } });
  });

  it('Pix continua como antes (valor da entrada, multa e juros de atraso, sem parcelamento)', async () => {
    const { service, asaas, prisma } = montarCartao();
    await service.ativar('c-1');
    expect(asaas.criarCobranca).toHaveBeenCalledWith(expect.objectContaining({ valor: 199000, multaPct: 2, jurosPct: 1 }));
    expect(asaas.criarCobranca.mock.calls[0][0]).not.toHaveProperty('formaPagamento');
    expect(prisma.db.contratoCredito.update.mock.calls[0][0].data).toMatchObject({ entradaCartaoParcelas: null, entradaCartaoTotal: null });
  });

  it('trocar a forma remove antes o parcelamento anterior; se o Asaas recusa, nada nasce', async () => {
    const ok = montarCartao({ cobranca: 'pay_0', parcelamento: 'inst_0' });
    await ok.service.ativar('c-1');
    expect(ok.asaas.removerParcelamento).toHaveBeenCalledWith('inst_0');
    expect(ok.asaas.removerCobranca).not.toHaveBeenCalled();

    const recusa = montarCartao({ cobranca: 'pay_0', removeu: false });
    await expect(recusa.service.ativar('c-1', { forma: 'CARTAO', parcelas: 2 })).rejects.toMatchObject({ response: { erro: 'cobranca_anterior_nao_removida' } });
    expect(recusa.asaas.criarCobranca).not.toHaveBeenCalled();
  });
});

// Fluxo único (doc 02 §31.7, 16/12): o contrato só sai com o veículo
// confirmado e reservado PARA a proposta — fecha a brecha de dois aprovados no
// mesmo carro.
describe('FormalizacaoService.motivoVeiculoNaoPronto — confirmação do veículo (16/12)', () => {
  function svc(pendente: unknown = null) {
    const prisma = { db: { aprovacao: { findFirst: jest.fn().mockResolvedValue(pendente) } } };
    return new FormalizacaoService(prisma as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never);
  }
  const reservado = { id: 'carro-1', status: 'RESERVADO', reservadoPropostaId: 'prop-1' };

  it('confirmado e reservado para ela: pronto', async () => {
    expect(await svc().motivoVeiculoNaoPronto({ id: 'prop-1', veiculoConferidoEm: new Date(), ativo: reservado })).toBeNull();
  });
  it('sem confirmação: pede para confirmar', async () => {
    expect(await svc().motivoVeiculoNaoPronto({ id: 'prop-1', veiculoConferidoEm: null, ativo: { ...reservado, status: 'DISPONIVEL', reservadoPropostaId: null } }))
      .toMatchObject({ erro: 'veiculo_nao_confirmado' });
  });
  it('carro foi para outra proposta: pede para trocar', async () => {
    expect(await svc().motivoVeiculoNaoPronto({ id: 'prop-1', veiculoConferidoEm: new Date(), ativo: { ...reservado, reservadoPropostaId: 'prop-2' } }))
      .toMatchObject({ erro: 'veiculo_nao_reservado' });
  });
  it('pedido na Central: espera a decisão', async () => {
    expect(await svc({ id: 'apv-1' }).motivoVeiculoNaoPronto({ id: 'prop-1', veiculoConferidoEm: new Date(), ativo: reservado }))
      .toMatchObject({ erro: 'veiculo_aguardando_aprovacao' });
  });
});

// Entrada DIVIDIDA entre cartão e Pix (doc 02 §4-A.3, decisão Luís 16/12): o
// cartão cobra só a parte dele (com o acréscimo sobre ela); aprovado o cartão, o
// Pix do restante nasce; o Pix pago é o dia zero e só precisa cobrir o restante.
describe('FormalizacaoService — entrada dividida (16/12)', () => {
  function montarDividida(extra: Record<string, unknown> = {}) {
    const contrato = {
      id: 'c-1', numero: '2026120009', status: 'AGUARDANDO_ASSINATURA', propostaPacoteId: 'prop-1', ativoId: 'ativo-1',
      assinaturaTitularEm: new Date(), assinaturaAzitEm: new Date(),
      valorEntrada: dec(1990), entradaParcelada: false, dataPrevistaAtivacao: null,
      taxaMultaAtraso: dec(2), taxaJurosAtraso: dec(1),
      entradaCobrancaAsaasId: null, entradaCartaoParcelamentoId: null,
      entradaCartaoValor: null, entradaCartaoConfirmadoEm: null, entradaPixAsaasId: null, entradaPagaEm: null,
      conta: { titular: { id: 't-1', nome: 'Cliente', cpfCnpj: '1', email: null, whatsapp: '27', asaasCustomerId: 'cus_1' } },
      ...extra,
    };
    const prisma = { db: { contratoCredito: { findFirst: jest.fn().mockResolvedValue(contrato), update: jest.fn().mockResolvedValue({}) } } };
    const asaas = {
      clienteReutilizavel: jest.fn().mockReturnValue('cus_1'),
      criarCobranca: jest.fn().mockResolvedValue({ id: 'pay_pix', status: 'PENDING', value: 0, simulada: false, invoiceUrl: 'https://asaas/i/y', parcelamentoId: 'inst_9' }),
      removerCobranca: jest.fn().mockResolvedValue(true),
      removerParcelamento: jest.fn().mockResolvedValue(true),
    };
    const notificacao = { emitir: jest.fn().mockResolvedValue(undefined) };
    const service = new FormalizacaoService(prisma as never, {} as never, asaas as never, {} as never, {} as never, notificacao as never, {} as never, {} as never);
    jest.spyOn(service, 'validarProntoParaEntrada').mockResolvedValue(undefined);
    return { service, prisma, asaas, notificacao };
  }

  it('gera só o cartão da parte dele (acréscimo só sobre ela) e guarda a divisão', async () => {
    const { service, asaas, prisma } = montarDividida();
    const r = await service.ativar('c-1', { forma: 'DIVIDIDA', parcelas: 1, valorCartao: 100000 });
    expect(asaas.criarCobranca).toHaveBeenCalledTimes(1);
    expect(asaas.criarCobranca).toHaveBeenCalledWith(expect.objectContaining({ externalReference: 'ativacao:c-1', formaPagamento: 'CREDIT_CARD', parcelas: 1, valor: 103133 }));
    expect(prisma.db.contratoCredito.update.mock.calls[0][0].data).toMatchObject({ entradaCartaoValor: '1000.00', entradaPixAsaasId: null, entradaPixLink: null });
    expect(r).toMatchObject({ dividida: { valorCartao: 100000, valorPix: 99000 } });
  });

  it('recusa divisão sem sentido (tudo no cartão ou parte abaixo de R$ 5)', async () => {
    const { service, asaas } = montarDividida();
    await expect(service.ativar('c-1', { forma: 'DIVIDIDA', parcelas: 1, valorCartao: 199000 })).rejects.toMatchObject({ response: { erro: 'entrada_dividida_invalida' } });
    await expect(service.ativar('c-1', { forma: 'DIVIDIDA', parcelas: 1, valorCartao: 198800 })).rejects.toMatchObject({ response: { erro: 'entrada_dividida_invalida' } });
    expect(asaas.criarCobranca).not.toHaveBeenCalled();
  });

  it('cartão já aprovado: não troca mais a forma', async () => {
    const { service, asaas } = montarDividida({ entradaCartaoValor: dec(1000), entradaCartaoConfirmadoEm: new Date() });
    await expect(service.ativar('c-1')).rejects.toMatchObject({ response: { erro: 'cartao_ja_aprovado' } });
    expect(asaas.criarCobranca).not.toHaveBeenCalled();
  });

  it('Pix do restante: valor = entrada − parte do cartão, com multa e juros; o anterior sai antes', async () => {
    const { service, asaas, prisma } = montarDividida({
      status: 'AGUARDANDO_PAGAMENTO_INICIAL', entradaCartaoValor: dec(1000), entradaCartaoConfirmadoEm: new Date(), entradaPixAsaasId: 'pay_pix_velho',
    });
    const r = await service.gerarPixRestanteEntrada('c-1');
    expect(asaas.removerCobranca).toHaveBeenCalledWith('pay_pix_velho');
    expect(asaas.criarCobranca).toHaveBeenCalledWith(expect.objectContaining({ externalReference: 'ativacao:c-1', valor: 99000, multaPct: 2, jurosPct: 1 }));
    expect(asaas.criarCobranca.mock.calls[0][0]).not.toHaveProperty('formaPagamento');
    expect(prisma.db.contratoCredito.update.mock.calls[0][0].data).toEqual({ entradaPixAsaasId: 'pay_pix', entradaPixLink: 'https://asaas/i/y' });
    expect(r).toMatchObject({ valorPix: 99000 });
  });

  it('Pix do restante só depois do cartão aprovado', async () => {
    const { service, asaas } = montarDividida({ status: 'AGUARDANDO_PAGAMENTO_INICIAL', entradaCartaoValor: dec(1000) });
    await expect(service.gerarPixRestanteEntrada('c-1')).rejects.toMatchObject({ response: { erro: 'cartao_nao_aprovado' } });
    expect(asaas.criarCobranca).not.toHaveBeenCalled();
  });

  it('Pix pago ativa: o restante basta (não é entrada a menor); lançamento pela entrada inteira', async () => {
    const { service, prisma } = montarDividida({ status: 'AGUARDANDO_PAGAMENTO_INICIAL', entradaCartaoValor: dec(1000), entradaCartaoConfirmadoEm: new Date(), entradaPixAsaasId: 'pay_pix', contaId: 'conta-1' });
    const lancamento = { create: jest.fn().mockResolvedValue({}) };
    Object.assign(prisma.db, {
      contratoCredito: { ...prisma.db.contratoCredito, findMany: jest.fn().mockResolvedValue([{ id: 'c-1', numero: '2026120009' }]) },
      proposta: { count: jest.fn().mockResolvedValue(1) },
      lancamentoConta: lancamento,
      $transaction: jest.fn(async (fn: (tx: unknown) => unknown) => fn(prisma.db)),
    });
    const contratoSvc = { ativarComCronograma: jest.fn().mockResolvedValue(undefined) };
    Object.assign(service as unknown as { contrato: unknown }, { contrato: contratoSvc });
    const r = await service.ativarPacotePorPagamento('c-1', '2026-12-17', { valorRecebido: 99000, pagamentoId: 'pay_pix' });
    expect(r).toMatchObject({ status: 'ativo' });
    expect(contratoSvc.ativarComCronograma).toHaveBeenCalledWith('c-1');
    expect(lancamento.create.mock.calls[0][0].data).toMatchObject({ valor: '1990.00', asaasChargeId: 'pay_pix', tipo: 'ENTRADA_CONTRATO' });
  });
});
