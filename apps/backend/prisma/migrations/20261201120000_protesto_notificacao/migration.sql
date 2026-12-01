-- Doc 02 §35 (decisões Luís 2026-12-01): notificação extrajudicial e protesto na CENPROT.
-- Aditiva: um enum e duas tabelas novas, nada existente muda.

-- CreateEnum
CREATE TYPE "SituacaoProtesto" AS ENUM ('AGUARDANDO_ASSINATURA', 'AGUARDANDO_DOCUMENTOS', 'A_ENVIAR', 'ENVIADO', 'PROTESTADO', 'PAGO_CARTORIO', 'CANCELADO');

-- CreateTable
CREATE TABLE "notificacoes_extrajudiciais" (
    "id" TEXT NOT NULL,
    "contratoId" TEXT NOT NULL,
    "origem" TEXT NOT NULL DEFAULT 'registrada',
    "dataNotificacao" DATE NOT NULL,
    "enviadaEm" DATE,
    "arquivoRef" TEXT NOT NULL,
    "arquivoNome" TEXT NOT NULL,
    "observacao" TEXT,
    "criadoPor" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "notificacoes_extrajudiciais_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "protestos" (
    "id" TEXT NOT NULL,
    "contratoId" TEXT NOT NULL,
    "notificacaoId" TEXT NOT NULL,
    "situacao" "SituacaoProtesto" NOT NULL DEFAULT 'AGUARDANDO_ASSINATURA',
    "dataCorte" DATE NOT NULL,
    "dataEmissao" DATE NOT NULL,
    "dataVencimento" DATE NOT NULL,
    "valor" DECIMAL(12,2) NOT NULL,
    "parcelaIds" TEXT[],
    "itens" JSONB NOT NULL,
    "atualizacao" JSONB NOT NULL,
    "demonstrativoRef" TEXT NOT NULL,
    "demonstrativoDocToken" TEXT,
    "demonstrativoSignatarios" JSONB,
    "demonstrativoSimulado" BOOLEAN NOT NULL DEFAULT false,
    "demonstrativoAssinadoRef" TEXT,
    "demonstrativoAssinadoEm" TIMESTAMP(3),
    "anexoRef" TEXT,
    "anexoPaginas" INTEGER,
    "anexoGeradoEm" TIMESTAMP(3),
    "faltas" JSONB,
    "protocoloCenprot" TEXT,
    "enviadoEm" DATE,
    "protestadoEm" DATE,
    "encerradoEm" DATE,
    "observacao" TEXT,
    "criadoPor" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "protestos_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "notificacoes_extrajudiciais_contratoId_idx" ON "notificacoes_extrajudiciais"("contratoId");

-- CreateIndex
CREATE INDEX "protestos_contratoId_idx" ON "protestos"("contratoId");

-- CreateIndex
CREATE INDEX "protestos_situacao_idx" ON "protestos"("situacao");

-- CreateIndex
CREATE INDEX "protestos_demonstrativoDocToken_idx" ON "protestos"("demonstrativoDocToken");

-- AddForeignKey
ALTER TABLE "notificacoes_extrajudiciais" ADD CONSTRAINT "notificacoes_extrajudiciais_contratoId_fkey" FOREIGN KEY ("contratoId") REFERENCES "contratos_credito"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "protestos" ADD CONSTRAINT "protestos_contratoId_fkey" FOREIGN KEY ("contratoId") REFERENCES "contratos_credito"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "protestos" ADD CONSTRAINT "protestos_notificacaoId_fkey" FOREIGN KEY ("notificacaoId") REFERENCES "notificacoes_extrajudiciais"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

