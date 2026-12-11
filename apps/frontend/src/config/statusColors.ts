// Mapeamento status de domínio -> cores visuais (Doc 3 §4 / Doc 4 §5.2).
// Regra 9 do CLAUDE.md: NUNCA hardcodar cor de status em componente — importar daqui.
// As chaves são os VALORES dos enums de @azit/types (rótulos de exibição).

export type StatusColor = {
  bg: string;
  fg: string;
};

export const PARCELA_STATUS_COLORS: Record<string, StatusColor> = {
  'Em aberto': { bg: 'var(--surface-input)', fg: 'var(--text-label)' },
  'Vence hoje': { bg: 'var(--warn-bg)', fg: 'var(--warn-fg)' },
  Vencida: { bg: 'var(--warn-bg)', fg: 'var(--warn-fg)' },
  Paga: { bg: 'var(--ok-bg)', fg: 'var(--ok-fg)' },
  'Paga em atraso': { bg: 'var(--ok-bg)', fg: 'var(--ok-fg)' },
  'Paga antecipada': { bg: 'var(--ok-bg)', fg: 'var(--ok-fg)' },
  Renegociada: { bg: 'var(--violet-bg)', fg: 'var(--violet-fg)' },
  Novada: { bg: 'var(--violet-bg)', fg: 'var(--violet-fg)' }, // obrigação extinta por novação (F2, 14/09)
  Rescindida: { bg: 'var(--violet-bg)', fg: 'var(--violet-fg)' }, // extinta pela rescisão por inadimplência (doc 02 §29)
  'Em acordo': { bg: 'var(--info-bg)', fg: 'var(--info-fg)' }, // parcela coberta (Vocabulário 07/09)
  Cancelada: { bg: 'var(--danger-bg)', fg: 'var(--danger-fg)' },
  Estornada: { bg: 'var(--danger-bg)', fg: 'var(--danger-fg)' },
  Suspensa: { bg: 'var(--surface-input)', fg: 'var(--text-muted)' },
};

// (FATURA_STATUS_COLORS por rótulo foi absorvido por FATURA_SITUACAO_COLORS
// abaixo — chaves lower_snake, como o backend envia a situação calculada.)

// FASE do contrato (doc 02 §5.2, decisão 07/09 — três camadas): o badge de
// status é só a fase; a condição financeira usa SITUACAO_CONTRATO_COLORS e as
// intervenções (bloqueio/recuperação) viram selos próprios.
export const CONTRATO_STATUS_COLORS: Record<string, StatusColor> = {
  Rascunho: { bg: 'var(--surface-input)', fg: 'var(--text-label)' },
  'Aguardando assinatura': { bg: 'var(--surface-input)', fg: 'var(--text-label)' },
  'Aguardando pagamento inicial': { bg: 'var(--warn-bg)', fg: 'var(--warn-fg)' },
  'Aguardando entrega do veículo': { bg: 'var(--warn-bg)', fg: 'var(--warn-fg)' },
  Ativo: { bg: 'var(--ok-bg)', fg: 'var(--ok-fg)' },
  Encerrado: { bg: 'var(--surface-input)', fg: 'var(--text-body)' },
};

// Motivo do encerramento (doc 02 §5.2) — chaves lower_snake como a API envia.
// Antes a ficha imprimia o valor cru ('rescisao'). A cor vive aqui; o rótulo
// mora em @azit/types (fonte única da tela e do relatório de contratos).
export { MOTIVO_ENCERRAMENTO_LABEL } from '@azit/types';
// Parcela da entrada paga no cartão (doc 02 §4-A.3, 10/12) — rótulo em @azit/types.
export { SITUACAO_RECEBIMENTO_CARTAO_LABEL } from '@azit/types';
export const SITUACAO_RECEBIMENTO_CARTAO_COLORS: Record<string, StatusColor> = {
  confirmado: { bg: 'var(--warn-bg)', fg: 'var(--warn-fg)' },
  creditado: { bg: 'var(--ok-bg)', fg: 'var(--ok-fg)' },
  estornado: { bg: 'var(--danger-bg)', fg: 'var(--danger-fg)' },
};

export const MOTIVO_ENCERRAMENTO_COLORS: Record<string, StatusColor> = {
  quitacao: { bg: 'var(--ok-bg)', fg: 'var(--ok-fg)' },
  novacao: { bg: 'var(--violet-bg)', fg: 'var(--violet-fg)' },
  rescisao: { bg: 'var(--danger-bg)', fg: 'var(--danger-fg)' },
  cancelamento: { bg: 'var(--surface-input)', fg: 'var(--text-body)' },
};

