import { promises as fs } from 'fs';
import { Prisma } from '@prisma/client';
import { ProtestoService, documentoDoDevedor } from './protesto.service';

// Protesto na CENPROT (doc 02 §35, decisões Luís 01/12/2026). O Chromium e o
// disco ficam de fora: interessa o que entra no título, a regra de quem pode
// ser protestado, a assinatura do demonstrativo e o andamento.
jest.mock('../dossie/pdf', () => ({
  comNavegador: async (fn: (nav: unknown) => unknown) => fn({}),
  htmlParaPdf: async () => Buffer.from('%PDF-gerado'),
  juntarSimples: async (partes: Buffer[]) => ({ pdf: Buffer.from('%PDF-anexo'), paginas: partes.length }),
}));

const D = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const dec = (v: number) => new Prisma.Decimal(v);

function montar(over: Record<string, unknown> = {}) {
  const db = {
    contratoCredito: { findFirst: jest.fn(), findMany: jest.fn(), update: jest.fn() },
    notificacaoExtrajudicial: { findFirst: jest.fn(), findMany: jest.fn().mockResolvedValue([]), create: jest.fn(), update: jest.fn() },
    protesto: { findFirst: jest.fn(), findMany: jest.fn().mockResolvedValue([]), create: jest.fn(), update: jest.fn(), delete: jest.fn() },
    parcela: { findMany: jest.fn().mockResolvedValue([]) },
    parametroEmpresa: { findFirst: jest.fn().mockResolvedValue(null) },
    ativoDocumento: { findFirst: jest.fn().mockResolvedValue(null) },
    usuario: { findMany: jest.fn().mockResolvedValue([]) },
    logAuditoria: { create: jest.fn() },
    ...over,
  };
  const config = { get: jest.fn().mockReturnValue({ nome: 'Azit Comércio de Veículos Ltda', cnpj: '57.265.780/0001-19' }) };
  const dossie = { pdfDoContrato: jest.fn().mockResolvedValue({ buffer: Buffer.from('%PDF-contrato'), origem: 'ZapSign' }), dadosHistorico: jest.fn().mockResolvedValue({ cab: {}, linhas: [], pills: [], totais: { pago: 0, emAtraso: 0 }, nota: '', contrato: {}, veiculo: {}, parcela: {}, produto: '' }) };
  const assinatura = {
    registrarDocumentoExterno: jest.fn(),
    obterParametros: jest.fn().mockResolvedValue({ azitNome: 'João Pedro Pires Vargas', azitCpf: '', azitWhatsapp: '27998364064', envioAutomaticoWhatsapp: true }),
  };
  const zapSign = {
    criarDocumentoPdf: jest.fn().mockResolvedValue({ simulado: false, docToken: 'doc-123', signatarios: [{ papel: 'azit', nome: 'João Pedro Pires Vargas', signerToken: 's1', signUrl: 'https://app.zapsign.com.br/verificar/s1' }] }),
    detalharDocumento: jest.fn().mockResolvedValue({ status: 'signed', signedFileUrl: 'https://zapsign/assinado.pdf' }),
    baixarArquivo: jest.fn().mockResolvedValue(Buffer.from('%PDF-assinado')),
    cancelarDocumento: jest.fn(),
  };
  const service = new ProtestoService({ db } as never, config as never, dossie as never, assinatura as never, zapSign as never);
  return { service, db, dossie, assinatura, zapSign };
}

// Elizabete (contrato 2026080001): parcelas semanais de R$ 997, notificada em 30/11.
const contratoElizabete = (parcelas: { v: string; status: string | null }[]) => ({
  id: 'c-eliz', numero: '2026080001', status: 'ATIVO', contaId: 'conta-1', dataAssinatura: D('2026-08-16'),
  valorTotal: dec(184448), valorParcelaInicial: dec(997), taxaMultaAtraso: dec(2), taxaJurosAtraso: dec(1),
  conta: { titular: { nome: 'Elizabete Martins Rosa', cpfCnpj: '973.225.127-15' } },
  ativo: { descricao: 'Hyundai HB20S 2024/2025', placa: 'SJD1G12' },
  parcelas: parcelas.map((p) => ({ dataVencimento: D(p.v), status: p.status, acordoId: null, valorNominal: dec(997) })),
});
const parcelaAberta = (id: string, contratoId: string, numero: string, v: string, valor = 997, descricao = 'Compra parcelada') => ({
  id, numero: Number(id.replace(/\D/g, '')) || 1, totalParcelas: 183, dataVencimento: D(v), valorNominal: dec(valor), valorPago: null,
  itemContratadoId: `item-${contratoId}`, itemContratado: { descricao }, contrato: { id: contratoId, numero },
});

