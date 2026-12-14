-- Entrada cobrada no cartão pelo sistema (doc 02 §4-A.3, decisão Luís 14/12/2026).
-- Só acrescenta colunas anuláveis: contratos existentes seguem como Pix.
ALTER TABLE "contratos_credito" ADD COLUMN "entradaLinkPagamento" TEXT;
ALTER TABLE "contratos_credito" ADD COLUMN "entradaCartaoParcelas" INTEGER;
ALTER TABLE "contratos_credito" ADD COLUMN "entradaCartaoTotal" DECIMAL(12,2);
ALTER TABLE "contratos_credito" ADD COLUMN "entradaCartaoParcelamentoId" TEXT;