// Situação financeira do contrato — CALCULADA (Regra 7), chaves em lower_snake
// como o backend envia.
export const SITUACAO_CONTRATO_COLORS: Record<string, StatusColor> = {
  em_dia: { bg: 'var(--ok-bg)', fg: 'var(--ok-fg)' },
  em_atraso: { bg: 'var(--danger-bg)', fg: 'var(--danger-fg)' },
  em_acordo: { bg: 'var(--info-bg)', fg: 'var(--info-fg)' },
};
export const SITUACAO_CONTRATO_LABEL: Record<string, string> = {
  em_dia: 'Em dia',
  em_atraso: 'Em atraso',
  em_acordo: 'Em acordo',
};

// Chaves = rótulos exibidos (A2, 04/09): antes as chaves não batiam com os
// labels da tela e todo badge de acordo caía no fallback cinza.
export const ACORDO_STATUS_COLORS: Record<string, StatusColor> = {
  'Aguardando aprovação': { bg: 'var(--surface-input)', fg: 'var(--text-label)' },
  'Aguardando entrada': { bg: 'var(--warn-bg)', fg: 'var(--warn-fg)' },
  Ativo: { bg: 'var(--ok-bg)', fg: 'var(--ok-fg)' },
  Cumprido: { bg: 'var(--ok-bg)', fg: 'var(--ok-fg)' },
  Novado: { bg: 'var(--violet-bg)', fg: 'var(--violet-fg)' },
  Cancelado: { bg: 'var(--danger-bg)', fg: 'var(--danger-fg)' },
  Expirado: { bg: 'var(--danger-bg)', fg: 'var(--danger-fg)' },
};

// Novação é mecanismo DISTINTO do acordo (Regra 5) — mapa próprio.
export const NOVACAO_STATUS_COLORS: Record<string, StatusColor> = {
  'Aguardando aprovação': { bg: 'var(--surface-input)', fg: 'var(--text-label)' },
  'Aguardando assinatura': { bg: 'var(--surface-input)', fg: 'var(--text-label)' },
  'Aguardando recebimento': { bg: 'var(--warn-bg)', fg: 'var(--warn-fg)' },
  Ativa: { bg: 'var(--ok-bg)', fg: 'var(--ok-fg)' },
  Cancelada: { bg: 'var(--danger-bg)', fg: 'var(--danger-fg)' },
  Expirada: { bg: 'var(--danger-bg)', fg: 'var(--danger-fg)' },
};

// Protesto na CENPROT (doc 02 §35.6) — chaves = rótulos de SituacaoProtesto (@azit/types).
export const PROTESTO_SITUACAO_COLORS: Record<string, StatusColor> = {
  'Aguardando assinatura': { bg: 'var(--surface-input)', fg: 'var(--text-label)' },
  'Faltam documentos': { bg: 'var(--warn-bg)', fg: 'var(--warn-fg)' },
  'A enviar': { bg: 'var(--info-bg)', fg: 'var(--info-fg)' },
  Enviado: { bg: 'var(--info-bg)', fg: 'var(--info-fg)' },
  Protestado: { bg: 'var(--violet-bg)', fg: 'var(--violet-fg)' },
  'Pago no cartório': { bg: 'var(--ok-bg)', fg: 'var(--ok-fg)' },
  Cancelado: { bg: 'var(--surface-input)', fg: 'var(--text-muted)' },
};

// Status de Ativo (estoque, Bloco 7) — Doc 2 §4.4.
export const ATIVO_STATUS_COLORS: Record<string, StatusColor> = {
  Disponível: { bg: 'var(--ok-bg)', fg: 'var(--ok-fg)' },
  'Em preparação': { bg: 'var(--info-bg)', fg: 'var(--info-fg)' }, // doc 02 §25.8: checklist antes da venda
  Reservado: { bg: 'var(--warn-bg)', fg: 'var(--warn-fg)' }, // doc 02 §31.4: preso a uma proposta da lista de espera
  'Em contrato': { bg: 'var(--surface-muted)', fg: 'var(--text-body)' },
  Transferido: { bg: 'var(--ok-bg)', fg: 'var(--ok-fg)' }, // Vocabulário 07/09: era Quitado
  Recuperado: { bg: 'var(--purple-bg)', fg: 'var(--purple-fg)' },
  Sinistrado: { bg: 'var(--danger-bg)', fg: 'var(--danger-fg)' },
};