beforeEach(() => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] }).setSystemTime(new Date('2026-12-01T15:00:00Z'));
  jest.spyOn(fs, 'writeFile').mockResolvedValue();
  jest.spyOn(fs, 'mkdir').mockResolvedValue(undefined);
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('ProtestoService.preparar (doc 02 §35.3)', () => {
  const notificacao = { id: 'n-1', contratoId: 'c-eliz', dataNotificacao: D('2026-11-30'), protestos: [] };

  it('protesta só a dívida do carro: o que venceu até a notificação no cronograma do contrato, menos o já protestado; demonstrativo vai à ZapSign só pela Azit', async () => {
    const m = montar();
    m.db.contratoCredito.findFirst.mockResolvedValue(contratoElizabete([
      { v: '2026-10-19', status: 'PAGA' }, { v: '2026-10-26', status: null }, { v: '2026-11-02', status: null },
      { v: '2026-11-09', status: null }, { v: '2026-11-30', status: null }, { v: '2026-12-07', status: null },
    ]));
    m.db.protesto.findFirst.mockResolvedValue(null);
    m.db.notificacaoExtrajudicial.findFirst.mockResolvedValue(notificacao);
    m.db.parcela.findMany.mockResolvedValue([
      parcelaAberta('p2', 'c-eliz', '2026080001', '2026-10-26'),
      parcelaAberta('p3', 'c-eliz', '2026080001', '2026-11-02'),
      parcelaAberta('p4', 'c-eliz', '2026080001', '2026-11-09'),
      parcelaAberta('p5', 'c-eliz', '2026080001', '2026-11-30'),
      parcelaAberta('p6', 'c-eliz', '2026080001', '2026-12-07'), // depois da notificação: fica de fora
    ]);
    m.db.protesto.findMany.mockResolvedValue([{ parcelaIds: ['p2'] }]); // já protestada antes
    m.db.protesto.create.mockResolvedValue({ id: 'prot-1' });
    m.db.protesto.findFirst.mockResolvedValueOnce(null).mockResolvedValue({
      id: 'prot-1', contratoId: 'c-eliz', situacao: 'AGUARDANDO_ASSINATURA', criadoPor: 'u1', itens: [], atualizacao: {}, valor: dec(3141),
      dataCorte: D('2026-11-30'), dataEmissao: D('2026-08-16'), dataVencimento: D('2026-11-30'), demonstrativoSignatarios: [], demonstrativoSimulado: false,
      faltas: null, createdAt: new Date(), contrato: { numero: '2026080001', conta: { titular: { id: 't1', nome: 'Elizabete Martins Rosa' } }, ativo: { placa: 'SJD1G12' } },
    });

    await m.service.preparar('c-eliz', { notificacaoId: 'n-1' }, 'u1');

    const dados = m.db.protesto.create.mock.calls[0][0].data;
    // A busca é no cronograma DESTE contrato (reembolsos e outros contratos da conta ficam de fora).
    expect(m.db.parcela.findMany.mock.calls[0][0].where).toMatchObject({ contratoId: 'c-eliz', status: null, acordoId: null });
    expect(m.db.protesto.findMany.mock.calls[0][0].where).toMatchObject({ contratoId: 'c-eliz' });
    expect(dados.parcelaIds).toEqual(['p3', 'p4', 'p5']);
    expect(Number(dados.valor)).toBe(997 * 3);
    expect(dados.dataEmissao).toEqual(D('2026-08-16')); // celebração do contrato
    expect(dados.dataVencimento).toEqual(D('2026-11-30')); // última incluída
    expect(dados.itens.map((i: { item: string }) => i.item)).toEqual(['Parcela 3/183', 'Parcela 4/183', 'Parcela 5/183']);
    expect(dados.atualizacao.multa).toBe(Math.round(997 * 3 * 100 * 0.02));
    const envio = m.zapSign.criarDocumentoPdf.mock.calls[0][0];
    expect(envio.externalId).toBe('protesto:prot-1');
    expect(envio.signatarios).toEqual([expect.objectContaining({ papel: 'azit', nome: 'João Pedro Pires Vargas', qualificacao: 'credora', envioWhatsapp: true })]);
    expect(m.db.protesto.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ demonstrativoDocToken: 'doc-123', demonstrativoSimulado: false }) }));
  });

  it('quem pagou parcela mais recente que a atrasada não é protestado (modelo antigo de fatura)', async () => {
    const m = montar();
    m.db.contratoCredito.findFirst.mockResolvedValue(contratoElizabete([{ v: '2026-09-01', status: null }, { v: '2026-11-24', status: 'PAGA' }]));
    await expect(m.service.preparar('c-eliz', { notificacaoId: 'n-1' }, 'u1')).rejects.toMatchObject({ response: { erro: 'fora_da_regra' } });
    expect(m.db.protesto.create).not.toHaveBeenCalled();
  });

  it('notificação que já serviu a um protesto não serve a outro', async () => {
    const m = montar();
    m.db.contratoCredito.findFirst.mockResolvedValue(contratoElizabete([{ v: '2026-10-26', status: null }]));
    m.db.protesto.findFirst.mockResolvedValue(null);
    m.db.notificacaoExtrajudicial.findFirst.mockResolvedValue({ ...notificacao, protestos: [{ id: 'prot-0' }] });
    await expect(m.service.preparar('c-eliz', { notificacaoId: 'n-1' }, 'u1')).rejects.toMatchObject({ response: { erro: 'notificacao_usada' } });
  });

  it('ZapSign falhou: o protesto não fica pela metade', async () => {
    const m = montar();
    m.db.contratoCredito.findFirst.mockResolvedValue(contratoElizabete([{ v: '2026-10-26', status: null }]));
    m.db.protesto.findFirst.mockResolvedValue(null);
    m.db.notificacaoExtrajudicial.findFirst.mockResolvedValue(notificacao);
    m.db.parcela.findMany.mockResolvedValue([parcelaAberta('p2', 'c-eliz', '2026080001', '2026-10-26')]);
    m.db.protesto.create.mockResolvedValue({ id: 'prot-2' });
    m.zapSign.criarDocumentoPdf.mockRejectedValue(new Error('HTTP 401'));
    await expect(m.service.preparar('c-eliz', { notificacaoId: 'n-1' }, 'u1')).rejects.toMatchObject({ response: { erro: 'demonstrativo_falhou' } });
    expect(m.db.protesto.delete).toHaveBeenCalledWith({ where: { id: 'prot-2' } });
  });
});

