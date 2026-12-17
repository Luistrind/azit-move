-- Lembrete de parcela pelo WhatsApp nasce LIGADO (doc 02 §28.3, decisão Luís 17/12/2026).
-- Daqui para frente o sistema liga no dia zero do contrato; esta migração liga
-- quem JÁ tem contrato ativo e ficou de fora do lote de 22/11. Quem o operador
-- desligou na ficha (desligadoEm preenchido) continua desligado.

-- Já tem registro, desligado, e ninguém desligou à mão.
UPDATE "lembretes_titular" l
SET "ativo" = true, "ligadoEm" = now(), "updatedAt" = now()
WHERE l."ativo" = false
  AND l."desligadoEm" IS NULL
  AND EXISTS (
    SELECT 1 FROM "contratos_credito" c
    JOIN "contas" co ON co."id" = c."contaId"
    WHERE co."titularId" = l."titularId" AND c."status" = 'ATIVO' AND c."deletedAt" IS NULL
  );

-- Ainda sem registro.
INSERT INTO "lembretes_titular" ("id", "titularId", "ativo", "ligadoEm", "createdAt", "updatedAt")
SELECT 'lt_' || md5(random()::text || t."id"), t."id", true, now(), now(), now()
FROM "titulares" t
WHERE t."deletedAt" IS NULL
  AND NOT EXISTS (SELECT 1 FROM "lembretes_titular" l WHERE l."titularId" = t."id")
  AND EXISTS (
    SELECT 1 FROM "contratos_credito" c
    JOIN "contas" co ON co."id" = c."contaId"
    WHERE co."titularId" = t."id" AND c."status" = 'ATIVO' AND c."deletedAt" IS NULL
  );