// Status de Proposta (funil de originação, Bloco 7) — Doc 2 §4-A.4.
export const PROPOSTA_STATUS_COLORS: Record<string, StatusColor> = {
  Pendente: { bg: 'var(--surface-input)', fg: 'var(--text-label)' },
  'Em análise': { bg: 'var(--warn-bg)', fg: 'var(--warn-fg)' },
  Aprovada: { bg: 'var(--ok-bg)', fg: 'var(--ok-fg)' },
  Reprovada: { bg: 'var(--danger-bg)', fg: 'var(--danger-fg)' },
  'Em formalização': { bg: 'var(--info-bg)', fg: 'var(--info-fg)' },
  Convertida: { bg: 'var(--violet-bg)', fg: 'var(--violet-fg)' },
  Cancelada: { bg: 'var(--surface-input)', fg: 'var(--text-body)' },
};

// Estágios da régua de cobrança — Doc 3 §4.5. NÃO são status de entidade.
export const REGUA_STAGE_COLORS: Record<string, string> = {
  'D+1': 'var(--warn-fg)',
  'D+2': 'var(--warn-fg)',
  'D+3': 'var(--danger-fg)',
  'D+10': 'var(--purple-fg)',
  'D+12': 'var(--text-body)',
};

// ============================================================
// Padronização E1 (07/09): TODOS os mapas de cor de status vivem AQUI (Regra 9),
// na paleta canônica (verde #eafaf1/#1f9d5b · âmbar #fef6e9/#c98a0a · vermelho
// #fdeceb/#e0413c · neutro #f1f4f8/#8694a4 · cinza #eef1f5/#5b6b7f · azul
// #eef4ff/#2456c7). Os mapas locais por página foram absorvidos.
// ============================================================

// Situação da FATURA calculada em runtime (Regra 7) — chaves lower_snake como o
// backend envia. Vencida é VERMELHA (padrão de atraso de todo o sistema).
export const FATURA_SITUACAO_COLORS: Record<string, StatusColor> = {
  em_aberto: { bg: 'var(--surface-input)', fg: 'var(--text-label)' },
  vence_hoje: { bg: 'var(--warn-bg)', fg: 'var(--warn-fg)' },
  vencida: { bg: 'var(--danger-bg)', fg: 'var(--danger-fg)' },
  paga: { bg: 'var(--ok-bg)', fg: 'var(--ok-fg)' },
  paga_em_atraso: { bg: 'var(--ok-bg)', fg: 'var(--ok-fg)' },
  paga_em_parte: { bg: 'var(--info-bg)', fg: 'var(--info-fg)' }, // selo: em aberto com pagamento já recebido
  // Ficha do titular (doc 02 §33.2): "em aberto" desdobrado pelo estado real da fatura —
  // FECHADA ainda não vencida = disponível para pagar; ABERTA = prevista no cronograma.
  disponivel: { bg: 'var(--info-bg)', fg: 'var(--info-fg)' },
  prevista: { bg: 'var(--surface-input)', fg: 'var(--text-label)' },
  renegociada: { bg: 'var(--violet-bg)', fg: 'var(--violet-fg)' },
  novada: { bg: 'var(--violet-bg)', fg: 'var(--violet-fg)' },
  rescindida: { bg: 'var(--violet-bg)', fg: 'var(--violet-fg)' }, // extinta pela rescisão (doc 02 §29)
};
export const FATURA_SITUACAO_LABEL: Record<string, string> = {
  em_aberto: 'Em aberto',
  vence_hoje: 'Vence hoje',
  vencida: 'Vencida',
  paga: 'Paga',
  paga_em_atraso: 'Paga (em atraso)',
  paga_em_parte: 'Paga em parte',
  disponivel: 'Disponível',
  prevista: 'Prevista',
  renegociada: 'Renegociada',
  novada: 'Novada',
  rescindida: 'Rescindida',
};