describe('demonstrativo assinado → anexo (doc 02 §35.4–§35.5)', () => {
  const protesto = {
    id: 'prot-1', contratoId: 'c-eliz', situacao: 'AGUARDANDO_ASSINATURA', demonstrativoDocToken: 'doc-123', demonstrativoSimulado: false,
    demonstrativoRef: 'prot-1-demonstrativo.pdf', demonstrativoAssinadoRef: null,
  };

  it('token que não é de protesto: devolve false para o webhook seguir adiante', async () => {
    const m = montar();
    m.db.protesto.findFirst.mockResolvedValue(null);
    await expect(m.service.processarEventoZapSign({ event_type: 'doc_signed', token: 'outro' })).resolves.toBe(false);
  });

  it('assinado: baixa o PDF da ZapSign e, sem CRLV, para em "Faltam documentos" dizendo o que falta', async () => {
    const m = montar();
    jest.spyOn(fs, 'readFile').mockImplementation(async (c) => (String(c).includes('notificacao') ? Buffer.from('%PDF-notif') : String(c).includes('assinado') ? Buffer.from('%PDF-assinado') : Buffer.from('%PDF-social')));
    m.db.protesto.findFirst
      .mockResolvedValueOnce(protesto) // evento
      .mockResolvedValueOnce({ ...protesto, situacao: 'AGUARDANDO_DOCUMENTOS', demonstrativoAssinadoRef: 'prot-1-demonstrativo-assinado.pdf', notificacao: { arquivoRef: 'notificacao-n-1.pdf' }, contrato: { id: 'c-eliz', numero: '2026080001', propostaPacoteId: null, legadoCasoId: null, ativoId: 'a-1', conta: { titular: { nome: 'Elizabete', cpfCnpj: '1' } }, ativo: { descricao: 'HB20S', placa: 'SJD1G12' } } })
      .mockResolvedValue({ ...protesto, situacao: 'AGUARDANDO_DOCUMENTOS', criadoPor: 'u1', itens: [], atualizacao: {}, valor: dec(1), dataCorte: D('2026-11-30'), dataEmissao: D('2026-08-16'), dataVencimento: D('2026-11-30'), faltas: [], createdAt: new Date(), contrato: { numero: '2026080001', conta: { titular: { id: 't1', nome: 'Elizabete' } }, ativo: { placa: 'SJD1G12' } } });
    m.db.parametroEmpresa.findFirst.mockResolvedValue({ contratoSocialRef: 'social.pdf' });

    await expect(m.service.processarEventoZapSign({ event_type: 'doc_signed', token: 'doc-123' })).resolves.toBe(true);

    expect(m.zapSign.baixarArquivo).toHaveBeenCalledWith('https://zapsign/assinado.pdf');
    const ultima = m.db.protesto.update.mock.calls.at(-1)![0].data;
    expect(ultima.situacao).toBe('AGUARDANDO_DOCUMENTOS');
    expect(ultima.faltas).toEqual([expect.stringContaining('CRLV do veículo SJD1G12')]);
  });

  it('com todas as peças: junta as 6 na ordem e fica "A enviar"', async () => {
    const m = montar();
    jest.spyOn(fs, 'readFile').mockResolvedValue(Buffer.from('%PDF-peca'));
    m.db.protesto.findFirst
      .mockResolvedValueOnce({ ...protesto, situacao: 'AGUARDANDO_DOCUMENTOS', demonstrativoAssinadoRef: 'a.pdf', notificacao: { arquivoRef: 'n.pdf' }, contrato: { id: 'c-eliz', numero: '2026080001', propostaPacoteId: null, legadoCasoId: null, ativoId: 'a-1', conta: { titular: { nome: 'Elizabete', cpfCnpj: '1' } }, ativo: { descricao: 'HB20S', placa: 'SJD1G12' } } })
      .mockResolvedValue({ ...protesto, situacao: 'A_ENVIAR', criadoPor: 'u1', itens: [], atualizacao: {}, valor: dec(1), dataCorte: D('2026-11-30'), dataEmissao: D('2026-08-16'), dataVencimento: D('2026-11-30'), faltas: null, anexoRef: 'x', anexoPaginas: 6, createdAt: new Date(), contrato: { numero: '2026080001', conta: { titular: { id: 't1', nome: 'Elizabete' } }, ativo: { placa: 'SJD1G12' } } });
    m.db.parametroEmpresa.findFirst.mockResolvedValue({ contratoSocialRef: 'social.pdf' });
    m.db.ativoDocumento.findFirst.mockResolvedValue({ id: 'crlv-1' });

    const r = await m.service.montarAnexo('prot-1', 'u1');

    const dados = m.db.protesto.update.mock.calls.at(-1)![0].data;
    expect(dados).toMatchObject({ situacao: 'A_ENVIAR', anexoPaginas: 6, anexoRef: 'prot-1-anexo.pdf' });
    expect(r.situacao).toBe('A enviar');
  });
});

