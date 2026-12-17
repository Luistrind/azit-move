import { api } from '../lib/api';
import type { AlertaPreparacao } from './ativo.service';

// Análise de Cadastro F1 (Requisitos v0.2). Valores em centavos.
export interface ParticipanteAnalise {
  titularId: string; nome: string; papel: string;
  rendaDeclarada: number; rendaPresumida: number; rendaApurada: number | null;
  rendaParcialmenteComprovada: boolean; identidadeValidada: boolean; cnhValida: boolean;
  documentoAlternativo: boolean; atividadeComprovada: boolean; evidenciaAtividade: string | null;
  processosRelevantes: boolean; observacoes: string | null; autorizacaoRegistrada: boolean;
  // Origem de cada preenchimento (sistema ou analista — decisão 28/10/2026).
  rendaApuradaOrigem: string | null; identidadeValidadaOrigem: string | null; cnhValidaOrigem: string | null;
  // Sugestão de COC-06 a partir da consulta de processos (nunca marca sozinha).
  processosSugestao: { sugerir: boolean; motivo: string; processos: { numero: string | null; assunto: string; poloPassivo: boolean | null; status: string | null }[]; consultaEm: string } | null;
}
export interface CriterioAnalise {
  chave: string; titularId?: string; situacao: 'alcada' | 'complemento' | 'cocad';
  codigo?: string; valorObservado?: string; bloqueiaAprovacaoDireta: boolean;
  bloqueiaFormalizacao?: boolean; descricao: string;
}
// Resumo do assistente de análise (IA — 14/09): apoio ao analista.
export interface ResumoIaAnalise {
  status: 'gerando' | 'concluido' | 'falha' | 'nao_configurado';
  texto?: string;
  modelo?: string;
  geradoEm?: string;
  erro?: string;
  insumos?: { consultas: number; documentos: number; documentosIgnorados: number };
}

export interface ParecerAnalise {
  tipo: string | null; texto: string; codigos: string[];
  comprometimento: number | null; parcelaMensalEquivalente: number | null;
  emitidoEm: string; emitidoPor: string;
}

export type VeiculoDossie =
  | {
      tipo: 'ativo';
      id: string; descricao: string; marca: string | null; modelo: string | null; anoFabricacao: number | null; anoModelo: number | null; idadeAnos: number | null;
      placa: string | null; quilometragemEntrada: number | null; origem: string | null; valorVenda: number | null; fipeModelo: string | null; fipeReferencia: string | null;
      status: string; novoNaOperacao: boolean; jaRecuperado: boolean;
      contratosAnteriores: { id: string; numero: string; status: string; motivoEncerramento: string | null; recuperado: boolean; cliente: string; inicio: string }[];
      // Carro ainda em preparação (doc 02 §25.8): o contrato só sai depois de pronto.
      preparacao?: AlertaPreparacao | null;
    }
  | { tipo: 'referencia'; marca: string; modelo: string; anoModelo: number; valorFipe: number; fipeReferencia: string; consultadoEm: string };

export interface DossieAnalise {
  id: string; propostaId: string; status: string; politicaVersao: string;
  // Parecer do analista (o mais recente) e o histórico — quem decide precisa lê-lo.
  parecer: ParecerAnalise | null;
  pareceres: ParecerAnalise[];
  // Observação do vendedor no envio da proposta (passo 10 do atendimento).
  observacaoVendedor: string | null;
  // Bloco Veículo (doc 02 §31.2): ativo real ou referência FIPE.
  veiculo: VeiculoDossie | null;
  // Conferência do carro real atribuído a uma proposta da lista de espera (§31.4).
  conferenciaVeiculo: {
    propostaId: string;
    pendente: boolean;
    aprovacaoId?: string | null;
    atribuidoEm: string;
    conferidoEm: string | null;
    parcelaAprovada: number;
    ajuste: {
      ativoRotulo?: string; valorAvista?: number; valorFipeReferencia?: number | null; parcelaBase?: number; adicionalProtecao?: number;
      valorParcela?: number; numeroParcelas?: number; foraParametro?: boolean; foraParametroMotivo?: string | null; camada1Renovada?: string | null;
    } | null;
  } | null;
  resumoIa: ResumoIaAnalise | null;
  condutorPrincipalTitularId: string | null;
  parcelaMensalEquivalente: number; comprometimento: number | null;
  participantes: ParticipanteAnalise[];
  consultas: { id: string; titularId: string; titularNome: string | null; tipo: string; fornecedor: string; protocolo: string | null; dataConsulta: string; situacao: string; motivoFalha: string | null; tentativas: number; resultado: Record<string, unknown> | null; valida: boolean }[];
  // Documentos anexados na proposta (decisão 08/08 Q4) — CNH + complementares.
  documentosProposta: { id: string; titularId: string; tipo: string; nome: string; anexadoEm: string }[];
  pendencias: { id: string; titularId: string | null; codigo: string; descricao: string; prazo: string | null; situacao: string }[];
  ressalvas: { id: string; tipo: string; condicao: string; prazo: string | null; situacao: string }[];
  alertasFraude: { id: string; nivel: string; descricao: string; resolvidoEm: string | null }[];
  criterios: CriterioAnalise[];
  aprovacaoDiretaPermitida: boolean; alcadaMinima: string;
  pacoteMinimo: { item: string; ok: boolean }[];
  transicoes: { de: string | null; para: string; motivo: string | null; createdAt: string }[];
}