// Contas a Pagar (RF-15/18) — chaves = valores do enum StatusTituloPagar.
export const CONTAS_PAGAR_STATUS_COLORS: Record<string, StatusColor> = {
  SOLICITADO: { bg: 'var(--info-bg)', fg: 'var(--info-fg)' },
  EM_VALIDACAO: { bg: 'var(--info-bg)', fg: 'var(--info-fg)' },
  DEVOLVIDO: { bg: 'var(--warn-bg)', fg: 'var(--warn-fg)' },
  AGUARDANDO_APROVACAO: { bg: 'var(--warn-bg)', fg: 'var(--warn-fg)' },
  APROVADO: { bg: 'var(--ok-bg)', fg: 'var(--ok-fg)' },
  PROGRAMADO: { bg: 'var(--ok-bg)', fg: 'var(--ok-fg)' },
  ENVIADO_BPO: { bg: 'var(--info-bg)', fg: 'var(--info-fg)' },
  AGUARDANDO_CORA: { bg: 'var(--warn-bg)', fg: 'var(--warn-fg)' },
  PAGO: { bg: 'var(--ok-bg)', fg: 'var(--ok-fg)' },
  CONCILIADO: { bg: 'var(--ok-bg)', fg: 'var(--ok-fg)' },
  CANCELADO: { bg: 'var(--danger-bg)', fg: 'var(--danger-fg)' },
  BLOQUEADO: { bg: 'var(--danger-bg)', fg: 'var(--danger-fg)' },
  // Status de LOTE de pagamento (auditoria 15/09, Bloco D — o ciclo do lote
  // ficava monocromático no cinza default).
  EM_PREPARACAO: { bg: 'var(--info-bg)', fg: 'var(--info-fg)' },
  CADASTRADO_CORA: { bg: 'var(--info-bg)', fg: 'var(--info-fg)' },
  AGUARDANDO_APROVACAO_BANCO: { bg: 'var(--warn-bg)', fg: 'var(--warn-fg)' },
  APROVADO_BANCO: { bg: 'var(--ok-bg)', fg: 'var(--ok-fg)' },
  PARCIALMENTE_PAGO: { bg: 'var(--warn-bg)', fg: 'var(--warn-fg)' },
};

// Fornecedores (RF-16).
export const FORNECEDOR_STATUS_COLORS: Record<string, StatusColor> = {
  ATIVO: { bg: 'var(--ok-bg)', fg: 'var(--ok-fg)' },
  AGUARDANDO_APROVACAO: { bg: 'var(--warn-bg)', fg: 'var(--warn-fg)' },
  EM_CADASTRO: { bg: 'var(--surface-input)', fg: 'var(--text-label)' },
  BLOQUEADO: { bg: 'var(--danger-bg)', fg: 'var(--danger-fg)' },
  INATIVO: { bg: 'var(--surface-input)', fg: 'var(--text-label)' },
};

// Ciclo de vida do produto do Catálogo (doc 02 §17).
export const CATALOGO_CICLO_COLORS: Record<string, StatusColor> = {
  RASCUNHO: { bg: 'var(--surface-input)', fg: 'var(--text-label)' },
  ATIVO: { bg: 'var(--ok-bg)', fg: 'var(--ok-fg)' },
  SUSPENSO: { bg: 'var(--warn-bg)', fg: 'var(--warn-fg)' },
  ENCERRADO: { bg: 'var(--danger-bg)', fg: 'var(--danger-fg)' },
};

// Situação da CONTA na carteira (calculada) — em acordo = atraso coberto (07/09).
export const CONTA_SITUACAO_COLORS: Record<string, StatusColor> = {
  em_dia: { bg: 'var(--ok-bg)', fg: 'var(--ok-fg)' },
  em_atraso: { bg: 'var(--danger-bg)', fg: 'var(--danger-fg)' },
  em_acordo: { bg: 'var(--info-bg)', fg: 'var(--info-fg)' },
  bloqueada: { bg: 'var(--danger-bg)', fg: 'var(--danger-fg)' },
  sem_contrato_ativo: { bg: 'var(--surface-input)', fg: 'var(--text-label)' },
};
export const CONTA_SITUACAO_LABEL: Record<string, string> = {
  em_dia: 'Em dia',
  em_atraso: 'Em atraso',
  em_acordo: 'Em acordo',
  bloqueada: 'Bloqueada',
  sem_contrato_ativo: 'Sem contrato ativo',
};

// Situação da análise (alçada do analista / complemento / COCAD) — cor de texto.
export const ANALISE_SITUACAO_FG: Record<string, string> = {
  alcada: 'var(--ok-fg)',
  complemento: 'var(--warn-fg)',
  cocad: 'var(--danger-fg)',
};

// Desfecho da ocorrência (multa, IPVA, licenciamento) — doc 02 §25.3.
export const OCORRENCIA_STATUS_COLORS: Record<string, StatusColor> = {
  REGISTRADA: { bg: 'var(--warn-bg)', fg: 'var(--warn-fg)' },
  EM_RECURSO: { bg: 'var(--purple-bg)', fg: 'var(--purple-fg)' },
  AGUARDANDO_COMPROVANTE: { bg: 'var(--info-bg)', fg: 'var(--info-fg)' },
  REPASSADA: { bg: 'var(--ok-bg)', fg: 'var(--ok-fg)' },
  ASSUMIDA_AZIT: { bg: 'var(--surface-muted)', fg: 'var(--text-body)' },
  QUITADA: { bg: 'var(--ok-bg)', fg: 'var(--ok-fg)' },
  CANCELADA: { bg: 'var(--danger-bg)', fg: 'var(--danger-fg)' },
};

