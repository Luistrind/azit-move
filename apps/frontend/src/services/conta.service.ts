import { dataHojeBrasil } from '@azit/utils';
import { api } from '../lib/api';

// Carteira consolidada por titular/conta (Doc 2: arquitetura centrada no titular).
export interface PosicaoConta {
  contaId: string;
  titularId: string;
  titular: string;
  cpfCnpj: string;
  contratosAtivos: number;
  contratosTotal: number;
  saldoDevedor: number; // centavos
  valorEmAtraso: number; // centavos
  faturasVencidas: number;
  bloqueada: boolean;
  situacao: 'em_dia' | 'em_atraso' | 'em_acordo' | 'bloqueada' | 'sem_contrato_ativo';
}

// Resumo da grade de clientes (doc 02 §27.8): valor sob gestão a VALOR PRESENTE
// (mesma conta da quitação antecipada) e nominal de referência.
export interface ResumoCarteira {
  contas: number;
  contasEmAtraso: number;
  contasBloqueadas: number;
  // Contas da grade sem contrato ATIVO (encerradas ou em formalização) — fora de `contas`.
  contasSemContratoAtivo: number;
  contratosAtivos: number;
  valorSobGestaoPresente: number; // centavos
  valorSobGestaoNominal: number; // centavos
  valorEmAtraso: number; // centavos
  // Contratos que não se deixaram avaliar e entraram pelo nominal em aberto.
  contratosSemValorPresente?: number;
}

export const contaService = {
  async resumo(): Promise<ResumoCarteira> {
    const { data } = await api.get<ResumoCarteira>('/api/v1/contas/carteira/resumo');
    return data;
  },
  // Relatório de contratos de veículo (CSV para o Excel) — tela Clientes da carteira.
  async baixarRelatorioContratos(): Promise<void> {
    const resp = await api.get('/api/v1/contas/carteira/relatorio-contratos', { responseType: 'blob' });
    // O Content-Disposition não chega ao navegador (CORS não o expõe): o nome
    // se monta aqui, com o dia no fuso do Brasil (Regra 15).
    const nome = `contratos-carteira-${dataHojeBrasil()}.csv`;
    const url = URL.createObjectURL(resp.data as Blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = nome;
    a.click();
    URL.revokeObjectURL(url);
  },
  async carteira(): Promise<PosicaoConta[]> {
    const { data } = await api.get<PosicaoConta[]>('/api/v1/contas/carteira');
    return data;
  },
};