export interface AnaliseResumo {
  id: string;
  propostaId: string;
  status: string;
  titular: string;
  comprometimento: number | null;
  criadaEm: string;
  atualizadaEm: string;
}

export const analiseService = {
  async listar(): Promise<AnaliseResumo[]> {
    const { data } = await api.get<AnaliseResumo[]>('/api/v1/analises');
    return data;
  },
  async iniciar(propostaId: string): Promise<DossieAnalise> {
    const { data } = await api.post(`/api/v1/propostas/${propostaId}/analise`);
    return data;
  },
  async dossie(id: string): Promise<DossieAnalise> {
    const { data } = await api.get(`/api/v1/analises/${id}`);
    return data;
  },
  async porProposta(propostaId: string): Promise<DossieAnalise> {
    // iniciar é idempotente: devolve a existente
    return this.iniciar(propostaId);
  },
  async atualizarParticipante(id: string, titularId: string, body: Record<string, unknown>): Promise<DossieAnalise> {
    const { data } = await api.patch(`/api/v1/analises/${id}/participantes/${titularId}`, body);
    return data;
  },
  async definirCondutor(id: string, titularId: string): Promise<DossieAnalise> {
    const { data } = await api.post(`/api/v1/analises/${id}/condutor/${titularId}`);
    return data;
  },
  async registrarAutorizacao(id: string, titularId: string): Promise<DossieAnalise> {
    const { data } = await api.post(`/api/v1/analises/${id}/autorizacoes/${titularId}`, {});
    return data;
  },
  // Repete a Camada 1 no birô (consome franquia quando as credenciais são reais).
  async repetirCamada1(id: string): Promise<DossieAnalise> {
    const { data } = await api.post<DossieAnalise>(`/api/v1/analises/${id}/camada1`, {});
    return data;
  },
  // Camada 2 via Marketplace da BigDataCorp (pago por chamada, fora da franquia).
  // Gatilho único: dispara todas as consultas da 2ª camada ainda não válidas.
  async consultarBiroTodas(id: string, titularId?: string): Promise<DossieAnalise> {
    const { data } = await api.post(`/api/v1/analises/${id}/consultar-biro-todas`, titularId ? { titularId } : {});
    return data;
  },
  // (Re)gera o resumo do assistente (IA) — roda em fila; a tela acompanha.
  async gerarResumoIa(id: string): Promise<void> {
    await api.post(`/api/v1/analises/${id}/resumo-ia`, {});
  },
  async consultarBiro(
    id: string,
    tipo: 'score_quod' | 'restritivos' | 'boavista_score' | 'score_positivo' | 'distribuicao_processos' | 'processos' | 'kyc',
    titularId?: string,
  ): Promise<DossieAnalise> {
    const { data } = await api.post<DossieAnalise>(`/api/v1/analises/${id}/consultar-biro`, { tipo, titularId });
    return data;
  },
  async registrarConsulta(id: string, body: Record<string, unknown>): Promise<DossieAnalise> {
    const { data } = await api.post(`/api/v1/analises/${id}/consultas`, body);
    return data;
  },
  async criarPendencia(id: string, body: { titularId?: string; codigo: string; descricao: string }): Promise<DossieAnalise> {
    const { data } = await api.post(`/api/v1/analises/${id}/pendencias`, body);
    return data;
  },
  async cumprirPendencia(id: string, pendenciaId: string): Promise<DossieAnalise> {
    const { data } = await api.post(`/api/v1/analises/${id}/pendencias/${pendenciaId}/cumprir`);
    return data;
  },
  async transicionar(id: string, para: string): Promise<DossieAnalise> {
    const { data } = await api.post(`/api/v1/analises/${id}/transicao`, { para });
    return data;
  },
  async emitirParecer(id: string, body: { tipo: string; texto: string; codigos: string[] }): Promise<DossieAnalise> {
    const { data } = await api.post(`/api/v1/analises/${id}/parecer`, body);
    return data;
  },
  // Justificativa obrigatória quando há critérios COC (decisão 2026-08-15:
  // a recomendação de comitê é do sistema, a decisão é do analista).
  async aprovar(id: string, justificativa?: string): Promise<DossieAnalise> {
    const { data } = await api.post(`/api/v1/analises/${id}/aprovar`, justificativa ? { justificativa } : {});
    return data;
  },
  async submeterCocad(id: string, recomendacao: string): Promise<DossieAnalise> {
    const { data } = await api.post(`/api/v1/analises/${id}/cocad`, { recomendacao });
    return data;
  },
  async aprovarComRessalvas(id: string, ressalvas: { tipo: string; condicao: string }[]): Promise<DossieAnalise> {
    const { data } = await api.post(`/api/v1/analises/${id}/cocad/ressalvas`, { ressalvas });
    return data;
  },
  async validarRessalva(id: string, ressalvaId: string): Promise<DossieAnalise> {
    const { data } = await api.post(`/api/v1/analises/${id}/ressalvas/${ressalvaId}/validar`, {});
    return data;
  },
  async naoAprovar(id: string, codigo: string, justificativa: string): Promise<DossieAnalise> {
    const { data } = await api.post(`/api/v1/analises/${id}/nao-aprovar`, { codigo, justificativa });
    return data;
  },
  async encerrar(id: string, motivo: string): Promise<DossieAnalise> {
    const { data } = await api.post(`/api/v1/analises/${id}/encerrar`, { motivo });
    return data;
  },
  async liberar(id: string): Promise<DossieAnalise> {
    const { data } = await api.post(`/api/v1/analises/${id}/liberar`);
    return data;
  },
};