export const RESPONSAVEL_OCORRENCIA_COLORS: Record<string, StatusColor> = {
  CLIENTE: { bg: 'var(--info-bg)', fg: 'var(--info-fg)' },
  AZIT: { bg: 'var(--danger-bg)', fg: 'var(--danger-fg)' },
};

// Migração do legado (doc 02 §26): estado do caso e situação no Asaas.
export const CASO_LEGADO_STATUS_COLORS: Record<string, StatusColor> = {
  COLETADO: { bg: 'var(--surface-muted)', fg: 'var(--text-body)' },
  EM_REVISAO: { bg: 'var(--warn-bg)', fg: 'var(--warn-fg)' },
  VALIDADO: { bg: 'var(--info-bg)', fg: 'var(--info-fg)' },
  MIGRADO: { bg: 'var(--ok-bg)', fg: 'var(--ok-fg)' },
  DESCARTADO: { bg: 'var(--danger-bg)', fg: 'var(--danger-fg)' },
};
export const SITUACAO_LEGADO_COLORS: Record<string, StatusColor> = {
  SEM_VENCIDA: { bg: 'var(--ok-bg)', fg: 'var(--ok-fg)' },
  COM_VENCIDA: { bg: 'var(--danger-bg)', fg: 'var(--danger-fg)' },
  SEM_MOVIMENTO: { bg: 'var(--surface-muted)', fg: 'var(--text-body)' },
};
// Classe da cobrança lida do Asaas (paga / pendente / vencida / outra).
export const COBRANCA_LEGADA_COLORS: Record<string, StatusColor> = {
  paga: { bg: 'var(--ok-bg)', fg: 'var(--ok-fg)' },
  pendente: { bg: 'var(--info-bg)', fg: 'var(--info-fg)' },
  vencida: { bg: 'var(--danger-bg)', fg: 'var(--danger-fg)' },
  outra: { bg: 'var(--surface-muted)', fg: 'var(--text-body)' },
};

