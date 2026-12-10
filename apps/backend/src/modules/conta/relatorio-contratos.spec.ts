import { Prisma } from '@prisma/client';
import { CABECALHO_RELATORIO_CONTRATOS, ContratoDoRelatorio, csvRelatorioContratos, modeloDoAtivo, situacaoDoContrato } from './relatorio-contratos';

const base = (o: Partial<ContratoDoRelatorio> = {}): ContratoDoRelatorio => ({
  numero: '2026120001',
  status: 'ATIVO',
  motivoEncerramento: null,
  dataAssinatura: new Date('2026-12-10T00:00:00.000Z'),
  valorTotal: new Prisma.Decimal('173927.11'),
  titular: 'Elizabete Souza',
  ativo: {
    descricao: 'FIAT MOBI LIKE 2026',
    marca: null,
    modelo: null,
    anoModelo: 2026,
    placa: 'TXB6E04',
    valorVenda: new Prisma.Decimal('66621'),
    valorAquisicao: new Prisma.Decimal('58000.5'),
  },
  ...o,
});

describe('relatório de contratos da carteira (CSV)', () => {
  it('cabeçalho com as 10 colunas escolhidas pelo Luís, separadas por ";"', () => {
    const [cab] = csvRelatorioContratos([]).split('\r\n');
    expect(cab).toBe('Contrato;Modelo;Ano modelo;Placa;FIPE;Valor aquisição;Cliente;Data;Situação;Valor contrato');
    expect(CABECALHO_RELATORIO_CONTRATOS).toHaveLength(10);
  });

  it('linha no padrão do Excel em português: vírgula decimal sem milhar e data DD/MM/AAAA', () => {
    const [, linha] = csvRelatorioContratos([base()]).split('\r\n');
    expect(linha).toBe('2026120001;FIAT MOBI LIKE 2026;2026;TXB6E04;66621,00;58000,50;Elizabete Souza;10/12/2026;Ativo;173927,11');
  });

  it('data gravada como instante vira o dia no fuso do Brasil, não em UTC (Regra 15)', () => {
    const [, linha] = csvRelatorioContratos([base({ dataAssinatura: new Date('2026-12-11T01:30:00.000Z') })]).split('\r\n');
    expect(linha.split(';')[7]).toBe('10/12/2026');
  });

  it('valores ausentes ficam em branco, sem "0,00" inventado', () => {
    const c = base();
    c.ativo = { ...c.ativo, valorAquisicao: null, valorVenda: null, placa: null, anoModelo: null };
    const col = csvRelatorioContratos([c]).split('\r\n')[1].split(';');
    expect([col[2], col[3], col[4], col[5]]).toEqual(['', '', '', '']);
  });

  it('situação: fase e, no encerrado, o motivo', () => {
    expect(situacaoDoContrato({ status: 'ATIVO', motivoEncerramento: null })).toBe('Ativo');
    expect(situacaoDoContrato({ status: 'ENCERRADO', motivoEncerramento: 'QUITACAO' })).toBe('Encerrado · Quitação');
    expect(situacaoDoContrato({ status: 'ENCERRADO', motivoEncerramento: 'NOVACAO' })).toBe('Encerrado · Novação');
    expect(situacaoDoContrato({ status: 'AGUARDANDO_PAGAMENTO_INICIAL', motivoEncerramento: null })).toBe('Aguardando pagamento inicial');
  });

  it('modelo: marca + modelo quando cadastrados; senão a descrição', () => {
    expect(modeloDoAtivo({ ...base().ativo, marca: 'Fiat', modelo: 'Mobi Like 1.0' })).toBe('Fiat Mobi Like 1.0');
    expect(modeloDoAtivo(base().ativo)).toBe('FIAT MOBI LIKE 2026');
  });

  it('nome com ";" ou aspas não quebra a coluna', () => {
    const col = csvRelatorioContratos([base({ titular: 'Ana "Nina"; Silva' })]).split('\r\n')[1];
    expect(col).toContain(';"Ana ""Nina""; Silva";');
  });
});
