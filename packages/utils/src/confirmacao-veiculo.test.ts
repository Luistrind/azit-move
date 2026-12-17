import { describe, expect, it } from 'vitest';
import { confirmacaoVeiculoDireta, rotuloMotivoTrocaVeiculo, situacaoVeiculoProposta } from './confirmacao-veiculo';

// Doc 02 §31.7 (decisão Luís 16/12): fluxo único de confirmação do veículo.
describe('confirmação do veículo', () => {
  it('situação: pedido na Central vence; depois confirmado; senão aguardando', () => {
    expect(situacaoVeiculoProposta({ veiculoConferidoEm: null, pedidoPendente: false })).toBe('aguardando_confirmacao');
    expect(situacaoVeiculoProposta({ veiculoConferidoEm: null, pedidoPendente: true })).toBe('aguardando_aprovacao');
    expect(situacaoVeiculoProposta({ veiculoConferidoEm: '2026-12-16', pedidoPendente: false })).toBe('confirmado');
    // Troca depois de confirmado: a formalização espera a decisão.
    expect(situacaoVeiculoProposta({ veiculoConferidoEm: '2026-12-16', pedidoPendente: true })).toBe('aguardando_aprovacao');
  });

  it('direta só com o mesmo carro e o mesmo preço', () => {
    const base = { ativoEscolhidoId: 'a1', ativoDaPropostaId: 'a1', valorVendaAtual: 6_230_000, valorAvistaAprovado: 6_230_000 };
    expect(confirmacaoVeiculoDireta(base)).toBe(true);
    expect(confirmacaoVeiculoDireta({ ...base, ativoEscolhidoId: 'a2' })).toBe(false);
    expect(confirmacaoVeiculoDireta({ ...base, valorVendaAtual: 6_490_000 })).toBe(false);
    // Lista de espera: a base é a referência, não há carro na proposta.
    expect(confirmacaoVeiculoDireta({ ...base, ativoDaPropostaId: null })).toBe(false);
    expect(confirmacaoVeiculoDireta({ ...base, valorVendaAtual: null })).toBe(false);
  });

  it('rótulo do motivo', () => {
    expect(rotuloMotivoTrocaVeiculo('carro_indisponivel')).toBe('Carro vendido ou indisponível');
    expect(rotuloMotivoTrocaVeiculo('outro', ' cliente mudou de cidade ')).toBe('Outro: cliente mudou de cidade');
  });
});