// Linha da conciliação do legado (doc 02 §26.7): esperado × cobrado × pago.
export const CONCILIACAO_LINHA_COLORS: Record<string, StatusColor> = {
  paga: { bg: 'var(--ok-bg)', fg: 'var(--ok-fg)' },
  paga_com_encargo: { bg: 'var(--warn-bg)', fg: 'var(--warn-fg)' },
  paga_por_acordo: { bg: 'var(--ok-bg)', fg: 'var(--ok-fg)' },
  em_acordo: { bg: 'var(--info-bg)', fg: 'var(--info-fg)' },
  pendente: { bg: 'var(--info-bg)', fg: 'var(--info-fg)' },
  vencida: { bg: 'var(--danger-bg)', fg: 'var(--danger-fg)' },
  nao_cobrada: { bg: 'var(--danger-bg)', fg: 'var(--danger-fg)' },
  futura: { bg: 'var(--surface-muted)', fg: 'var(--text-body)' },
  valor_diverge: { bg: 'var(--purple-bg)', fg: 'var(--purple-fg)' },
};
// Conferência Asaas × sistema (doc 02 §27.9, 12/11/2026). Chaves = classificação
// que o backend devolve (`classificarConferenciaAsaas`, @azit/utils). Verde só
// no `ok`; `paga_no_asaas` é a única com ação (Reconciliar) e por isso é INFO,
// não "boa" — o dinheiro entrou mas aqui ainda está em aberto.
export const CONFERENCIA_ASAAS_COLORS: Record<string, StatusColor> = {
  ok: { bg: 'var(--ok-bg)', fg: 'var(--ok-fg)' },
  paga_no_asaas: { bg: 'var(--info-bg)', fg: 'var(--info-fg)' },
  removida_no_asaas: { bg: 'var(--danger-bg)', fg: 'var(--danger-fg)' },
  estornada_no_asaas: { bg: 'var(--danger-bg)', fg: 'var(--danger-fg)' },
  vencimento_diferente: { bg: 'var(--warn-bg)', fg: 'var(--warn-fg)' },
  valor_diferente: { bg: 'var(--purple-bg)', fg: 'var(--purple-fg)' },
  // Só na rodada automática (doc 02 §27.9.1): paga no Asaas, mas esse valor já
  // foi imputado aqui como pagamento parcial — fica para o operador.
  pago_a_menor_ja_registrado: { bg: 'var(--warn-bg)', fg: 'var(--warn-fg)' },
};
export const CONFERENCIA_ASAAS_LABEL: Record<string, string> = {
  ok: 'Conferida',
  paga_no_asaas: 'Paga no Asaas',
  removida_no_asaas: 'Removida no Asaas',
  estornada_no_asaas: 'Estornada no Asaas',
  vencimento_diferente: 'Vencimento diferente',
  valor_diferente: 'Valor diferente',
  pago_a_menor_ja_registrado: 'Pago a menor, já registrado',
};
// Baixa mandada pela conferência automática (doc 02 §27.9.1): a rodada enfileira
// a conciliação do webhook; a tela mostra se o worker já baixou a fatura.
export const CONFERENCIA_BAIXA_COLORS: Record<string, StatusColor> = {
  baixada: { bg: 'var(--ok-bg)', fg: 'var(--ok-fg)' },
  aguardando_conciliacao: { bg: 'var(--info-bg)', fg: 'var(--info-fg)' },
};
export const CONFERENCIA_BAIXA_LABEL: Record<string, string> = {
  baixada: 'Baixada',
  aguardando_conciliacao: 'Na fila da conciliação',
};
// Status da COBRANÇA como o Asaas devolve (rótulo em português; a chave crua
// aparece ao lado para quem for conferir no painel).
export const COBRANCA_ASAAS_STATUS_LABEL: Record<string, string> = {
  PENDING: 'Aguardando pagamento',
  OVERDUE: 'Vencida',
  RECEIVED: 'Recebida',
  CONFIRMED: 'Confirmada',
  RECEIVED_IN_CASH: 'Recebida em dinheiro',
  DUNNING_REQUESTED: 'Em negativação',
  DUNNING_RECEIVED: 'Recuperada por negativação',
  AWAITING_RISK_ANALYSIS: 'Em análise de risco',
  REFUNDED: 'Estornada',
  REFUND_REQUESTED: 'Estorno solicitado',
  REFUND_IN_PROGRESS: 'Estorno em andamento',
  CHARGEBACK_REQUESTED: 'Chargeback solicitado',
  CHARGEBACK_DISPUTE: 'Chargeback em disputa',
  AWAITING_CHARGEBACK_REVERSAL: 'Aguardando reversão de chargeback',
  DELETED: 'Removida',
};
// Confiança da linha (doc 02 §26.14): alta = nada a fazer; média = conferir; baixa = decidir.
export const CONFIANCA_LINHA_COLORS: Record<string, StatusColor> = {
  alta: { bg: 'var(--ok-bg)', fg: 'var(--ok-fg)' },
  media: { bg: 'var(--warn-bg)', fg: 'var(--warn-fg)' },
  baixa: { bg: 'var(--danger-bg)', fg: 'var(--danger-fg)' },
};

// Central de Aprovações (doc 02 §7.9-A — lista e dossiê, 21/10/2026). Chaves =
// rótulos exibidos (como os demais mapas); os rótulos vêm dos enums de @azit/types.
export const APROVACAO_STATUS_LABEL: Record<string, string> = {
  PENDENTE: 'Pendente',
  APROVADA: 'Aprovada',
  REPROVADA: 'Reprovada',
  CANCELADA: 'Cancelada',
};
export const APROVACAO_STATUS_COLORS: Record<string, StatusColor> = {
  Pendente: { bg: 'var(--warn-bg)', fg: 'var(--warn-fg)' },
  Aprovada: { bg: 'var(--ok-bg)', fg: 'var(--ok-fg)' },
  Reprovada: { bg: 'var(--danger-bg)', fg: 'var(--danger-fg)' },
  Cancelada: { bg: 'var(--surface-input)', fg: 'var(--text-label)' },
};