describe('andamento (doc 02 §35.6)', () => {
  const base = { id: 'prot-1', contratoId: 'c-eliz', demonstrativoDocToken: 'doc-123', demonstrativoSimulado: false };

  it('não pula etapa: de "A enviar" não vai direto a "Protestado"', async () => {
    const m = montar();
    m.db.protesto.findFirst.mockResolvedValue({ ...base, situacao: 'A_ENVIAR' });
    await expect(m.service.atualizarSituacao('prot-1', { situacao: 'PROTESTADO', data: '2026-12-01' }, 'u1')).rejects.toMatchObject({ response: { erro: 'transicao_invalida' } });
  });

  it('enviado à CENPROT guarda a data e o protocolo', async () => {
    const m = montar();
    m.db.protesto.findFirst.mockResolvedValueOnce({ ...base, situacao: 'A_ENVIAR' }).mockResolvedValue({
      ...base, situacao: 'ENVIADO', criadoPor: 'u1', itens: [], atualizacao: {}, valor: dec(1), dataCorte: D('2026-11-30'), dataEmissao: D('2026-08-16'), dataVencimento: D('2026-11-30'),
      faltas: null, enviadoEm: D('2026-12-01'), protocoloCenprot: 'CEN-998877', createdAt: new Date(), contrato: { numero: '2026080001', conta: { titular: { id: 't1', nome: 'Elizabete' } }, ativo: { placa: 'SJD1G12' } },
    });
    const r = await m.service.atualizarSituacao('prot-1', { situacao: 'ENVIADO', data: '2026-12-01', protocolo: ' CEN-998877 ' }, 'u1');
    expect(m.db.protesto.update.mock.calls[0][0].data).toMatchObject({ situacao: 'ENVIADO', enviadoEm: D('2026-12-01'), protocoloCenprot: 'CEN-998877' });
    expect(r).toMatchObject({ situacao: 'Enviado', protocolo: 'CEN-998877' });
  });

  it('cancelar enquanto aguarda assinatura apaga o documento na ZapSign', async () => {
    const m = montar();
    m.db.protesto.findFirst.mockResolvedValueOnce({ ...base, situacao: 'AGUARDANDO_ASSINATURA' }).mockResolvedValue({
      ...base, situacao: 'CANCELADO', criadoPor: 'u1', itens: [], atualizacao: {}, valor: dec(1), dataCorte: D('2026-11-30'), dataEmissao: D('2026-08-16'), dataVencimento: D('2026-11-30'),
      faltas: null, createdAt: new Date(), contrato: { numero: '2026080001', conta: { titular: { id: 't1', nome: 'Elizabete' } }, ativo: { placa: 'SJD1G12' } },
    });
    await m.service.atualizarSituacao('prot-1', { situacao: 'CANCELADO', data: '2026-12-01' }, 'u1');
    expect(m.zapSign.cancelarDocumento).toHaveBeenCalledWith('doc-123');
  });
});

