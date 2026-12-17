import { Prisma } from '@prisma/client';
import { ConfirmacaoVeiculoService, type AjusteVeiculo } from './confirmacao-veiculo.service';
import type { EfetivadorAprovacao } from '../aprovacao/aprovacao.service';

// Confirmação do veículo antes da formalização — fluxo único (doc 02 §31.7,
// decisão Luís 16/12). Mesmo carro e mesmo preço confirma direto; carro
// diferente reserva o escolhido e pede aprovação na Central; aprovada troca e
// solta o anterior; reprovada solta o escolhido e nada muda. Sem banco.

const dec = (reais: number) => new Prisma.Decimal(reais.toFixed(2));

function propostaBase(extra: Record<string, unknown> = {}) {
  return {
    id: 'prop-1',
    status: 'APROVADA',
    contratoGeradoId: null,
    ativoId: 'carro-base',
    referenciaId: null,
    referencia: null,
    ativo: { id: 'carro-base', descricao: 'HB20 1.0', placa: 'TDA5F09' },
    titular: { id: 'tit-1', nome: 'Maria Teste', cpfCnpj: '24971563792' },
    analiseCadastro: { id: 'an-1', liberadaEm: new Date() },
    parecer: null,
    updatedAt: new Date(),
    simulacao: { id: 'sim-1', valorAvista: dec(62_300) },
    valorEntrada: dec(3_000),
    valorParcela: dec(699),
    adicionalProtecao: dec(0),
    numeroParcelas: 156,
    prazoMeses: 36,
    frequencia: 'SEMANAL',
    planoProtecao: 'essencial',
    foraParametro: false,
    veiculoAtribuidoEm: null,
    veiculoConferidoEm: null,
    ...extra,
  };
}