// De quem é a vez (VezAprovacao — calculada pelo backend para quem olha).
export const VEZ_APROVACAO_LABEL: Record<string, string> = {
  decidir: 'Sua vez',
  recomendar: 'Acima da sua alçada',
  responder_complemento: 'Responder complemento',
  aguardando_complemento: 'Aguardando complemento',
  voce_solicitou: 'Você solicitou',
  voce_decidiu: 'Você já decidiu',
};
export const VEZ_APROVACAO_COLORS: Record<string, StatusColor> = {
  'Sua vez': { bg: 'var(--warn-bg)', fg: 'var(--warn-fg)' },
  'Responder complemento': { bg: 'var(--warn-bg)', fg: 'var(--warn-fg)' },
  'Acima da sua alçada': { bg: 'var(--surface-input)', fg: 'var(--text-body)' },
  'Aguardando complemento': { bg: 'var(--info-bg)', fg: 'var(--info-fg)' },
  'Você solicitou': { bg: 'var(--surface-input)', fg: 'var(--text-body)' },
  'Você já decidiu': { bg: 'var(--surface-input)', fg: 'var(--text-body)' },
};

// Marcador da trilha da solicitação (decisões + complemento) — cor de texto.
export const TRILHA_APROVACAO_FG: Record<string, string> = {
  SOLICITADA: 'var(--navy)',
  APROVADA: 'var(--ok-fg)',
  RECOMENDADA: 'var(--warn-fg)',
  REPROVADA: 'var(--danger-fg)',
  COMPLEMENTO_PEDIDO: 'var(--info-fg)',
  COMPLEMENTO_RESPONDIDO: 'var(--text-body)',
};

// Tom de um valor no dossiê (atraso, comprometimento acima da política,
// espera acima de 2 dias…) — cor de texto.
export const TOM_DOSSIE_FG: Record<string, string> = {
  alerta: 'var(--danger-fg)',
  atencao: 'var(--warn-fg)',
  ok: 'var(--ok-fg)',
};

// Situação da ENTRADA do acordo e do RECEBIMENTO INICIAL da novação (calculadas
// pelo backend, chaves lower_snake) — cor de texto. Vieram de mapas locais da
// tela de Renegociações quando os blocos viraram componentes (21/10).
export const ENTRADA_ACORDO_FG: Record<string, string> = {
  sem_entrada: 'var(--text-muted)',
  paga: 'var(--ok-fg)',
  aguardando: 'var(--warn-fg)',
  aguardando_aprovacao: 'var(--text-muted)',
  expirada: 'var(--danger-fg)',
  nao_paga: 'var(--danger-fg)',
};
export const RECEBIMENTO_NOVACAO_FG: Record<string, string> = {
  sem_recebimento: 'var(--text-muted)',
  pago: 'var(--ok-fg)',
  aguardando: 'var(--warn-fg)',
  expirado: 'var(--danger-fg)',
  pendente: 'var(--text-muted)',
};

// Visão da carteira por período (doc 02 §27): estado da fatura no período e
// paleta ORDENADA de produtos. A linha de produto nasce do item da fatura, por
// isso a cor é por POSIÇÃO (1º produto por teto, 2º…), nunca por nome — produto
// novo recebe a próxima cor sem mexer aqui. Paleta validada (dataviz: CVD ≥ 8,
// contraste ≥ 3:1 nos dois temas); valores por tema via tokens --viz-*.
export const VISAO_ESTADO_COLORS: Record<'recebidas' | 'vencidas' | 'a_vencer', { fg: string; soft: string; rotulo: string }> = {
  recebidas: { fg: 'var(--viz-good)', soft: 'var(--viz-good-soft)', rotulo: 'Recebido' }, // caixa do período (doc 02 §27.1)
  vencidas: { fg: 'var(--viz-bad)', soft: 'var(--viz-bad-soft)', rotulo: 'Vencidas' },
  a_vencer: { fg: 'var(--viz-warn)', soft: 'var(--viz-warn-soft)', rotulo: 'A vencer' },
};
export const PRODUTO_SLOT_COLORS: string[] = ['var(--viz-p1)', 'var(--viz-p2)', 'var(--viz-p3)', 'var(--viz-p4)', 'var(--viz-p5)', 'var(--viz-p6)'];
export const VIZ_NEUTRAL = 'var(--viz-neutral)';
// Contratado que ainda não venceu (futuro do gráfico da Carteira, doc 02 §27.11): cinza calmo, sem hachura.
export const VIZ_FUTURO = 'var(--viz-futuro)';