describe('notificação registrada (doc 02 §35.1)', () => {
  it('registrar a notificação inicia a recuperação quando ainda não havia', async () => {
    const m = montar();
    m.db.contratoCredito.findFirst
      .mockResolvedValueOnce({ id: 'c-eliz', numero: '2026080001', status: 'ATIVO', ativoId: 'a-1', recuperacaoIniciadaEm: null })
      .mockResolvedValue({ id: 'c-eliz', status: 'ATIVO', ativoId: 'a-1', parcelas: [] });
    m.db.notificacaoExtrajudicial.create.mockResolvedValue({ id: 'n-1' });
    const pdf = `data:application/pdf;base64,${Buffer.from('%PDF-1.7 ' + 'x'.repeat(200)).toString('base64')}`;

    await m.service.registrarNotificacao('c-eliz', { nome: 'NOTIFICAÇÃO ELIZABETE.pdf', conteudo: pdf, dataNotificacao: '2026-11-30' }, 'u1');

    expect(m.db.notificacaoExtrajudicial.create.mock.calls[0][0].data).toMatchObject({ origem: 'registrada', dataNotificacao: D('2026-11-30') });
    expect(m.db.contratoCredito.update).toHaveBeenCalledWith({ where: { id: 'c-eliz' }, data: { recuperacaoIniciadaEm: new Date('2026-11-30T15:00:00.000Z') } });
  });

  it('não aceita arquivo que não é PDF', async () => {
    const m = montar();
    m.db.contratoCredito.findFirst.mockResolvedValue({ id: 'c-eliz', numero: '2026080001', status: 'ATIVO', ativoId: 'a-1', recuperacaoIniciadaEm: null });
    const png = Buffer.from('\x89PNG' + 'x'.repeat(200)).toString('base64');
    await expect(m.service.registrarNotificacao('c-eliz', { nome: 'print.png', conteudo: png, dataNotificacao: '2026-11-30' }, 'u1')).rejects.toMatchObject({ response: { erro: 'nao_e_pdf' } });
  });
});

describe('documento do devedor no demonstrativo (homolog 01/12)', () => {
  it('o cadastro guarda só dígitos: o demonstrativo mostra com máscara', () => {
    expect(documentoDoDevedor('97322512715')).toBe('CPF 973.225.127-15');
    expect(documentoDoDevedor('973.225.127-15')).toBe('CPF 973.225.127-15');
    expect(documentoDoDevedor('57265780000119')).toBe('CNPJ 57.265.780/0001-19');
  });
});
