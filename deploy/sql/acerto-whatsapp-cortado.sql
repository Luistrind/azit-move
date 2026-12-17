-- WhatsApp do cadastro cortado pela máscara antiga (17/12/2026).
-- Número vindo da conversa/lead com o DDI ("5517992145313") era cortado em 11
-- dígitos na tela do atendimento: "55179921453" — o 55 do DDI no lugar do DDD e
-- os 2 últimos dígitos perdidos. Resultado: a conversa seguia como lead e o
-- lembrete de parcela ia para um número que não existe.
--
-- Acha o número certo na conversa (mensagens_whatsapp) ou no lead (leads) que
-- começa com os dígitos gravados; só corrige quando há UM candidato.
--
-- 1) Conferir (só leitura):
--   git show origin/<branch>:deploy/sql/acerto-whatsapp-cortado.sql | \
--     docker exec -i $(docker ps -qf name=azit_azit-db | head -1) psql -U azit -d azit -f -
-- 2) Corrigir (depois de conferir a lista):
--   git show origin/<branch>:deploy/sql/acerto-whatsapp-cortado.sql | \
--     docker exec -i $(docker ps -qf name=azit_azit-db | head -1) psql -U azit -d azit -v aplicar=1 -f -

CREATE TEMP TABLE acerto_wpp AS
WITH cortados AS (
  SELECT t.id, t.nome, t.whatsapp, regexp_replace(t.whatsapp, '\D', '', 'g') AS d
    FROM titulares t
   WHERE t."deletedAt" IS NULL
     AND regexp_replace(t.whatsapp, '\D', '', 'g') ~ '^55[1-8][0-9]{8}$'
), numeros AS (
  SELECT DISTINCT numero AS n FROM mensagens_whatsapp
  UNION
  SELECT DISTINCT regexp_replace(coalesce(telefone, ''), '\D', '', 'g') FROM leads
), candidatos AS (
  SELECT c.id, c.nome, c.whatsapp, n.n AS certo
    FROM cortados c JOIN numeros n ON length(n.n) = 13 AND n.n LIKE c.d || '%'
)
SELECT id, nome, whatsapp AS gravado, min(certo) AS certo, count(*) AS candidatos
  FROM candidatos GROUP BY id, nome, whatsapp;

\echo '== Cadastros com WhatsApp cortado (candidatos = 1 são corrigidos) =='
SELECT nome, gravado, certo, candidatos FROM acerto_wpp ORDER BY nome;

\if :{?aplicar}
BEGIN;
UPDATE titulares t SET whatsapp = a.certo, "updatedAt" = now()
  FROM acerto_wpp a WHERE a.id = t.id AND a.candidatos = 1;
INSERT INTO logs_auditoria (id, acao, entidade, "entidadeId", antes, depois, "createdAt")
SELECT 'acwpp_' || md5(random()::text || a.id), 'whatsapp_corrigido_mascara', 'titular', a.id,
       jsonb_build_object('whatsapp', a.gravado), jsonb_build_object('whatsapp', a.certo), now()
  FROM acerto_wpp a WHERE a.candidatos = 1;
COMMIT;
\echo '== Corrigidos =='
SELECT t.nome, t.whatsapp FROM titulares t JOIN acerto_wpp a ON a.id = t.id ORDER BY t.nome;
\else
\echo 'Só conferência. Para corrigir, rode de novo com -v aplicar=1'
\endif
