-- Doc 02 §4-A.3 (Luís 10/12): campanha com semanas iniciais (ex.: Mobi — entrada
-- R$ 1.990 + 8 semanas de R$ 489,90, depois a parcela normal do simulador).
-- Aditiva: enum e colunas novas, todas opcionais ou com padrão; nada existente muda.
CREATE TYPE "MoldeOferta" AS ENUM ('PARCELA_FIXA', 'SEMANAS_INICIAIS');

ALTER TABLE "ofertas_fixas"
    ADD COLUMN "molde" "MoldeOferta" NOT NULL DEFAULT 'PARCELA_FIXA',
    ADD COLUMN "semanasIniciais" INTEGER,
    ADD COLUMN "modeloContem" TEXT;

ALTER TABLE "ofertas"
    ADD COLUMN "ofertaFixaId" TEXT,
    ADD COLUMN "semanasIniciais" INTEGER,
    ADD COLUMN "valorSemanaInicial" DECIMAL(12,2);

ALTER TABLE "propostas"
    ADD COLUMN "ofertaFixaId" TEXT,
    ADD COLUMN "semanasIniciais" INTEGER,
    ADD COLUMN "valorSemanaInicial" DECIMAL(12,2);

ALTER TABLE "contratos_credito"
    ADD COLUMN "ofertaFixaId" TEXT,
    ADD COLUMN "semanasIniciais" INTEGER,
    ADD COLUMN "valorSemanaInicial" DECIMAL(12,2);