// Registro de acessos e entrada do usuário (doc 06 v1.1 §2.5) — chaves são os
// rótulos de @azit/types (ROTULO_RESULTADO_ACESSO / ROTULO_ENTRADA_USUARIO).
export const ACESSO_RESULTADO_COLORS: Record<string, StatusColor> = {
  Entrou: { bg: 'var(--ok-bg)', fg: 'var(--ok-fg)' },
  Falhou: { bg: 'var(--danger-bg)', fg: 'var(--danger-fg)' },
};
export const ENTRADA_USUARIO_COLORS: Record<string, StatusColor> = {
  'Google vinculado': { bg: 'var(--ok-bg)', fg: 'var(--ok-fg)' },
  'Google pendente': { bg: 'var(--surface-input)', fg: 'var(--text-label)' },
  'Senha ligada': { bg: 'var(--warn-bg)', fg: 'var(--warn-fg)' },
  'Senha desligada': { bg: 'var(--surface-input)', fg: 'var(--text-muted)' },
};

// Custos da recuperação (doc 02 §29.3) — chaves são os rótulos exibidos.
export const CUSTO_SITUACAO_COLORS: Record<string, StatusColor> = {
  Orçado: { bg: 'var(--warn-bg)', fg: 'var(--warn-fg)' },
  Pago: { bg: 'var(--ok-bg)', fg: 'var(--ok-fg)' },
};
export const CUSTO_QUEM_PAGA_COLORS: Record<string, StatusColor> = {
  Cliente: { bg: 'var(--info-bg)', fg: 'var(--info-fg)' },
  'Azit assume': { bg: 'var(--surface-input)', fg: 'var(--text-label)' },
};
// Boleto único do saldo da rescisão (doc 02 §29.3).
export const BOLETO_SALDO_COLORS: Record<string, StatusColor> = {
  'No ar': { bg: 'var(--info-bg)', fg: 'var(--info-fg)' },
  Vencido: { bg: 'var(--danger-bg)', fg: 'var(--danger-fg)' },
  Pago: { bg: 'var(--ok-bg)', fg: 'var(--ok-fg)' },
  'Valor desatualizado': { bg: 'var(--warn-bg)', fg: 'var(--warn-fg)' },
};

// Lembrete de pagamento pelo WhatsApp (doc 02 §28.4) — chaves são os rótulos de
// @azit/types (NOME_SITUACAO_LEMBRETE). Simulado e retido NUNCA usam a cor de
// "enviado": não podem ser confundidos com mensagem que saiu.
export const LEMBRETE_SITUACAO_COLORS: Record<string, StatusColor> = {
  Enviando: { bg: 'var(--surface-input)', fg: 'var(--text-label)' },
  Enviado: { bg: 'var(--info-bg)', fg: 'var(--info-fg)' },
  Entregue: { bg: 'var(--ok-bg)', fg: 'var(--ok-fg)' },
  Lido: { bg: 'var(--ok-bg)', fg: 'var(--ok-fg)' },
  Falhou: { bg: 'var(--danger-bg)', fg: 'var(--danger-fg)' },
  'Simulado — não enviado': { bg: 'var(--violet-bg)', fg: 'var(--violet-fg)' },
  'Retido — não enviado': { bg: 'var(--warn-bg)', fg: 'var(--warn-fg)' },
};

// Mensagem de SAÍDA nas Conversas do WhatsApp (doc 02 §24) — chaves são os
// rótulos de @azit/types (NOME_SITUACAO_MENSAGEM_WHATSAPP).
export const MENSAGEM_WHATSAPP_COLORS: Record<string, StatusColor> = {
  Enviando: { bg: 'var(--surface-input)', fg: 'var(--text-label)' },
  Enviada: { bg: 'var(--info-bg)', fg: 'var(--info-fg)' },
  Entregue: { bg: 'var(--ok-bg)', fg: 'var(--ok-fg)' },
  Lida: { bg: 'var(--ok-bg)', fg: 'var(--ok-fg)' },
  Falhou: { bg: 'var(--danger-bg)', fg: 'var(--danger-fg)' },
  'Simulada — não enviada': { bg: 'var(--violet-bg)', fg: 'var(--violet-fg)' },
  'Retida — não enviada': { bg: 'var(--warn-bg)', fg: 'var(--warn-fg)' },
};

// Etiqueta automática do contato nas Conversas (doc 02 §34.3) — chaves são os
// rótulos de @azit/types (NOME_ETIQUETA_CONTATO). Derivada, nunca gravada.
export const ETIQUETA_CONTATO_COLORS: Record<string, StatusColor> = {
  Cliente: { bg: 'var(--ok-bg)', fg: 'var(--ok-fg)' },
  'Ex-cliente': { bg: 'var(--surface-input)', fg: 'var(--text-label)' },
  Lead: { bg: 'var(--violet-bg)', fg: 'var(--violet-fg)' },
  'Não cadastrado': { bg: 'var(--warn-bg)', fg: 'var(--warn-fg)' },
};
