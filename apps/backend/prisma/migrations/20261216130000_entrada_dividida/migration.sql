-- Entrada DIVIDIDA entre cartão e Pix (doc 02 §4-A.3, decisão Luís 16/12/2026).
-- Só acrescenta colunas anuláveis: contratos existentes seguem como estão.
-- entradaCartaoValor = parte da entrada paga no cartão (valor de face, sem o
-- acréscimo); o restante vai num Pix gerado quando o cartão é aprovado.
ALTER TABLE "contratos_credito" ADD COLUMN "entradaCartaoValor" DECIMAL(12,2);
ALTER TABLE "contratos_credito" ADD COLUMN "entradaCartaoConfirmadoEm" TIMESTAMP(3);
ALTER TABLE "contratos_credito" ADD COLUMN "entradaPixAsaasId" TEXT;
ALTER TABLE "contratos_credito" ADD COLUMN "entradaPixLink" TEXT;
