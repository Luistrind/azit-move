import { api } from '../lib/api';
import { lerComoDataUrl } from './dossie.service';

// Notificação extrajudicial e protesto na CENPROT (doc 02 §35). Valores em
// centavos; datas 'YYYY-MM-DD'.

export type SituacaoProtestoChave = 'AGUARDANDO_ASSINATURA' | 'AGUARDANDO_DOCUMENTOS' | 'A_ENVIAR' | 'ENVIADO' | 'PROTESTADO' | 'PAGO_CARTORIO' | 'CANCELADO';

export interface Protesto {
  id: string;
  contratoId: string;
  contrato: { numero: string; titularId: string; titular: string; placa: string | null };
  situacao: string; // rótulo (SituacaoProtesto de @azit/types)
  situacaoChave: SituacaoProtestoChave;
  encerrado: boolean;
  dataCorte: string;
  cenprot: { valor: number; emissao: string; vencimento: string };
  itens: { parcelaId: string; contrato: string; item: string; vencimento: string; valor: number }[];
  atualizacao: { data: string; multa: number; atualizacao: number; total: number };
  demonstrativo: { assinadoEm: string | null; simulado: boolean; linkAssinatura: string | null; signatario: string | null };
  anexo: { paginas: number | null; geradoEm: string | null } | null;
  faltas: string[];
  protocolo: string | null;
  enviadoEm: string | null;
  protestadoEm: string | null;
  encerradoEm: string | null;
  observacao: string | null;
  criadoEm: string;
  criadoPor: string | null;
}

export interface NotificacaoExtrajudicial {
  id: string;
  origem: 'registrada' | 'gerada';
  data: string;
  enviadaEm: string | null;
  arquivoNome: string;
  observacao: string | null;
  registradaPor: string | null;
  registradaEm: string;
  usada: boolean; // já serviu a um protesto
  // Gerada pelo sistema (§35.1, F2): só vale para o protesto depois da assinatura da Azit.
  situacao: 'registrada' | 'aguardando_assinatura' | 'assinada';
  valePara: boolean;
  assinadaEm: string | null;
  valor: number | null; // débito informado na notificação (centavos)
  semanasAtraso: number | null;
  simulado: boolean;
  signatario: string | null;
  linkAssinatura: string | null;
}

export interface ProtestoDoContrato {
  podeRegistrarNotificacao: boolean;
  podeGerarNotificacao: boolean;
  avaliacao: {
    disponivel: boolean;
    diasAtraso: number;
    maisAntiga: string | null;
    pagouMaisRecente: boolean;
    ultimaPaga: string | null;
    semPagarDesde: string | null;
    diasSemPagar: number;
    diasMinimos: number;
  };
  notificacoes: NotificacaoExtrajudicial[];
  protestos: Protesto[];
}

export interface LinhaParaProtestar {
  contratoId: string;
  numero: string;
  titularId: string;
  titular: string;
  veiculo: string;
  diasAtraso: number;
  maisAntiga: string | null;
  semPagarDesde: string | null;
  diasSemPagar: number;
  emRecuperacao: boolean;
  notificacao: { id: string; data: string } | null;
  protestoEmAndamento: { id: string; situacao: string } | null;
  etapa: 'falta_notificacao' | 'notificacao_em_assinatura' | 'pronto' | 'em_andamento';
}

export interface ParaProtestar {
  hoje: string;
  diasMinimos: number;
  lista: LinhaParaProtestar[];
  fora: { contratoId: string; numero: string; titular: string; diasAtraso: number; diasSemPagar: number; semPagarDesde: string | null }[];
}

async function abrirPdf(url: string): Promise<void> {
  const resp = await api.get(url, { responseType: 'blob' });
  window.open(URL.createObjectURL(new Blob([resp.data as Blob], { type: 'application/pdf' })), '_blank');
}

export const protestoService = {
  async paraProtestar(): Promise<ParaProtestar> {
    const { data } = await api.get<ParaProtestar>('/api/v1/protestos/para-protestar');
    return data;
  },
  async listar(): Promise<Protesto[]> {
    const { data } = await api.get<Protesto[]>('/api/v1/protestos');
    return data;
  },
  async doContrato(contratoId: string): Promise<ProtestoDoContrato> {
    const { data } = await api.get<ProtestoDoContrato>(`/api/v1/contratos/${contratoId}/protesto`);
    return data;
  },
  async registrarNotificacao(contratoId: string, file: File, body: { dataNotificacao: string; enviadaEm?: string; observacao?: string }): Promise<ProtestoDoContrato> {
    const conteudo = await lerComoDataUrl(file);
    const { data } = await api.post<ProtestoDoContrato>(`/api/v1/contratos/${contratoId}/notificacoes-extrajudiciais`, { nome: file.name, conteudo, ...body });
    return data;
  },
  async gerarNotificacao(contratoId: string): Promise<ProtestoDoContrato> {
    const { data } = await api.post<ProtestoDoContrato>(`/api/v1/contratos/${contratoId}/notificacoes-extrajudiciais/gerar`);
    return data;
  },
  async cancelarNotificacao(id: string): Promise<ProtestoDoContrato> {
    const { data } = await api.post<ProtestoDoContrato>(`/api/v1/notificacoes-extrajudiciais/${id}/cancelar`);
    return data;
  },
  async registrarEnvio(id: string, enviadaEm: string): Promise<ProtestoDoContrato> {
    const { data } = await api.post<ProtestoDoContrato>(`/api/v1/notificacoes-extrajudiciais/${id}/envio`, { enviadaEm });
    return data;
  },
  async simularAssinaturaNotificacao(id: string): Promise<ProtestoDoContrato> {
    const { data } = await api.post<ProtestoDoContrato>(`/api/v1/dev/notificacoes-extrajudiciais/${id}/simular-assinatura`);
    return data;
  },
  async preparar(contratoId: string, notificacaoId: string): Promise<Protesto> {
    const { data } = await api.post<Protesto>(`/api/v1/contratos/${contratoId}/protestos`, { notificacaoId });
    return data;
  },
  async montarAnexo(protestoId: string): Promise<Protesto> {
    const { data } = await api.post<Protesto>(`/api/v1/protestos/${protestoId}/anexo`);
    return data;
  },
  async atualizarSituacao(protestoId: string, body: { situacao: 'ENVIADO' | 'PROTESTADO' | 'PAGO_CARTORIO' | 'CANCELADO'; data: string; protocolo?: string; observacao?: string }): Promise<Protesto> {
    const { data } = await api.post<Protesto>(`/api/v1/protestos/${protestoId}/situacao`, body);
    return data;
  },
  async simularAssinatura(protestoId: string): Promise<Protesto> {
    const { data } = await api.post<Protesto>(`/api/v1/dev/protestos/${protestoId}/simular-assinatura`);
    return data;
  },
  abrirNotificacao: (id: string) => abrirPdf(`/api/v1/notificacoes-extrajudiciais/${id}/pdf`),
  abrirDemonstrativo: (id: string) => abrirPdf(`/api/v1/protestos/${id}/demonstrativo`),
  abrirAnexo: (id: string) => abrirPdf(`/api/v1/protestos/${id}/anexo`),
};
