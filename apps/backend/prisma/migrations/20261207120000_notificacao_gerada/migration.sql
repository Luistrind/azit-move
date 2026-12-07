-- Doc 02 §35.1 (Luís 07/12): notificação extrajudicial GERADA pelo sistema e assinada pela Azit na ZapSign.
-- Aditiva: colunas novas, todas opcionais ou com padrão; nada existente muda.
ALTER TABLE "notificacoes_extrajudiciais"
    ADD COLUMN "valor" DECIMAL(14,2),
    ADD COLUMN "semanasAtraso" INTEGER,
    ADD COLUMN "docToken" TEXT,
    ADD COLUMN "signatarios" JSONB,
    ADD COLUMN "simulado" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "assinadaEm" TIMESTAMP(3);

CREATE INDEX "notificacoes_extrajudiciais_docToken_idx" ON "notificacoes_extrajudiciais"("docToken");