function montar(opts: { proposta?: Record<string, unknown>; ativos?: Record<string, Record<string, unknown>>; pendente?: unknown } = {}) {
  const ativos: Record<string, Record<string, unknown>> = opts.ativos ?? {
    'carro-base': { id: 'carro-base', status: 'DISPONIVEL', descricao: 'HB20 1.0', placa: 'TDA5F09', valorVenda: dec(62_300), reservadoPropostaId: null },
    'carro-novo': { id: 'carro-novo', status: 'DISPONIVEL', descricao: 'Onix 1.0', placa: 'RTX2B33', valorVenda: dec(68_900), reservadoPropostaId: null },
  };
  const proposta = propostaBase(opts.proposta);
  const db = {
    proposta: {
      findFirst: jest.fn().mockResolvedValue(proposta),
      update: jest.fn().mockResolvedValue({}),
    },
    ativo: {
      findFirst: jest.fn().mockImplementation(({ where }: { where: { id: string } }) => Promise.resolve(ativos[where.id] ?? null)),
      update: jest.fn().mockResolvedValue({}),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    aprovacao: {
      findFirst: jest.fn().mockResolvedValue(opts.pendente ?? null),
      update: jest.fn().mockResolvedValue({}),
    },
    simulacao: { update: jest.fn().mockResolvedValue({}) },
    preparacaoAtivo: { findFirst: jest.fn().mockResolvedValue(null) },
    logAuditoria: { create: jest.fn().mockResolvedValue({}) },
    $transaction: jest.fn(),
  };
  db.$transaction.mockImplementation((fn: (tx: typeof db) => Promise<unknown>) => fn(db));
  const efetivadores = new Map<string, EfetivadorAprovacao>();
  const aprovacao = {
    registrarEfetivador: jest.fn((t: string, e: EfetivadorAprovacao) => efetivadores.set(t, e)),
    criar: jest.fn().mockResolvedValue({ id: 'apv-1', status: 'pendente' }),
  };
  const camada1 = { avaliar: jest.fn() };
  const catalogoFonte = { protecaoPlano: jest.fn() };
  const simulacao = {
    recalcularCondicao: jest.fn().mockResolvedValue({ valorAvista: 6_890_000, parcelaBase: 76_500, numeroParcelas: 156, foraParametroMotivo: null, varianteCP: 'carro' }),
  };
  const propostaSvc = {
    detalhe: jest.fn().mockResolvedValue({ id: 'prop-1' }),
    aprovadaEmDe: jest.fn().mockReturnValue(new Date()),
  };
  const service = new ConfirmacaoVeiculoService(
    { db } as never, aprovacao as never, camada1 as never, catalogoFonte as never, simulacao as never, propostaSvc as never,
  );
  return { service, db, aprovacao, simulacao, efetivadores, proposta };
}

describe('ConfirmacaoVeiculoService — fluxo único §31.7 (16/12)', () => {
  it('mesmo carro e mesmo preço: confirma direto, reserva o carro e não vai à Central', async () => {
    const { service, db, aprovacao } = montar();
    await service.confirmar('prop-1', { ativoId: 'carro-base' }, 'u-op');

    expect(db.ativo.update).toHaveBeenCalledWith({
      where: { id: 'carro-base' },
      data: expect.objectContaining({ status: 'RESERVADO', reservadoPropostaId: 'prop-1' }),
    });
    expect(db.proposta.update).toHaveBeenCalledWith({
      where: { id: 'prop-1' },
      data: expect.objectContaining({ veiculoConferidoEm: expect.any(Date), veiculoConferidoPorId: 'u-op' }),
    });
    expect(aprovacao.criar).not.toHaveBeenCalled();
  });

  it('mesmo carro com preço mudado desde a aprovação: vai à Central (com motivo)', async () => {
    const { service, aprovacao } = montar({
      ativos: { 'carro-base': { id: 'carro-base', status: 'DISPONIVEL', descricao: 'HB20 1.0', placa: 'TDA5F09', valorVenda: dec(64_900), reservadoPropostaId: null } },
    });
    await expect(service.confirmar('prop-1', { ativoId: 'carro-base' }, 'u-op')).rejects.toMatchObject({ response: { erro: 'motivo_obrigatorio' } });
    await service.confirmar('prop-1', { ativoId: 'carro-base', motivo: 'outro', motivoTexto: 'preço revisto' }, 'u-op');
    expect(aprovacao.criar).toHaveBeenCalledWith(expect.objectContaining({ tipoOperacao: 'confirmacao_veiculo' }));
  });

  it('carro diferente: mesma entrada em reais, reserva o escolhido, base intacta, pedido na Central pelo valor do carro', async () => {
    const { service, db, aprovacao, simulacao } = montar();
    await service.confirmar('prop-1', { ativoId: 'carro-novo', motivo: 'carro_indisponivel' }, 'u-op');

    expect(simulacao.recalcularCondicao).toHaveBeenCalledWith({ ativoId: 'carro-novo', valorEntrada: 300_000, prazoMeses: 36, frequencia: 'semanal' });
    expect(db.ativo.update).toHaveBeenCalledTimes(1);
    expect(db.ativo.update).toHaveBeenCalledWith({ where: { id: 'carro-novo' }, data: expect.objectContaining({ status: 'RESERVADO', reservadoPropostaId: 'prop-1' }) });
    expect(aprovacao.criar).toHaveBeenCalledWith(expect.objectContaining({
      tipoOperacao: 'confirmacao_veiculo',
      referenciaTipo: 'proposta',
      referenciaId: 'prop-1',
      valorCentavos: 6_890_000,
      payload: expect.objectContaining({ ativoId: 'carro-novo', valorEntrada: 300_000, valorParcela: 76_500, parcelaAprovada: 69_900, motivo: 'carro_indisponivel' }),
    }));
    // A proposta não é sobrescrita até a decisão: só o pedido fica guardado.
    const dados = db.proposta.update.mock.calls.map((c) => c[0].data);
    expect(dados.some((d) => 'valorParcela' in d || 'ativoId' in d || 'veiculoConferidoEm' in d)).toBe(false);
  });

  it('carro reservado para outra proposta: recusa com o motivo', async () => {
    const { service } = montar({
      ativos: { 'carro-novo': { id: 'carro-novo', status: 'RESERVADO', descricao: 'Onix', placa: 'RTX2B33', valorVenda: dec(68_900), reservadoPropostaId: 'prop-outra' } },
    });
    await expect(service.confirmar('prop-1', { ativoId: 'carro-novo', motivo: 'cliente_pediu' }, 'u-op')).rejects.toMatchObject({ response: { erro: 'reservado_outra' } });
  });

  it('com pedido já na Central: não abre outro', async () => {
    const { service } = montar({ pendente: { id: 'apv-0', payload: {} } });
    await expect(service.confirmar('prop-1', { ativoId: 'carro-novo', motivo: 'cliente_pediu' }, 'u-op')).rejects.toMatchObject({ response: { erro: 'pedido_pendente' } });
  });

  it('contrato já gerado: não confirma', async () => {
    const { service } = montar({ proposta: { contratoGeradoId: 'c-1' } });
    await expect(service.confirmar('prop-1', { ativoId: 'carro-base' }, 'u-op')).rejects.toMatchObject({ response: { erro: 'estado_invalido' } });
  });

  const ajuste: AjusteVeiculo = {
    ativoId: 'carro-novo', ativoRotulo: 'Onix · RTX2B33', baseRotulo: 'HB20 · TDA5F09', valorAvista: 6_890_000, valorAvistaAprovado: 6_230_000,
    valorFipeReferencia: null, parcelaBase: 76_500, adicionalProtecao: 0, valorParcela: 76_500, numeroParcelas: 156, valorEntrada: 300_000,
    parcelaAprovada: 69_900, numeroParcelasAprovado: 156, adicionalProtecaoAprovado: 0, foraParametroAprovado: false, foraParametro: false,
    foraParametroMotivo: null, motivo: 'cliente_pediu', motivoTexto: null, camada1Renovada: null, calculadoEm: '2026-12-16T12:00:00.000Z', pedidoPor: 'u-op',
  };

  it('aprovada na Central: carro novo vira o da proposta, valores entram e o carro confirmado antes é solto', async () => {
    const { db, efetivadores } = montar({
      proposta: { veiculoConferidoEm: new Date() },
      ativos: { 'carro-novo': { id: 'carro-novo', status: 'RESERVADO', reservadoPropostaId: 'prop-1' } },
    });
    const msg = await efetivadores.get('confirmacao_veiculo')!.aprovada({ id: 'apv-1', referenciaTipo: 'proposta', referenciaId: 'prop-1', valorCentavos: 6_890_000, payload: ajuste, decisorId: 'u-dir' });

    expect(msg).toContain('Veículo confirmado');
    expect(db.ativo.updateMany).toHaveBeenCalledWith({
      where: { id: 'carro-base', status: 'RESERVADO', reservadoPropostaId: 'prop-1' },
      data: { status: 'DISPONIVEL', reservadoPropostaId: null, reservadoEm: null },
    });
    expect(db.proposta.update).toHaveBeenCalledWith({
      where: { id: 'prop-1' },
      data: expect.objectContaining({ ativoId: 'carro-novo', valorParcela: '765.00', numeroParcelas: 156, veiculoConferidoPorId: 'u-dir', veiculoConferidoEm: expect.any(Date) }),
    });
    expect(db.simulacao.update).toHaveBeenCalledWith({ where: { id: 'sim-1' }, data: { valorAvista: '68900.00', ativoId: 'carro-novo' } });
  });

  it('aprovada depois que a proposta virou contrato: nada é trocado e o carro escolhido é solto', async () => {
    const { db, efetivadores } = montar({
      proposta: { contratoGeradoId: 'c-1' },
      ativos: { 'carro-novo': { id: 'carro-novo', status: 'RESERVADO', reservadoPropostaId: 'prop-1' } },
    });
    const msg = await efetivadores.get('confirmacao_veiculo')!.aprovada({ id: 'apv-1', referenciaTipo: 'proposta', referenciaId: 'prop-1', valorCentavos: 0, payload: ajuste, decisorId: 'u-dir' });
    expect(msg).toContain('nada foi trocado');
    expect(db.ativo.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'carro-novo', status: 'RESERVADO', reservadoPropostaId: 'prop-1' } }));
    expect(db.proposta.update.mock.calls.some((c) => 'ativoId' in c[0].data)).toBe(false);
  });

  it('reprovada: solta o carro escolhido e a proposta segue como estava', async () => {
    const { db, efetivadores } = montar();
    await efetivadores.get('confirmacao_veiculo')!.reprovada!({ id: 'apv-1', referenciaTipo: 'proposta', referenciaId: 'prop-1', valorCentavos: 0, payload: ajuste, decisorId: 'u-dir' });

    expect(db.ativo.updateMany).toHaveBeenCalledWith({
      where: { id: 'carro-novo', status: 'RESERVADO', reservadoPropostaId: 'prop-1' },
      data: { status: 'DISPONIVEL', reservadoPropostaId: null, reservadoEm: null },
    });
    expect(db.proposta.update).toHaveBeenCalledWith({
      where: { id: 'prop-1' },
      data: { veiculoAtribuidoEm: null, conferenciaVeiculo: expect.objectContaining({ status: 'reprovada' }) },
    });
  });

  it('cancelar o pedido: Central cancelada e carro escolhido solto', async () => {
    const { service, db } = montar({ pendente: { id: 'apv-1', payload: ajuste } });
    await service.cancelarPedido('prop-1', 'u-op');
    expect(db.aprovacao.update).toHaveBeenCalledWith({ where: { id: 'apv-1' }, data: { status: 'CANCELADA' } });
    expect(db.ativo.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'carro-novo', status: 'RESERVADO', reservadoPropostaId: 'prop-1' } }));
  });
});
