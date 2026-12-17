-- Confirmação do veículo antes da formalização — fluxo único (doc 02 §31.7, decisão Luís 16/12).
-- Sem mudança de tabela: usa os campos da proposta que a lista de espera já tinha
-- (veiculoAtribuidoEm, veiculoConferidoEm, conferenciaVeiculo) e a reserva do ativo.

-- Tipo de operação no motor de aprovação: carro diferente da base aprovada. Aditivo.
INSERT INTO "tipos_operacao_alcada" ("id","chave","nome","aprovacoesNecessarias","ativo","createdAt","updatedAt")
SELECT 'toa_confirmacao_veiculo','confirmacao_veiculo','Confirmação do veículo (carro diferente da base)',1,true,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM "tipos_operacao_alcada" WHERE "chave"='confirmacao_veiculo');

-- Uma aprovação: APROVADOR, DIRETOR e ADMIN sem limite (editável em Configurações › Alçadas).
INSERT INTO "alcadas" ("id","papel","tipoOperacao","limiteMinimo","limiteMaximo","ilimitado","ativo","createdAt","updatedAt")
SELECT v.id, v.papel::"RoleUsuario", 'confirmacao_veiculo', 0.00, 0.00, true, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM (VALUES ('alc_confv_apr','APROVADOR'), ('alc_confv_dir','DIRETOR'), ('alc_confv_adm','ADMIN')) AS v(id,papel)
WHERE NOT EXISTS (SELECT 1 FROM "alcadas" a WHERE a."papel"=v.papel::"RoleUsuario" AND a."tipoOperacao"='confirmacao_veiculo');

-- Lista de espera com carro já conferido pela análise (fluxo antigo): o carro
-- continua Reservado para a proposta e a confirmação vale (doc 02 §31.7 item 10).
-- Nada a migrar: veiculoConferidoEm já está preenchido.
