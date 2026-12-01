// Protesto na CENPROT (doc 02 §35.6). Chaves = enum do Prisma; valores =
// rótulos de exibição (casing mapeado na borda do service).
export enum SituacaoProtesto {
  AGUARDANDO_ASSINATURA = 'Aguardando assinatura',
  AGUARDANDO_DOCUMENTOS = 'Faltam documentos',
  A_ENVIAR = 'A enviar',
  ENVIADO = 'Enviado',
  PROTESTADO = 'Protestado',
  PAGO_CARTORIO = 'Pago no cartório',
  CANCELADO = 'Cancelado',
}
