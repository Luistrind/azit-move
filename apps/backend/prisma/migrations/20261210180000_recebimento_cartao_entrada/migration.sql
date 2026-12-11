-- Doc 02 §4-A.3 (Luís 10/12): entrada paga fora da cobrança do sistema (cartão
-- parcelado no Asaas). Aditiva: enum e tabela novas; nada existente muda.
CREATE TYPE "SituacaoRecebimentoCartao" AS ENUM ('CONFIRMADO', 'CREDITADO', 'ESTORNADO');

CREATE TABLE "recebimentos_cartao" (
    "id" TEXT NOT NULL,
    "contratoId" TEXT NOT NULL,
    "asaasPaymentId" TEXT NOT NULL,
    "asaasParcelamentoId" TEXT,
    "parcela" INTEGER NOT NULL,
    "totalParcelas" INTEGER NOT NULL,
    "forma" TEXT,
    "valor" DECIMAL(12,2) NOT NULL,
    "valorLiquido" DECIMAL(12,2),
    "previsaoCredito" TIMESTAMP(3),
    "situacao" "SituacaoRecebimentoCartao" NOT NULL DEFAULT 'CONFIRMADO',
    "creditadoEm" TIMESTAMP(3),
    "estornadoEm" TIMESTAMP(3),
    "descricaoAsaas" TEXT,
    "registradoPor" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "recebimentos_cartao_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "recebimentos_cartao_asaasPaymentId_key" ON "recebimentos_cartao"("asaasPaymentId");
CREATE INDEX "recebimentos_cartao_contratoId_idx" ON "recebimentos_cartao"("contratoId");
CREATE INDEX "recebimentos_cartao_situacao_idx" ON "recebimentos_cartao"("situacao");

ALTER TABLE "recebimentos_cartao" ADD CONSTRAINT "recebimentos_cartao_contratoId_fkey" FOREIGN KEY ("contratoId") REFERENCES "contratos_credito"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
