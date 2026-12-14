import { z } from 'zod';

// Payload de webhook do Asaas (api-spec §3). Validamos só o mínimo e toleramos o
// resto: o Asaas dispara MUITOS eventos (inclusive testes e cobranças sem
// externalReference) e qualquer resposta != 2xx faz o Asaas marcar a entrega como
// falha e, após N falhas, INTERROMPER a fila de sincronização. Por isso o payment e
// o externalReference são opcionais aqui — o handler decide ignorar (202) quando não
// houver o que conciliar, em vez de devolver 400.
export const webhookAsaasSchema = z.object({
  event: z.string().min(1),
  // Todos os campos aceitam null (o Asaas manda muitos campos como null, ex.:
  // interestValue/fineValue/paymentDate) — usar .nullish() (null OU ausente) em vez
  // de .optional(), senão um null quebra a validação e vira 400 (e o Asaas pune a fila).
  payment: z
    .object({
      id: z.string().nullish(),
      externalReference: z.string().nullish(),
      value: z.number().nullish(),
      paymentDate: z.string().nullish(),
      // Fatura Azit F2 (doc 02 §32.4-A): dia em que o cliente pagou, dia da
      // confirmação e identificador da transação Pix, quando o Asaas manda.
      clientPaymentDate: z.string().nullish(),
      confirmedDate: z.string().nullish(),
      // Recebimento de cartão (doc 02 §4-A.3, 10/12): dia em que o crédito caiu.
      creditDate: z.string().nullish(),
      // Entrada no cartão parcelado (doc 02 §4-A.3, 14/12): o parcelamento e o nº da parcela.
      installment: z.string().nullish(),
      installmentNumber: z.number().nullish(),
      pixTransaction: z.unknown(),
      // QR estático (doc 02 §32.4-A, 15/11): a cobrança que o Asaas cria ao
      // receber traz o id do QR; e o tipo, para saber se é Pix. O pagador
      // (`customer`) fica de fora de propósito — não é usado para nada.
      pixQrCodeId: z.string().nullish(),
      billingType: z.string().nullish(),
      dueDate: z.string().nullish(),
      fineValue: z.number().nullish(),
      interestValue: z.number().nullish(),
      status: z.string().nullish(),
    })
    .nullish(),
});

export type WebhookAsaasDto = z.infer<typeof webhookAsaasSchema>;
