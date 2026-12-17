# Especificação de Domínio V3 — Azit Move
**Motor de Crédito: Documento Técnico de Referência**
Versão: 1.0
Data: 2026-06-23

---

## 1. Visão Geral

A plataforma Azit Move é um **motor de crédito** que opera ativos próprios e de terceiros, gerencia contratos de parcelamento com reserva de domínio e presta contas para múltiplos stakeholders — cliente, time operacional, investidor de ativo específico e investidor de fundo.

O sistema é a **fonte única da verdade** da operação. O Asaas é a camada de execução de pagamentos. O PopHub é o sistema de originação de contratos. Toda lógica de negócio, cronogramas, status e rastreabilidade vivem neste sistema.

---

## 2. Princípios do Modelo

- **Asaas executa, Azit controla** — lógica de negócio nunca vive no Asaas.
- **O recebível nasce no dia zero do contrato ATIVO** — o cronograma completo é gerado na **ativação pelo pagamento da entrada** (não na formalização). Na originação nativa: formalização → *Aguardando assinatura* (sem cronograma); assinatura titular+Azit → cobrança da entrada → pagamento → "dia zero" → cronograma/recebíveis/faturas. (Decisão 2026-06-29.) Legado/novação geram o cronograma na criação por já nascerem ativos.
- **A dívida existe independente do ativo** — sinistro, furto ou dano não extinguem a obrigação do cliente.
- **Toda cobrança tem um destino definido** — cada item cobrado tem um credor explícito.
- **A fatura é o agregador, o contrato é a origem** — a dívida nasce no contrato, é cobrada na fatura.
- **Novos produtos entram na próxima fatura** — fatura fechada é imutável.
- **O sistema é operado por humanos, não substituído por eles** — ações críticas são registradas por humanos, o sistema executa as consequências.
- **Encargo → Serviço → Principal** — ordem de imputação de pagamentos.

---

## 2-A. Vocabulário do domínio (decisão 2026-09-07)

Um conceito = um nome. Todo código e tela novos são revisados contra esta seção;
divergência é sinalizada, nunca resolvida em silêncio.

**Convenções estruturais:**
- **status** = estado REAL gravado (fase de vida, ação registrada). **situação** =
  leitura CALCULADA em runtime (Regra 7). Exceções legadas registradas:
  `SituacaoPendencia` e `SituacaoRessalva` são gravadas (renomear em janela futura).
- **periodicidade** é o nome canônico do ritmo (semanal/quinzenal/mensal);
  `frequencia` sobrevive como parâmetro interno dos motores de precificação, mas
  API e tela novas usam periodicidade.

**Termos reservados (um dono cada):**
| Termo | Dono único | O que NÃO é |
|---|---|---|
| Quitação / quitado | Encerramento do CONTRATO com todas as obrigações pagas | Acordo cumprido usa **Cumprido**; veículo ao fim usa **Transferido** |
| Cumprido | ACORDO com todas as parcelas do plano pagas | — |
| Transferido | ATIVO cuja reserva de domínio foi transferida ao cliente (Gatilho 9) | — |
| Em acordo | Situação calculada de contrato/conta/parcela coberta por acordo vigente | Não é status gravado |
| Renegociada | Só a FATURA coberta por acordo (status real) | Parcela coberta exibe "Em acordo"; KPI da ficha é "Acordos" (novação NÃO soma — Regra 5) |
| Vencida | Situação CALCULADA por data (fatura/parcela) | Não existe mais como status gravado de fatura (revisão 07/09 — mesma cirurgia do Inadimplente) |
| Bloqueado | Sempre qualificado em tela: "Veículo bloqueado", "Bloqueado p/ pagamento" (título), fornecedor bloqueado | — |
| Entrada | Pagamento inicial (contrato ou acordo) | A data-limite da entrada do acordo é `dataLimiteEntrada` (é vencimento, não pagamento) |
| Conta | Visão de relacionamento do titular (Regra 11) | Conta BANCÁRIA (financeiro) sempre por extenso em tela |
| Ativo (entidade) | O bem/veículo | ⚠️ Colide com o status "Ativo" de 9 enums — convivência aceita por ora (decisão Luís 07/09: mudar depois); não criar NOVOS usos ambíguos |
| Compra Parcelada | O produto principal (veículo com reserva de domínio) em TODO texto que o cliente vê: fatura, cobrança do Asaas, instrumento, termo | **Nunca "financiamento"/"financiado(a)"** (risco regulatório — decisão Luís 27/09, reforça 05/07 e 22/07). Taxa não coberta pela entrada é "diluída nas parcelas". Nomes internos de variável (`valorFinanciado`) não aparecem para ninguém e ficam |
| Proteção veicular | Produto DISTINTO da compra parcelada, cobrado na mesma fatura como item próprio | **Nunca "embutida"** em descrição de fatura, cobrança ou documento (evidência de venda casada — decisão Luís 27/09). O cálculo por período dentro da parcela é detalhe interno de precificação |

---

## 3. Hierarquia de Entidades

```
ORIGINAÇÃO (funil que antecede e gera o contrato)
  Lead (pré-cadastro leve) ──promovido──► Titular
  Simulação (sobre um Ativo) ──► Oferta escolhida ──► Proposta ──► Análise/Parecer
  Proposta aprovada ──gera──► ContratoCredito

Titular (cadastro único — pessoa física ou jurídica, identificada por CPF/CNPJ)
└── Conta (relacionamento financeiro com a Azit — NÃO é conta corrente)
    ├── ContratoCredito (o que o titular DEVE — financiamento, crédito avulso)
    │   ├── Vínculo de Papel (Titulares: comprador principal, secundário, garantidor)
    │   ├── ItemContratado (produtos da cesta; origem venda ou acordo)
    │   ├── Parcela (cronograma de pagamento)
    │   ├── Fatura (cobrança — agrega itens de vários produtos/contratos)
    │   │   └── ItemFatura (itens agregados: parcela, intermediária, serviço, encargo)
    │   ├── Recebível (direito financeiro)
    │   ├── Acordo (recuperação branda — dilui parcelas, não liquida o contrato)
    │   └── Novação (recuperação radical — liquida o contrato, gera um novo)
    └── ContratoInvestimento (o que a Azit DEVE ao titular — aporte)
        └── OrigemCapital (liga o aporte aos ativos/contratos que financia)

Ativo (com valor de venda próprio; base da precificação)
└── vinculado a um ContratoCredito; financiado por uma OrigemCapital

Produtos apartados (ex: Seguro) — contratos próprios por razão jurídica/tributária,
  mas convergindo na mesma Fatura do titular
```

**Princípio:** a Conta não tem "tipo". Um mesmo titular pode, na mesma conta, ter contratos de crédito (devendo) e contratos de investimento (recebendo). O que o titular acessa é consequência do que a conta possui — não de um atributo que a classifica. Cliente e Investidor são **papéis** que um titular exerce, não entidades de identidade separadas.

> Espelha a lógica bancária: existe um cadastro único de pessoa (CPF), uma conta/relacionamento, e produtos pendurados nela — crédito de um lado, investimento do outro, no mesmo extrato consolidado. A "conta" aqui é visão unificada de relacionamento, **não** conta corrente.

---

## 4. Entidades

---

### 4.1 Titular

Cadastro único de uma pessoa física ou jurídica que tem relacionamento financeiro com a Azit. É a entidade de identidade — existe antes de qualquer produto. "Cliente" e "Investidor" são papéis que um titular exerce (ter contrato de crédito / ter contrato de investimento), não entidades separadas.

**Campos:**
- `id` — identificador único
- `nome` — nome completo / razão social
- `tipo_pessoa` — pf | pj
- `cpf_cnpj` — documento principal (chave de identificação no Asaas)
- `rg` — documento secundário (PF)
- `estado_civil`
- `profissao`
- `whatsapp` — canal de comunicação oficial
- `email` — canal de comunicação oficial
- `endereco`, `bairro`, `cidade`, `estado`, `cep`
- `asaas_customer_id` — ID no Asaas
- `data_cadastro`
- `status` — ativo | inativo | bloqueado

**Relacionamentos:**
- tem uma `Conta`
- pode exercer papéis (comprador, garantidor) em propostas/contratos via Vínculo de Papel (ver 4-A.7)

> **Papéis:** um titular é "cliente" quando sua conta tem ContratoCredito; é "investidor" quando sua conta tem ContratoInvestimento. Pode ser os dois simultaneamente. O papel é derivado do que a conta possui, não armazenado como tipo.

---

### 4.2 IntervenienteGarantidor *(deprecado — ver Vínculo de Papel)*

> **Substituído pelo modelo de papéis.** O garantidor não é mais uma entidade de pessoa separada. Ele é um **Titular** (cadastro único por CPF) que exerce o **papel** de garantidor num contrato específico, via o **Vínculo de Papel** (4-A.7). Isso mantém a coerência com o princípio de que comprador/garantidor/investidor são papéis, não cadastros distintos — e evita um cadastro de segunda classe (o garantidor de hoje pode ser comprador amanhã, sem recadastro).
>
> A responsabilidade solidária pelo cumprimento das obrigações permanece como o significado do papel "garantidor"; muda apenas a forma de modelar (papel de Titular, não entidade própria).

---

### 4.3 Conta

Relacionamento financeiro entre o titular e a Azit. É o ponto central da visão financeira consolidada. Não tem tipo — agrega tanto produtos de crédito quanto de investimento do mesmo titular.

**Campos:**
- `id`
- `titular_id`
- `data_abertura`
- `status` — ativa | suspensa | encerrada

**Responsabilidades:**
- Agrega todos os `ContratoCredito` do titular (o que ele deve)
- Agrega todos os `ContratoInvestimento` do titular (o que a Azit lhe deve)
- Consolida saldo devedor total (lado crédito) e capital/retorno (lado investimento)
- Expõe extrato unificado ao titular

> Um titular que financiou um veículo e também aporta no fundo tem **uma única conta** com um ContratoCredito e um ContratoInvestimento. O acesso a cada módulo (cliente / investidor) é determinado pela presença de cada tipo de contrato.

> **Conta ≠ conta corrente.** A Conta deste modelo é uma **visão unificada de relacionamento/cadastro**, não um produto de conta corrente. Em nenhum lugar (sistema, documento, interface) a Conta deve sugerir conta corrente — isso traria obrigações regulatórias (prevenção à lavagem de dinheiro) e risco que estão fora do escopo. É apenas o agregador que unifica os contratos do titular.

---

## 4-A. Camada de Originação

As entidades a seguir compõem o funil que **antecede e gera** o ContratoCredito. A originação acontece **dentro do sistema**, operada em tela (canal interno do operador) ou, futuramente, em parte pelo próprio cliente (canal público). Substitui o que antes vinha via API do PopHub.

**Funil:** Lead/Titular → Simulação → Oferta escolhida → Proposta → Análise → (aprovação) → Formalização → ContratoCredito → Ativação.

### 4-A.1 Lead

Registro **leve** de uma pessoa que iniciou um atendimento mas ainda não tem cadastro pleno. Criado no pré-cadastro com o mínimo para liberar a simulação. Pode duplicar (mesma pessoa pode gerar vários leads ao longo do tempo) e pode nunca avançar.

**Campos:**
- `id`
- `nome`
- `cpf` — **pode faltar no cadastro desde 2026-11-25** (§34.5: lead nascido no WhatsApp); obrigatório para simular
- `data_nascimento`
- `canal_origem` — ex: operador interno, landing page, WhatsApp
- `data_criacao`

> **Lead vs Titular.** O Lead é só para quem **ainda não existe** no sistema. Se o CPF já pertence a um Titular, não se cria Lead — recupera-se o Titular. Quando a proposta avança e o cadastro completo é coletado, o Lead é **promovido a Titular**, com **reconciliação por CPF** (se já houver Titular com aquele CPF, reaproveita; leads anteriores do mesmo CPF são reconciliados, não duplicados).

### 4-A.2 Simulação

> **Decisão 2026-07-05, Luís (Etapa A — Simulação V3, doc do Vicente + planilha):** a simulação é a **porta de entrada comercial**, com cálculo no backend, **parâmetros versionados** e rastreabilidade completa. Linguagem comercial de **venda parcelada** — nunca "financiamento". A visão do cliente mostra só a condição comercial (veículo, valor à vista, entrada, prazo, frequência, parcela); CI/CR/TR e memória de cálculo são **internos**.

Sessão de exploração de condições para um **Ativo específico OU um valor à vista manual** (quando ainda não há veículo definido).

**Campos:**
- `id`
- `lead_id` ou `titular_id` — pode existir solta no início; vincula-se ao avançar
- `ativo_id` — opcional; quando ausente, `valor_avista` manual
- `valor_avista` — base comercial (do cadastro do ativo ou manual; origem registrada)
- `valor_entrada` — respeitando entrada mínima (parâmetro) e ≤ valor à vista
- `prazo_meses` — 6 a 48 (parâmetros), prazos padronizados 6/12/24/36/48
- `frequencia` — mensal | quinzenal | semanal (define a parcela final exibida)
- `status` — rascunho | calculada | apresentada | convertida | cancelada (**expirada é derivada** de `valida_ate` em runtime — Regra 7)
- `valida_ate` — validade (parâmetro `validade_dias`); conversão de expirada exige recálculo
- `parametro_versao_id` — **versão dos parâmetros usada no cálculo** (nunca recalcular silenciosamente)
- `observacoes_internas`, `data_criacao`

**Memória de cálculo (interna, backend):** `VP = VA + CI − EN` → `PM1 = VP × [TR×(1+TR)^PC] / [(1+TR)^PC − 1]` (Price mensal) → `PMT = PM1 + CR` → parcela quinzenal = PMT ÷ fator quinzenal; semanal = PMT ÷ fator semanal → `PF` conforme frequência.

**Parâmetros versionados (`VersaoParametrosSimulacao`):** CI (comissão consignado inicial), CR (comissão consignado recorrente), TR (taxa a.m.), entrada mínima, prazo mín./máx., prazos padronizados, **fator semanal = 4,345** e **fator quinzenal = 2,1725** (semanas/mês reais — decisão reunião 04/07; a planilha usava 4 e 2), validade em dias, ofertas padrão, vigência. Alteração restrita (ADMIN/DIRETOR) e **auditada**; nova configuração = **nova versão** (histórico preservado).

### 4-A.3 Oferta

Uma opção concreta apresentada na simulação. **Três origens**:
1. **Oferta padrão** — combos parametrizados (ex.: 48m/semanal/entrada 3.990) calculados automaticamente sobre o valor à vista;
2. **Oferta fixa** (entidade `OfertaFixa`) — condição comercial **desenhada** pela Azit (entrada e parcela em valores redondos, ex.: "R$ 599/semana"), com **ativos vinculados** a ela no cadastro; aparece em destaque quando o ativo selecionado está vinculado;
3. **Personalizada** — entrada/prazo/frequência informados pelo operador ("Simular outras opções").

> **Campanha com semanas iniciais (decisão 2026-12-10, Luís — campanha do Mobi).** A oferta
> fixa ganha um segundo **molde** e passa a se chamar **Campanha** na tela (mesma entidade
> `OfertaFixa`; nada de estrutura paralela). Moldes:
> - **Parcela fixa** (o de sempre): entrada e parcela desenhadas para o contrato inteiro.
> - **Semanas iniciais**: entrada fixa (ex.: R$ 1.990) + **N semanas de valor fixo** (ex.: 8 ×
>   R$ 489,90); da semana N+1 em diante vale a **parcela normal do simulador**.
>
> Regras do molde *semanas iniciais*:
> 1. **Só semanal.** A campanha só aparece em simulação semanal; N é múltiplo de 4.
> 2. **Quais carros:** todo ativo do estoque cujo modelo contenha o texto da campanha (ex.:
>    "Mobi"), sem vínculo carro a carro — o vínculo pelo cadastro continua valendo para os dois
>    moldes. Não vale para veículo de referência (lista de espera).
> 3. **Prazo escolhido inclui as N semanas** ("48 meses" = 8 semanas + o restante). A parcela
>    normal é a do motor vigente calculada sobre **valor de venda − entrada da campanha**, no
>    prazo de **(prazo − N÷4) meses** (as N semanas valem N÷4 meses pelo divisor comercial 4 —
>    §4-A.3, decisão 11/07). Ex.: 48 meses, 8 semanas → parcela normal em 46 meses.
> 4. **Nº de parcelas:** o do prazo escolhido (48 meses semanal = 209); as N primeiras são as
>    de valor fixo e as demais (209 − 8 = 201) as normais. O contrato termina no mesmo dia de um
>    contrato normal do mesmo prazo.
> 5. **Valor global** = entrada + N × valor fixo + parcelas normais. As semanas fixas **não
>    abatem o valor do carro no cálculo da parcela** (só a entrada abate), mas **compõem o valor
>    global** e o saldo do contrato.
> 6. **Na fatura**, cada semana fixa é **um valor único promocional** (uma linha, sem separar
>    carro e proteção). A partir da N+1, a parcela volta ao normal, com proteção como item próprio
>    (§4-A.4). A proteção do contrato é a mesma da simulação normal.
> 7. **Quitação antecipada:** semanas fixas ainda não vencidas entram **pelo valor cheio**, sem
>    desconto; as parcelas normais seguem a regra de sempre (§7.4).
> 8. **Régua, bloqueio, rescisão e protesto** valem desde a 1ª semana (são parcelas do
>    contrato); na rescisão, semanas pagas contam como parcelas pagas (§29).
> 9. **Entrada abaixo da mínima não pede alçada:** a campanha é a condição aprovada.
> 10. **Sem data para acabar:** fica no ar até ser desativada na tela (as datas de vigência
>     continuam opcionais).
> 11. **Rastreio:** oferta, proposta e contrato guardam a campanha de origem.
>
> *Provisórios (a validar):* plano de proteção maior que o Essencial soma o adicional só nas
> parcelas normais (as N semanas ficam no valor anunciado); redação da cláusula 3.2 (b) do
> contrato com os dois valores de parcela — **jurídico valida**.

**Campos:**
- `id`, `simulacao_id`
- `tipo` — oferta_fixa | padrao | personalizada
- `origem_calculo` — pacote_generico | valor_venda_ativo (legado)
- `valor_entrada`, `entrada_parcelada`
- `prazo_meses`, `frequencia`
- `valor_parcela` — PF calculada e **gravada** (não recalculada)
- `numero_parcelas` — arredondamento de `prazo_meses × fator` da frequência; última parcela absorve resíduo
- `selecionada` — booleano

> **Conversão em contrato:** periodicidade = frequência; nº de parcelas = prazo_meses × fator (mensal 1×, quinzenal 2,1725×, semanal 4,345×, arredondado); total idêntico ao plano mensal (resíduo na última parcela).

> **Decisão 2026-07-11 (reunião Vicente) — dois fatores, dois momentos:** na **precificação/simulação**, a parcela exibida divide o PMT por **4** (semanal) e **2** (quinzenal) — números comerciais, congelados no snapshot; o **4,345/2,1725** é usado só na **PARAMETRIZAÇÃO DO CONTRATO** para o nº exato de parcelas. A **quantidade de parcelas não aparece na simulação** (só prazo em meses + parcela + entrada). **Parametrização** é etapa própria antes da formalização: o operador define a **data da 1ª parcela** (ex.: segunda p/ motorista de app); a versão do texto do contrato carrega automática (a mais atual — admin gerencia, operador não escolhe). Mudança de parâmetro NUNCA afeta contratos/simulações existentes (snapshot). **Antecipação de parcela** (§7.4): parcela = capital + remuneração do capital + serviço → antecipando, **serviço é isento**, **remuneração recebe desconto na TR** e o capital é pago integral — *fórmula final das grandezas com o Vicente (pendente)*. **Capital: tratar tudo como capital de INVESTIDOR** (Popcarros = investidor) para simplificar o modelo — implementação plena junto com o breakdown do recebível.

> **Intermediárias (entrada parcelada):** quando a entrada é parcelada, no **mínimo 60%** vai numa única parcela à vista (a primeira), e o **restante (até 40%)** é diluído em parcelas-balão que concorrem com as parcelas do contrato (entram nas faturas seguintes como ItemFatura — ver 4.12).

> **Decisão 2026-08-16 (Luís, teste ponta a ponta em produção) — a entrada paga MATERIALIZA
> internamente.** Antes, a cobrança da entrada existia só no Asaas: o pagamento disparava o dia
> zero e sumia (valor pago R$ 0, extrato vazio) — viola a Regra 1 (Asaas executa, Azit controla).
> Agora, no dia zero: (a) o contrato grava `entradaPagaEm` + `valorEntradaPago` (60% quando
> parcelada — o restante já são as intermediárias); (b) nasce uma **Fatura PAGA** na conta com
> item de tipo **ENTRADA** e o `asaasChargeId` da cobrança (registro financeiro conta-cêntrico);
> (c) o extrato do contrato ganha o evento "Entrada paga"; (d) o `valorPago` do resumo soma a
> entrada às parcelas pagas. Gates da mesma decisão: **gerar a cobrança da entrada exige origem
> de capital no ativo** (a falha silenciosa no dia zero vira erro claro ANTES do dinheiro) e
> **falha de job de ativação vira log + notificação no sino** (nunca mais morrer muda no Redis).
>
> **Revisão 2026-08-30 (Luís, homologação) — entrada NÃO é fatura: é LANÇAMENTO da conta.**
> A materialização como "fatura sintética PAGA" (item b acima) foi **rejeitada em homologação**:
> a entrada aparecia como uma fatura estranha no histórico (numeração deslocada, sem parcelas,
> sem ciclo) e a entrada do ACORDO não aparecia em lugar nenhum. Modelo novo: **`LancamentoConta`**
> — registro financeiro próprio da conta para dinheiro que entra **fora do ciclo de fatura**,
> com tipos `ENTRADA_CONTRATO` e `ENTRADA_ACORDO` (valor, data de pagamento, `asaasChargeId`,
> vínculo com contrato/acordo). Consequências: (a) a fatura volta a ser SÓ o ciclo de cobrança;
> (b) o histórico da ficha do titular ganha os lançamentos ao lado das faturas ("relacionamento
> Azit" completo); (c) o `valorPago` do resumo soma faturas pagas + lançamentos; (d) o extrato
> do contrato segue com o evento "Entrada paga" (campos do contrato); (e) a **entrada do acordo**
> passa a materializar como lançamento na efetivação (antes só mudava status). As faturas
> sintéticas existentes são **convertidas em lançamentos** pela migração (mesmo valor, data e
> cobrança) e removidas da régua de faturas. A numeração de fatura passa a ser `max(numero)+1`
> (era `count+1`, frágil a remoções). Itens (a)–(d) da decisão 2026-08-16 seguem valendo no
> que não conflita (gates de origem de capital e notificação de falha de job intactos).

> **Contrato SEM entrada é caso válido** (decisão 2026-08-16, Luís): incomum para cliente novo,
> mas real em **upgrade de veículo** de cliente existente e no **Reembolso Parcelado**. Com
> `valorEntrada = 0`, o passo "gerar cobrança da entrada" **ativa direto**: sem cobrança no
> Asaas, dia zero imediato (cronograma nasce no clique) — as assinaturas continuam obrigatórias
> e o gate de origem de capital também. Nada de cobrança de valor zero (o Asaas recusa).

> **Entrada só vale INTEIRA (decisão 2026-11-15, Luís).** Pagamento em parte existe só dentro
> das faturas (§32.6); **não conta como entrada**. O webhook leva o valor recebido no job
> (`ativacao:`) e a ativação só acontece se ele for **maior ou igual à entrada cobrada** (os 60%
> à vista, na entrada parcelada). Recebido a menor: **não é dia zero** — sem cronograma, contrato
> segue em *Aguardando pagamento inicial*; o recebimento fica registrado (auditoria
> `entrada_paga_a_menor`, com valor recebido, valor da entrada e id do pagamento) e a Carteira
> recebe notificação de **FALHA** para tratar à mão (complemento ou devolução). O Pix do Asaas
> não aceita valor diferente do cobrado; a regra fica explícita para qualquer gateway ou meio.

> **Entrada paga FORA da cobrança do sistema — cartão parcelado no Asaas (decisão 2026-12-10,
> Luís; caso Wanderson, contrato 2026120004).** O cliente às vezes paga a entrada antes da
> formalização, numa cobrança feita à mão no Asaas (ex.: link de cartão em 4×), inclusive para
> outro carro que depois foi trocado. Gerar a cobrança da entrada faria o cliente pagar duas
> vezes. Regra:
> 1. **Onde:** na conclusão da proposta, com o pacote assinado e a entrada ainda não paga, o
>    operador usa **"Entrada já paga no Asaas"** em vez de gerar a cobrança.
> 2. **O que aparece:** as cobranças **pagas** no Asaas dos clientes com o **CPF do titular**
>    que ainda não estão ligadas a nada no sistema (fatura, entrada, lançamento, acordo,
>    novação, rescisão, legado, outro recebimento de cartão). Parcelamento aparece como **uma
>    compra** com as N parcelas. Nunca cobrança de outro CPF.
> 3. **Vale como entrada** se todas as parcelas da compra estão pagas no Asaas — no cartão,
>    *confirmada* (autorizada) já é paga, mesmo com o crédito caindo mês a mês — e o **total é
>    maior ou igual à entrada cobrada** (a regra da entrada inteira, acima). Abaixo: recusado.
> 4. **O excedente é acréscimo do cartão** (juros do parcelamento cobrados do cliente pelo
>    Asaas): **não vira crédito do cliente**, fica só registrado. A entrada do contrato continua
>    com o valor do contrato.
> 5. **Efeito:** o mesmo do pagamento da cobrança da entrada — dia zero, cronograma, ativação
>    do pacote e `LancamentoConta` ENTRADA_CONTRATO pelo valor da entrada, **com a data do
>    pagamento no Asaas**. Se o sistema já tinha emitido a cobrança da entrada e ela segue em
>    aberto, ela é **removida no Asaas** (o cliente não paga duas vezes).
> 6. **Conciliação no tempo (a Azit não antecipa):** cada parcela vira um **recebimento de
>    cartão** do contrato, com valor cobrado, valor líquido (descontada a taxa do Asaas) e
>    previsão de crédito. O aviso de crédito do Asaas (PAYMENT_RECEIVED) daquela cobrança marca a
>    parcela **creditada**; estorno ou chargeback marca **estornada** e avisa a Carteira (o
>    contrato não é desfeito sozinho — tratamento manual, padrão provisório da Regra 12).
>    "Conferir no Asaas" relê as parcelas, para o caso de aviso perdido. A tela do contrato mostra
>    "Entrada paga no cartão em N× — X de N creditadas — próxima em …".
> 7. **Auditoria:** quem registrou, quando, a compra do Asaas, o valor pago e o acréscimo.

> **Entrada cobrada NO CARTÃO pelo sistema (decisão 2026-12-14, Luís).** Na hora de gerar a
> cobrança da entrada, o operador escolhe **Pix** (como sempre) ou **cartão de crédito em 1× a
> 12×** (`MAX_PARCELAS_CARTAO_ENTRADA`). Regra:
> 1. **O cliente paga o acréscimo do cartão.** A API do Asaas não repassa o custo do parcelamento
>    sozinha: o sistema calcula o total para que a Azit receba **a entrada cheia, líquida da tarifa
>    do cartão** — total = (entrada + tarifa fixa) ÷ (1 − tarifa % da faixa de parcelas). A tabela
>    de tarifas fica em `packages/utils` (`TARIFA_CARTAO_ASAAS`) e é **padrão provisório**
>    (Regra 12): tarifas públicas do Asaas — 1×: 2,99% + R$ 0,49; 2–6×: 3,49% + R$ 0,49;
>    7–12×: 3,99% + R$ 0,49 —, a confirmar com o contrato da conta. Conferência: o caso Wanderson
>    (R$ 1.990 em 4×) dá R$ 2.062,48 pela fórmula (arredondada para cima), contra R$ 2.062,44 cobrados pelo painel.
>    Na tela é "acréscimo do cartão", nunca "juros".
> 2. **A cobrança** é um parcelamento no cartão no Asaas (`installmentCount` + `totalValue`), com a
>    mesma referência `ativacao:<contrato>`. O número de parcelas é escolhido antes de gerar; para
>    mudar, cancela-se e gera-se outra. O link de pagamento do Asaas aparece na tela para o operador
>    enviar ao cliente (vale também para o Pix).
> 3. **Ativa na aprovação do cartão.** A operadora garante o valor no dia da compra: quando as
>    parcelas do parcelamento estão confirmadas, o contrato ativa (dia zero = data da confirmação),
>    com a regra da entrada inteira aplicada ao **total do parcelamento**. Enquanto alguma parcela
>    ainda não aparece confirmada, o sistema espera o aviso seguinte (não trata como entrada a menor).
> 4. **A conciliação é a do item 6 acima:** cada parcela vira um recebimento de cartão do
>    contrato, acompanhado até o crédito cair (a Azit não antecipa); estorno/chargeback avisa a
>    Carteira. O acréscimo fica registrado, não vira crédito do cliente.

> **Entrada DIVIDIDA entre cartão e Pix (decisão 2026-12-16, Luís).** Além de Pix e cartão, o
> operador pode **dividir** a entrada: informa quanto vai no cartão (e em quantas parcelas) e o
> restante vai no Pix. Regra:
> 1. **As duas partes somam a entrada**; cada uma maior que zero e acima do mínimo de cobrança do
>    Asaas (R$ 5,00 — padrão provisório, Regra 12, `MINIMO_PARTE_ENTRADA_CENTAVOS`). O acréscimo do cartão (item 1 acima) incide **só sobre a parte do cartão**; a tela
>    mostra o total do cartão com acréscimo e o Pix do restante antes de gerar.
> 2. **Um link de cada vez, cartão primeiro.** O sistema gera só o parcelamento no cartão (mesma
>    referência `ativacao:<contrato>`) e mostra o link para o operador enviar. Cartão recusado ou
>    não pago: nada entrou, o operador cancela e refaz com outra divisão ou outra forma. Com o
>    cartão **confirmado** (todas as parcelas, item 3 acima), o sistema **gera sozinho a cobrança
>    Pix do restante** e mostra o novo link; o operador é avisado para enviar.
> 3. **Ativa quando a segunda parte é paga.** Dia zero = data do pagamento do Pix (o que completa
>    a entrada). A regra da entrada inteira vale para a **soma das duas partes** (acréscimo fora).
>    Cartão confirmado sozinho não ativa nada.
> 4. **Primeira parte paga e a segunda não:** o contrato não ativa e nada é desfeito sozinho. A
>    Carteira é avisada (a mesma notificação da entrada incompleta, §32.6) quando o Pix vence sem
>    pagamento; o operador gera de novo o Pix pela tela (botão "Gerar o Pix do restante de
>    novo"). Passar o restante para outro cartão, ou cancelar e devolver o cartão, é feito à mão
>    no Asaas por enquanto (padrão provisório, Regra 12). Com o cartão aprovado, a forma não se
>    troca mais e "Entrada já paga no Asaas" some da tela.
> 5. **Conciliação e Carteira:** a parte do cartão vira recebimentos de cartão (item 6 acima,
>    acompanhados até o crédito); a parte do Pix conta no dia do pagamento. No Recebido (§27.13
>    item 1), só a parte do cartão sai do caixa e entra parcela a parcela no crédito; o
>    `LancamentoConta` ENTRADA_CONTRATO segue pelo valor inteiro da entrada.
> 6. **Na tela** o bloco da entrada mostra as duas partes com a situação de cada uma ("Cartão 4×
>    R$ X — confirmado" · "Pix R$ Y — aguardando pagamento") e o link da parte em aberto.
> 7. **Auditoria:** quem dividiu, valores de cada parte, parcelas do cartão, acréscimo, e a
>    geração automática do Pix.

### 4-A.4 Proposta

A oferta escolhida formalizada como pedido de crédito. É o que **persiste** e tem **máquina de estados própria** (distinta da do ContratoCredito). A proposta aprovada **gera** o ContratoCredito.

**Campos:**
- `id`
- `simulacao_id` / `oferta_id` — a oferta que originou a proposta
- `titular_id` — comprador principal (após promoção do lead)
- `ativo_id` — **opcional desde 2026-11-03 (§31)**: a proposta tem um ativo do estoque OU um veículo de referência (`referencia_id`), nunca os dois até a atribuição
- `modalidade` — assinatura | compra_parcelada | compra_vista
- `valor_entrada`, `prazo_semanas`, `valor_parcela`, `numero_parcelas` — condições da oferta escolhida
- `status` — pendente | em_análise | aprovada | reprovada | cancelada | em_formalização | convertida
- `parecer_id` — resultado da análise
- `data_criacao`

**Relacionamentos:**
- vincula um ou mais `Titular` com **papel** (ver 4-A.7) — comprador principal, comprador secundário, garantidor
- referencia um `Ativo`
- gera um `ContratoCredito` na conversão

> **Status e transições:** Pendente → Em Análise → Aprovada/Reprovada → Em Formalização → Convertida (ou Cancelada). Aprovada/Reprovada só ocorrem **dentro do fluxo de análise documental** (com parecer), não por movimentação livre. Convertida significa que o ContratoCredito já foi gerado.
>
> **O status é DERIVADO dos fatos (decisão Luís, 2026-11-04 — caso Arlindo):** nenhum fluxo grava o status da proposta diretamente. Uma única função (`derivarStatusProposta`, backend) decide a partir dos fatos — análise de cadastro aberta/liberada/não aprovada/encerrada, parecer legado, contrato gerado — e um único gravador (`PropostaStatusService.sincronizar`) é chamado por quem produz o fato (abrir análise por qualquer caminho, liberar, não aprovar, encerrar, registrar parecer, gerar contrato). Cancelada é evento e nunca se desfaz por fato; Em Formalização é um passo da família Aprovada e fica quando os fatos dizem "aprovada"; sem fato que decida, o gravado permanece (reprova da Camada 1, arraste no kanban). Uma varredura na subida do sistema e diária (5h) passa toda proposta viva pela função, corrige divergência e a registra na auditoria (`proposta_status_sincronizado`) — divergência corrigida é sinal de fluxo gravando status por fora, e o log aponta. Motivo: o campo era escrito em nove pontos de cinco módulos e o "Abrir análise" pela página da proposta nunca movia a proposta de Pendente — a coluna Em Análise vivia em zero. Na tela, "Próximo: Análise" passou a ENVIAR a proposta (mesmo caminho do atendimento) e o passo Análise do stepper só se acende com a proposta em análise.

### 4-A.5 DocumentoProposta

Documento **digital anexado** ao cadastro de uma pessoa no contexto de uma proposta. A análise é manual quanto ao julgamento, mas a coleta é 100% digital — nada de papel físico.

**Campos:**
- `id`
- `proposta_id`
- `titular_id` — a quem o documento pertence (por papel)
- `tipo` — cnh | comprovante_endereco | comprovante_renda | relatorio_brick | outro
- `arquivo_ref` — referência do arquivo armazenado
- `data_anexo`

> Documentos obrigatórios do comprador principal (conhecimento herdado do PopHub): **CNH**, **comprovante de endereço**, **comprovante de renda** (extratos de plataformas como Uber, 99, InDrive, etc.), **relatório Brick**. Comprador secundário, quando incluído, exige conjunto equivalente.

### 4-A.6 Parecer

Resultado da análise de crédito de uma proposta. Modelado como **resultado** independente de origem — hoje preenchido por um analista (manual), no futuro podendo vir de bureau de crédito ou regras automáticas, sem refazer a estrutura.

**Campos:**
- `id`
- `proposta_id`
- `resultado` — aprovado | aprovado_com_ressalvas | reprovado
- `motivo_reprovacao` — de uma lista, quando reprovado
- `exige_garantidor` — booleano (aprovação com ressalvas pode exigir)
- `analista_id` — quem emitiu (nulo quando automático, no futuro)
- `data`

> Estrutura **preparada para evoluir**: integração futura com bureaus (Serasa/SPC) e lista própria de parâmetros de aprovação automatizados. Não entra na primeira versão completa, mas o modelo não fecha portas.

### 4-A.7 Vínculo de Papel (Titular ↔ ContratoCredito / Proposta)

Não é uma entidade de pessoa — é o **vínculo** que dá a um Titular um papel num contrato/proposta específico. "Comprador" e "garantidor" são papéis, não cadastros separados (mesma lógica de cliente/investidor).

**Campos:**
- `id`
- `proposta_id` ou `contrato_credito_id`
- `titular_id`
- `papel` — comprador_principal | comprador_secundario | garantidor

> **CPF único entre papéis:** como o Titular já é único por CPF, basta impedir que o mesmo Titular ocupe dois papéis no mesmo contrato. O garantidor não é cadastro de segunda classe — se amanhã quiser financiar, já é Titular.

---

### 4.4 Ativo

O bem objeto do contrato — hoje predominantemente veículos.

**Campos:**
- `id`
- `tipo` — veiculo | outro
- `descricao` — ex: "Hyundai HB20S 2025"
- `marca`
- `modelo`
- `ano_fabricacao`
- `ano_modelo`
- `cor`
- `placa`
- `chassi` — identificador único do veículo
- `renavam`
- `origem` — locadora | particular | concessionaria
- `combustivel` — flex | gasolina | eletrico
- `quilometragem_entrada`
- `valor_aquisicao` — custo de aquisição (quanto a Azit pagou pelo veículo)
- `valor_venda` — valor de venda do ativo, cadastrado manualmente; **base da precificação individualizada** na simulação
- `pacote_oferta_id` — vínculo opcional a um pacote/oferta genérica (legado PopHub); quando presente, o pacote aparece como opção na simulação
- `status` — disponivel | **em_preparacao** (§25.8: checklist antes da venda) | **reservado** (§31.4: preso a uma proposta aprovada da lista de espera) | em_contrato | transferido | recuperado | sinistrado

**Relacionamentos:**
- tem uma `OrigemCapital`
- vinculado a um `ContratoCredito`

> **Precificação centrada no ativo.** Cada ativo (veículo usado) tem custo próprio, por isso a precificação parte do **valor de venda do ativo individual**, não de um produto-catálogo genérico — corrige o erro do PopHub, onde o produto genérico ignorava o custo de aquisição real e prejudicava a rastreabilidade para o investidor. A oferta genérica (via `pacote_oferta_id`) **coexiste temporariamente** como andaime de transição; a direção definitiva é o modelo por ativo. Regra de estoque: **1 ativo = 1 contrato ativo** (ativo "em_contrato" não aparece como disponível para nova simulação).

---

### 4.4-A Centro de custo do Ativo

> **Decisão 2026-07-05, Luís:** todo Ativo é um **centro de custo**. Início com frota 100% capital próprio: cadastra-se o ativo com o **valor de aquisição** (sem margem no cadastro) e acompanha-se **quanto gastamos × quanto recebemos** por veículo.
>
> - **Custos:** `valorAquisicao` (cadastro) + **lançamentos de custo** (`LancamentoCustoAtivo`: tipo livre — manutenção, documentação, seguro, franquia… —, descrição, valor, data, quem lançou). Tipo é texto (catálogo aberto): expandir é dado, não migração.
> - **Receitas (calculadas em runtime — Regra 7):** entrada paga + parcelas pagas de todos os contratos do ativo (acordos e itens do contrato entram automaticamente). Nada de receita gravada.
> - **Visões:** por veículo (gasto, recebido, a receber, resultado) e **crédito avulso como centro de custo próprio agregado** (quanto foi liberado × quanto retornou × em aberto) — os ativos sintéticos `OUTRO` do crédito dão a granularidade.
> - **Expansão prevista (sem mudar a estrutura):** veículo de investidor/fundo entra pela dimensão `OrigemCapital` (já 1:1 com o ativo); centros não-ativo (corporativo, despesas gerais) entram como novas visões sobre o mesmo livro de lançamentos.

### 4.5 OrigemCapital

Define como o ativo foi financiado. Separa a camada do titular-cliente (contrato de crédito) da camada do capital que financia aquele ativo.

**Campos:**
- `id`
- `ativo_id`
- `tipo` — capital_proprio | emprestimo | investidor_ativo | fundo
- `contrato_investimento_id` — quando tipo = investidor_ativo ou fundo, o aporte que financia este ativo
- `valor_aportado`
- `taxa_retorno` — taxa acordada com o investidor (quando aplicável)
- `data_aporte`
- `status` — ativo | encerrado

> Quando o capital vem de um investidor, a OrigemCapital aponta para o `ContratoInvestimento` daquele titular-investidor. É o elo entre o dinheiro que entra (lado investimento) e o ativo que ele financia (lado crédito).

---

### 4.6 ContratoInvestimento

Instrumento contratual do aporte de um titular-investidor. É o espelho do ContratoCredito, com o fluxo financeiro invertido: o titular entrega capital e a Azit devolve com rendimento. Pendurado na Conta do titular, como qualquer produto.

**Campos:**
- `id`
- `numero` — identificador do contrato de investimento
- `conta_id` — conta do titular-investidor
- `modelo` — ativo_especifico | fundo_coletivo | fundo_exclusivo
- `valor_aportado` — capital total aportado
- `taxa_retorno` — remuneração acordada
- `data_aporte`
- `data_inicio`
- `data_vencimento` — quando aplicável (ex: fundo com carência)
- `capital_amortizado` — quanto do principal já retornou ao investidor
- `rendimento_acumulado` — rendimento realizado até o momento
- `status` — ativo | encerrado

**Relacionamentos:**
- pertence a uma `Conta`
- pode financiar um ou mais `Ativo` via `OrigemCapital`

> A entidade **Investidor** deixa de existir como cadastro separado. Os dados pessoais ficam no `Titular`; a relação de investimento é o `ContratoInvestimento`. Um titular é "investidor" simplesmente por ter um ou mais ContratoInvestimento na conta.

---

### 4.7 ContratoCredito

Representação do acordo comercial entre a Azit e o titular para um produto de crédito (financiamento do veículo, crédito avulso). É a origem jurídica e financeira da relação de dívida. O titular **deve**. Anteriormente chamado apenas "Contrato"; renomeado para distinguir do `ContratoInvestimento`.

**Campos:**
- `id`
- `numero` — formato: AAAAMMNNNN (ex: 2026040001)
- `conta_id`
- `ativo_id`
- `pophub_id` — referência de origem no PopHub
- `data_assinatura`
- `data_primeira_parcela`
- `valor_total` — valor total do contrato
- `valor_entrada`
- `saldo_devedor` — valor total menos entrada
- `numero_parcelas`
- `valor_parcela_inicial`
- `periodicidade` — semanal | quinzenal | mensal
- `indice_reajuste` — ipca
- `taxa_multa_atraso` — padrão: 2%
- `taxa_juros_atraso` — padrão: 1% ao mês pro-rata die
- `taxa_desconto_quitacao` — taxa diária para cálculo de valor presente
- `status` — ver seção 5.2
- `data_encerramento`
- `motivo_encerramento` — quitacao | rescisao | cancelamento
- `asaas_subscription_id` — referência no Asaas

**Relacionamentos:**
- pertence a uma `Conta`
- vinculado a um `Ativo`
- tem múltiplos `ItemContratado`
- tem múltiplas `Parcela`
- tem múltiplas `Fatura`
- pode ter múltiplos `Acordo`

---

### 4.7-A Crédito de manutenção (crédito para cliente já ativo)

> **Decisão 2026-07-02, Luís:** um titular com contrato ativo pode contratar um **crédito de manutenção** (crédito avulso — reparo do veículo, capital, etc.). Modelagem:
>
> - **Produto de valor variável** (`Produto.valorPadrao = null`, `ancora = false`, `credorPadrao = AZIT`): não tem preço fixo — só regras de juros/tabela aplicadas sobre o valor pedido na contratação.
> - **Ancoragem no ativo:** todo `ContratoCredito` exige um `ativo`. O crédito de manutenção nasce ancorado num **Ativo sintético `tipo = OUTRO`** ("Crédito manutenção — <titular>"), com sua própria `OrigemCapital` (capital AZIT). O vínculo *real* é com o **titular** e com a **fatura** — não com um veículo.
> - **Cobrança na mesma fatura:** é um `ContratoCredito` **à parte**, mas reusa a **Conta existente** do titular; suas parcelas/recebíveis caem nas **faturas da conta** junto com o contrato do veículo (a Conta é a visão unificada — §4.3).
> - **Modalidade `COMPRA_PARCELADA`:** não há assinatura formal (titular+Azit). É um parcelamento de um valor pré-definido; entrada é **opcional** (`valorEntrada` pode ser 0). Novo campo `ContratoCredito.modalidade` (default `ASSINATURA` para o veículo; `COMPRA_PARCELADA` para o crédito de manutenção).
> - **Gatilho de ativação (exceção à Regra 2):** *sem* entrada → o "dia zero" é a **aprovação pela alçada** (não o pagamento da entrada); o cronograma nasce na aprovação. *Com* entrada (opcional) → cobra a entrada e o dia zero é o pagamento dela, como no veículo.
> - **Esteira:** *sem* análise documental (cliente já conhecido), mas **passa obrigatoriamente pela alçada de aprovação** (§7.9). Reaproveita `Proposta` (`StatusProposta`, `aprovadoPor`, `dataAprovacao`) e o `model Alcada` (`tipoOperacao = "credito_avulso"`). Limites da alçada são **placeholder do Vicente** — padrão provisório configurável, marcado como substituível.

---

### 4.8 TipoProduto

Catálogo de produtos/serviços que a Azit oferece. Cada produto pode ter seu próprio contrato, ou compor a cesta de um contrato — conforme a configuração.

| Produto | Natureza | Credor Padrão | Observação |
|---|---|---|---|
| Parcelamento do veículo | parcelado | azit ou investidor | Produto âncora do ContratoCredito |
| Proteção veicular / Seguro | recorrente | azit ou terceiro | **Apartado** por questões jurídicas/tributárias (ver nota) |
| Rastreador | recorrente | azit ou terceiro | Valor alterável sem impactar parcelas |
| Taxa de serviço | recorrente | azit | |
| Crédito avulso | parcelado | azit | Para manutenção, pneus, despesas, débitos |

> **Produtos configuráveis e contratos apartados.** A Azit oferece múltiplos produtos do lado do consumo. Alguns precisam ser **apartados por razões jurídicas e tributárias** — notadamente o **seguro/proteção veicular**, que **não pode ser misturado** ao contrato de compra e venda do veículo. O contrato de compra e venda é só isso; seguro é contrato próprio.
>
> O princípio é a **configurabilidade**: assim como os templates de documento são configuráveis (não se programa um a cada produto), a estrutura de contrato também é. Não se modela uma entidade nova a cada produto — existe a noção de Produto, e o contrato é configurável (específico de um produto ou genérico servindo vários), com características preenchidas por **placeholders configuráveis**.
>
> **Cobrança independe da separação contratual:** um titular pode ter vários produtos/contratos, e todos convergem para **uma fatura**. A Fatura agrega ItemFatura de origens diferentes (financiamento, seguro, outros) num único documento — o modelo de Fatura/ItemFatura já suporta isso.
>
> *Nível de cravamento:* o princípio é firme; a estrutura detalhada (quais produtos, quais características, genérico vs específico) fica **preparada mas não cravada**, a amadurecer.

---

### 4.9 ItemContratado

Cada produto da cesta vinculado ao contrato. É a origem rastreável de cada cobrança. Pode nascer de uma **venda** (produto contratado) ou de um **acordo** (crédito que dilui parcelas em atraso — ver 4.14 e 7.7).

**Campos:**
- `id`
- `contrato_id`
- `tipo_produto_id`
- `descricao`
- `natureza` — recorrente | parcelado
- `origem` — venda | acordo
- `acordo_origem_id` — quando origem = acordo, o acordo que gerou este item
- `credor` — azit | investidor | terceiro
- `credor_id` — quando credor = investidor ou terceiro
- `valor`
- `numero_parcelas` — quando natureza = parcelado
- `periodicidade` — semanal | quinzenal | mensal
- `data_inicio`
- `data_fim` — quando natureza = recorrente, equivale ao encerramento do contrato
- `status` — ativo | encerrado | cancelado

> **Origem = acordo:** quando um Acordo é efetivado, ele gera um ItemContratado próprio (tipo "Crédito de acordo") com natureza parcelada. As novas parcelas do acordo pertencem a este item — não são parcelas soltas. O contrato principal **não** é liquidado (isso seria Novação, mecanismo distinto — ver 4.16). O Acordo apenas dilui as parcelas em atraso num novo item de crédito.

---

### 4.10 Parcela

Unidade do cronograma de pagamento. Nasce no dia zero do contrato para todos os vencimentos futuros.

**Campos:**
- `id`
- `contrato_id`
- `item_contratado_id`
- `numero` — posição no cronograma (ex: 14)
- `total_parcelas` — total do conjunto (ex: 157)
- `display` — formato de exibição: "14/157"
- `valor_nominal` — valor original sem encargos
- `data_vencimento`
- `data_pagamento` — preenchido quando paga
- `valor_pago`
- `valor_encargo` — multa + juros aplicados no pagamento
- `status` — ver seção 5.1
- `fatura_id` — fatura onde esta parcela foi cobrada
- `acordo_id` — quando status = renegociada

---

### 4.11 Fatura

Cobrança periódica que agrega os itens vencidos de todos os contratos ativos do cliente. Existe desde a criação do contrato.

**Campos:**
- `id`
- `conta_id`
- `numero` — sequencial por conta
- `periodo_referencia` — data de referência do ciclo
- `data_fechamento` — D-5 antes do vencimento
- `data_vencimento`
- `data_pagamento`
- `valor_total` — soma dos itens
- `valor_pago`
- `status` — ver seção 5.3
- `asaas_charge_id` — ID da cobrança gerada no Asaas

**Relacionamentos:**
- tem múltiplos `ItemFatura`
- pode estar vinculada a um `Acordo`

---

### 4.12 ItemFatura

Cada item agregado dentro de uma fatura. É o vínculo entre a fatura e sua origem contratual. Uma fatura agrega itens de **origens diferentes** (parcela do financiamento, intermediária da entrada, serviços recorrentes, encargos) e até de **múltiplos produtos/contratos** do mesmo titular num único documento de cobrança.

**Campos:**
- `id`
- `fatura_id`
- `parcela_id` — origem da cobrança (quando aplicável)
- `tipo` — principal | intermediaria | servico | encargo
- `descricao`
- `valor`
- `credor` — azit | investidor | terceiro
- `credor_id`

> **Intermediárias:** as parcelas-balão da entrada parcelada (1/3, 2/3, 3/3) não têm vencimento próprio — entram como `ItemFatura` de tipo **intermediaria** nas faturas dos períodos correspondentes, ao lado da parcela regular. A **entrada** (primeira parcela, mín. 60%) é o primeiro ItemFatura da primeira Fatura do contrato (ver fluxo de ativação 8.1).

---

### 4.13 Recebível

Direito financeiro gerado pelo contrato. Nasce no dia zero. Representa o que o sistema espera receber e o que efetivamente recebeu.

**Campos:**
- `id`
- `contrato_id`
- `parcela_id`
- `origem_capital_id`
- `data_prevista`
- `valor_previsto`
- `data_realizada`
- `valor_realizado`
- `status` — esperado | realizado | renegociado | cancelado
- `breakdown_capital` — valor de amortização de capital (a definir — ver placeholder)
- `breakdown_rendimento` — valor de rendimento do investidor (a definir)
- `breakdown_taxa_servico` — valor da taxa de serviço da Azit (a definir)

---

### 4.14 Acordo

Mecanismo **brando** de recuperação de crédito: renegocia **parcelas específicas em atraso** sem liquidar o contrato principal. O contrato segue existindo com suas demais parcelas inalteradas. É o primeiro recurso da operação quando um cliente atrasa.

> **Acordo ≠ Novação.** O Acordo mitiga apenas o que está atrasado (poucas parcelas no universo do contrato); as parcelas futuras não mudam, não há aditivo no documento, o contrato principal **não é liquidado**. A Novação (4.16) é o mecanismo radical que liquida o contrato inteiro. Sequência operacional: começa-se com **Acordos**; se não funciona, **Novação**; se não funciona, retomada do veículo.

**Detalhe contábil:** mesmo com Acordo firmado, o cliente **continua inadimplente para efeitos de contabilidade** até cumprir o acordo (sai de cadastros de proteção ao crédito por estar negociando, mas a inadimplência persiste até a quitação do acordo).

**Campos:**
- `id`
- `contrato_id`
- `operador_id` — quem registrou o acordo
- `data_criacao`
- `data_efetivacao`
- `valor_total_renegociado` — soma das obrigações cobertas
- `valor_entrada` — entrada exigida para efetivação
- `numero_parcelas_novas`
- `valor_parcela_nova`
- `asaas_charge_id_entrada` — cobrança da entrada no Asaas
- `status` — rascunho | ativo | quitado | cancelado
- `observacao`

**Relacionamentos:**
- vinculado a um `ContratoCredito` (que **não** é liquidado)
- referencia as `Parcela` cobertas (que recebem vínculo de acordo — ver nota sobre status)
- gera um `ItemContratado` de origem ACORDO, que contém as novas `Parcela`

> **Status da parcela coberta:** a parcela antiga **não** usa o status "Renegociada" como marca do vínculo — "renegociação" já é um status de parcela e geraria ambiguidade. A parcela coberta recebe um vínculo de **acordo** (registra-se que ela foi objeto de um acordo) e as novas parcelas nascem como frutos desse acordo, num ItemContratado próprio. A mecânica é a mesma já modelada (origem do ItemContratado dedicada ao acordo, cronograma nascendo no D0); apenas o **nome** muda de "novação" para "acordo".

---

### 4.16 Novação

Mecanismo **radical** de recuperação: **liquida o ContratoCredito inteiro** e faz nascer um **ContratoCredito novo completo** em seu lugar, com novas condições. É a alternativa quando os Acordos brandos não recuperam o cliente, antes da retomada do veículo.

> Diferença essencial para o Acordo: o Acordo mexe em **parcelas** (poucas, pontuais) e preserva o contrato; a Novação extingue o **contrato inteiro** (todas as parcelas, todo o saldo) e cria outro. Juridicamente é novação no sentido pleno — a obrigação antiga é extinta e substituída por uma nova.

**Campos:**
- `id`
- `contrato_origem_id` — o ContratoCredito liquidado
- `contrato_novo_id` — o ContratoCredito gerado
- `operador_id`
- `data_efetivacao`
- `saldo_liquidado` — saldo do contrato extinto
- `status` — rascunho | ativo | cancelado
- `observacao`

**Relacionamentos:**
- liquida um `ContratoCredito` (origem — vai para estado terminal próprio)
- gera um `ContratoCredito` novo (com cronograma novo nascido no D0)

> **Status do contrato origem:** o contrato liquidado por novação vai para um estado terminal específico (ver 5.2), preservado para auditoria. O contrato novo começa sua máquina de estados normalmente.

---

### 4.17 ReajusteIPCA

Evento de reajuste anual das parcelas por IPCA. Precisa de aprovação humana antes de ser aplicado.

**Campos:**
- `id`
- `contrato_id`
- `data_aniversario` — data de referência do reajuste
- `indice_aplicado` — variação IPCA acumulada dos últimos 12 meses
- `valor_parcela_anterior`
- `valor_parcela_novo`
- `status` — pendente | aprovado | aplicado | cancelado
- `aprovado_por`
- `data_aprovacao`
- `data_aplicacao`
- `data_notificacao_cliente`

---

## 5. Status e Ciclos de Vida

---

### 5.1 Status da Parcela

| Status | Descrição | Tipo |
|---|---|---|
| Em aberto | Dentro do prazo, não paga | Calculado |
| Vence hoje | Vencimento na data atual | Calculado |
| Vencida | Passou do vencimento, não paga | Calculado |
| Paga | Quitada no prazo | Armazenado |
| Paga em atraso | Quitada após o vencimento | Armazenado |
| Paga antecipada | Quitada antes do vencimento | Armazenado |
| Renegociada | Coberta por acordo de renegociação — permanente | Armazenado |
| Cancelada | Anulada por erro, distrato ou decisão administrativa | Armazenado |
| Estornada | Baixa de pagamento revertida | Armazenado |
| Suspensa | Pausada temporariamente por situação especial | Armazenado |

> **Nota:** Status calculados (Em aberto, Vence hoje, Vencida) não são armazenados no banco — são derivados da comparação entre `data_vencimento` e a data atual. Os demais são armazenados.

---

### 5.2 Status do ContratoCredito

> **Decisão 2026-09-07 (Luís) — o status do contrato tem TRÊS camadas.** O enum antigo
> misturava fase de vida, condição financeira e intervenção operacional num campo só —
> raiz da família de inconsistências da Carteira (KPI "ativos" ≠ tabela, inadimplência
> contábil × operacional na mesma tela, flips ATIVO↔INADIMPLENTE dependentes de job).
> Modelo novo:
>
> **Camada 1 — FASE (status gravado, exclusivo):** Rascunho → Aguardando assinatura →
> Aguardando pagamento inicial → Aguardando entrega do veículo → **Ativo** → **Encerrado**.
> Encerrado SEMPRE carrega `motivoEncerramento`: **Quitação**, **Novação**, **Rescisão**
> (desfeito depois de vivo) ou **Cancelamento** (morreu antes de entrar em vida). Os dois
> "Quitado" antigos viram Encerrado por quitação + carimbo `transferenciaEfetivadaEm`
> (transferência da reserva de domínio, registrada por ação manual na tela do contrato).
>
> **Camada 2 — SITUAÇÃO FINANCEIRA (calculada, Regra 7 — NUNCA gravada):** Em dia ·
> Em atraso (X dias de calendário) · **Em acordo** (atraso coberto por acordo ativo).
> Deriva das parcelas em aberto fora de acordo — sempre correta, sem job.
> "Inadimplente" DEIXA DE SER STATUS.
>
> **Camada 3 — INTERVENÇÕES (estados reais paralelos, carimbo + auditoria):**
> `veiculoBloqueadoEm` (bloqueio remoto D+3, Regra 6 — desbloqueio manual limpa o
> carimbo) e `recuperacaoIniciadaEm` (processo de retomada). Convivem com fase Ativo.
> **"Suspenso" SAI do modelo** (nenhum produtor; se surgir suspensão administrativa
> real, nasce como intervenção com motivo, neste padrão).
>
> Consequências: "vigente" = fase Ativo (régua única em todo o sistema); a régua de
> cobrança seleciona por atraso calculado + intervenções; KPIs da Carteira derivam
> tudo da mesma fonte (inadimplência exibida é a OPERACIONAL; "Recebido na semana" =
> faturas pagas + lançamentos da janela).

**Fase (gravada):**
| Fase | Descrição |
|---|---|
| Rascunho | Criado, incompleto, não enviado |
| Aguardando assinatura | Formalizado, não assinado por todos |
| Aguardando pagamento inicial | Assinado; entrada cobrada, não paga |
| Aguardando entrega do veículo | Pago, veículo não entregue |
| Ativo | Em vida — inclusive durante atraso, acordo, bloqueio |
| Encerrado | Terminal; motivo: Quitação / Novação / Rescisão / Cancelamento |

**Situação financeira (calculada):** Em dia · Em atraso (X dias) · Em acordo.

**Intervenções (paralelas):** Veículo bloqueado (`veiculoBloqueadoEm`) · Em recuperação
de veículo (`recuperacaoIniciadaEm`) · Transferência efetivada (`transferenciaEfetivadaEm`,
só em Encerrado por quitação).

> **Nota:** O contrato não tem status "Renegociado". O **Acordo** (recuperação branda) é um evento registrado na entidade `Acordo` e não muda a fase do contrato (segue Ativo; a situação calculada vira "Em acordo" enquanto o acordo cobre o atraso). A **Novação** (recuperação radical) leva o contrato origem a "Encerrado por novação" e cria um contrato novo. Acordo e Novação são mecanismos distintos (ver 4.14, 4.16, 7.7, 7.7b).

---

### 5.3 Status da Fatura

| Status | Descrição |
|---|---|
| Aberta | Recebendo itens, pré-fechamento |
| Fechada | Consolidada, cobrança gerada no Asaas, aguardando vencimento |
| Vencida | Passou do vencimento sem pagamento integral |
| Paga | Quitada integralmente no vencimento |
| Paga em atraso | Quitada integralmente após o vencimento |
| Renegociada | Coberta por acordo de renegociação — permanente |

---

### 5.4 Status do Acordo

| Status | Descrição |
|---|---|
| Rascunho | Acordo estruturado, aguardando aprovação pela alçada |
| Aguardando entrada | Aprovado; cobrança da entrada gerada |
| Ativo | Entrada paga, renegociação efetivada |
| **Cumprido** | Todas as parcelas do acordo foram pagas (Vocabulário 2026-09-07: acordo não se "quita", se **cumpre** — "quitação" é exclusivo do contrato) |
| Cancelado | Acordo cancelado/reprovado antes da efetivação |
| Expirado | Entrada venceu sem pagamento (doc 02 §7.7, 18/08) |

> A transição para **Cumprido** é automática: quando a última parcela do plano do
> acordo (itens de origem ACORDO) é paga — em QUALQUER caminho (conciliação de
> fatura, quitação antecipada, sinistro) — o acordo cumpre e a situação calculada
> do cliente volta a "Em dia". (Decisão 2026-09-07, grupo B da varredura.)

---

## 6. Mapa de Gatilhos

### Gatilho 1 — Fatura vence sem pagamento
- Fatura: Fechada → **Vencida**
- Parcelas vinculadas: Em aberto/Vence hoje → **Vencida** *(calculado)*
- Contrato: Ativo → **Inadimplente**

### Gatilho 2 — Pagamento confirmado via webhook (no prazo)
- Fatura: Fechada → **Paga**
- Parcelas vinculadas: Em aberto/Vence hoje → **Paga**
- Contrato: permanece **Ativo**

### Gatilho 3 — Pagamento confirmado via webhook (após vencimento)
- Fatura: Vencida → **Paga em atraso**
- Parcelas vinculadas: Vencida → **Paga em atraso**
- Contrato: Inadimplente → **Ativo** *(somente se não houver outras faturas vencidas)*

### Gatilho 4 — D+3 sem pagamento
- Fatura: permanece **Vencida**
- Parcelas: permanecem **Vencidas**
- Contrato: Inadimplente → **Bloqueado**
- Ação: bloqueio remoto do veículo (manual via sistema)

### Gatilho 5 — Operador registra acordo
- Acordo: nasce em **Rascunho**
- Fatura: permanece em estado atual *(ainda não mudou)*
- Parcelas: permanecem em estado atual
- Contrato: permanece em estado atual (NÃO é liquidado)
- Ação: sistema gera cobrança da entrada no Asaas

### Gatilho 6 — Entrada do acordo confirmada via webhook
- Acordo: Rascunho → **Ativo**
- Parcelas cobertas: recebem **vínculo de acordo** *(não usar status "Renegociada" como marca — gera ambiguidade; registra-se que a parcela foi objeto de acordo)*
- Novas parcelas: nascem com status **Em aberto**, num `ItemContratado` de origem ACORDO
- Contrato: permanece o mesmo (NÃO liquidado); para fins contábeis, inadimplência persiste até o acordo ser cumprido

### Gatilho 6b — Novação efetivada
- Contrato origem: → estado terminal **Liquidado por novação** *(preservado para auditoria)*
- Contrato novo: criado, cronograma novo no D0, inicia sua máquina de estados
- Registro de `Novação`: vincula origem e novo

### Gatilho 7 — Quitação antecipada de parcelas específicas confirmada
- Parcelas selecionadas: Em aberto → **Paga antecipada**
- Fatura correspondente: atualizada com as baixas

### Gatilho 8 — Quitação total confirmada
- Todas as parcelas restantes: Em aberto → **Paga antecipada**
- Contrato: Ativo → **Encerrado (motivo: Quitação)** *(modelo de 3 camadas, 07/09)*
- Ativo: **permanece em_contrato** — *(revisão 2026-09-07, contraditório do grupo B:
  na quitação o veículo ainda está em nome da Azit; a reserva de domínio só morre
  na transferência. O estado do ativo muda no Gatilho 9, não aqui.)*

### Gatilho 9 — Transferência do ativo efetivada
- Ação manual "Registrar transferência efetivada" na tela do contrato encerrado
  por quitação (carimbo `transferenciaEfetivadaEm` + auditoria)
- Ativo: em_contrato → **Transferido** *(Vocabulário 07/09: era "quitado" —
  veículo não se quita; ele é transferido ao cliente)*

### Gatilho 10 — Reajuste IPCA aprovado pelo operador
- ReajusteIPCA: Pendente → **Aprovado**
- Parcelas futuras: valor atualizado com novo índice
- Faturas futuras abertas: valor atualizado
- Ação: cliente notificado com 30 dias de antecedência

### Gatilho 11 — Sinistro registrado
- Seguro acionado (ação externa)
- Ativo: em_contrato → **Sinistrado** *(o bem deixou de existir para a operação;
  a dívida NÃO — Regra 3)*
- Indenização recebida: amortiza saldo devedor via pagamento parcial
- Se saldo zerado: Contrato → **Encerrado (motivo: Quitação)**
- Se saldo remanescente: Contrato permanece **Ativo**, cliente responsável pelo saldo

---

## 7. Regras de Negócio

### 7.1 Fechamento de Fatura
- Faturas existem desde a criação do contrato
- Fechamento ocorre em **D-5** antes do vencimento
- "Hoje" para o D-5, o D+3 e qualquer contagem de dias é o dia no fuso **America/Sao_Paulo** (Regra 15, 20/10/2026) — nunca o dia UTC do servidor; a chave diária do job e o horário do `@Cron` seguem o mesmo fuso (doc 04 §11.5)
- Após o fechamento, nenhum item novo entra na fatura
- Novos contratos ou produtos contratados após o fechamento entram na próxima fatura aberta
- No fechamento: sistema gera cobrança no Asaas

### 7.2 Penalidades por Atraso
- Multa moratória: **2%** sobre o valor em atraso (aplicada uma vez)
- Juros: **1% ao mês**, calculados pro-rata die a partir do vencimento
- Cálculo: `encargo = valor * 0.02 + valor * (0.01/30) * dias_atraso`
- O Asaas calcula e aplica automaticamente no momento do pagamento
- O sistema recalcula internamente para conciliação e breakdown

> **Evolução §32 (2026-11-10):** para faturas emitidas no modelo Fatura Azit, quem calcula e aplica o encargo é a **Azit** (base = saldo nominal remanescente, multa única); o gateway só cobra o valor enviado. Faturas antigas seguem como acima até liquidar (`modeloEncargo`).

### 7.3 Ordem de Imputação do Pagamento
Quando o valor pago é insuficiente para cobrir todos os itens, a aplicação segue:
1. **Encargo** — multa e juros de atraso
2. **Serviço** — itens recorrentes (proteção, rastreador, taxa)
3. **Principal** — amortização do parcelamento do veículo

> **Evolução §32.5 (2026-11-10):** a ordem acima passa a ser **parâmetro** (cascata FAT003: encargos → proteção → acessórios → principal, com rateio proporcional dentro do nível) e cada pagamento registra o que quitou (`PagamentoFatura`/`AlocacaoPagamento`).

**Base do "pagamento insuficiente" (correção 02/10).** O devido da fatura é a soma do valor nominal das parcelas mais os itens cobrados **além** da parcela (intermediária da entrada, serviço recorrente sem parcela). A proteção veicular que aparece como linha própria na fatura **já está dentro do valor nominal da parcela** — a linha é só a composição exibida ao cliente — e por isso nunca é somada de novo. Somá-la duas vezes fazia o pagamento exato parecer parcial e a fatura não baixava (caso real: fatura de R$ 1.096,64 paga integralmente no Asaas e mantida em aberto no sistema).

**Conferir pagamento no Asaas.** Fatura com cobrança emitida e ainda em aberto no sistema tem, no detalhe, o botão **"Conferir pagamento no Asaas"**: o sistema consulta a cobrança ao vivo e, se o Asaas registra o recebimento, roda a mesma conciliação do webhook com o valor e a data reais. Cobre o webhook que não chegou (fila pausada, servidor fora do ar) e a fatura que ficou como parcial indevidamente. Nada é baixado sem o Asaas confirmar — não é baixa manual.

### 7.4 Fórmula de Quitação Antecipada

> **Decisão 2026-07-11, Vicente (planilha "Extrato parcelas") — antecipação com duas taxas.** Cada parcela em aberto é decomposta em **CR** (comissão recorrente — serviço) e **PS** (capital + remuneração). Cada componente desconta com sua própria taxa; o desconto forte do CR (20% a.m.) é a forma prática de "isentar" o serviço das parcelas distantes, mantendo o capital + TR integrais.

```
d(tm)  = (1 + tm)^(1/30) − 1          // taxa DIÁRIA equivalente à mensal tm
VP     = CR / (1 + d(dcr))^dias  +  PS / (1 + d(dps))^dias
```
Onde:
- `CR` = componente de comissão recorrente da parcela = CR mensal da versão de parâmetros ÷ fator de precificação da frequência (semanal ÷4, quinzenal ÷2, mensal ÷1)
- `PS` = valor nominal da parcela − CR (capital + remuneração)
- `dcr` = taxa de desconto do CR (`taxaDescontoAntecipacaoCR` da versão de parâmetros; padrão **20% a.m.**)
- `dps` = **TR do contrato** (a `taxaMensal` da mesma versão de parâmetros congelada na simulação)
- `dias` = dias entre a data de consulta/pagamento e o vencimento da parcela (vencida/hoje = 0, sem desconto)

A fórmula é aplicada parcela a parcela. O valor de quitação total é a soma dos VP de todas as parcelas restantes.

**Contratos sem versão de parâmetros** (legado/crédito avulso): CR = 0 e taxa única `taxaDescontoQuitacao` do contrato — comportamento anterior preservado.

> **Uma fórmula no código (Regra 16, decisão Luís 2026-10-20).** O valor presente existe UMA vez:
> `valorPresenteMensal(vf, taxaMensal, dias)` em `packages/utils/src/calculations.ts`. **Convenção:**
> a entrada é sempre a taxa **MENSAL** (TR, dcr, encargo do reembolso); a função converte à
> **diária equivalente na base 30** (`taxaDiariaEquivalente`) e desconta por dias; `dias ≤ 0` ou
> taxa 0 devolvem o próprio VF. A quitação antecipada (`anteciparParcela` /
> `anteciparParcelaComponentes`), a decomposição da novação (`decomporSaldoNovacao`) e o Termo de
> Regularização usam só ela. A fórmula antiga de **taxa diária parametrizável**
> (`calcularValorPresente` / `calcularQuitacaoTotal`, doc 04 original de 23/06) foi **removida**: não
> tinha chamador e contrariava esta convenção. A mesma casa guarda a taxa do **período** para a Price
> (`taxaPeriodoEquivalente`: `(1 + tm)^(dias/30) − 1`, 7/14/30 dias), a própria Price (`pmtPrice`),
> os fatores de **prazo** (4,3452 / 2,1726) e de **valor** (4 / 2) e o encargo de atraso (§7.2).
> Backend e frontend chamam de lá; a tela **exibe** a taxa mensal que o motor devolve, nunca a
> reconverte (lint `no-restricted-syntax` proíbe `Math.pow`/`**` fora de `packages/utils`).

**Modalidades de quitação antecipada:**
1. **Parcelas específicas** — cliente seleciona uma ou mais parcelas futuras; sistema calcula VP de cada uma
2. **Quitação total** — sistema calcula VP de todas as parcelas restantes
3. **Encerramento de contrato** — quitação total + registro de transferência do ativo

### 7.5 Reajuste Anual por IPCA
- Ocorre no aniversário do contrato (12 meses após a assinatura)
- Índice: variação acumulada do IPCA dos últimos 12 meses
- Fluxo: sistema gera evento → operador revisa e aprova → sistema atualiza parcelas futuras → cliente notificado com 30 dias de antecedência
- Se o IPCA deixar de ser divulgado, utilizar índice oficial substituto

### 7.6 Régua de Cobrança
| Dia | Ação | Tipo |
|---|---|---|
| D+0 | Fatura vence, Asaas registra inadimplência | Automático |
| D+1 | Bot inicia cobrança via WhatsApp | Automático |
| D+2 | Segunda tentativa de cobrança via bot | Automático |
| D+3 | ~~Bloqueio remoto do veículo~~ → desde 31/10 o bloqueio fica disponível a partir de **8 dias** (raia "até 14 dias") | Manual (registrado no sistema) |
| D+10 | Notificação extrajudicial | Manual |
| D+12 | Início do processo de recuperação do veículo | Manual |

> Desbloqueio após pagamento é sempre **manual** — o operador confirma a regularização antes de liberar.

> **Fuso (Regra 15, 20/10/2026):** D+0, D+1, D+2 e D+3 contam a partir do dia de **Brasília**
> (`dataHojeBrasil()`), não do dia UTC do servidor — às 22h de Brasília ainda é D+2, não D+3.

> **Decisão 2026-08-31 (Luís, homologação) — o kanban da régua é por DIAS DE ATRASO.** O caso
> se move de coluna conforme o atraso (em **dias de calendário** — venceu ontem = 1 dia,
> independente da hora) da parcela vencida mais antiga. Os marcos da tabela acima (D+1/D+2
> cobrança, D+10/D+12) continuam valendo como **automação e alçada** — na tela viram subtítulo
> da coluna correspondente, não colunas próprias. Correção da mesma data: dias de atraso em
> TODO o sistema (régua, mora da renegociação, conciliação de pagamento) contam por calendário,
> nunca por diferença de milissegundos ÷ 24h (que zerava o primeiro dia — caso real: contrato
> vencido ontem sumia da régua).
>
> **Decisão 2026-10-31 (Luís) — RAIAS em vez de coluna por dia.** As colunas 1…7 + "+7" (31/08)
> poluíam a tela e não mostravam o que importa. O quadro passa a ter **raias** (fonte única
> `RAIAS_REGUA`, @azit/utils — Regra 16):
>
> | Raia | Dias de atraso | Marco (subtítulo) |
> |---|---|---|
> | **Vence hoje** | 0 — parcela vencendo hoje, nada vencido | lembrete de vencimento (§28) |
> | **Vencida até 7 dias** | 1–7 | cobrança ativa (D+1 · D+2) |
> | **Vencida até 14 dias** | 8–14 | **bloqueio disponível** |
> | **Vencida até 21 dias** | 15–21 | notificação extrajudicial |
> | **Vencida até 30 dias** | 22–30 | recuperação do veículo |
> | **Vencida até 60 dias** | 31–60 | recuperação do veículo |
> | **Mais de 60 dias** | 61+ | judicial |
>
> "Vence hoje" entra no quadro antes de atrasar (parcela com vencimento no dia de Brasília, fora
> de acordo); quem tem atraso E parcela de hoje fica na raia do atraso, com a marca "+n hoje".
> Caso só em intervenção (bloqueado ou em recuperação, sem atraso) fica numa raia extra
> "Em intervenção", visível só quando existe. **Bloqueio do veículo: disponível a partir da raia
> "até 14 dias"** (`DIAS_BLOQUEIO_DISPONIVEL` = 8, uma constante só, backend e tela) — o D+3 da
> tabela acima **deixa de ser o gatilho do bloqueio**; desbloqueio continua sempre manual (Regra 6
> reescrita nesses termos). Os contadores no topo são um por raia e filtram o quadro; **busca**
> por nome, CPF, placa ou número do contrato filtra junto. Raia "Mais de 60" e o rótulo dos
> marcos foram escolha minha para fechar a escala — a validar.

> **Correção 2026-11-18 (Luís, em produção — caso Saulo) — o cliente aparece uma vez por veículo.**
> A régua montava um cartão por contrato: quem tinha o veículo e um Reembolso Parcelado na mesma
> fatura aparecia duas vezes (R$ 3.420,00 e R$ 283,30 para as mesmas duas faturas), e o cartão do
> reembolso, sem carro, oferecia "Bloquear veículo". A cobrança é a **fatura da conta**. Regra
> (`cartoesDaRegua`, em `packages/utils`, Regra 16):
> - cada contrato **com veículo** é um cartão — é sobre ele que se decide bloqueio e recuperação;
> - contrato **sem veículo** (reembolso, crédito, termo de novação) não vira cartão: o atraso dele
>   **soma** no cartão do veículo da mesma conta (o de maior atraso, se houver mais de um), e o
>   cartão diz quais contratos inclui;
> - conta que só tem contrato sem veículo em régua vira **um** cartão, sem ação de veículo;
> - os dias de atraso do cartão são os da parcela mais antiga entre os contratos somados, e é esse
>   número que libera bloqueio (Regra 6) e recuperação (§29.1). Bloquear ou iniciar recuperação em
>   contrato sem veículo é recusado (`sem_veiculo`).
> As raias passam a contar **casos**, não contratos. A notificação automática da régua sai uma vez
> por caso.

### 7.7 Acordo (recuperação branda)

> **Decisão 2026-07-03, Luís — o Acordo é da CONTA, não do contrato.** O pagamento acontece na fatura, e a fatura é da Conta: ela agrega parcelas de *todos* os contratos do titular. Logo a inadimplência é da conta — o titular nunca atrasa "um contrato", atrasa faturas. A renegociação, portanto, cobre **todas as parcelas em atraso da conta** (de todos os contratos) numa única negociação: uma entrada, um plano novo, uma conversa.

- Operador inicia a renegociação **a partir da ficha do titular** (wizard: diagnóstico → proposta → aprovação → confirmação)
- O sistema levanta as parcelas em atraso de **todos os contratos da conta**, soma o saldo e permite estruturar o acordo
- Acordo nasce em **Rascunho** e passa pelo **motor de aprovação** (§7.9-A); aprovado, cobra-se a entrada
- Pagamento da entrada via webhook do Asaas é o aceite formal do cliente
- Após confirmação:
  - As parcelas cobertas recebem **vínculo de acordo** (não usar o status "Renegociada" como marca do vínculo — "renegociação" já é status de parcela)
  - **Explosão interna por contrato:** o acordo gera um `ItemContratado` de origem **ACORDO** *em cada contrato afetado*, com as parcelas novas rateadas proporcionalmente ao que cada contrato devia. Isso preserva a separação credor/recebível (parcela de contrato financiado por investidor ≠ parcela de capital Azit) — o titular vê **um acordo**; o sistema mantém o rastro por contrato
  - Os **contratos NÃO são liquidados**; as demais parcelas seguem inalteradas
- Novas parcelas entram na próxima fatura aberta da conta
- O cliente permanece inadimplente para fins contábeis até cumprir o acordo

> **Decisões 2026-08-18 (Luís, sobre o Produto Acordo de Pagamento do Vicente — respostas às
> pendências estruturais):**
> 1. **O instrumento do acordo é um TERMO DE CONFISSÃO DE DÍVIDA E ACORDO DE PARCELAMENTO
>    próprio** — não vive dentro do contrato do veículo, porque o acordo é sobre FATURAS (que
>    agregam itens de vários contratos/produtos: parcela, proteção, acordo anterior). Template
>    jurídico fornecido pelo Luís (base; onde divergir das decisões desta seção, as decisões
>    prevalecem). O pagamento das parcelas do acordo é abatido **proporcionalmente** nas faturas
>    vinculadas, e a parcela do acordo entra na fatura corrente — o cliente paga UMA fatura,
>    modelo cartão de crédito.
> 2. **Conta-cêntrico CONFIRMADO**: o acordo junta dívidas de contratos diferentes porque se
>    vincula às faturas da conta (responde à pendência de múltiplos contratos principais do doc
>    do Vicente).
> 3. **Prazo além do fim do contrato principal: ESTENDE o calendário de faturas** na mesma
>    frequência — as faturas após o fim do cronograma original carregam só a parcela do acordo.
> 4. **Entrada menor que a TP**: seguir a MESMA lógica do comissionamento da venda do veículo
>    quando a entrada é menor que a comissão (CI). ⚠️ Placeholder enquanto o breakdown do
>    recebível (Sebastião) não define a mecânica exata da CI: a TP é apropriada até o limite da
>    entrada e o excedente registrado a apropriar — marcado e substituível.
> 5. **Entrada com data-limite dura**: o operador informa a data de pagamento da entrada; a
>    cobrança no Asaas NÃO aceita pagamento após essa data (cancelamento automático do registro
>    pós-vencimento). Sem pagamento até a data → proposta expira e exige recálculo.
>    **Entrada só vale INTEIRA (decisão 2026-11-15, Luís):** o acordo só é efetivado se o valor
>    recebido for maior ou igual à entrada. Recebido a menor **não efetiva** — o acordo segue
>    *Aguardando entrada*, o recebimento fica registrado (auditoria `entrada_paga_a_menor`) e a
>    Carteira recebe notificação de **FALHA** para tratamento manual. Pagamento em parte existe
>    só dentro das faturas (§32.6): o que o cliente já pagou em parte nas faturas **reduz o
>    saldo renegociado** (§32.12 item 12), mas nunca é tratado como entrada do acordo.
> 6. Pendentes (a discutir em paralelo): rateio de desconto concedido pelo CONAC entre as
>    origens; teto absoluto de prazo mesmo para o comitê; conflito termo (resolução de pleno
>    direito por atraso) × produto (sem estado "rompido" — parcelas vencidas do acordo seguem a
>    régua e podem compor novo acordo).
> 7. **Chave de virada do motor financeiro**: o produto `acordo_pagamento` do Catálogo em
>    **ATIVO** liga o cálculo novo (TP 9,99% + TR 4,99% Price + entrada mínima 30% + frequência
>    herdada); em RASCUNHO, vale o placeholder atual (divisão simples). Mesmo padrão do RP.

> **Decisão 2026-08-30 (Luís, homologação) — faturas VINCENDAS podem entrar no acordo
> (opt-in).** Divergência CONSCIENTE com o RAP003 do doc do Vicente (que restringe a faturas
> vencidas): o operador **pode** incluir as próximas faturas a vencer (janela de 35 dias — "a
> próxima" em qualquer periodicidade) na negociação. Racional do Luís: a fatura fecha D-5 e o
> cliente em renegociação dificilmente pagará a que está prestes a vencer; incluí-la **aumenta
> a entrada mínima** (30% sobre um saldo maior) e **antecipa a segurança** do pagamento.
> Regras: entram pelo valor **nominal, sem mora**; são **desmarcadas por padrão** na tela
> (nunca automático); a seleção congela no snapshot e define o escopo da cobertura na
> efetivação (a trava "somente vencidas" sai da efetivação — o escopo é a seleção aprovada);
> a cobrança Asaas de fatura coberta pelo acordo (vencida ou vincenda) é **removida** na
> efetivação — a dívida passa a viver no acordo, sem cobrança dupla.

> **Correção 2026-08-31 — o plano efetivado cobra PMT × N, com parcelas IGUAIS.** A efetivação
> distribuía o saldo NOMINAL (SN − entrada) usando a parcela do Price: as primeiras parcelas
> "comiam" o total e a última encolhia (caso real: 3× R$ 407,94 + R$ 162,00) — na prática a TR
> (e a TP financiada) nunca era cobrada; simulação e termo mostravam encargos que não viravam
> parcela. Agora o valor do ItemContratado ACORDO é **PMT × N** (encargos embutidos no item,
> mesmo padrão do contrato de veículo): todas as parcelas iguais, resíduo só de centavos na
> última, total idêntico ao termo de confissão. Acordos já efetivados não são reprocessados.

> **Decisão 2026-09-09 (Luís, homologação) — aceite prévio via WhatsApp substitui o termo de
> confissão de dívida.** O termo de confissão gerado pelo sistema é **descontinuado**: acordo
> novo não gera termo e a tela "Ver termo" sai do sistema (acordos antigos mantêm o texto já
> gravado no snapshot, como dado histórico). No lugar, a etapa de **revisão** do wizard monta
> uma **mensagem curta e personalizada** com as condições (total renegociado, entrada com
> data-limite, N× valor na periodicidade herdada) para o operador **copiar e enviar pelo
> WhatsApp** do cliente; o cliente responde o "de acordo" na própria conversa e o operador
> marca a flag **"cliente deu o de acordo"** — obrigatória (o backend recusa a proposta sem
> ela) e auditada no snapshot (`aceiteWhatsapp.confirmadoPeloOperadorEm`). O aceite FORMAL
> continua sendo o **pagamento da entrada** (data-limite dura, item 5); a mensagem e a flag
> documentam o de acordo prévio às condições.
> *Complemento 2026-10-21 (dossiê da Central):* junto da flag, o snapshot guarda a **mensagem
> enviada** e, opcionalmente, o **texto da resposta do cliente** colado pelo operador; a proposta
> leva também uma **observação para quem aprova** (`Acordo.observacao`). O print da conversa
> como anexo fica para depois (não há armazenamento de anexo para o acordo).

> **Decisão 2026-09-09 (Luís, homologação) — limites do acordo.** (1) **Vincendas: só a
> PRÓXIMA fatura** pode entrar no acordo (revisão da decisão 2026-08-30: a janela de 35 dias
> pegava ~5 faturas no ritmo semanal — o opt-in agora oferece apenas a próxima a vencer).
> (2) **Máximo de 2 acordos em aberto por conta** (RASCUNHO, AGUARDANDO_ENTRADA ou ATIVO):
> o terceiro é recusado (`limite_acordos`); a tela alerta o operador quando o cliente já
> possui acordo em aberto cobrindo faturas.

> **Decisão 2026-10-28 (Luís) — a proposta mostra a PARCELA DO CLIENTE DURANTE O ACORDO.**
> O passo 2 do wizard (e o resumo do passo 3 e a mensagem do WhatsApp) mostram, além da
> cota nova, quanto fica a parcela do cliente com a cota em cima: **Parcelas futuras**
> (o valor que a próxima fatura aberta já carrega — parcela do contrato, proteção, serviços —
> sem discriminar item) **+ Acordo = Total**, com o período das cotas ("de 11/11 a 09/12;
> depois a parcela volta a R$ 997,00"). Sem calendário fatura a fatura (dispensado). O
> número vem do servidor, na prévia (`parcelaDuranteAcordo`), pela MESMA regra de encaixe da
> efetivação: 1ª cota = próxima fatura ABERTA depois do pagamento da entrada, fora das faturas
> cobertas; na prévia a estimativa usa a data-limite da entrada (paga antes, a 1ª cota pode
> entrar na fatura anterior — a tela avisa). Sem fatura futura (contrato no fim), a cota vai
> sozinha e as faturas são criadas no mesmo passo (item 3 de 18/08). O snapshot do acordo
> guarda o valor mostrado ao cliente (`calculo.parcelaDuranteAcordo`).

### 7.7b Novação (recuperação radical)
- Mecanismo distinto do Acordo: **liquida o ContratoCredito inteiro** e gera um **ContratoCredito novo** completo
- Usado quando os Acordos brandos não recuperam o cliente, antes da retomada do veículo
- O contrato origem vai para estado terminal de novação (preservado para auditoria); o contrato novo nasce com cronograma novo no D0
- Passa pela estrutura de alçadas (operação mais sensível que o Acordo)
- **Recebimento inicial só vale INTEIRO (decisão 2026-11-15, Luís):** a novação só é ativada se o
  valor recebido (`novacao:`) for maior ou igual ao recebimento inicial. Recebido a menor **não
  ativa** — as origens seguem valendo e a novação continua *Aguardando recebimento*; o
  recebimento fica registrado (auditoria `entrada_paga_a_menor`, que aparece na trilha da
  novação) e a Carteira recebe notificação de **FALHA** para tratamento manual. Pagamento em
  parte existe só dentro das faturas (§32.6): o que já foi pago em parte nas faturas **reduz o
  saldo novado** (§32.12 item 12), mas nunca é tratado como recebimento inicial.

> **Fonte normativa (registrada 13/09):** o **Produto Novação de Contrato V1.0** (Vicente,
> 26/08/2026 — `docs/Produto Novacao de Contrato v1.0 - Azit Hub.pdf`) é a especificação
> completa do produto: parâmetros NV001–NV019 (TP 2% mín. R$ 3.990 sobre o saldo-base;
> entrada mínima operacional = max(1% do saldo novado; TP); taxa financeira 1,70% a.m. Price
> com taxa equivalente por frequência; comissão R$ 799,96/mês; prazo máx. 60 meses; desconto
> só via CONAC), invariantes RNV001–045, motor de liquidação por componente (vencidos com
> mora; vincendos a valor presente pela taxa do produto de ORIGEM; comissão/proteção futuras
> isentas), consolidação **N:1** (CP, RP, Acordo, Novação anterior), tratamento obrigatório
> da Proteção (novo contrato apartado), ativos com **ativo principal definindo o novo credor
> (entidade)**, garantias reconstituídas expressamente, cessão/liquidação interentidades,
> **CONAC em 100%**, instrumento + assinatura eletrônica obrigatória, recebimento inicial
> como evento financeiro de ativação e **ativação atômica** que marca as origens como
> Novadas. Pendências PEND-NV-01..10 NÃO devem ser resolvidas por inferência. O esqueleto
> implementado antes deste documento (proposta manual 1:1 sem motor) será substituído por
> fases homologadas contra ele.
>
> **Adaptações da Azit (13/09):** ver `docs/novacao-adaptacoes-azit-2026-09.md` — a unidade
> da novação é a FATURA decomposta por produto; DOIS contratos novos assinados juntos
> (veículo na estrutura dona do ativo; demais produtos na Azit Move) SEM cessão
> interentidades; seguro não é novado (serviço continua, só o atrasado entra); comissão não
> é componente de dívida do cliente; juros de acordos anteriores rateados em partes iguais
> entre os produtos na decomposição.
>
> **Construção por fases (início 13/09, autorização Luís):** **F1 CONSTRUÍDA** — motor puro
> de decomposição do saldo por produto em `@azit/utils` (`novacao.ts`: vencidos com multa
> 2% + mora 1% a.m. pró-rata base 30; todo o futuro do veículo a valor presente pela taxa
> do contrato de origem; seguro futuro fora; acordos explodidos pela composição coberta com
> encargos em partes iguais, inclusive acordo sobre acordo), montador
> (`novacao-decomposicao.service.ts`), endpoint `GET /contas/:id/novacao/decomposicao` e
> prévia em tela na ficha do titular ("Novação (prévia do saldo)": Contrato 1 × Contrato 2
> com memória de cálculo). O form manual de novação saiu da tela de Acordos (o backend
> 1:1 antigo permanece até a F2 substituí-lo). **Nome provisório do Contrato 2:** "Termo de
> Regularização de Débitos" (batismo definitivo pendente com o jurídico).
>
> **F0 + simulação CONSTRUÍDAS (14/09):** produto `novacao` no Catálogo (Rascunho; versão 1
> com taxaFinanceiraMensal 0,017, taxaInicialProcessamento 0,02, taxaMinimaProcessamento
> R$ 3.990, percentualEntradaMinima 0,01, prazoMaximoMeses 60, prazoAtivacaoDias 5) —
> `catalogoFonte.novacao()` devolve MESMO em Rascunho (Regra 12: a simulação interna roda
> com defaults do V1.0 e sinaliza exceção; a CONTRATAÇÃO na F2 exigirá ATIVO). Motor
> `precificarNovacao` em `@azit/utils` (A7 passos 3–4): cadeia saldo-base → desconto
> (exceção de comitê) → taxa inicial max(2%; R$ 3.990) uma vez, apropriada primeiro no
> recebimento inicial (mínimo operacional max(1% do saldo novado; taxa)) → Price 1,70%
> a.m. equivalente por frequência com PMT arredondado para CIMA (ajuste residual sempre
> na última); **Contrato 2 amortizado PRIMEIRO à mesma parcela**, fatura de transição =
> resto + antecipação do veículo até a parcela padrão, saldo do veículo CONGELADO (sem
> juros) na fase do C2. `POST /contas/:id/novacao/simular` + bloco "Simular proposta" no
> modal da prévia (parcela única, cadeia do veículo, sequência das faturas, exceções).
>
> **F2 CONSTRUÍDA (14/09) — fluxo completo de contratação:** modelo `Novacao` reformulado
> para CONTA-cêntrico (N contratos de origem extintos → contrato do veículo + Termo de
> Regularização de Débitos; migração 20260914130000). Fluxo: proposta pela tela (snapshot
> congela decomposição+simulação; exige produto ATIVO no Catálogo — a chave de virada;
> máx. 1 novação em aberto por conta) → motor de aprovação tipo `novacao` (CONAC = trilha
> com 2 aprovações e segregação) → aprovada: os DOIS contratos nascem em Aguardando
> assinatura SEM cronograma (veículo com o MESMO ativo — exceção legítima à regra 1-ativo-
> 1-contrato: é o substituto; "entrada" do veículo = antecipação da transição; ambos com
> total do PLANO do motor — nunca o saldo a VP, senão a última parcela sai negativa — e
> taxa 1,70% gravada como taxa de origem) + INSTRUMENTO ÚNICO (template placeholder Regra
> 12, os dois contratos no mesmo ato, anexado ao contrato do veículo) enviado à ZapSign →
> assinado por todos (registry pós-assinatura): recebimento inicial via Asaas
> (`novacao:<id>`, vencimento no prazo de ativação; vencido → EXPIRADA e contratos novos
> cancelados) ou ativação direta quando não há → **ATIVAÇÃO ATÔMICA**: transação única
> extingue as origens (parcelas/faturas → NOVADAS, recebíveis → RENEGOCIADO, acordos
> ativos → NOVADOS, contratos → ENCERRADOS por NOVACAO vinculados à novação) ANTES dos
> cronogramas (para as parcelas novas não consolidarem nas faturas velhas); depois Termo
> primeiro, veículo após a transição, e o item de ANTECIPAÇÃO na última fatura do Termo
> completa o valor periódico padrão. Atomicidade operacional = transação de extinção +
> etapas idempotentes com retry de fila e alerta FALHA (nada fica pela metade em silêncio).
> Estados novos: parcela/fatura NOVADA, acordo NOVADO, novação AGUARDANDO_ASSINATURA/
> AGUARDANDO_RECEBIMENTO/EXPIRADO. Telas: envio à aprovação no modal da prévia; lista de
> novações (Acordos e novações) com os dois contratos e ação dev de recebimento.
> F3 (troca de veículo, 14/09): veículo novo DISPONÍVEL no estoque, ajuste = valor de cadastro
> do que entra − do que sai (**valor de cadastro = valor de venda = FIPE**, confirmado pelo Luís
> em 09/10/2026), C1 nasce com o veículo novo (reservado EM_CONTRATO), o antigo volta ao
> estoque na ativação; proteção veicular do C1 nasce sobre o veículo NOVO.
> **Troca com depreciação do veículo devolvido (decisão Luís, 2026-12-09 — substitui o ajuste
> por valor de cadastro acima):** na troca a Azit não recompra o carro do cliente pela FIPE cheia.
> O ajuste passa a ser **FIPE do mês do veículo que ENTRA (100%) − FIPE do mês do veículo que SAI ×
> percentual de uso**, com as duas FIPE consultadas na tabela oficial da Fundação (integração da
> §26.11) no momento da simulação — nunca o valor de cadastro, nunca digitado. Percentual pelo
> tempo com o carro, da **entrega** (entrada paga do 1º contrato do cliente com aquele veículo,
> na mesma conta, seguindo a cadeia de novações sem troca; sem entrada registrada, a data do
> contrato) até o **dia da simulação**, em meses de calendário com limite inclusivo:
>
> | Tempo com o carro | Vale do FIPE do carro devolvido |
> |---|---|
> | até 6 meses | 90% |
> | mais de 6 até 12 meses | 80% |
> | mais de 12 até 18 meses | 70% |
> | mais de 18 meses | 60% (piso) |
>
> Valor considerado arredondado ao centavo. A FIPE consultada (valor, mês de referência, modelo),
> a data da entrega, o tempo e o percentual ficam congelados no snapshot e aparecem na simulação,
> na proposta e no dossiê da aprovação. FIPE indisponível (Fundação fora do ar, modelo sem
> correspondência) **barra a simulação com o motivo** — não há troca pelo valor de cadastro. A
> fórmula existe uma vez em `packages/utils` (Regra 16). Divergência conhecida: o jurídico
> (Sebastião, 14/10) sugeriu abater proporcionalmente o que foi pago no carro anterior como
> entrada; Luís decidiu pela depreciação da FIPE.
> **Acréscimo ao saldo (decisão Luís, 2026-10-09):** a simulação aceita um valor que SOMA à
> dívida novada, com motivo obrigatório — o caso típico é o orçamento da avaria do veículo
> devolvido na troca. Entra no saldo-base (antes do desconto; a taxa inicial incide sobre ele),
> fica congelado no snapshot e o instrumento declara valor e motivo. É o espelho do desconto,
> sem exigir comitê (o desconto reduz dívida; o acréscimo é dívida reconhecida pelo cliente).
> **Contrato único — ÚNICO modo desde 2026-11-03 (decisão Luís):** novação é encerrar o contrato
> antigo e vender de novo no **contrato padrão de veículo**, com valor global = soma das parcelas
> simuladas — "como se tivéssemos pego o carro de volta e vendido novamente". Não existe mais a
> opção veículo + Termo nem o instrumento provisório de 14/09 (que chegou a ser assinado no caso
> Bruno Alessandro, 03/11); o código do modo antigo fica só para ler novações já feitas. Uma
> novação antiga em veículo + Termo que ainda aguarda assinatura pode ser **convertida**: o Termo
> é encerrado por cancelamento, o contrato do veículo recebe os números do modo único, o contrato
> padrão é gerado e reenviado (assinatura parcial não barra — o documento anterior é cancelado na
> ZapSign e todos assinam de novo). Histórico da adaptação de 2026-10-13, hoje superada: a
> proposta podia marcar "contrato único". Aprovada, nasce **um só** contrato de
> Compra Parcelada do veículo (o da troca, se houver), com **valor global = todas as pendências**
> (veículo + demais produtos + ajuste da troca + acréscimo − desconto + taxa inicial), pela MESMA
> precificação da novação: N = parcelas do Termo + parcelas do veículo, todas no valor único do
> motor (última residual), começando no próximo ciclo — sem Termo e sem fatura de transição. O
> instrumento é o **modelo padrão do contrato de veículo**, preenchido como um contrato começando
> hoje; a entrada é o recebimento inicial. A ativação extingue as origens exatamente como na
> novação em dois contratos (parcelas/faturas NOVADAS, origem ENCERRADA por NOVACAO, veículo
> antigo ao estoque). Quando o instrumento de novação for validado, a opção some.
>
> **Faturas NOVADAS na ficha (13/10):** ficam no histórico (prova da extinção), mas a ficha do
> titular não as lista por padrão — mostra só a contagem ("N novadas ocultas · mostrar"). O
> cronograma novo nasce no **ciclo da conta** (próxima fatura aberta das origens); quando a data
> precisar ser outra, o deslocamento é operacional (`deploy/deslocar-vencimentos.sh`, que aceita
> contrato nascido de novação: só as faturas que carregam parcelas dele se movem).
> O item principal do contrato novo tem o **mesmo nome da formalização** ("Compra Parcelada
> <veículo atual>", o que entra na troca) — a fatura sai "Parcela n/N · Compra Parcelada <veículo>"
> + "Proteção veicular", sem citar novação (`deploy/padronizar-item-contrato.sh` corrige contrato já
> nascido). E as cobranças Asaas das faturas que viram NOVADAS são removidas na ativação, como no acordo.
>
> **1ª parcela escolhida (15/10, caso Idanilza):** a data da 1ª parcela do contrato novo é um
> termo da novação, não uma consequência do ciclo. A simulação sugere o **ciclo da conta**
> (próxima fatura aberta das origens) e o operador pode trocar antes de propor; a data vai
> congelada no snapshot, impressa no instrumento ("vencendo-se a primeira em …") e manda na
> ativação (só rola para a frente, período a período, se já tiver passado). Enquanto a novação
> está *Aguardando assinatura* e ninguém assinou, a data pode ser alterada na tela de Acordos:
> o instrumento é regenerado, o documento anterior na ZapSign é cancelado e um novo é enviado.
> Mensal = mesmo dia em cada mês; mês sem o dia (ex.: 30 em fevereiro) cai no último dia do mês
> (regra do cronograma). Em dois contratos, a data escolhida é a do Termo; o veículo começa
> N períodos depois.
>
> **Fonte das fórmulas:** `docs/Planilha Novacao de Contrato - Azit Move.xlsx` (extraída
> célula a célula, 13/09) — abas: **Parâmetros** (NV001–019, ICVF/ICPF, mora 2%+1% a.m.
> base 30); **Simulador** (memória de liquidação POR COMPONENTE com a taxa de desconto do
> produto de ORIGEM — CP 1,60%, RP 1,50%, AP 4,99% a.m. —, desconto % ou valor rateado só
> nos elegíveis, cadeia SO→+AA→SB→−D→SN→TP→E_min_op=max(1%×SN;TP)→AE=E−TP→SP→Price com
> última parcela de ajuste residual, comissão/frequência, proteção nova por ativo
> CVAR=FIPE×TXF, variação de exposição → exige análise de crédito, novo credor = dono do
> ativo principal, resumo de liquidação interentidades); **Contrato** (termos para a minuta
> + validações de ativação); **Cronograma Visão Adm** (grade de até 400 parcelas com
> juros/amortização, fatura total por período e memória de liquidação antecipada por
> parcela a VP pela NV010, comissão/proteção futuras isentas).

### 7.8 Tratamento de Sinistro
- A dívida do cliente não é automaticamente perdoada em caso de sinistro, furto, roubo ou perda total
- O cliente permanece responsável pelo saldo devedor
- A Azit deve constar como beneficiária do seguro obrigatório previsto em contrato
- Indenização recebida: amortiza o saldo devedor (não quita automaticamente)
- Sobra após amortização: pertence ao cliente
- Saldo remanescente após indenização: continua obrigação do cliente

### 7.9 Alçadas de Aprovação
Estrutura transversal aplicável a:
- Acordos (recuperação branda)
- Novações (recuperação radical)
- Financiamento de despesas de clientes
- Reajuste IPCA
- Venda de produtos e crédito avulso
- Qualquer operação com parcelamento, risco ou exceção

> ⚠️ **Placeholder (valores):** os *limites* concretos (quanto cada papel aprova) a definir com Vicente. A **estrutura**, porém, é configurável em tela — não hardcoded.

> **Decisão 2026-07-02, Luís:** a alçada é uma **matriz configurável pelo administrador**, não valores de seed. Modelagem:
>
> - **Catálogo de tipos de operação** (`TipoOperacaoAlcada`: `chave`, `nome`, `ativo`) — extensível pelo admin. Semeado com: `credito_avulso`, `acordo`, `novacao`, `reajuste_ipca`, `despesa`, `venda`. Novos tipos (ex.: outra modalidade de renegociação) entram sem mexer no código.
> - **Matriz de limites por papel** (`Alcada`: `papel` [RoleUsuario] × `tipoOperacao` → `limiteMaximo`, `ilimitado` bool, `ativo` bool; único por (papel, tipoOperacao)). O admin edita quanto cada **papel** (OPERADOR, APROVADOR, ADMIN, DIRETOR, FINANCEIRO) aprova em cada tipo de operação. `ilimitado = true` dispensa o teto (ex.: DIRETOR).
>   - *(Muda o esqueleto anterior de `Alcada` per-usuário → per-papel. Override por usuário individual fica como extensão futura, se necessário.)*
> - **Regra de aprovação:** para aprovar uma operação de valor *V* e tipo *T*, o usuário precisa de uma linha ativa `Alcada(papel = papel do usuário, tipoOperacao = T)` com `ilimitado` **ou** `limiteMaximo ≥ V`. Caso contrário, a operação fica **pendente** para um papel de alçada suficiente.
> - **Admin em tela:** tela de Configurações → Alçadas, onde o administrador gerencia o catálogo de operações e a matriz papel × limite. Aplica-se de forma transversal a crédito avulso, acordo, novação, reajuste, etc.

### 7.9-A Motor de Aprovação (unificado)

> **Decisão 2026-07-03, Luís:** toda operação sensível passa por um **motor de aprovação único** — propor e aprovar são atos distintos, de pessoas distintas. Substitui os fluxos ad-hoc (acordo que validava alçada na criação, crédito com fila própria, reajuste com aprovação embutida).

- **Solicitação (`Aprovacao`):** qualquer operação sujeita a alçada (crédito avulso, acordo, novação, reajuste, …) gera uma solicitação com: tipo de operação, valor, solicitante, referência à entidade (contrato/acordo/reajuste), contexto do titular e **trilha de decisões** (quem, quando, decisão, parecer).
- **Decisões possíveis:** **Aprovar** (exige alçada suficiente para o valor), **Recomendar** (endosso de quem NÃO tem alçada — escala para o nível acima, registrado na trilha) e **Reprovar** (exige alçada; encerra a solicitação).
- **N aprovações configurável:** cada tipo de operação define `aprovacoesNecessarias` (default 1) — editável pelo admin na tela de Alçadas. A solicitação só é APROVADA após N decisões "Aprovar" de **usuários distintos, cada um com alçada** para o valor (princípio dos quatro olhos, ex.: novação exige 2).
- **Segregação:** o solicitante **não decide** a própria solicitação — nem aprovar, nem recomendar, nem reprovar.
- **Efetivação:** ao completar as N aprovações, o motor dispara a efetivação da operação (ex.: crédito → ativa/cobra entrada; acordo → cobra entrada; novação → liquida e cria o contrato novo; reajuste → aplica).
- **Central única:** a tela de Aprovações lista TODAS as solicitações pendentes, com contexto do titular (atraso, contratos, saldo) — aprovar às cegas não é aprovar.
- Estados da solicitação: `PENDENTE → APROVADA | REPROVADA | CANCELADA`.

> **Dossiê da Central (pedido Luís 21/10/2026, protótipo de 14/10).** Cada solicitação abre um
> **dossiê** do que está sendo aprovado — aprovar às cegas não é aprovar. A lista mostra tipo,
> pedido em uma frase, titular ou fornecedor, valor, quem pediu, **espera** (alerta acima de 2
> dias), aprovações que faltam e **se é a vez de quem está olhando** (sua vez / você solicitou /
> você já decidiu / acima da sua alçada — recomendar). O dossiê de **acordo** e de **novação**
> mostra o MESMO detalhe da tela de Renegociações (faturas cobertas com mora na data-base,
> condições, decomposição, contratos gerados, trilha) — uma fonte só — acrescido do que é próprio
> da decisão: observação de quem pediu, "de acordo" do cliente (texto da resposta no WhatsApp),
> fatura do período durante o acordo (próxima fatura da conta + cota), veículo bloqueado desde,
> e o **histórico de recuperação do titular** (acordos anteriores e situação, novação oferecida e
> desfecho, parcelas pagas por contrato, renda apurada da última análise e comprometimento da
> fatura com o acordo, pela mesma conversão da análise de cadastro §14). Nenhum desses números é
> gravado: são calculados na leitura (Regra 7).

> **Pedir complemento — decisão Luís 2026-10-21** (proposta da implementação aprovada com
> ajuste). Ao lado de Aprovar / Recomendar / Reprovar, quem pode decidir uma solicitação pode
> **pedir complemento** — informação que falta para decidir, não um voto:
> - **Volta ao solicitante com uma pergunta** (texto obrigatório). O pedido gera um **alerta**
>   (sino) para quem solicitou, com link para o dossiê; ele responde ali mesmo (texto) e quem
>   perguntou é avisado da resposta.
> - **Sem prazo** (Luís: "só de gerar o alerta a quem pediu já é suficiente no momento"): o
>   pedido fica aberto até ser respondido; a Central mostra há quanto tempo ele espera.
> - **Enquanto há complemento aberto**, a solicitação fica *aguardando complemento* (situação
>   calculada, Regra 7 — o estado gravado continua PENDENTE): ninguém aprova nem recomenda até a
>   resposta; **reprovar continua possível** (com parecer), para não prender a fila.
> - Não conta como voto: quem pediu complemento continua podendo decidir depois. Segregação vale:
>   o solicitante não pede complemento da própria solicitação.
> - **Trilha:** "X pediu complemento: <pergunta>" e "Y respondeu: <resposta>", em ordem
>   cronológica junto das decisões.
> - **Análise de cadastro (COCAD):** integra-se à pendência que já existe (§14, "Complemento ≠
>   COCAD", RF-15): o pedido na Central cria a pendência de complemento da análise (sem prazo — não
>   expira) e a análise vai para *pendente de complemento do Comitê*; cumprida a pendência na
>   análise — ou respondido na Central —, ela volta ao Comitê e o complemento fecha nos dois lugares.
>
> **Reprovar exige parecer — decisão Luís 2026-10-21.** Quem pediu precisa saber o porquê: o
> parecer é obrigatório para reprovar (vai à trilha e à notificação do solicitante).

---

## 8. Fluxos Principais

### 8.1 Originação de ContratoCredito (funil em tela)

A originação acontece **dentro do sistema**, operada em tela — não mais via API do PopHub. O dado nasce na tela (entrada humana); apenas a confirmação de pagamento (Asaas) e, no futuro, a assinatura digital, vêm de integração externa.

**Pré-cadastro e simulação:**
1. Operador inicia o atendimento: CPF novo → cria `Lead`; CPF conhecido → recupera `Titular`
2. Seleciona um `Ativo` disponível e simula condições (entrada, prazo em semanas)
3. Sistema calcula as `Oferta` (a partir do valor de venda do ativo e/ou pacote genérico vinculado); operador e cliente comparam e escolhem uma
4. Se a entrada é parcelada, configura **intermediárias** (mín. 60% à vista, até 40% diluído)

**Proposta e análise:**
5. Oferta escolhida vira `Proposta` (status Pendente)
6. Coleta do cadastro completo → **promoção do Lead a Titular** (reconciliação por CPF)
7. Anexo dos documentos digitais (`DocumentoProposta`) por papel (comprador principal, secundário, garantidor); análise documental emite o `Parecer`
8. Proposta: Pendente → Em Análise → Aprovada/Reprovada (decisão de crédito ocorre no fluxo de análise)

**Formalização:**
9. Proposta aprovada → operador formaliza
10. Sistema **congela o snapshot** (fotografia imutável de pessoas/papéis, ativo, condições, valores, oferta) — fonte da geração documental
11. Motor de **templates gera o documento** do contrato a partir do snapshot
12. Nasce o `ContratoCredito` em **Aguardando assinatura**
13. **Assinatura** (provisória/mock): operador baixa o contrato, cliente assina por fora, operador sobe o assinado e marca como assinado. *(Estrutura preparada para integração de assinatura digital futura, via webhook.)*

**Ativação:**
14. Contrato assinado → sistema gera a **primeira Fatura** (a entrada), cobrada como **cobrança avulsa no Asaas** (cliente ainda não cadastrado lá)
15. O **ID da cobrança avulsa é guardado e vinculado ao Titular** (referência que não pode se perder — senão a entrada fica órfã no espelho de pagamento)
16. Cliente paga a primeira cobrança da entrada → **webhook do Asaas confirma** (gatilho da ativação)
17. Confirmação dispara: **ativa o ContratoCredito** + **cadastra o cliente no Asaas** (cliente pleno) + registra o pagamento no espelho do titular
18. Na ativação, o cronograma completo já existe (gerado no D0): `Parcela`, `Fatura` futuras e `Recebível` para cada parcela

> **Snapshot vs cadastro vivo.** O documento do contrato é gerado a partir do **snapshot** congelado na formalização, não do cadastro vivo do Titular. Garante fidelidade ao momento da assinatura e reprodutibilidade (regerar idêntico anos depois). O cadastro vivo segue como fonte única da verdade para o uso operacional — sem cópia de campos soltos.

> **Migração de legados:** os contratos legados são importados pela mesma lógica de originação (criar Titular/Conta/Ativo/ContratoCredito com cronograma), não por uma cadeia paralela. Sem "produto oculto" como no PopHub.

### 8.2 Ciclo Semanal de Fatura
1. Faturas existem desde a originação com status **Aberta**
2. Em D-5: fatura **fecha** — nenhum item novo entra
3. Sistema gera cobrança no Asaas → `asaas_charge_id` registrado na fatura
4. Fatura: Aberta → **Fechada**
5. No dia do vencimento: cliente notificado via WhatsApp com valor e link
6. Pagamento confirmado via webhook → sistema concilia → baixa na fatura e parcelas → breakdown de recebíveis calculado
7. Sem pagamento → fatura → **Vencida** → régua de cobrança ativada

### 8.3 Acordo (recuperação branda)
1. Operador acessa o módulo e seleciona obrigações em atraso
2. Sistema soma o saldo total
3. Operador estrutura o acordo (valor entrada, número de parcelas, valor da parcela)
4. Acordo passa pela estrutura de alçadas
5. Após aprovação: sistema cria `Acordo` em **Rascunho** e gera cobrança da entrada no Asaas
6. Cliente paga a entrada → webhook confirma
7. Sistema efetiva o acordo:
   - `Acordo`: Rascunho → **Ativo**
   - Parcelas cobertas recebem **vínculo de acordo** (contrato principal NÃO liquidado; demais parcelas inalteradas)
   - Sistema cria um `ItemContratado` de origem **ACORDO**, vinculado ao acordo
   - Novas parcelas nascem vinculadas a esse item, com numeração própria (1/12, 2/12...), e entram na próxima fatura aberta
   - Cliente permanece inadimplente para fins contábeis até cumprir o acordo

### 8.3b Novação (recuperação radical)
1. Operador identifica que os acordos não recuperaram o cliente
2. Estrutura a novação (novas condições do contrato substituto)
3. Passa pela estrutura de alçadas
4. Após aprovação e aceite: sistema **liquida o ContratoCredito origem** (estado terminal de novação, preservado para auditoria)
5. Sistema gera um **ContratoCredito novo** completo, com cronograma novo nascido no D0
6. Registro de `Novação` vincula os dois contratos (origem e novo)

### 8.4 Quitação Antecipada
1. Operador ou cliente solicita simulação de quitação
2. Sistema aplica fórmula `VP = VF / (1 + taxa)^tempo` para cada parcela selecionada
3. Sistema apresenta o valor calculado
4. Pagamento confirmado via webhook
5. Parcelas quitadas → **Paga antecipada**
6. Se quitação total → Contrato → **Quitado (aguardando transferência)**

### 8.5 Sinistro
1. Sinistro registrado no sistema pelo operador
2. Seguro acionado externamente
3. Indenização recebida registrada no sistema
4. Sistema aplica indenização como amortização do saldo devedor
5. Se saldo zerado → Contrato → **Quitado**
6. Se saldo remanescente → Contrato permanece **Ativo**, cliente notificado do saldo

---

## 9. Catálogo de Produtos

| Produto | Natureza | Credor | Credor Alternativo |
|---|---|---|---|
| Parcelamento do veículo | Parcelado | Azit | Investidor |
| Proteção veicular | Recorrente | Azit | Terceiro |
| Rastreador | Recorrente | Azit | Terceiro |
| Taxa de serviço | Recorrente | Azit | — |
| Crédito avulso | Parcelado | Azit | — |

---

## 10. Modelos de Capital

| Tipo | Descrição | Retorno |
|---|---|---|
| Capital próprio | Azit compra o ativo com caixa próprio | 100% para a Azit |
| Empréstimo | Azit toma crédito para comprar | Retorno do contrato cobre custo do empréstimo + margem |
| Investidor de ativo específico | Investidor financia veículo específico; Azit administra | Breakdown: amortização + rendimento para investidor, taxa de serviço para Azit |
| Fundo | Investidor aporta em pool de contratos | Retorno consolidado do portfólio, repassado mensalmente |

> O contrato do cliente é sempre idêntico, independente do modelo de capital. A origem do capital é transparente para o cliente.

---

## 11. Integrações

### 11.1 PopHub (Absorvido — não é mais integração)
- O PopHub **deixa de existir como sistema separado**. Sua função (originação: cadastro, simulação, proposta, análise, geração de contrato) é **absorvida** para dentro deste sistema, operada em tela.
- Não há mais "entrada via API do PopHub". A originação nasce na tela (ver fluxo 8.1).
- O **conhecimento de negócio** do PopHub foi preservado (documentos obrigatórios, fórmula de precificação como referência histórica, máquina de estados da proposta); a estrutura técnica antiga e suas gambiarras (produto-catálogo genérico, "produto oculto" de legado, dados desnormalizados) foram **descartadas**.

### 11.2 Asaas (Execução de Pagamentos)
- **Direção:** bidirecional
- **Azit → Asaas:** criação de cobranças (avulsas, nunca assinaturas)
- **Asaas → Azit:** webhooks de confirmação de pagamento
- **Fluxo de ativação:** a primeira cobrança (entrada) é **avulsa** — o cliente só é cadastrado no Asaas **após** a confirmação do pagamento que ativa o contrato. O `asaas_charge_id` da cobrança avulsa é vinculado ao Titular para não perder a referência no espelho de pagamento.
- **Regra:** uma cobrança ativa por contrato por vez, gerada em D-5
- **Juros/multas:** calculados automaticamente pelo Asaas no momento do pagamento; sistema recalcula internamente para conciliação
- **Forma de pagamento: PIX** (decisão Luís, 2026-09-23). Toda cobrança que o sistema cria no Asaas — entrada, faturas, crédito avulso, entrada de acordo e recebimento da novação — nasce com `billingType: PIX`. Antes saía `UNDEFINED` (o cliente escolhia boleto/PIX/cartão na fatura). Ponto único: `AsaasService.criarCobranca`.

### 11.3 WhatsApp — API oficial da Meta (Comunicação)
- **Direção:** Azit → Cliente (modelos aprovados) e Cliente → Azit (respostas, atendidas no
  sistema — §24)
- **Uso:** lembretes de pagamento (§28) num número dedicado; a notificação formal de cobrança
  da POP fica para depois (§23.5)
- **Decisão 2026-09-19 (Luís):** WhatsApp Business Platform oficial (Cloud API da Meta), não
  Z-API — modelos aprovados, situação de entrega e leitura oficial e sem risco de banimento por
  volume. Credenciais na Central de Integrações (§22).
- **Decisão 2026-09-19 (Luís) — opção C: o número fica só na API.** Sem coexistência com o
  aplicativo e sem parceiro: o custo é só a tarifa da Meta por mensagem de utilidade. As
  respostas dos clientes passam a ser atendidas **no sistema** (§24).
- **Decisão 2026-11-15 (Luís) — caminho enxuto:** o canal, os lembretes e a tela Conversas
  entram agora; regras do canal no §23.

### 11.4 Assinatura Digital (provisória — mock manual)
- Hoje a assinatura é **manual**: o sistema gera o documento, o operador baixa, o cliente assina por fora, o operador sobe o assinado.
- Estrutura preparada para **integração de assinatura digital** futura (a Azit possui um sistema, a definir qual), que confirmará a assinatura provavelmente via webhook — mesma natureza do Asaas. Quando entrar, substitui o baixar/subir sem mudar os estados ao redor.

---

## 12. Placeholders — A Definir

| Item | Descrição | Responsável |
|---|---|---|
| Fórmula de precificação da parcela | Cálculo da oferta a partir do valor de venda do ativo + entrada + prazo. **Provisória em uso** (Tabela Price, taxa 0,5%/semana parametrizável), substituível sem refazer estrutura | Vicente |
| Fórmula de breakdown do recebível | Como calcular exatamente a divisão entre amortização de capital, rendimento do investidor e taxa de serviço por pagamento | Vicente / Sebastião (depende da estrutura jurídica do fundo) |
| Regras de alçadas de aprovação | Quem aprova o quê, limites de valor por tipo de operação e perfil de usuário | Vicente |
| Regra de split em atraso >30 dias | Como distribuir juros e multas entre operação e investidor em atrasos prolongados. Input do Vicente: primeiras semanas com a Azit, após ~1 mês compartilhar com investidor | Vicente |
| Estrutura jurídica do fundo | Modelo legal para repasse ao investidor pessoa física | Sebastião |
| Sistema de assinatura digital | Qual ferramenta de assinatura será integrada (hoje mock manual) | Luís |
| Estrutura detalhada de produtos configuráveis | Quais produtos, quais características, genérico vs específico | A amadurecer |
| Oferta ao investidor | Produto de capital protegido/garantido, fundo de reserva, mecanismos de proteção | Vicente |

> **Princípio dos placeholders:** todo placeholder tem um **padrão funcional provisório** que roda de verdade — nunca um buraco que quebra. Cenários reais devem ser simuláveis de ponta a ponta mesmo nas áreas cuja regra final ainda não foi definida. A regra definitiva substitui o provisório sem refazer a estrutura ao redor.

---

## 14. Análise de Cadastro (Política v1.0 — Fase 1)

> **Decisão 2026-07-22, Vicente + Luís.** A análise de cadastro passa a seguir a **Política de Análise de Cadastro v1.0**, o **Processo v1.1** e o **Documento de Requisitos v0.2** (docs/requisitos-analise-cadastro-v0.2.md — fonte normativa detalhada; esta seção é o resumo de domínio). Termo oficial: *análise de cadastro*. A operação é *venda parcelada*, nunca "financiamento".

**Conceitos estruturais:**
- **Participantes por papel** (comprador principal, segundo comprador, garantidor) — cada um com cadastro, documentos, autorização de consulta, consultas e análise individuais. Garantidor é mitigador, nunca soma renda automaticamente.
- **CNH e condutor principal**: pelo menos um comprador com CNH válida; o outro pode usar RG; o sistema registra o **condutor principal** (comprador com CNH válida). Sem CNH em nenhum comprador, a proposta não é liberada para formalização.
- **Autorização de consulta** (gate LGPD): obtida por WhatsApp e registrada por participante (atendente, data/hora, texto vigente, canal, versão). Nenhuma consulta sem ela.
- **Rendas**: declarada (cliente) e **apurada** (analista, com justificativa para alterar). O comprometimento usa a renda apurada: parcela mensal equivalente (semanal ×4,345; quinzenal ×2,17; mensal ×1 — fatores versionados, sem alterar o cronograma) ÷ renda apurada total. **Decisão 2026-08-28 (Luís): a renda PRESUMIDA deixou de ser campo de renda** — saiu da tela e do card do COCAD; o valor do birô, quando vem, permanece visível apenas no retorno da consulta Camada 1 (a coluna no banco fica como legado). Nenhum impacto de cálculo: desde 12/08 só a apurada entra no comprometimento.
- **Motor de regras**: avalia os critérios objetivos (identidade, CNH, autorização, atividade, renda, comprometimento ≤40%, Score Quod ≥600, restritivos — financeiro ativo ou não financeiro >R$500 sobem, protesto/cheque/execução sobem —, processos, fraude) e produz saída estruturada com código de motivo (APR/COC/COM/NAP) e bloqueios. **Nunca reprova automaticamente** — bloqueia aprovação direta e encaminha.
- **Alçadas**: analista aprova sozinho apenas com TODOS os critérios conformes; fora disso a proposta sobe ao **COCAD** (Comitê de Cadastro — implementado sobre o motor de aprovação §7.9-A; parecer do analista = recomendação; segundo membro decide; composição provisória: Aprovador/Diretor). Decisões do COCAD: aprovar, aprovar com ressalvas, solicitar complemento, não aprovar.
- **Falha/ausência de consulta não trava o fluxo**: bloqueia aprovação direta e eleva a alçada mínima ao COCAD, com registro (motivo, tentativas, responsável). Ausência nunca é interpretada como favorável.
- **Complemento ≠ COCAD**: falta de informação gera pendência específica com prazo e retorno à etapa de origem; risco conhecido sobe de alçada.
- **Ressalvas** são entidades com condição objetiva, prazo, evidência e validação — aprovação com ressalva não libera formalização; expiração volta ao COCAD (nunca vira não-aprovação automática).

> **Assistente de análise (IA) — 14/09 (pedido do Luís).** Cada análise ganha um **RELATÓRIO
> CADASTRAL RESUMIDO automático**, gerado pela API do Claude (`claude-opus-5`, chave
> `ANTHROPIC_API_KEY`) a partir dos payloads BRUTOS das consultas de birô + dos documentos
> anexados (CNH, demonstrativos Uber/99, extratos — lidos como PDF/imagem) + dados
> cadastrais do sistema, com pesquisa na internet habilitada (verificação de processos em
> fontes oficiais). O prompt é o do Luís, VERBATIM (`analise/prompt-assistente.ts`):
> relatório factual e neutro (cadastro, renda bruta 3M, crédito por fonte, dívidas sem
> dupla contagem, jurídico financeiro/patrimonial, criminal/policial com tratamento de
> homônimos e duplicidade processual, KYC) — **nunca parecer, nunca recomendação; a
> decisão é sempre do analista** e o restante da tela segue intacto. **Consultas da 2ª
> camada AUTOMÁTICAS (decisão Luís 14/09, revisão do gatilho por botão):** ao enviar o
> cadastro para análise, o worker dispara as 7 consultas sozinho (pulando as já válidas)
> e o resumo nasce COMPLETO de uma só vez; o botão da tela virou fallback para repetir
> pendências/falhas. Botão "Gerar/Atualizar resumo" também regenera só o relatório; tudo
> roda em fila (worker) com estados gerando/concluído/falha/não-configurado (Regra 12:
> sem chave, aviso claro — nunca buraco). Consulta **KYC** (PEP/sanções/óbito — dataset
> `kyc` da Plataforma, franquia) entrou na 2ª camada (7 consultas automáticas).
>
> **Todos os participantes são consultados (decisão Luís 2026-11-10, caso Vinicius/Antonio):**
> comprador principal, 2º comprador **e garantidor** recebem a Camada 1 na trilha e as 7 consultas
> da 2ª camada — no disparo automático, no botão da tela e no "Repetir Camada 1". Até então só o
> principal era consultado (a análise do 2º comprador era julgada sem birô). Vínculo adicionado à
> proposta DEPOIS de a análise existir entra como participante e recebe suas consultas pela fila.
> O cache `camada1Status/Resultado` da proposta continua sendo só do principal.
>
> **Connector MCP para o claude.ai (14/09, decisão Luís — custo coberto pela assinatura
> Max dele):** endpoint `POST /api/v1/mcp/:secret` (Streamable HTTP stateless, SDK oficial
> MCP) com 4 ferramentas: `listar_analises`, `obter_prompt_relatorio` (o mesmo prompt do
> pipeline — fonte única), `obter_dossie_analise` (cadastro + payloads brutos + documentos
> como imagem/PDF) e `salvar_relatorio_analise` (grava no `resumoIa`, modelo "claude.ai ·
> connector MCP", auditado). Uso: connector custom no claude.ai do Luís + Project com
> instrução curta → uma mensagem gera e salva o relatório na análise. Escopo mínimo:
> leitura de análise + escrita do resumo, nada mais. Autenticação PROVISÓRIA por segredo
> na URL (`MCP_SECRET`, ≥24 chars, tempo constante; sem env → 404) — marcada para evoluir
> a OAuth se o connector ganhar mais usuários (Regra 12). Convive com o pipeline
> automático da API: quem tiver `ANTHROPIC_API_KEY` gera sozinho; o MCP é a via de custo
> zero/aprofundamento.
>
> **31/10/2026 — payload bruto em PARTES.** `obter_consulta_bruta` cortava o retorno em 100 mil
> caracteres com um "[TRUNCADO]" seco; a Camada 1 e os Processos da BigData chegam a 1,4 milhão
> (caso Althieres: só 1 dos 9 processos ficava visível, e o assistente concluía errado). Agora a
> ferramenta aceita `compacto` (textos acima de 400 chars encurtados; listas de andamentos,
> petições, decisões e publicações reduzidas às 5 últimas com a contagem dos omitidos; número,
> classe, assunto, vara, polo, status e valores inteiros) e `parte` (paginação determinística
> de 100 mil chars sobre o mesmo JSON, cabeçalho "parte i de N — continue com parte=i+1"). A
> descrição da ferramenta orienta: começar compacto; integral em partes só quando precisar do
> texto.
- **Máquina de estados**: os 20 status oficiais da Política §25, um ativo por vez, transições com pré-condições e histórico. **Encerramentos classificados**: não aprovação ≠ desistência ≠ ausência de retorno ≠ expiração.
- **Pacote mínimo** bloqueante para liberar a Contratos e Ativação (decisão válida, parecer + códigos, documentos, CNH do condutor, consultas válidas ou ausência decidida pelo COCAD, renda apurada, sem pendência, ressalvas cumpridas, garantidor aceito, versão da política, responsável).
- **Parâmetros versionados** (mesma mecânica do simulador): limites, fatores, validades (consultas 30d, aprovação 10du), prazos e texto da autorização. Cada análise congela a versão aplicada.

**Fase 1**: consultas (BigDataCorp Camada 1, Score Quod, Boa Vista) registradas manualmente pelo analista — placeholder funcional. **Fase 2**: adaptadores automáticos. **Fora do escopo** (evolução futura): Azit Score, automação da renda média ajustada, interpretação da conversa de WhatsApp.

> **Decisão 2026-08-15 (Luís, homologação do fluxo ponta a ponta — caso real):**
> 1. **Critérios COC são RECOMENDAÇÃO de encaminhamento, não roteamento compulsório.** A decisão
>    de levar ao COCAD é do **analista**: com critérios COC presentes ele escolhe entre *submeter
>    ao COCAD* ou *aprovar na própria alçada com justificativa obrigatória* (auditada, com os
>    códigos COC ignorados registrados na trilha). ⚠️ Diverge do roteamento compulsório da
>    Política v1.0 §13.4 — sinalizado para revisão do texto da política com o time. Critérios de
>    **complemento** (COM-xx: identidade, renda apurada, condutor principal, pendências) continuam
>    bloqueando aprovação — são completude de dados, não julgamento. Bloqueios de formalização
>    (fraude, CNH) continuam absolutos no pacote mínimo.
> 2. **Parecer não regride análise decidida.** Reemissão de parecer é bloqueada quando a análise
>    está no COCAD ou já foi decidida (aguardando COCAD, aprovada com ressalvas, ressalva em
>    tratamento, aprovada) — o defeito de o parecer "puxar de volta" uma análise aprovada pelo
>    COCAD é anti-requisito.
> 3. **Autorização de consulta sai do pacote mínimo.** Consequência da decisão 2026-08-08
>    (autorização VERBAL, sem instrumento no sistema): o item era insatisfazível e travava toda
>    liberação.
> 4. **Trilha de decisão única.** Quando a proposta tem Análise de Cadastro, o parecer legado da
>    proposta (Bloco 7) fica bloqueado — parecer, decisão e liberação acontecem exclusivamente no
>    workspace da análise, que ao liberar marca a proposta como aprovada.

> **Decisão 2026-10-28 (Luís) — a Liberação vem preenchida pelo sistema.** Reclamação de produto:
> a tela exigia em caixinha o que o sistema já sabia pelas consultas e pelo relatório do assistente,
> e a observação do vendedor não aparecia. Regras:
> 1. **O sistema preenche só campo nunca tocado.** Cada preenchimento automático grava a sua
>    **origem** (`rendaApuradaOrigem`, `identidadeValidadaOrigem`, `cnhValidaOrigem` em
>    `ParticipanteAnalise`); quando o analista mexe, a origem passa a ser dele ("informada/alterada/
>    marcada/desmarcada pelo analista em dd/mm/aaaa") e o sistema **não sobrescreve mais**. O
>    preenchimento é idempotente e roda ao abrir o dossiê, no "Liberar" e quando um relatório/
>    consulta chega — alcança análises anteriores à regra (caso Jeferson, 27/10).
> 2. **Renda apurada ← relatório da IA.** A "Média 3M" do RELATÓRIO CADASTRAL RESUMIDO (pipeline
>    da API ou connector MCP) vira a `rendaApurada` do **comprador principal** se ainda vazia
>    (`extrairRendaMediaRelatorio` em `@azit/utils`; forma compacta "R$ 10,5 mil" entra marcada
>    como arredondada). Continua editável; alterar exige justificativa (feedback 22/07 §5). Sem
>    relatório ou sem média legível, o campo fica vazio como antes. Consumidores de `rendaApurada`
>    (comprometimento, agregados `rendaApuradaTotal`, Central de Aprovações) não mudam — leem o
>    mesmo campo.
>    **Média de menos de 3 meses (2026-11-10):** quando o relatório só teve 1 ou 2 meses de renda
>    ele escreve "Média 2M" — também é lida, e a origem avisa "média de 2 meses, não de 3 — confira".
>    A renda do 2º comprador e do garantidor **não** vem do relatório (que é do principal): o
>    analista informa.
> 3. **Identidade validada ← Camada 1.** Consulta CONCLUÍDA e real (não simulada) com CPF em
>    situação aceita (`SITUACOES_CPF_ACEITAS`, a mesma lista da Camada 1), sem indicação de óbito e
>    nome oficial igual ao cadastrado (sem acento/caixa — `identidadeConfereCamada1`). Qualquer
>    divergência deixa a validação com o analista; ele pode desmarcar.
> 4. **CNH ← anexo.** `cnhValida` marcada quando há documento CNH **do próprio comprador** na
>    proposta. É **validação documental** — não existe consulta de CNH; a tela diz isso.
> 5. **Renda parcial (COC-08) e processos relevantes (COC-06) saem do bloco do participante** e
>    moram no passo **Decisão** como "Gatilhos de alçada — eleva ao COCAD", editáveis até a
>    decisão ser encaminhada. Nunca são preenchidos pelo sistema: a consulta de PROCESSOS gera uma
>    **sugestão** (`sugerirProcessosRelevantes`: assunto financeiro/patrimonial do item 11 do
>    prompt, processo ativo, cliente no polo passivo ou polo não informado) com botão "Marcar como
>    relevante" — a decisão é humana.
> 6. **Observação do vendedor** (`Proposta.parecerOperador`, passo 10 do atendimento) entra no
>    dossiê da análise (`observacaoVendedor`) e aparece no topo da tela em todos os passos.
> 7. **Liberação com pacote incompleto lista os itens** faltantes (a API já devolvia `itens`; a
>    tela passa a mostrá-los).
> Não muda: condutor principal continua definido pelo analista (botão), e nenhum gatilho de alçada
> é marcado sozinho.

---

## 15. Pessoas, Classificações e Camada de Capital (reunião 18/07)

> **Decisão 2026-07-18/23, Vicente + Luís.** Pessoas cadastradas (cliente, investidor, fornecedor, parceiro) NÃO têm acesso ao sistema — usuários são internos (governança). Ficha cadastral única (Titular) com campos/visões por tipo.

- **Classificações do Titular**: INVESTIDOR, FORNECEDOR e PARCEIRO são classificações manuais múltiplas sobre o cadastro único; CLIENTE continua derivado (contrato). As "abas" de cadastro são visões filtradas do mesmo dado.
- **Camada de capital (estrutura básica, jurídico em definição — placeholder Regra 12)**: investidor PF nunca é dono direto do ativo. Entra a **Estrutura Jurídica** (SPE/fundo; pode ser uma por rodada de captação). Relações N↔N: um investidor em N estruturas, uma estrutura com N investidores (instrumento padrão: mútuo, com valor e data do aporte). A estrutura é a dona do capital dos ativos: a Origem de Capital do ativo aponta para a estrutura.
- Cadeia navegável exigida pelo MVP: **veículo → estrutura jurídica → investidores** (+ cliente/contrato pelo lado da carteira). Relatórios por ativo amarram nesse cadastro.
- **Decisão 2026-08-18 (Luís): a Origem de Capital é o VÍNCULO, não o aporte.** Os campos
  `valorAportado`/`taxaRetorno` da OrigemCapital são herança do desenho pré-camada de capital e
  estavam defasados (varredura confirmou: NENHUM cálculo os consome — aporte e retorno vivem na
  estrutura jurídica + mútuo do investidor). Saem da tela do ativo e dos fluxos (gravados como 0
  por compatibilidade; colunas permanecem como legado). A origem passa a ser criada SEMPRE junto
  com o ativo (tipo + vínculo) — elimina o caso "ativo sem origem" que abortava o dia zero.
- Fornecedor: por ora só classificação + ficha; mecânica de contas a pagar entra com o ERP enxuto (prazo 07/08).

---

## 16. Gestão de Usuários e Permissões por Área (domínio Plataforma)

> **Decisão 2026-08, Luís.** Usuários internos são um domínio próprio (Plataforma/Governança). Modelo de permissão em dois níveis:
> 1. **Papel → áreas**: cada papel (Admin, Diretor, Aprovador, Operador, Financeiro) carrega por padrão as áreas de sistema do seu domínio, via **matriz papel × área** editável pelo administrador.
> 2. **Exceções por usuário**: concessões ou revogações de áreas específicas por usuário, com motivo, sem mexer no papel.
>
> Áreas de sistema = as áreas de navegação da proposta de UX (Comercial, Análise de Cadastro, Contratos, Carteira & Cobrança, Pessoas, Ativos & Frota, Capital & Investimento, Produtos, Aprovações, Configurações). Permissões efetivas = união das áreas dos papéis ± exceções. Ações sensíveis dentro das áreas continuam protegidas por papel/alçada (nível 2); permissão fina por ação é evolução futura sem retrabalho (nível 3). Toda mutação de usuário/permissão é evento sensível auditado (responsável + antes/depois).

### 16.1 Notificações (sino) — decisão 2026-09-07 (Luís)

> O sino era GLOBAL (toda notificação para todos; "lida" apagava para todos) e
> cobria poucos eventos — competia com a Central e o Início sem endereçar ninguém.
> Modelo novo:
> - **Destinatário**: por **usuário direto** (ex.: "sua solicitação foi aprovada" →
>   solicitante) ou por **área do sistema** (ex.: aprovação pendente → área
>   Aprovações), usando a mesma matriz do §16. Sem destinatário = todos (ex.:
>   falha de sistema).
> - **Leitura INDIVIDUAL** (decisão Luís): cada usuário marca a sua; o sino de um
>   não apaga o do outro. Fila de trabalho é papel do Início/Central — o sino é
>   aviso pessoal.
> - **Rota obrigatória**: toda notificação leva ao OCORRIDO ao clicar (aprovação →
>   Central; análise → dossiê; acordo → renegociações; contrato → detalhe).
> - **Tipo** (aprovação · dinheiro · assinatura · cobrança · falha · info) com
>   ícone/cor — o dropdown é escaneável.
> - Eventos mínimos emitidos: aprovação criada (→ área Aprovações), decisão tomada
>   (→ solicitante), contrato assinado/ativado, entrada de acordo paga/efetivada,
>   acordo expirado, falha de job.

### 16.2 Acesso, área como autorização e alertas por e-mail — decisão 2026-11-12 (Luís)

> Detalhe técnico no doc 06 v1.1 (§2, §5.4, §7.5, §12, §13). O que é regra de domínio:
> - **Área de trabalho é autorização, não só menu.** Quem não tem a área não acessa as
>   telas nem a API daquela área, qualquer que seja o papel. Papel segue valendo para
>   alçada, aprovação, administração e execução financeira. (Achado 12/11: analista sem a
>   área Análise de cadastro entrava na tela, porque a área só filtrava o menu.)
> - **Entrada do usuário interno é pela conta Google do Workspace**, domínios
>   `azit.com.br` e `azitmove.com.br` (mesmas caixas). Nenhum usuário nasce no login: o
>   Admin cadastra, o Google autentica. **Senha é reserva desligada por padrão**, ligada
>   por usuário só pelo Admin, com motivo auditado. Toda tentativa de acesso fica
>   registrada e visível.
> - **Alerta por e-mail** é segundo canal da notificação **dirigida a um usuário**
>   (aprovação esperando por ele; retorno de solicitação dele). Notificação por área ou
>   geral não vira e-mail. O e-mail **não carrega dado pessoal do cliente** (mesma
>   lógica da Regra 14): operação, valor, solicitante e link. Preferência por usuário,
>   ligada por padrão.
> - Ordem de construção: áreas → login Google → e-mail (doc 06 §11.6), cada bloco com
>   homolog e tag próprios.

---

## 17. Catálogo de Produtos — Produto, Variante e Versão (F1 da Gestão de Produtos)

> **Decisão 2026-08, Luís + docs do Vicente (Modelo de Gestão / Catálogo).** O produto comercial
> passa a ser gerido em três níveis: **Produto** (natureza — ex.: Compra Parcelada) → **Variante**
> (segmentação — Carro/Moto/Outro; Leves/Duas Rodas/Utilitários) → **Versão** (conjunto de
> parâmetros congelado, com numeração sequencial e vigência).
>
> Regras estruturais (Requisitos — Gestão de Produtos v0.1, §2):
> 1. **Herança com sobrescrita**: parâmetros da versão de nível produto valem para todas as
>    variantes; a versão de nível variante sobrescreve chave a chave. A leitura efetiva é o merge.
> 2. **Alteração material versiona; cadastral não.** Parâmetro que afeta preço/prazo/encargo/regra
>    gera versão nova; nome e descrição editam a atual. Contrato fica preso à versão contratada —
>    nunca recalcular o passado.
> 3. **Ciclo de vida**: Rascunho → Ativo ⇄ Suspenso → Encerrado. Só Ativo aparece para simulação e
>    venda. O catálogo NASCE em Rascunho: o simulador atual continua sendo a fonte até a F2
>    (migração do simulador para consumir o catálogo), validada com o Vicente.
> 4. **Oferta não é entidade**: ofertas padrão são parâmetros da variante.
> 5. **Governança sem workflow**: Diretoria edita direto (área Produtos + auditoria antes/depois).
> 6. Dinheiro nos parâmetros em **centavos** (inteiro); percentuais em fração decimal (0,017).
>
>
> **Decisões 2026-08-02 (Luís, respostas às perguntas da v0.1 dos requisitos):**
> - **Numeração de versão exibida como V1, V2, V3…**, sequencial por produto e por variante.
> - ~~Proteção com preço de referência semanal; mensal = semanal × 4,3452~~ **REVERTIDA em
>   2026-08-04** — ver bloco "Decisões da homologação" abaixo.
> - **Proteção dentro da Compra Parcelada acompanha a frequência do contrato.**
> - **Fatores de conversão de prazo: seguir o Catálogo (4,3452 semanal / 2,1726 quinzenal)** como
>   padrão único a partir da F2; a análise de cadastro atualiza seu parâmetro versionado na mesma
>   virada, sem recálculo retroativo.
> - **Visão do cliente (Membro): desenhar antes de desenvolver** — mockup para validação na F6.
> - **Condição fora da faixa (decisão 2026-08-03): segue com alçada.** Entrada/prazo fora dos
>   limites da variante não bloqueiam a simulação; a proposta nasce marcada "fora do parâmetro" e
>   exige aprovação de alçada superior antes da formalização. ⚠️ Ponto de atenção: comportamento
>   configurável por produto (bloquear × seguir com alçada) — o Luís pode rever.
> - **Reembolso Parcelado (decisão 2026-08-03): instrumento próprio com natureza de termo,
>   vinculado à CONTA do titular** — não ao contrato do veículo. Elegibilidade exige contrato
>   ativo; a obrigação vive na conta (mesmo padrão conta-cêntrico do acordo).
> - **Limite de 30% em periodicidade EQUIVALENTE (decisão 2026-08-16, caso real):** a regra
>   RF-RP04 comparava a parcela do RP (ex.: mensal) com 30% da parcela CRUA do contrato
>   principal (ex.: semanal) — bloqueio indevido por comparar períodos diferentes. Correção:
>   a parcela do principal converte para MENSAL equivalente pelo fator de PRAZO do catálogo
>   (semanal ×4,3452; quinzenal ×2,1726 — mesmo padrão do comprometimento na análise), aplica
>   os 30% e o limite converte para a periodicidade escolhida do RP.
> O model `Produto` existente (itens avulsos de contrato — proteção, rastreador, taxa) continua
> separado: ele é item contratável, não produto comercial do catálogo. Convergência avaliada na F3.
>
> **Decisão 2026-08-16 (Luís, homologação): toda oferta de produto ao operador vem do CATÁLOGO.**
> O modal "+ Contratar crédito" listava o model `Produto` legado (itens de contrato) como se
> fossem produtos comerciais — anti-requisito. Correções: (a) `ProdutoCatalogo` ganha o flag
> **`contratacaoAvulsa`** — produto comercial contratável avulso por cliente já ativo (hoje:
> Reembolso Parcelado; futuro: parcelamento de despesas do Vicente); o modal lista SÓ produtos
> ATIVOS com esse flag (a precificação já vinha do Catálogo via `catalogoFonte` — agora a lista
> também); (b) o mundo legado fica restrito ao carrinho de ITENS do contrato na proposta, com
> rótulos que dizem isso ("item de contrato", nunca "produto"); (c) a convergência final
> (aposentar o model legado, itens virarem produtos Complementares do Catálogo) fica para a
> fase do parcelamento de despesas, modelada com o Vicente.
>
> **Decisões da homologação 2026-08-04 (Luís + Vicente, em produção):**
> 1. **Fator da proteção corrigido — 4/2 são fatores de VALOR; 4,3452/2,1726 são de PRAZO.**
>    A planilha calcula a contribuição MENSAL primeiro e deriva: semanal = mensal ÷ 4;
>    quinzenal = mensal ÷ 2. Portanto proteção mensal = semanal × 4 (NÃO × 4,3452 — a
>    decisão de 02/08 usava fator de tempo onde cabia fator de valor e foi revertida).
> 2. **A proteção embutida na Compra Parcelada é sempre CALCULADA a partir do produto
>    Proteção Veicular** (variante por categoria do ativo — carro→Leves, moto→Duas Rodas,
>    outro→Utilitários — oferta **Essencial** como padrão comercial). Os parâmetros
>    `protecaoMensal` e `taxaDescontoProtecaoAntecipacao` DEIXAM de pertencer à versão da
>    Compra Parcelada (valor chumbado era herança da planilha, reconhecida pelo Vicente
>    como falha de construção); na CP fica apenas o boolean `protecaoObrigatoria`.
>    Versões antigas que ainda carregam as chaves servem só de fallback/leitura congelada.
>    Placeholder marcado (Regra 12): a base de cálculo usa o **valor à vista do ativo como
>    proxy da FIPE** até existir campo FIPE no cadastro. O valor da proteção da contratação
>    é **congelado na referência do contrato** (junto de variante/versões) na formalização.
> 3. **Fonte única de simulação**: simulação SEM ativo (valor manual) usa a variante padrão
>    `carro` do Catálogo — nunca mais o motor legado quando o Catálogo está ativo (o bug da
>    tela apartada consumindo fonte pré-catálogo morre aqui).
> 4. **Upsell da proteção**: Essencial embutido por padrão; etapa de upgrade (Proteção/
>    Completa) na venda — a desenhar. Fora deste pacote.
> 5. **Atendimento é um ORQUESTRADOR por fases** (vocabulário oficial): cada bloco aciona um
>    motor (simulador, templates, alçadas, cobrança) e salva seu registro; o pagamento da
>    entrada é o que ativa o contrato (confirma a Regra 2 — nada de "clicar em ativar").

---

## 18. Contas a Pagar — Financeiro Administrativo / ERP Enxuto (doc AZH-FIN-PROC-001)

> **Decisões 2026-08-03, Luís (sobre o Processo de Contas a Pagar V1.0 e o Contexto e Racional):**
> 1. **Objetos separados e vinculados** (Contexto §12.1): Entidade Legal, Conta Bancária, Fornecedor
>    (dados bancários VERSIONADOS com aprovação em 2 etapas), Natureza Financeira, Centro de Custo
>    organizacional, Solicitação de Orçamento (+ propostas), Título a Pagar, Lote (versionado, UMA
>    entidade + UMA conta), Pagamento e Conciliação. **Pago ≠ Conciliado** (RCPG019).
> 2. **Alçadas por TIPO de aprovação com mínimo e máximo parametrizáveis por célula** (decisão 1 de
>    03/08): a matriz papel×operação ganha `limiteMinimo`; cada tipo (orçamento, despesa, lote,
>    fornecedor bancário, reabertura, reembolso, renegociação…) tem faixas próprias. Seed com os
>    valores anteriores (100/1.000). ⚠️ Papel "gestor do centro de custo" EM ABERTO — placeholder:
>    faixa intermediária no papel Aprovador; centro de custo já nasce com campo responsável.
> 3. **Entidade Legal é cadastro próprio** com vínculo opcional à Estrutura Jurídica (Capital).
> 4. **Centro de custo é organizacional (CC01–CC07)** — veículo/investidor/produto NUNCA viram
>    centro de custo (anti-padrão); a tela antiga "Centros de custo" é a visão de custo POR ATIVO
>    (dimensão ativo/placa) e foi renomeada.
> 5. **Desembolso do Reembolso Parcelado**: a efetivação do RP gera automaticamente o Título a
>    Pagar de desembolso de produto, vinculado a operação/cliente/veículo/recebível (RCPG006/029).
>
>    **Decisão 2026-09-13 (Luís) — o RP paga o FORNECEDOR do cliente, nunca o cliente.** O
>    "reembolso" é, na prática, o pagamento direto do serviço/produto ao fornecedor indicado
>    pelo cliente (oficina, loja). **O fornecedor recebe À VISTA (título único pelo
>    principal); quem paga parcelado é o CLIENTE, à Azit, nas faturas dele** — as duas pontas
>    nunca se misturam em texto de tela. Consequências: (a) o **fornecedor é escolhido na
>    CONTRATAÇÃO** do RP (seletor no modal, com cadastro rápido inline — nome + CPF/CNPJ; o
>    fornecedor nasce EM_CADASTRO e os dados bancários seguem a esteira normal do CAP antes
>    do pagamento sair); (b) o título de desembolso nasce com o **beneficiário real** — fim do
>    placeholder "a definir"; (c) a ligação é de mão dupla: um título PODE ter origem num
>    reembolso, mas todo reembolso NECESSARIAMENTE tem seu título no contas a pagar, vinculado
>    ao cliente e ao contrato do RP — e o título mostra esse vínculo com rota para a ficha.
>
>    **Decisão 2026-09-13 (Luís) — o RP tem MINI CONTRATO assinado (diferente do acordo, que
>    fecha com o "de acordo" no WhatsApp).** Fluxo completo: simulação → envio para aprovação
>    (alçada) → **aprovado → termo gerado e enviado para ASSINATURA digital** (ZapSign, mesmo
>    trilho do contrato principal: titular + testemunhas padrão + Azit; contrato fica
>    `AGUARDANDO_ASSINATURA`) → **assinado por todos → cronograma nas faturas + título de
>    desembolso no contas a pagar**. Nada de cronograma ou título antes da assinatura. O texto
>    do termo é PLACEHOLDER FUNCIONAL (Regra 12) até o jurídico validar — marca as duas pontas:
>    pagamento à vista ao fornecedor; cliente paga parcelado à Azit nas faturas.
>
>    **Substituída em 2026-11-18 (§18.7):** o RP não tem mais contrato nem assinatura — vale o
>    "de acordo" do cliente, e a aprovação é o dia zero.
> 6. Aprovações usam o MOTOR EXISTENTE (tipos novos); segregação solicitante ≠ decisor cobre o
>    conflito de interesse do Diretor. Estados do título/lote conforme Processo §3.5. Campos
>    críticos congelam pós-aprovação; correção só por devolução/reabertura autorizada (RCPG021-022).
> 7. Fora do MVP (deliberado): DRE/contábil, API bancária, OCR, portal de fornecedores (RCPG033).

### 18.6 Plano de categorias, fornecedor no título e centro de custo opcional (decisões Luís, 2026-10-05)

**O que o Luís precisa ver no fim do dia:** cada título a pagar classificado igual ao relatório
gerencial que a operação já usa (plano do Manda Pro Financeiro: grupo → categoria, com código).

1. **A natureza financeira É o plano de categorias.** Não há campo paralelo: a natureza ganhou
   **grupo** (00. Lançamentos a identificar, 01. Receita Operacional Bruta, 02. Deduções da
   Receita, 03. Custos, 04. Despesas com Vendas, 05. Despesas gerais e administrativas, 06.
   Atividades de Investimento, 07. Atividades de Financiamento) e **código e nome iguais aos do
   Manda** (3.01 Preparação de Veículos, 5.14 Serviços contratados…). Os buracos de numeração
   (3.04, 5.03–5.05, 5.07–5.09, 5.18, 7.01, 7.04) são **falta de atualização, não ocultação** —
   ficam como estão até a operação criar a categoria.
2. **No título, o operador escolhe o grupo e só então vê as categorias dele** (dois selects em
   cascata). As marcações por categoria continuam valendo (exige veículo, exige cotação,
   Diretoria sempre, exige justificativa).
3. **Receita fica no plano, mas não entra em título a pagar** (`saida = false`: 1.01, 1.02,
   7.02 Rendimentos, 7.05 Captação). Serão exploradas em outro momento.
4. **Remapeamento das naturezas antigas** (mesmo id — os títulos seguem apontando): NF01→3.01,
   NF02→3.03, NF03→6.02, NF04→5.13, NF05→5.14, NF06→5.10, NF07→5.06, NF99→5.15. NF08 (jurídico)
   não existe no Manda: títulos foram para 5.14 e a natureza ficou inativa. NF09 (contrato
   recorrente) e NF10 (adiantamento) saem de uso — não são "o que foi pago" (o adiantamento já é
   o prazo de prestação de contas do título).
5. ⚠️ **Desembolso do Reembolso Parcelado (NF11) ainda não tem lugar no plano** — é dinheiro que
   sai para o fornecedor do cliente, não despesa da Azit. Fica no grupo provisório
   **99. Fora do plano** até o Luís decidir (categoria própria em 06 ou fora da DRE). Placeholder
   funcional: o título do RP continua nascendo e aparecendo no quadro.
6. **Centro de custo passa a ser opcional** no título e no orçamento convertido. É conceito que
   a operação vai usar, mas está em desuso hoje; o cadastro (CC01–CC07) fica para quando voltar.
7. **Fornecedor nasce dentro do modal do título**: nome + CPF/CNPJ + chave PIX, sem sair da tela
   ("+ Cadastrar" ao lado do seletor). CPF/CNPJ repetido é recusado e o sistema diz qual cadastro
   já existe. A chave PIX segue a esteira normal: vai para aprovação da Diretoria antes de o
   pagamento sair (RCPG008). Mesmo cadastro rápido vale na conversão de orçamento.
8. **Plano editável na Configuração do financeiro**: criar grupo e categoria, renomear, marcar
   (veículo/cotação/Diretoria/justificativa), inativar/reativar. Categoria inativa some do título
   novo; os antigos continuam apontando para ela. O código não muda — é a chave que o operador
   reconhece do Manda. Não substitui o plano contábil do BPO (RCPG030/031).
9. **Quadro "Por categoria"** na tela de Contas a pagar: o mês (pelo vencimento) por grupo →
   categoria, com em aberto × pago; cancelados ficam fora. É o espelho do relatório do Manda.

---

### 18.7 Reembolso Parcelado vale pelo "de acordo" do cliente — sem contrato nem assinatura (decisão Luís, com o jurídico, 2026-11-18)

**Decisão.** "O reembolso parcelado, não vamos continuar com a necessidade de contrato; o jurídico
falou que só precisamos do ok, assim como o acordo de pagamento — não será necessário assinar nada,
nem formar um contrato para o cliente assinar." Substitui o mini contrato de 13/09 (§18.5, item 5).

**Como fica.**

1. **Na contratação** (ficha do titular › Novo produto › Reembolso Parcelado), depois de valor,
   parcelas e fornecedor, a tela monta a mensagem com as duas pontas — o que a Azit paga à vista ao
   fornecedor e o que o cliente paga, em quantas parcelas e o total — e pede a resposta "DE ACORDO".
   O operador manda pelo WhatsApp, marca **"o cliente respondeu o de acordo"** (obrigatório: o
   servidor recusa sem isso, `sem_aceite_cliente`) e cola a resposta. Mudou valor, parcelas ou
   fornecedor, a marca cai — o aceite vale para aquela proposta. A mensagem é montada uma vez, em
   `mensagemDeAcordoReembolso` (`packages/utils`), sem "taxa", "juros" ou "financiar".
2. **O aceite fica no contrato** (`snapshotJson.aceiteWhatsapp`: quando, quem registrou, mensagem
   enviada, resposta colada) — mesmo formato do Acordo de pagamento (§7.7).
3. **Aprovação continua** na Central, com a alçada do produto. O dossiê mostra o bloco
   **"De acordo" do cliente** (resposta, quem registrou, mensagem) e a observação de quem pediu.
4. **Aprovado = dia zero.** Na hora: parcelas nas faturas do cliente (no ciclo da conta) e título
   de desembolso ao fornecedor no contas a pagar, uma vez só. O contrato vai de RASCUNHO a ATIVO;
   **não passa por `AGUARDANDO_ASSINATURA`**, logo a expiração do §21.1 não se aplica a ele.
5. **Onde o aceite aparece depois:** no "Documento do contrato" da página do contrato (o
   instrumento é o registro do aceite) e no dossiê para cobrança judicial (§30), no lugar do
   contrato assinado — com o aviso para incluir a captura da conversa nas comunicações.

**Reembolsos aprovados antes desta decisão e parados em "aguardando assinatura".** Na página do
contrato, o operador **registra o de acordo** do cliente (mesma confirmação obrigatória): o termo em
aberto na ZapSign é cancelado e o reembolso ativa, sem nova aprovação. Se o cliente assinar o termo
antigo antes disso, ativa do mesmo jeito. Os que a expiração do §21.1 já cancelou são refeitos
pela contratação nova. Conferência só de leitura: `deploy/sql/reembolsos-aguardando-assinatura.sql`.

**O que saiu.** O termo do Reembolso Parcelado (modelo e geração) e o envio automático para
assinatura na aprovação. O que não muda: fornecedor obrigatório, sem entrada, limite de 30% da
parcela principal, exigência de contrato ativo (§18.5).

## 19. Estrutura Jurídica como TAG (MVP do capital — homologação 2026-08-04)

> **Decisões 2026-08-04 (Luís + Vicente, homologação em produção):**
> 1. **Investidor sempre passa por uma estrutura jurídica** — não existe investidor
>    pessoa física direto. A pessoa investidora é um Titular (cadastro único, Regra 8)
>    com classificação INVESTIDOR, vinculado à estrutura (N↔N com aporte).
> 2. **No MVP a Estrutura Jurídica é uma TAG**: marca existência e vincula
>    **pessoas, ativos e despesas**. Relacionamento com o investidor (comunicação,
>    prestação de contas, portal) fica para depois — explicitamente não prioritário.
> 3. **Ativo pertence a exatamente UMA estrutura; estrutura tem N ativos.**
>    Campo direto `Ativo.estruturaJuridicaId` (a tag), obrigatório ao CRIAR ativo;
>    legados anteriores ficam nulos até serem vinculados em tela. A Origem de
>    Capital continua sendo a camada financeira (aporte/taxa) — apontamentos
>    antigos são sincronizados quando o vínculo muda.
> 4. **Despesa não passa obrigatoriamente pelo veículo** — pode ser lançada direto
>    na estrutura (despesa do fundo). O Contas a Pagar já suporta (título sem
>    ativo + responsável econômico); despesa de veículo pode ser do comprador OU
>    do fundo.
> 5. **Cada produto vira estrutura jurídica própria com conta bancária própria**
>    (Proteção Veicular, Reembolso Parcelado) — para o split: a receita de cada
>    produto cai na conta da sua entidade. Materializa-se pelo vínculo
>    EntidadeLegal.estruturaId (decisão 3 de 03/08), agora exposto em tela.
> 6. **Branding do universo do investidor: "Azit Capital"**; no MVP a segregação é
>    por ocultação de blocos (perfis não-master não veem capital); portal
>    exclusivo no futuro.
> 7. **Atendimento = ORQUESTRADOR por fases** (ver §17, decisões da homologação).

> **Decisão 2026-09-12 (Luís, homologação) — a Estrutura Jurídica é a base de todos os
> produtos, e a Origem de Capital é o APORTE dela num ativo (não um conceito paralelo).**
> Consequências de modelagem, confirmadas item a item:
> 1. **`ProdutoCatalogo.estruturaJuridicaId`** — todo produto do Catálogo declara sua
>    estrutura dona (Reembolso Parcelado → estrutura RP; Proteção → estrutura PV; a Compra
>    Parcelada herda a estrutura dona do veículo, que já vem da tag do ativo). É o trilho
>    natural do split futuro: produto → estrutura → entidade legal → conta bancária.
> 2. **Reembolso Parcelado deixa de criar Ativo sintético e Origem de Capital fictícia.**
>    `ContratoCredito.ativoId` passa a ser OPCIONAL: o RP é obrigação da CONTA (decisão
>    03/08) com capital da estrutura do produto. A saída do dinheiro é o título de
>    desembolso no Contas a Pagar (entidade da estrutura RP, valor = PRINCIPAL do reembolso,
>    nunca o total com encargos); a volta são os recebíveis, que passam a aceitar
>    `origemCapitalId` NULO (recebível sem lastro em aporte de ativo pertence à estrutura
>    do produto). Origem de Capital volta a ser exclusiva de ATIVO REAL (veículo).
> 3. **Cadastro de ativo unificado**: o operador escolhe a estrutura dona e informa os
>    números do aporte (valor, taxa, data) num bloco só — a Origem de Capital nasce
>    automaticamente vinculada à MESMA estrutura do ativo (`OrigemCapital.estruturaId`
>    espelha `Ativo.estruturaJuridicaId` por construção; o tipo vem pré-derivado da
>    estrutura e é editável). Fim do vínculo duplicado sincronizado à mão.
> 4. Dados existentes são TESTE (sem contrato real em produção): sintéticos são removidos
>    na migração. A visão do investidor por ativo será rediscutida depois (anotado).

> **Decisão 2026-09-20 (Luís) — o APORTE sai do cadastro de ativo. No ativo declara-se só a
> estrutura jurídica dona.** Aporte é assunto da ESTRUTURA, e valor aportado e taxa de retorno
> serão discutidos mais à frente; enquanto isso, pedi-los no cadastro do veículo é inventar
> número que ninguém usa. Revoga o item 3 da decisão de 12/09 (cadastro unificado com bloco de
> aporte).
>
> Levantamento que sustentou a decisão (varredura de 20/09):
> - `OrigemCapital.taxaRetorno` **não é lida em lugar nenhum**; `valorAportado` não entra em
>   cálculo algum (os "valor aportado" do módulo de Capital são outros: `InvestidorEstrutura`
>   e `ContratoInvestimento`, que permanecem);
> - `Recebivel.origemCapitalId` é **gravado e nunca lido**;
> - a única amarra real eram quatro travas que exigiam a Origem de Capital para gerar recebível
>   de contrato com veículo (criação do contrato, ativação, gate do dia zero da formalização e
>   montagem do plano de Acordo/renegociação).
>
> Consequências:
> 1. **Recebível de veículo nasce sem Origem de Capital**, como o Reembolso Parcelado já faz
>    desde 12/09. As quatro travas caem.
> 2. **O lastro do recebível passa a ser a estrutura jurídica do ativo** (`Ativo.estruturaJuridicaId`,
>    a tag do §19) — que segue obrigatória no cadastro. Um trilho só: ativo → estrutura →
>    entidade legal → conta bancária.
> 3. **Origem de Capital não é mais criada** para ativo novo (nem pelo cadastro, nem pela
>    importação de legado). Os registros antigos ficam, e o vínculo existente continua sendo
>    usado quando houver — nada é apagado.
> 4. O detalhe do contrato passa a mostrar a **estrutura jurídica** no lugar de "origem de
>    capital".
> 5. **Em aberto para a discussão futura do aporte:** quanto a estrutura recebeu dos
>    investidores × quanto já foi alocado em veículos (hoje ninguém concilia os dois).

---

## 20. Jornada do Atendimento — 13 passos do operador + Camada 1 do birô (2026-08-08)

> **Decisões 2026-08-04/08 (Luís + Vicente, reunião de validação do fluxo).** O processo abaixo é
> a VISÃO DO OPERADOR — não suprime as etapas de analista/diretoria, que existem fora dela.
>
> **Os 13 passos:** (1) tipo de cliente — novo × ativo; (2) produto — **cliente novo só vê
> Compra Parcelada**; RP e PV só para cliente ativo; (3) dados de lead (nome, CPF, telefone);
> (4) escolher o ativo OU preencher o valor; (5) simular, apresentar e escolher a oferta;
> (6) **Camada 1 do birô** — dispara ao "enviar a proposta" (nomenclatura oficial: proposta,
> padrão de mercado — não é promessa); (7) cadastro completo — nome editável, **CPF BLOQUEADO**
> (foi o consultado no birô), RG (item do layout do contrato), estado civil, profissão, endereço
> a partir do CEP, **segundo comprador opcional**; (8) **upsell da proteção** — tela própria: a
> oferta já vem com "Proteção Veicular Essencial" embutida e ESCRITA; upgrade para Proteção e
> Completa mostrado pelo ADICIONAL na parcela + diferenças QUALITATIVAS de cobertura;
> (9) **documentos** — tela própria: **CNH e comprovante de endereço são obrigatórios** (decisão
> Luís 2026-11-08; de 04/08 a 08/11 só a CNH era obrigatória; o relatório BRIC continua fora — não
> muda a análise); a lista de obrigatórios tem fonte única no backend (`DOCS_OBRIGATORIOS`) e as
> telas a leem da proposta; documentos complementares opcionais com descrição
> livre; **renda declarada MENSAL** preenchida pelo operador na entrevista; (10) enviar a
> proposta + **parecer opcional** do operador; (11) aguardar a decisão da análise (análise
> manual continua); (12) decisão positiva → apresentar resumo ao cliente + confirmação + **duas
> datas**: previsão de ativação/pagamento da entrada e vencimento da primeira parcela (data de
> assinatura NÃO existe — assina-se de imediato); limites de dias por PARÂMETRO do produto;
> preferência de vencimento na segunda-feira; (13) gerar o contrato → daí em diante AUTOMÁTICO:
> assinatura → cobrança da entrada (vence na data prevista de ativação) → pagamento ativa →
> **notificações ao operador** a cada marco (assinado / cobrança gerada / paga).
>
> **Política das camadas (BigDataCorp — decisão 08/08: a PLATAFORMA é uma só, muda o
> DATASET por camada; o MARKETPLACE faz parte dela — foi o motivo da escolha — acessível
> com o MESMO token, on-demand, pago por chamada e FORA da franquia de 500/mês):**
> - **Camada 2 pelo sistema**: Score Quod = `partner_quod_credit_score_person` e
>   Restritivos Quod = `partner_quod_credit_risk_details_person` (~R$ 2,41/consulta cada) —
>   botões PAGOS no dossiê, com confirmação de custo; resultado cai nos critérios
>   COC-02/03/04. Transcrição manual do portal vira PLANO B (birô fora do ar).
> - **Checks do participante = só o que coletamos**: identidade (conferida contra o nome
>   oficial da Camada 1), CNH (arquivo na proposta), renda parcial e processos.
>   "Atividade comprovada" (COM-08) e "RG alternativo" saem — não coletamos esses docs;
>   atividade é julgamento do analista via entrevista/complementares. datasets da Camada 1 = `basic_data` (identidade/situação/óbito) +
> `financial_data` (renda presumida em FAIXAS de SM + patrimônio — informação, nunca
> eliminatória) + `processes` (processos judiciais — ALERTA, nunca eliminatório).
> - Momento: DEPOIS da escolha da oferta (economiza franquia de 500/mês; parcela já existe).
> - **Eliminatórios objetivos e automáticos**: situação do CPF na Receita ≠ regular; idade fora
>   da faixa; indicação de óbito. TRANSPARENTES ao operador (ele não vê o critério; a proposta
>   nasce REPROVADA com motivo interno visível só à análise/diretoria; mensagem neutra em tela).
> - **Não reprovam**: contatos (qualidade ruim — só conferem), ocupação/renda presumida
>   (geram ALERTA), processos judiciais (ALERTA — vão para a análise manual).
> - Tudo **parametrizável** (nada de tabela fixa em código). Birô indisponível NÃO trava a
>   venda: proposta segue com alerta "camada 1 indisponível" para a análise.
> - Dados cadastrais retornados pré-preenchem o cadastro completo.
> - Credenciais: par TokenId+AccessToken no ambiente (nunca no banco); sem credenciais, o
>   provedor SIMULADO responde (placeholder Regra 12) e marca o resultado como simulado.
>
> **Decisões 2026-08-08 (Luís — integração Jornada × Análise; ADEQUAÇÃO DA POLÍTICA):**
> 1. **Autorização de consulta é VERBAL** — NÃO existe instrumento de autorização no sistema.
>    Revoga o gate RF-05 da análise e o critério COM-05 do motor (satisfeito por definição);
>    o texto/versão de autorização dos parâmetros fica sem uso.
> 2. **Toda consulta entra na trilha oficial da análise** (ConsultaExterna) — inclusive a
>    Camada 1 automática do atendimento: o "Enviar proposta" CRIA a análise de cadastro,
>    registra a consulta CAMADA1 (fornecedor, protocolo, resultado completo, validade de 30
>    dias) e avança os estados até CONSULTA_INICIAL_REALIZADA. Indisponibilidade entra como
>    FALHA (COC-11 sobe ao COCAD). Nada fica em campo paralelo; o Json da proposta é só cache.
> 3. **Motivos eliminatórios e alertas da Camada 1 são SEMPRE visíveis ao analista** no
>    dossiê (internos — nunca ao operador/cliente).
> 4. **Rendas à disposição do analista**: renda DECLARADA (entrevista do operador) e renda
>    PRESUMIDA (birô, pode vir nula) são copiadas para o participante; a renda APURADA segue
>    sendo decisão do analista (comprometimento). Documentos da proposta (CNH + complementares,
>    que podem ou não ser comprovante de renda) aparecem no dossiê para download.
>    **Decisão 2026-08-12 (Luís): a função de rendas é EXCLUSIVAMENTE insumo da análise
>    MANUAL do analista** — declarada/presumida não entram em regra automática; nenhuma
>    recalibração de COM-06/COC-08 será feita. Fecha a pendência da régua de renda.

---

## 21. Assinatura Digital — ZapSign F1 (autorizada 2026-08-12)

> **Decisão 2026-08-12 (Luís): "vamos seguir" — desenvolvimento da F1 autorizado.** O desenho
> completo está em `docs/desenho-fluxo-assinatura-zapsign-2026-08.md`; esta seção registra o
> que a F1 entrega e os placeholders (Regra 12) adotados enquanto as 5 decisões abertas do
> desenho não são fechadas:
> 1. **Escopo F1**: contrato do veículo (âncora) — o documento congelado no snapshot vai à
>    ZapSign via `markdown_text`; signatários = titular(es) e Azit, com ordem (cliente primeiro).
>    Pacote/envelope com apartados e assinatura em lote da Azit ficam para a F2.
> 2. **Chave de virada = credencial no ambiente**: sem `ZAPSIGN_API_TOKEN`, o provedor SIMULADO
>    responde (dev roda ponta a ponta) e a assinatura mock por botão CONTINUA disponível;
>    com token, o fluxo real assume (URL sandbox por padrão — produção via `ZAPSIGN_API_URL`).
> 3. **Placeholders marcados**: autenticação do signatário = assinatura na tela + CPF (grátis;
>    upgrade para selfie é configuração futura); link de assinatura COMPARTILHADO PELO OPERADOR
>    (copiar/WhatsApp — sem envio automático pago); a AZIT assina pelo próprio sign_url dela
>    (sem add-on de lote); PDF assinado baixado NA HORA do webhook (link expira em 60 min) e
>    guardado no storage de uploads existente (mesmo padrão dos documentos da proposta —
>    substituível por S3, decisão 5 do desenho).
> 4. **Webhook nunca síncrono** (Regra 4): rota responde 202 e enfileira; processamento
>    idempotente marca assinaturaTitularEm/assinaturaAzitEm no CONTRATO — o gate existente da
>    ativação (assinaturas → entrada → dia zero) fica INTACTO. Recusa devolve o contexto ao
>    operador. Notificações no sino: assinou / todos assinaram / recusou.
> 5. Objeto novo: `DocumentoAssinatura` (espelho do doc na ZapSign — token, status, signatários,
>    PDF assinado) vinculado ao contrato.
>
> **F1.1 — Decisões 2026-08-15 (Luís, homologação do contrato gerado):**
> 1. **O contrato se adapta à frequência** (semanal/quinzenal/mensal) em plural e regra de
>    vencimento — o erro do contrato assinado nº 2026080004 ("parcelas semanais... meses
>    subsequentes", que era mensal com texto rígido) é anti-requisito; o gerador nativo já
>    resolve por mapa de frequência.
> 2. **Duas testemunhas padrão** (art. 784 III CPC): configuráveis, saem IMPRESSAS na seção de
>    testemunhas do contrato e entram como SIGNATÁRIAS na ZapSign (qualificação "testemunha",
>    depois dos compradores). Seed: Luís Carlos dos Santos Trindade e Arthur Almeida Luz Félix
>    (conforme contrato assinado nº 2026080004).
> 3. **Quem assina pela Azit é uma PESSOA nomeada** (João Pedro) — não mais o signatário
>    institucional genérico; nome/CPF/WhatsApp ficam nos parâmetros de assinatura.
> 4. **Envio automático por WhatsApp da ZapSign** (`send_automatic_whatsapp`) para TODOS os
>    signatários com telefone — compradores, testemunhas e Azit. Requer créditos de WhatsApp
>    no plano ZapSign; signatário sem telefone cai no link manual (copiar/WhatsApp do
>    operador), que permanece como fallback nos cartões da tela.
> 5. **Parâmetros de assinatura têm tela própria** (Configuração → Assinatura digital): objeto
>    `ParametroAssinatura` de linha única (assinante Azit, 2 testemunhas, chave do envio
>    automático), editável por ADMIN/DIRETOR, auditado.
>
> **Decisão 2026-08-18 (Luís): mock de assinatura REMOVIDO.** Com a F1.1 validada em produção
> (contrato assinado de ponta a ponta via WhatsApp), a assinatura passa a ser exclusivamente
> digital: os botões "Titular assina"/"Azit assina" e a rota `POST contratos/:id/assinar` saem;
> a tela mostra os contratos do pacote só com o status. Placeholder F1.2 (Regra 12): a
> assinatura do contrato ÂNCORA na ZapSign carimba TODO o pacote (apartados como o seguro) —
> substituído pelo envelope da F2, quando cada instrumento assina individualmente.

---

*Documento vivo — atualizar a cada decisão validada.*
*Versão 2.0 — 2026-06-27 — expansão de escopo: originação absorvida do PopHub, distinção Acordo/Novação, telas do operador, refinamentos da reunião de 26/06 com Vicente.*

### 21.1 Validade do contrato não efetivado (decisão Luís, 2026-09-15 — Bloco B da auditoria)

Contrato em **Aguardando assinatura** ou **Aguardando pagamento inicial** ainda não é
obrigação — e não pode ficar pendurado para sempre com o veículo preso em EM_CONTRATO
(beco sem saída apontado na auditoria de 15/09).

1. **Prazo de validade**: parametrizável em Configuração > Assinatura digital
   (`validadeDias`, padrão **7 dias**). Âncora: envio do instrumento (fase de assinatura)
   ou conclusão da assinatura (fase de pagamento da entrada).
2. **Expiração automática** (job diário): vencido o prazo, o contrato é cancelado
   (ENCERRADO por CANCELAMENTO), o pacote inteiro junto (assinaram juntos), o veículo
   volta a DISPONÍVEL, o documento de assinatura é cancelado e **a proposta volta a ser
   reformalizável** (status EM_FORMALIZACAO, contrato desvinculado). Cada expiração gera
   notificação — nunca expira mudo.
3. **Cancelamento manual**: sempre disponível no detalhe do contrato (mesma rotina).
4. **Novação**: cancelar/expirar o instrumento desmonta a OPERAÇÃO (par de contratos +
   devolução do ativo da troca) — fluxo dedicado registrado pelo módulo de novação.
5. **Dinheiro depois do cancelamento**: entrada paga após o cancelamento NUNCA reativa o
   contrato — vira alerta para a carteira tratar devolução/reformalização.

## 22. Central de Integrações (decisão Luís, 2026-09-15)

Credenciais dos provedores externos (Asaas e ZapSign) são configuráveis pela tela
**Configurações > Integrações** (ADMIN/DIRETOR), sem SSH e sem redeploy — motivada pela
troca próxima da credencial do Asaas de sandbox para produção.

1. **Write-only**: a API nunca devolve um segredo salvo — só o status mascarado
   ("configurada · final ····abcd"). Toda alteração vai ao log de auditoria com o valor
   mascarado.
2. **Adoção automática no boot** (decisão Luís 16/09): as credenciais que existem no
   ambiente são cadastradas sozinhas na central quando o campo está vazio no banco — a tela
   já abre com os tokens certos ativos, sem o operador procurar chave em arquivo nem
   importar à mão. O que foi salvo pela tela nunca é sobrescrito.
3. **Precedência banco > env**: o que for salvo na tela governa; a variável de ambiente
   do servidor vira fallback (deploys existentes continuam funcionando sem mexer em nada).
   Por provedor: com a credencial do banco presente, o AMBIENTE escolhido na tela define a
   URL (sandbox/produção); sem ela, vale o conjunto do env. Segredo de webhook cai no
   fallback campo a campo.
4. **Sem redeploy**: os serviços leem um snapshot com TTL de 60s, invalidado na hora ao
   salvar — a troca de credencial vale em segundos.
5. **Testar conexão** (Asaas): leitura inócua com a credencial efetiva, validando chave ×
   ambiente antes de qualquer cobrança real.
6. Webhooks continuam exigindo segredo em produção (auditoria 15/09, P0-1) — o segredo
   passa a poder ser definido pela tela, espelhado no painel do provedor.
7. **WhatsApp (Meta)** entra na central com as mesmas regras (2026-11-15): id do número, id
   da conta do WhatsApp Business, token de acesso, segredo do aplicativo (assinatura do
   webhook) e token de verificação (cadastro do webhook). Os dois ids não são segredo e
   aparecem inteiros; os três segredos seguem o item 1. **Testar conexão** lê o próprio número
   na Meta, sem enviar mensagem. O que o canal faz com a credencial está no §23.

## 23. Canal WhatsApp — regras de envio (decisão Luís, 2026-09-19; retomado em 2026-11-15)

**Decisão de 15/11/2026 (Luís) — caminho enxuto.** A fatura passa a ser paga por Pix gerado na
hora (§32.4-A), sem cobrança criada com antecedência no Asaas; logo o Asaas deixa de avisar o
cliente, e os lembretes de pagamento (§28) viram pré-requisito para ligar o modelo novo em
produção. Por isso o WhatsApp é retomado só com o necessário: **o canal** (esta seção), **os
lembretes D-2 e D0** (§28) e **a tela Conversas** (§24). A notificação formal de cobrança da POP
fica adiada (§23.5).

Tudo o que sai pelo WhatsApp — lembrete automático ou resposta do operador — passa por **uma
regra única de envio**, descrita aqui. Nenhuma tela ou job decide sozinho se manda de verdade.

### 23.1 Chave geral e credencial

- **Chave geral** dos envios automáticos, **desligada por padrão**, em Configuração › WhatsApp.
  Desligada, nenhum lembrete é gerado. A resposta do operador na tela Conversas não depende da
  chave: é ato humano, dentro da janela de 24 h.
- **Sem credencial** (id do número + token de acesso, §22 item 7):
  - **fora de produção** (local e homologação) o envio vira **SIMULADO**: fica registrado com o
    texto e o destino, marcado "simulado — não enviado", nunca confundível com envio real;
  - **em produção nada é simulado.** O envio fica **RETIDO**, com o motivo, e sai sozinho na
    varredura seguinte depois que a credencial existir. A tela mostra o que está retido.

### 23.2 Um número só, e números autorizados fora de produção

O número real da Azit é usado em desenvolvimento, homologação e produção; não há número de
teste (decisão Luís, 19/09). Por isso, **fora de produção só sai mensagem de verdade para os
números autorizados** do ambiente — lista em Configuração › WhatsApp, gravada no banco de cada
ambiente. Os clientes de teste são cadastrados com o WhatsApp do Luís ou de funcionários.

- Qualquer outro destino é registrado como SIMULADO, com o motivo, e nada é enviado.
- Lista vazia significa que nada real sai do ambiente.
- A trava existe em **duas camadas**: a regra de envio e o cliente da Meta, que recusa enviar
  fora de produção sem a autorização explícita do destino.
- Produção ignora a lista: manda para o WhatsApp do cadastro do titular.

| Ambiente | Credencial | Destino | Resultado |
|---|---|---|---|
| produção | sim | qualquer | ENVIA |
| produção | não | qualquer | RETIDO (nunca simula) |
| fora de produção | sim | autorizado | ENVIA |
| fora de produção | sim | não autorizado | SIMULADO |
| fora de produção | não | qualquer | SIMULADO |

### 23.3 Modelos de mensagem por ambiente

Mensagem iniciada pela empresa exige **modelo aprovado** pela Meta. O botão de link de um
modelo tem o **domínio fixo** (só o final do endereço varia), e homologação e produção usam
domínios diferentes para a Fatura Azit. Logo, o **nome e o idioma do modelo de cada momento**
(D-2 e D0) são parâmetros do canal, gravados no banco de cada ambiente: produção aponta para os
modelos com o domínio de produção, homologação para os modelos com o domínio de homologação (o
padrão do sistema já segue isso: mesmo nome, com o sufixo `_hml` fora de produção). O
**texto** do modelo vive na Meta (é ela quem aprova); o sistema guarda, por envio, o texto que
montou com as variáveis, para o operador ver o que o cliente recebeu.

Os parâmetros do canal são **versionados**: cada alteração grava uma versão nova, com quem
alterou e quando; a tela mostra a versão em vigor.

### 23.4 Webhook da Meta

- Público, em `/api/v1/webhooks/whatsapp`. O cadastro é confirmado por GET com o **token de
  verificação**; cada POST é conferido pela assinatura `X-Hub-Signature-256` (HMAC do corpo com
  o segredo do aplicativo). **Produção recusa webhook sem segredo configurado.**
- Regra 4: responde na hora e enfileira. A fila processa a situação de entrega (entregue, lida,
  falhou) dos envios e as mensagens recebidas dos clientes (§24).
- O aplicativo da Meta aponta para **uma** URL. Durante a homologação, aponta para o homolog;
  na entrada em produção, passa para a produção. Depois disso o homolog não recebe mais
  entrega nem leitura, e a ferramenta de teste simula esses carimbos.

### 23.5 Notificação formal da POP — adiada

As notificações formais do POP-COB-001 (caso de cobrança, seis etapas, PDF anexado, prova com
SHA-256, janela de dias úteis das 9h às 17h, retomada e rescisão) foram desenhadas em 19/09 e
construídas na branch `feat/notificacoes-cobranca`, que **não foi incorporada**. Continuam
valendo como desenho e voltam depois dos lembretes, sobre este mesmo canal. Até lá, a partir do
D+1 a cobrança é humana (régua, §7) e o bloqueio segue a Regra 6.

## 24. Conversas do WhatsApp (decisão Luís, 2026-09-19 — opção C; construída em 2026-11-15)

Com o número só na API (§11.3), o cliente que responde a um lembrete é atendido pelo sistema,
na tela **Carteira › Conversas do WhatsApp** (área Carteira e cobrança). A conversa é do
**número** de WhatsApp, ligada ao titular quando o número bate com o cadastro. Não é um produto
de atendimento geral: serve à cobrança.

1. **Entrada**: toda mensagem recebida (texto, áudio, imagem, documento, localização, botão)
   chega pelo webhook (§23.4) e é gravada com o conteúdo original, o horário da Meta e o id da
   mensagem. A mídia é baixada da Meta na hora, porque o link dela expira, e fica guardada no
   sistema.
2. **Identificação — número canônico**: o número é guardado sempre na forma `55 + DDD +
   celular com o nono dígito`. A Meta às vezes informa números brasileiros sem o nono dígito;
   o sistema acrescenta. Para achar o titular, o número é comparado ao WhatsApp do cadastro em
   todas as formas (com e sem DDI, com e sem nono dígito). Sem correspondência, a conversa
   aparece como "número não identificado".
3. **Resposta**: quem tem a área Carteira e cobrança responde pela tela. Pela regra da Meta,
   **texto livre só pode sair até 24 h depois da última mensagem do cliente**. Fora dessa
   janela a tela não deixa escrever e explica o motivo. O envio passa pela regra única do §23
   (fora de produção, só número autorizado; o resto fica SIMULADO).
4. **Uma conversa só**: a tela junta as mensagens trocadas e os lembretes enviados àquele
   número (§28), sem duplicar registro: o lembrete continua sendo `LembretePagamento`.
5. **Leitura**: abrir a conversa marca as mensagens como lidas no sistema e avisa a Meta
   (confirmação azul para o cliente). A primeira mensagem não lida de um número gera alerta no
   sino (área Carteira e cobrança), que leva à conversa.
6. **Fora do escopo desta fase**: enviar anexos pela tela, respostas prontas, atribuir a
   conversa a um operador, indicador de mensagem nova no card da régua e a entrada das
   mensagens no dossiê do contrato como prova (POP §17) — os dois últimos voltam junto com a
   notificação formal (§23.5).

> **Revisão 2026-11-25 (Luís) — ver §34.** A tela passa a ser o atendimento do número oficial: painel ao lado
> (lead, simulação de compra, posição, acordo, novação e quitação), envio de imagem, documento e áudio, lista
> ordenada pela última atividade (o lembrete conta) e etiquetas automáticas.

## 25. Controle de frota (decisão Luís, 2026-09-20)

> Numeração: §23 e §24 nascem na branch das notificações de cobrança; esta seção é a §25
> para não colidir quando as duas entrarem.

Hoje o Luís controla na mão duas coisas que o sistema não tem: **onde cada veículo está** e
**as multas e pendências de cada placa**, que por contrato são do cliente. O Ativo já é
centro de custo (§4.4-A) e o contrato já resolve a regra:

- **6.4** — a Azit monitora multas e encargos, informa o cliente e inclui os valores nas
  cobranças periódicas;
- **6.10** — a Azit faz a gestão de IPVA, DPVAT e licenciamento, e integra nas cobranças;
- **6.7** — o comprador é registrado como condutor principal no DETRAN;
- **3.5** — reembolsos de despesas podem ser cobrados junto com as parcelas.

### 25.1 A frota é uma LISTA (revisto com o Luís em 20/09)

> **Primeira versão descartada:** eu havia criado uma "situação operacional" com sete valores
> (oficina, pátio, vistoria…) e um quadro em colunas. O Luís mostrou que o controle real é
> mais simples — e que **arrastar veículo não faz sentido, porque o status muda sozinho** com
> o contrato. O que ele controla é: **modelo, placa, status, cliente e uma observação livre**,
> usada principalmente nos veículos disponíveis ("na oficina", "aguardando documento").

Decisões:
- a frota **não é tela nova**: é a lista de **Estoque de ativos**, que ganha as colunas
  **Cliente** (titular do contrato ativo, quando houver) e **Observação** (texto livre,
  editável na própria linha e auditado);
- o **status continua automático** (Disponível, Em contrato, Transferido, Recuperado,
  Sinistrado) — ninguém muda na mão; a única exceção é a **preparação** (§25.8, 24/11), que
  entra e sai por ação explícita e auditada;
- nada de enum de situação: obrigar a operação a classificar o que hoje ela escreve livremente
  seria trabalho novo sem ganho.

### 25.2 Ocorrências do veículo

Registro único para o que chega pela placa: **multa, IPVA, licenciamento, DPVAT, pedágio,
avaria e outros**. Campos: ativo, tipo, órgão, número do auto (chave natural), data do fato,
vencimento, valor, valor com desconto, prazo de indicação ou recurso, anexo, observação.

**Responsabilidade sai da data do fato** (cláusulas 6.4 e 6.7): fato ocorrido enquanto o
cliente tinha a posse — entre a ativação do contrato e a retomada ou o encerramento — é do
**cliente**; fora dessa janela é da **Azit**. O sistema calcula e sugere; o operador pode
sobrepor com justificativa registrada.

### 25.3 Desfecho — nem toda ocorrência vira cobrança

> **Decisão Luís 2026-09-20:** o repasse é negociado caso a caso. O cliente pode pagar direto
> ao órgão. A fatura é um dos caminhos, não o único.

| Desfecho | Efeito no sistema |
|---|---|
| **Cliente paga direto** | Pendência de comprovante, com prazo e alerta. Nada vai para a fatura. |
| **Azit paga e repassa** | Item avulso na próxima fatura da conta (cl. 3.5) ou, se o valor pesar, um Reembolso Parcelado (§18.5). |
| **Azit assume** | Vira `LancamentoCustoAtivo` — custo do veículo, sem cobrar o cliente. |
| **Em recurso** | Fica parada com prazo controlado até a decisão. |
| **Cancelada** | Encerrada com motivo. |

Repasse não pago segue o caminho normal: entra na fatura e, vencida, cai na régua de cobrança
— nenhum mecanismo novo de cobrança.

**Item avulso na fatura** é peça nova: até aqui a fatura só agrega parcelas de contrato. O
item avulso nasce com natureza SERVICO, vinculado à conta e à ocorrência que o originou.

### 25.4 Origem dos dados — Infleet

As infrações chegam hoje pelo **Infleet** (gestão de frotas), que varre os Detrans a cada 7
dias. A API deles existe (GraphQL em `api.infleet.com.br/v1/graphql`, operação
`listTrafficInfractionsKanban`), mas **o fornecedor recusou dar credencial de integração**
(pedido do Luís, antes de 20/09). Então:

1. **Entrada manual** e **importação da planilha** do botão Exportar — sempre disponíveis.
2. **Robô com navegador no servidor** (decisão Luís 20/09): o operador abre a tela, digita
   usuário e senha do Infleet, e o backend faz o login num navegador headless, lê o quadro de
   infrações e grava as ocorrências novas.

**Regras da credencial do robô (invioláveis):**
- a senha **nunca** é gravada — nem em banco, nem em log, nem em auditoria, nem em fila;
- por isso a importação **não passa por BullMQ** (o payload ficaria no Redis): roda na própria
  requisição, com a credencial só em memória;
- sem credencial guardada não existe execução diária automática: o disparo é **manual, por
  um clique**. É suficiente, porque a fonte atualiza a cada 7 dias.

**Idempotência:** a chave é o **número do auto**. Importar duas vezes atualiza a ocorrência
existente; nunca duplica. O que o operador já decidiu (desfecho, responsável) não é
sobrescrito pela importação.

### 25.5 A tela de ocorrências é um KANBAN (decisão Luís 20/09)

Ao contrário da frota, o desfecho de cada multa é **tratativa manual** — por isso as
ocorrências ficam num quadro por etapa (registrada, em recurso, aguardando comprovante,
resolvidas), onde o operador vê o que está parado esperando decisão.

### 25.6 Fases

- **Fase 1** (esta): situação operacional + ocorrências + desfecho/repasse + entrada manual,
  importação de planilha e robô do Infleet.
- **Fase 2**: vencimentos recorrentes (IPVA/licenciamento) gerados por calendário, controle de
  indicação de condutor e cobrança automática do comprovante prometido.

### 25.7 Frota e ficha do veículo (decisão Luís, 2026-11-19)

Protótipo de 18/11 aprovado em 19/11. O Luís deu o nome **"Retornos gerados"** ao bloco que no
protótipo se chamava "Quanto já voltou"; o **crédito avulso fica para depois** (será desenhado com
ele e por enquanto continua onde está, na tela de custo por ativo). Só a frota muda agora.

**Lista da frota** (tela Frota e estoque):
- **Indicadores que filtram** no topo, no lugar dos botões de status: Todos, Em contrato,
  Disponível, Com pendência e, só quando houver veículo nele, Reservado, Sinistrado, Transferido e
  Recuperado (status sem nenhum veículo não vira cartão).
- Cabeçalho com os totais da frota: quantos veículos, quanto foi investido e quanto já voltou em
  **retornos gerados** (com o percentual do investido).
- Por veículo: **com quem está** (cliente com link para a ficha do titular, contrato e a situação
  do contrato), **pendências abertas** (quantidade, valor e o prazo mais próximo), **retornos
  gerados** (valor e percentual) e a **observação**, que continua editável na própria linha.
- Clicar na linha abre a ficha do veículo. "Carregar mais", sem o corte silencioso em 100 veículos.
- A busca também acha pelo nome do cliente e pelo número do contrato.

**Ficha do veículo** (tela nova, `/ativos/:id`):
- Topo em três colunas: **com quem está** (cliente, contrato, desde quando, situação e o aviso de
  bloqueio disponível pela régua), **pendências abertas** e **retornos gerados** (valor recebido,
  percentual do investido, investido e o que falta receber nos contratos). Logo abaixo, a
  observação, com quem alterou por último e quando.
- Abas: **Multas e pendências** (a decisão da multa abre na própria linha, com os mesmos desfechos
  do quadro), **Custos** (aquisição, lançamentos e de onde veio cada um), **Contratos** (todos os
  que o veículo já teve) e **Cadastro e documentos** (dados, edição e anexos).
- Ações: nova ocorrência (já com a placa) e lançar custo.

**Regras de cálculo** (calculadas, nunca gravadas — Regra 7):
- **Retornos gerados** = entrada paga + parcelas pagas dos contratos do veículo (a mesma conta do
  custo por ativo, §4.4-A). **Investido** = valor de aquisição + custos lançados. O percentual é
  inteiro e pode passar de 100% quando o carro já se pagou; sem valor de aquisição não há
  percentual. Uma função só em `packages/utils` (`percentualRetornado`, Regra 16).
- **Situação do contrato** = a mesma regra da carteira (`situacaoDaConta`): bloqueado, em atraso,
  em acordo ou em dia. O atraso segue a régua (§7.6, correção de 18/11): conta a parcela vencida
  mais antiga do contrato do carro **e** dos contratos sem veículo da mesma conta. "Bloqueio
  disponível" usa o mesmo limiar da régua (`DIAS_BLOQUEIO_DISPONIVEL`, Regra 6).
- **Prazo da pendência** = o mais próximo entre vencimento, prazo de indicação de condutor (só
  enquanto a ocorrência está nova) e prazo do comprovante (só enquanto se espera o comprovante).

**Correções que entram junto** (defeitos da tela antiga):
1. O status do veículo **saiu do formulário** e da API de edição: era possível trocá-lo à mão, e a
   regra (§25.1) diz que é automático.
2. A observação passou a ser **auditada** (`ativo_observacao_alterada`, com antes e depois).
3. O alerta de prazo da multa abre **a própria multa**, não o quadro inteiro.
4. Valor digitado como "1.234,56" na multa era lido errado; agora segue o formato brasileiro.
5. Multa encerrada ganhou **Reabrir** (menos a que já virou item de fatura, que se trata pela
   fatura). Reabrir uma multa que a Azit tinha assumido **desfaz o custo** lançado no veículo, para
   ela não contar duas vezes se depois for cobrada do cliente.
6. A entrada parcelada (60% à vista) estava escrita em cinco serviços; virou uma função só
   (`entradaAVista`, Regra 16), sem mudança de resultado.

### 25.8 Preparação do veículo — status Em preparação e checklist (decisão Luís, 2026-11-24)

**Problema.** O carro retomado na rescisão (§29.3) ficava **Recuperado** para sempre: nenhum
evento o levava de volta a Disponível, e simulação e proposta só aceitam carro Disponível. Ao
discutir a saída, o Luís lembrou que o carro **novo** também passa por um checklist antes de ir
para venda (troca de óleo e filtro, instalação de rastreador, VIP etc.), hoje controlado na
observação livre.

**Decisões:**
1. **Novo status `EM_PREPARACAO`** ("Em preparação"): o carro está sendo preparado para venda.
   É a **única exceção** ao "ninguém muda o status na mão" do §25.1, e entra e sai só por ação
   explícita, com quem e quando auditados — nunca por um seletor de status.
2. **Como entra:**
   - **carro novo** cadastrado na tela de estoque (tipo veículo) **nasce Em preparação**, com o
     checklist (ativo do tipo "outro", do crédito avulso, e o legado migrado não mudam);
   - **carro Recuperado** → ação **Liberar para venda** na ficha do veículo;
   - **carro Disponível** → ação **Enviar para preparação** (oficina, documento, manutenção).
   Em todos os casos o operador pode escrever o que falta (texto livre, opcional).
3. **Checklist.** Ao abrir a preparação, o carro recebe uma cópia dos itens do **modelo de
   checklist** (Configuração › Checklist de preparação — lista editável, nada chumbado; padrão
   provisório: troca de óleo e filtro, instalação do rastreador, VIP). Cada item é marcado como
   **feito** ou **não se aplica**, com quem e quando; dá para incluir um item só para aquele carro.
   Mudar o modelo não altera preparações já abertas.
4. **Como sai — Marcar como pronto:** só quando todos os itens estão feitos ou "não se aplica". O
   carro vira **Disponível** (ou continua **Reservado**, ver item 6) e a preparação fica no
   histórico da ficha.
5. **Em preparação já trabalha** (pedido Luís): o carro aparece na simulação, pode virar proposta
   e pode ser atribuído a um aprovado da lista de espera — sempre com o **alerta "Veículo em
   preparação"** e o que falta, na simulação, na proposta, na lista de espera e no bloco Veículo da
   análise, para o analista saber que o carro ainda não está pronto.
6. **Formalização só depois de pronto** (decisão Luís 24/11): enquanto houver preparação aberta,
   **o contrato não é gerado** — a ação aparece desabilitada com o motivo. A troca de veículo da
   novação continua exigindo carro Disponível. Carro Reservado com preparação aberta segue
   Reservado (preso à proposta) e a preparação continua visível; se a reserva cai, ele volta para
   **Em preparação**, não para Disponível.
7. Papéis: Admin e Operador (os mesmos da edição do estoque). Auditoria:
   `ativo_preparacao_aberta`, `ativo_preparacao_item`, `ativo_preparacao_concluida`.

**Acerto do contrato anterior não passa para o novo** (conferido no código em 24/11, pergunta do
Luís): saldo da rescisão e boleto do saldo ficam no registro da rescisão (contrato e conta
antigos); parcelas e faturas são do contrato antigo, encerrado; régua, bloqueio e recuperação são
marcas do **contrato**, não do carro, e a régua só lê contratos ativos; custos da recuperação são
lançamentos ligados ao contrato rescindido e só entram no acerto dele; multas seguem a data do
fato (§25.2) — até a data-base da rescisão é do cliente antigo, entre a retomada e a posse do novo
cliente é da Azit, depois é do novo cliente. O gasto total na ficha do veículo soma todos os
contratos, porque é a visão do carro, não um acerto.

## 26. Migração do legado — contratos ativos no Asaas antes do sistema (decisão Luís, 2026-09-21)

**Contexto.** A conta real do Asaas (ligada em 19/09) tem cerca de **107 clientes** com contrato
em andamento, cobrados por **assinatura** (recorrência semanal do próprio Asaas, que emite as
cobranças aos poucos). O contrato é um **PDF no PopHub**, consultado à mão, contrato a contrato —
e parte deles é anterior ao PopHub. Seguro, taxa e acordos **só existem na descrição da cobrança**.
Esses contratos foram precificados fora da estrutura atual.

### 26.1 Princípios

1. **Entra pela originação, sem cadeia paralela** (já fixado neste doc): Titular → Conta → Ativo →
   ContratoCredito, nascendo **ATIVO com o cronograma completo** (Regra 2: legado já nasce ativo)
   e com a marca de origem `legado`.
2. **Sem reprecificação.** O cronograma reproduz a parcela real que o cliente já paga; a
   originação usa `valor_parcela × numero_parcelas` como vieram. Contrato legado não tem versão
   de parâmetros (CR = 0, taxa única de quitação — regra já existente).
3. **Histórico completo, preservado como foi cobrado** (opção A, decisão 21/09): todas as
   parcelas desde a primeira, as pagas com data e valor vindos das cobranças do Asaas. O objetivo
   é traçar o histórico inteiro **sem quebrar o sistema** — régua, D+3, acordo e novação passam a
   enxergar o cliente por inteiro.
4. **Validado caso a caso ANTES de gravar.** Nenhum contrato legado é criado sem um operador ter
   conciliado e marcado o caso como validado.
5. **Só clientes ATIVOS.** Quem não está ativo no Asaas não é migrado.
6. **Titular aponta para o cliente que já existe no Asaas** (busca por CPF/CNPJ) — nunca duplica.
   A mesma busca por CPF passa a valer para a originação normal.
7. **Todos os veículos sob a estrutura jurídica da Azit** — não há veículo de investidor no legado.

### 26.2 Composição da parcela legada

Parcela padrão semanal: **R$ 997 (HB20)** e **R$ 697 (Mobi/Kwid)**. Dentro dela:

| item | valor | natureza | credor |
|---|---|---|---|
| Parcelamento do veículo | 942 / 642 | parcelado | Azit |
| Seguro | 50 | recorrente | Azit |
| Repasse da taxa de mensagens do Asaas | 5 | recorrente | Azit |

**Credor é a Azit nos três** (correção do Luís, 21/09): hoje o cliente paga tudo à Azit, e é a
Azit quem paga a seguradora e o Asaas — o split ainda não foi implementado. Quando existir, o
seguro passa a apontar para a estrutura da Proteção; no legado, fica como é cobrado hoje.

O que varia é o **prazo**, conforme a entrada — por vezes diluída nas parcelas —, e isso o
cronograma absorve como número de parcelas.

**Vale o valor do CONTRATO (decisão Luís, 23/09).** 997/697 são só os valores mais comuns;
vários contratos têm parcela própria, e o seguro (50) e a taxa (5) se mantêm. A conciliação usa
sempre a parcela dos termos — nada fica preso ao padrão. Dois casos reais que a leitura das
cobranças cobre: (a) **despesa repassada junto da parcela** ("Parcela semanal: R$ 942,00 /
Proteção: R$ 50,00 / Taxa: R$ 5,00 / Manutenção Periódica R$ 225,75") — a cobrança é a parcela
da semana, com a manutenção como componente extra (produto de reembolso), não divergência;
(b) **entrada paga em várias transações** (reserva da placa 500 + 1.500 + complemento 500) — a
conciliação soma as partes lidas como entrada e compara a soma com o contrato.

### 26.3 Acordos antigos

Importados **como foram cobrados de fato** — as cobranças que existiram, com seus valores e datas —
e **anotados no contrato**. Não se cria Acordo formal retroativo: o mecanismo de Acordo (§4.14 /
§7.7) vale só para o que for feito daqui em diante.

### 26.4 A bancada de conciliação (tela "Migração do legado")

Um **caso por cliente ativo**, com estados reais: `Coletado → Em revisão → Validado → Migrado`,
e `Descartado` para quem não é ativo de fato.

- **Lado Asaas (automático):** cliente por CPF, assinatura e sua configuração, todas as cobranças
  (data, valor, status, descrição). As descrições recebem **leitura assistida** — proposta de
  seguro / taxa / acordo / entrada diluída, com marca de dúvida quando a descrição não segue o
  padrão ("quase sempre" é o caso da dúvida). O operador confirma; a IA propõe, não decide.
- **Lado PopHub (manual):** o operador informa os termos do contrato (assinatura, entrada,
  parcelas, veículo/placa) e **anexa o PDF**, que vira documento do contrato.
- **Conciliação:** cronograma reconstruído × cobranças reais, parcelas pagas reconhecidas,
  diferenças apontadas. O operador ajusta e marca *Validado*.
- **Triagem (estratégia do Luís):** primeiro os clientes ativos **sem cobrança vencida** — são os
  fáceis de conciliar e de achar no PopHub; os complicados ficam por último, porque demandam mais
  atenção. A fila da tela é ordenada assim.

### 26.5 O corte, por cliente

A migração é **gradual, um cliente por vez** — a assinatura no Asaas é individual, então cada
caso validado pode ser cortado sozinho. Ao migrar um caso, atomicamente:

1. **parar a assinatura** no Asaas (senão ela continua emitindo em paralelo ao sistema);
2. **cobranças já emitidas e A VENCER são APAGADAS no Asaas** (`DELETE /payments/{id}`, uma a
   uma) e as faturas nascem ABERTAS: o sistema emite as suas, e a fatura aceita item novo
   (reembolso, acordo) como qualquer outra. A que já estaria no D-5 (vence em até 5 dias) é
   emitida NA HORA. Cobrança **vencida** fica amarrada à fatura (`asaasChargeId`): o Asaas não
   emite com vencimento no passado, e é ela que um acordo cobre. **Decisão Luís 01/10**, que
   revoga o "amarrar as pendentes" de 21/09: com a assinatura emitindo 4 semanas à frente, o
   cliente migrado ficaria um mês sem poder receber item novo na fatura. Se um DELETE falhar,
   aquela fatura volta a ficar amarrada à cobrança antiga (FECHADA) e a carteira é avisada.
   **Cobrança já PAGA no Asaas (caso real 20/10, Carmo/Jonathan/Felipe — paga entre a coleta e
   a migração):** antes de apagar, a migração lê a cobrança ao vivo; se o Asaas já registra o
   recebimento (RECEIVED/CONFIRMED/RECEIVED_IN_CASH/DUNNING_RECEIVED), NÃO apaga — a fatura
   nasce FECHADA amarrada a ela e a **mesma conciliação do webhook** é enfileirada na hora (data e
   valor reais); o mesmo vale para a vencida amarrada. O resumo da migração conta
   "conciliadas na migração". Nunca se baixa fatura sem o Asaas confirmar (Regra 1).
   **Vencida, de hoje ou de amanhã nunca é apagada nem substituída, e nenhuma é apagada antes
   de a substituta existir** (decisão Luís 21/10, caso Jucileno — §26.15 item 6);
3. o sistema **assume a emissão do ciclo seguinte**.

A **data de corte** o Luís define depois, caso a caso; não se crava agora. Como as cobranças são
semanais e os primeiros casos não têm parcela vencida, o corte tende a ser simples.

**Webhook:** cobrança legada não tem `externalReference`; o webhook ganha **fallback por
`payment.id → fatura.asaasChargeId`** para que o pagamento de cobrança antiga concilie.

**Verificado no sandbox (21/09):** a assinatura emite as cobranças **4 semanas à frente**.
`DELETE /subscriptions/{id}` **apaga todas as pendentes já emitidas** (`deleted=true`) — jamais
usar no corte. `PUT /subscriptions/{id} { status: "INACTIVE" }` para a assinatura e **preserva**
as cobranças emitidas; é o que o corte usa. (`endDate` não parou a emissão no teste.)

### 26.6 Fases

- **F1:** leitura do Asaas (clientes, assinaturas, cobranças) + fila de casos com a triagem +
  tela (lista e o caso com o lado Asaas). Nada é gravado como contrato.
- **F2:** lado PopHub no caso (termos + PDF), conciliação, validação e leitura assistida das
  descrições.
- **F3:** migração do caso validado (originação + amarração das pendentes + parar assinatura),
  busca de cliente por CPF na originação e fallback do webhook.
- **F4:** acompanhamento pós-corte — o que a assinatura ainda gerou, divergências de pagamento.

**LGPD:** o homolog nunca recebe dados reais. F1 e F2 são testadas no homolog contra o sandbox
(dados fictícios); a rodada real só acontece na produção.

### 26.7 Onde se valida e o que a F2 guarda (decisão Luís, 2026-09-21, à noite)

**A bancada se valida na PRODUÇÃO, lendo a conta real.** O sandbox tem dados distorcidos
demais e abrir cada caso lá não compensa. Condição: **tudo o que a bancada grava fica
separado e descartável** — sem tocar no sistema. Por isso a bancada vive em tabelas próprias
(`casos_migracao_legado`, `cobrancas_legadas`, `coletas_legado`) **sem chave estrangeira** para
titular, conta, contrato, fatura ou parcela, e os PDFs em `uploads/legado`. Apagar isso
(`deploy/limpar-legado.sh`) não desfaz nada do sistema; o script recusa se houver caso
MIGRADO. A F3 (que cria contrato) **não será usada por enquanto**.

**Triagem:** cliente com assinatura ativa, nada vencido e **nenhuma parcela paga** fica em
"em dia" — é ainda melhor: são os clientes mais recentes, que **já usam a precificação nova**
(a diferença aparece no valor da parcela). A tela os marca como *recente*.

**F2 — o que o caso passa a guardar:**

- **Termos do contrato (lado PopHub, digitados; PDF anexado):** nº do contrato de origem,
  data de assinatura, veículo (marca, modelo, ano, placa), valor do veículo, entrada (valor e
  se foi à vista ou diluída em N parcelas), parcela (valor, semanal, nº de parcelas, 1ª
  parcela), seguro e taxa confirmados (a decomposição de §26.2 vem preenchida como proposta),
  observações.
- **Leitura das descrições, cobrança a cobrança:** cada cobrança recebe um **tipo**
  (parcela · entrada · acordo · avulsa · outra) e a decomposição (parcelamento / seguro /
  taxa). A proposta vem de **regras** sobre a descrição (palavras "seguro", "taxa", "entrada",
  "acordo", valores em R$) com marca de **dúvida** quando não bate no padrão; com a chave da
  IA presente, a IA refina a proposta. O operador confirma ou corrige — a decisão final é
  sempre dele, e fica registrada como tal.
- **Conciliação:** o cronograma esperado (dos termos) contra as cobranças reais, por data
  (±3 dias) e valor: parcela esperada × cobrada × paga, diferenças de valor, cobranças que não
  casam com parcela (entrada, acordo, avulsa). Resumo: pagas de N, em aberto, vencidas,
  divergências. Casos reais que a conciliação reconhece sozinha (validação 23/09): parcela
  **reemitida** por atraso (juros no valor, com ou sem aviso na descrição) fecha a semana
  vazia anterior; parcela **paga em partes** (duas transações da mesma semana que somam a
  parcela — o "Acordo semana do dia X" era isso) fecha a linha sem divergência; despesa
  junto da parcela (cota do IPVA, manutenção parcelada) lida da descrição, inclusive quando
  o valor escrito é o total do parcelamento ou não há valor.
- **Vínculo manual:** o que regra nenhuma adivinha (acordo com desconto, cobrança de outra
  data que quita uma parcela) o operador aponta na tela — cobrança fora do cronograma
  "→ Parcela N". A linha passa a ser composta por ela, sem divergência mesmo com soma
  diferente (a observação avisa), e a decisão fica registrada com autor e data
  (`vinculosManuais`, auditoria). Desfazer é livre enquanto o caso está editável.
- **Validar** (EM_REVISAO → VALIDADO) exige: termos completos, PDF anexado, nenhuma cobrança
  em dúvida e cada divergência **reconhecida** com nota. VALIDADO pode voltar a EM_REVISAO.

### 26.8 O que o caso validado vira no sistema (F3 — desenho, pergunta do Luís 23/09)

A dúvida: uma cobrança do Asaas que paga **duas coisas** (parcela + reembolso, parcela +
intermediária) recebe UM tipo na bancada — o que acontece com a outra parte na migração?

**Nada se perde: o tipo é a natureza principal da cobrança; a DECOMPOSIÇÃO é o que a F3
materializa.** O modelo do sistema já é exatamente esse (§4.12): uma **Fatura** = uma cobrança no
Asaas, e dentro dela **ItemFatura** de origens diferentes. A cobrança legada de 18/11/2025
(942 + 50 + 5 + manutenção 225,75) vira UMA fatura com quatro itens:

| parte lida da descrição | vira no sistema |
|---|---|
| parcelamento (942) | `ItemFatura` **PRINCIPAL** ligado à `Parcela` N do contrato |
| seguro (50) e taxa (5) | `ItemFatura` dos itens recorrentes do contrato (seguro, repasse da taxa) |
| intermediária embutida (500) | `ItemFatura` **INTERMEDIARIA** (parcela-balão da entrada, §4-A.3) |
| despesa junto da parcela — única (manutenção periódica 225,75) OU parcelada ("Manutenção Corretiva 331,36 — 01/04 … 04/04") | contrato de **Reembolso Parcelado** (§18.5) com 1 ou N parcelas, **sem a taxa do produto e sem reprecificar**: os valores são exatamente os cobrados (decisão Luís 23/09 — "o que é passado, respeitamos como foi feito; senão diverge"). Cada parcela é um item nas faturas correspondentes |

A fatura nasce **PAGA** (com data e valor do Asaas, encargo separado quando houve), e a parcela
do contrato nasce PAGA — o histórico fica inteiro, "como foi cobrado" (§26.3), e nenhuma regra
do sistema (régua, D+3, acordo, novação) precisa de caso especial para o legado.

**Entrada em várias transações** (§26.2): a entrada vira o lançamento de entrada do contrato
(§4-A.3) com o valor do contrato, pago; as transações que a compuseram ficam registradas no
caso como prova, não viram itens separados.

**Consequência para a bancada:** ao confirmar a leitura de uma cobrança composta, o operador
escolhe o tipo **principal** (parcela) e confere a decomposição — é ela que conta. Uma
cobrança marcada como "reembolso" mas cuja descrição é "parcela + manutenção" está lida
errado: a parcela daquela semana ficaria "não cobrada".

### 26.9 Decisões para a F3 (Luís, 2026-09-30)

Fecham as pendências de domínio levantadas antes de construir a migração do caso validado.

1. **Sem estrutura jurídica própria para o legado.** A estrutura é a dona do capital do
   veículo (§19) e todos os carros legados foram comprados pela Azit com o mesmo capital dos
   novos. O contrato legado nasce sob a estrutura Azit, como qualquer outro. Legado é origem de
   contrato, não origem de capital.
2. **O legado é identificado por VERSÃO no Catálogo, não por produto novo.** Produto é o que
   se vende; versão é como foi precificado (§17: contrato preso à versão contratada). Nascem
   três versões "Legado": Compra Parcelada (valores vêm do contrato, sem motor de preço, sem CI
   nem CR; taxa de desconto de antecipação é a do próprio contrato — comportamento já previsto
   em §7.4 para contrato sem versão de parâmetros), Proteção Veicular (valor fixo lido do caso —
   R$ 50/semana no padrão) e Taxa de serviço (R$ 5 por parcela, repasse das mensagens do Asaas).
   Tudo que agrupa por produto (carteira, alçadas, consolidação da novação) continua enxergando
   um produto só; o filtro por versão isola o legado.
3. **Sem assinatura digital.** O PDF assinado no papel é o instrumento. O contrato entra direto
   em ATIVO, com o PDF anexado como documento e a marca "assinado fora do sistema".
4. ~~**Vencimentos: escolha POR CASO, na validação — não há regra.**~~ **SUPERADO em
   2026-10-20 pelo §26.15 item 5**: não há mais escolha. A operação mudou o dia da semana de
   alguns clientes no passado (ex.: segunda → quinta) sem padrão; pelo cronograma do contrato
   essas parcelas pareceriam atrasadas e não estão. O comportamento que valia como
   "das cobranças do Asaas" (parcela na data real da cobrança; futuras no dia da semana da
   última cobrança real, e é nesse dia que o sistema emite após o corte, §26.5) passou a ser a
   ÚNICA regra, para parcela, fatura e recebível. O modo "do contrato" (parcela na data do
   papel, fatura na data real) deixou de existir: criava um atraso fictício na ficha, na régua
   e no D+3 (casos Carmo 2026030001 e Gerci 2026090017). A coluna `modoVencimentos` do caso
   ficou inerte até a migration que a remove. O que não cabe na regra, o operador ajusta linha
   a linha (vínculo manual).
5. **Reajuste por IPCA ignorado no legado.** O contrato entra com as parcelas originais e sem
   evento de reajuste pendente, mesmo com mais de 12 meses. Decisão de negócio; revisável.
6. **Vínculo manual e divergência reconhecida na migração.**
   - *Vínculo manual* (cobrança apontada a uma linha): a parcela nasce PAGA por aquela
     cobrança, igual às casadas pela regra. Sem decisão adicional.
   - *Divergência reconhecida* deixa de ser só nota: ao reconhecer, o operador escolhe o
     **desfecho**, e a F3 obedece —
     | Desfecho | O que a F3 gera |
     |---|---|
     | **Paga fora do Asaas** (dinheiro, transferência) | parcela e fatura nascem PAGAS com baixa manual, sem `asaasChargeId`, com a nota como justificativa |
     | **Valor diferente aceito** (desconto combinado, arredondamento) | parcela nasce PAGA pelo valor efetivamente pago; a diferença fica registrada na fatura como desconto (ou encargo, se maior) |
     | **Cobrança avulsa** (não é parcela de nada) | item avulso PAGO na conta, sem vínculo com parcela |
     A nota continua obrigatória. O desfecho é gravado no caso junto dela e é o que a validação
     exige (divergência sem desfecho = pendência).

Construção: o desfecho da divergência entra na bancada (F2) antes da F3, porque os casos
difíceis ainda vão ser validados e precisam dele.

### 26.10 F3 construída — o botão "Migrar para o sistema" (2026-10-01)

Pedido do Luís (30/09): depois de validar, um botão **Migrar**, visível só em caso VALIDADO,
é a liberação para o sistema incorporar aquele contrato em produção — um a um. Construído:

- **Quem:** ADMIN ou DIRETOR. Antes de gravar, uma **prévia** mostra o que vai nascer
  (titular novo ou reaproveitado pelo CPF, veículo, contrato, entrada, faturas por situação,
  Reembolsos Parcelados, avulsas, encargos, assinatura a parar). Nada é gravado na prévia.
- **O que nasce, numa transação só:** titular (pelo CPF, cadastro único) + conta; veículo sob
  a estrutura Azit (reaproveitado se a placa já existir sem contrato ativo); contrato ATIVO
  com os termos do PDF, item principal "Compra Parcelada <veículo>" e itens recorrentes de
  proteção e taxa (credor Azit); entrada materializada como lançamento pago; o cronograma
  inteiro — parcela, recebível, fatura e itens (PRINCIPAL / SERVICO / INTERMEDIARIA /
  ENCARGO) — com as faturas passadas já PAGAS (data e valor do Asaas), as **vencidas** com
  cobrança FECHADAS e amarradas pelo `asaasChargeId`, e as **a vencer** (cobrança antiga
  apagada — §26.5 item 2) e futuras ABERTAS para o sistema emitir, as do D-5 na hora; despesas cobradas junto da parcela viram Reembolso Parcelado (1 ou N, sem
  taxa, valores exatos, parcela na MESMA fatura); cobranças fora do cronograma viram fatura
  avulsa com um item (nada se perde); o PDF do PopHub vira o documento assinado do contrato
  (provedor "legado", assinado fora do sistema). O caso vira MIGRADO e aponta titular e
  contrato; o contrato aponta o caso (`legadoCasoId`).
- **Identificação do legado (adaptação do §26.9 item 2):** criar linhas de versão no
  Catálogo fecharia a vigência da versão atual para as vendas novas (o endpoint de versão
  encerra a vigente). Por isso a "versão Legado" é a **referência congelada no contrato**
  (`catalogoVersaoRef = {legado:1, protS, taxaS}`) mais o vínculo ao caso. O sistema já
  trata referência sem variante como pré-catálogo (quitação pelo caminho antigo, CR = 0),
  que é exatamente o comportamento desejado. Um filtro por `legado` isola esses contratos.
- **Corte (§26.5), DEPOIS do commit:** `PUT /subscriptions/{id} {status: INACTIVE}` —
  preserva as cobranças emitidas. Se o Asaas falhar, a migração NÃO é desfeita: o caso
  mostra "assinatura AINDA ATIVA" com o erro e o botão **Parar assinatura agora** repete.
  Notificação no sino avisa a carteira.
- **Webhook:** cobrança legada não tem `externalReference`; o webhook passa a resolver
  `payment.id → Fatura.asaasChargeId` antes de ignorar o evento. Pagamento de cobrança antiga
  concilia a fatura migrada pelo fluxo normal.
- **Desfechos (§26.9 item 6) na migração:** *paga fora do Asaas* → fatura e parcela PAGAS sem
  cobrança, pelo valor esperado; *valor aceito* → PAGA pelo valor pago; *cobrança avulsa* →
  fatura avulsa paga. *Vencimentos das cobranças do Asaas* (item 4): parcela recebe a data
  real; as futuras seguem o dia da semana da última cobrança, e `dataPrimeiraParcela` do
  contrato é a da primeira cobrança real.
- **Pré-requisitos que a prévia cobra:** CPF do comprador; estrutura jurídica "Azit"
  cadastrada em Capital; titular com esse CPF não pode estar excluído; placa não pode ter
  contrato ativo.

### 26.11 Taxa de desconto e FIPE do contrato migrado (decisão Luís, 2026-10-01)

Caso real: a novação de um cliente migrado trouxe o saldo no NOMINAL (115 × R$ 942,00 =
R$ 108.330,00) e sem proteção. Duas causas, duas decisões:

1. **Taxa de desconto = a mesma dos contratos gerados hoje.** O contrato Mod06 não declara
   taxa mensal; sem ela, antecipação e novação não trazem os vincendos a valor presente. A
   migração grava em `ContratoCredito.taxaDescontoQuitacao` a taxa mensal da Compra Parcelada
   VIGENTE no Catálogo (sem Catálogo ativo, a última versão de parâmetros da simulação). É o
   campo que quitação (§7.4) e novação já leem para contrato sem versão de parâmetros — nada
   muda no caminho dos contratos nativos.
2. **FIPE preenchida pelo sistema, da fonte oficial.** Valor de venda do veículo = FIPE. A
   migração consulta a API da Fundação (`veiculos.fipe.org.br`): mês de referência vigente →
   marca → modelo → ano → valor. O modelo é casado pelo nome SEM chute: a família tem que ser
   a mesma ("HB20S" ≠ "HB20"), todas as palavras do nosso cadastro têm que estar no nome da
   FIPE, e só a família não basta para escolher versão. Não casou → a FIPE fica vazia e a
   prévia diz o motivo (corrige-se marca/modelo/ano nos termos). Gravados no ativo:
   `valorVenda`, `fipeCodigo`, `fipeModelo`, `fipeReferencia`, `fipeConsultadaEm`. A prévia
   mostra valor, modelo casado, código, mês e os modelos próximos, para conferência.
3. **Proteção na novação do legado:** cálculo NOVO do Catálogo sobre a FIPE. Seguro e taxa do
   Asaas não entram na base: a parcela do contrato migrado é só o parcelamento (§26.10), e os
   dois são itens de serviço da fatura — futuros ficam fora, vencidos entram como débito.
4. **Casos já migrados** são completados sozinhos na subida da aplicação (taxa e FIPE, só
   onde está vazio) e há o botão "Completar taxa e FIPE" no caso.

### 26.12 Definições de 02/10 (Luís): valor pago, parcela cheia e base da novação do migrado

1. **Juros e multa não são "valor pago".** Em toda tela, "valor pago" / "pago até o momento"
   é o que abateu obrigação (entrada, principal, intermediárias, serviços). Encargo de atraso
   aparece em linha própria ("Juros e multa pagos") e nunca abate saldo devedor. O saldo
   devedor continua sendo a soma do nominal das parcelas em aberto — é ele que a novação lê.
   Vale para contrato nativo e migrado (detalhe do contrato e ficha do titular).
2. **Contrato cuja parcela já vem cheia** (ex.: R$ 997,00). Alguns contratos trazem no PDF a
   parcela JÁ com os R$ 50,00 de seguro e os R$ 5,00 de repasse — mesmo padrão dos demais. Nos
   termos da bancada há a marca **"o valor da parcela já inclui seguro e taxa"**
   (`parcelaIncluiServicos`), sugerida sozinha quando o valor lido do PDF é igual ao que o
   Asaas cobra. Com ela, conciliação e migração usam os **termos efetivos**: parcela = valor −
   seguro − taxa, e o total parcelado e o valor total do contrato perdem a mesma diferença. O
   contrato migrado nunca carrega serviço dentro do principal.
3. **Base da novação do contrato MIGRADO** — exclusivo de migração, porque a parcela antiga
   embute uma taxa maior. De cada parcela FUTURA, além de seguro e taxa (que já estão fora da
   parcela migrada), sai a **comissão recorrente da Novação** (parâmetro do produto: R$ 799,96
   ao mês → R$ 199,99 na parcela semanal; quinzenal ÷ 2; mensal ÷ 1), e só o restante é trazido
   a valor presente pela **taxa da Novação** (a mesma já usada no produto). É o mesmo trilho
   dos nativos (comissão recorrente futura não é dívida — A4.1): a referência `{legado:1}` do
   contrato dá ao motor a taxa e a comissão por parcela. Parcela VENCIDA entra cheia, com
   multa e mora, como em qualquer contrato.
   - A taxa gravada em `taxaDescontoQuitacao` (§26.11) segue valendo para a **antecipação e
     quitação** do migrado; a novação usa a taxa do próprio produto.

### 26.13 Contrato anexado no caso errado (definição Luís, 2026-10-02)

O caso da bancada **é** o cliente do Asaas: nome, CPF, assinatura e cobranças vêm do cadastro
de lá. O contrato (PDF + termos) é anexado pelo operador. Quando o CPF do comprador no
contrato não é **exatamente** o CPF do cliente do caso, são duas pessoas diferentes — e migrar
assim criaria o titular de um com as cobranças do outro.

1. **A comparação é por CPF exato** (só dígitos), feita na hora sobre os termos atuais, nunca
   por nome.
2. **Trava a validação**: caso com CPF divergente não valida. Deixou de ser só aviso.
3. **A tela mostra para onde o contrato deveria ir**: os casos cujo cliente no Asaas tem
   exatamente o CPF do contrato (pode haver mais de um cadastro no Asaas para o mesmo CPF).
4. **"Mover o contrato para este caso"** leva PDF e termos ao caso certo e deixa o de origem
   sem contrato — os reconhecimentos de divergência e vínculos manuais da origem são apagados,
   porque foram feitos contra o cronograma do contrato errado. O destino precisa estar sem
   contrato e não pode estar validado nem migrado.
5. **"Retirar o contrato deste caso"** limpa o caso quando o cliente certo ainda não está na
   fila (CPF errado no cadastro do Asaas: corrige-se lá e lê-se o Asaas de novo).
6. As cobranças lidas do Asaas nunca mudam de caso. Tudo fica na auditoria.

### 26.14 Conciliação por sequência e acordos legados (decisão Luís, 2026-10-06)

O que descrevia o Asaas não casava por data: a operação pulou semanas ("carro em manutenção —
não cobramos, jogamos pra frente"), reemitiu cobranças e renegociou parcelas vencidas em
"acordo de uma parcela semanal (k/3)" cobrado junto das semanas seguintes. A bancada ganhou
inteligência para isso; o operador confirma, não digita.

1. **Parcela N é a N-ésima cobrança de parcela emitida** (modo SEQUÊNCIA, padrão). A data do
   contrato vira conferência: cobrança longe da data esperada é "cronograma deslocado em k
   semanas", não divergência. Semana sem cobrança **não consome número**: a parcela foi
   **adiada** e o cliente segue devendo todas as 165 — só mais tarde. As não emitidas seguem
   semanalmente a partir da última cobrança real. O modo DATA (±3 dias) continua disponível
   por caso; os casos já validados/migrados ficaram em DATA.
2. **Cobrança composta é decomposta**: "642 + 50 + 5 + acordo 265,12 (2/3)" é a parcela da
   semana (697) mais uma **parcela de acordo**, que não é desta parcela — quita outra. Acaba o
   vínculo manual com "soma diferente".
3. **Acordos são agrupados** pelas "(k/n)" (ou um grupo por cobrança avulsa de acordo) e o
   grupo **propõe quantas parcelas quitou**: quantidade = ⌊total ÷ valor cheio da cobrança
   semanal⌋ (mínimo 1); o resto são **juros do acordo** (encargo pago, nunca valor pago —
   decisão 02/10); abaixo de uma parcela, desconto. **Acordo cobre parcela antiga vencida e
   nunca empurra o cronograma**: no modo SEQUÊNCIA as parcelas cobertas ocupam os números
   logo antes da semana em que o acordo começou a ser cobrado; no modo DATA, as mais antigas
   sem pagamento antes do acordo (o operador pode escolher outras). Um acordo pode cobrir
   mais de uma parcela — por isso o valor não bate exato com uma.
4. **Confirmação é do operador** (quantidade; parcelas no modo DATA), auditada e desfazível.
   Acordo com dinheiro recebido e sem confirmação **trava a validação**. Linha quitada por
   acordo = `paga_por_acordo` (ou `em_acordo` enquanto o acordo não terminar).
5. **Desfecho "Adiada"** para linha não cobrada no modo DATA: vai para o fim do cronograma na
   migração (F3), uma semana depois da última.
6. **Confiança por linha**: verde = casou sem ressalva; amarelo = conferir (deslocada, em
   partes, por vínculo ou por acordo); vermelho = decidir (diverge ou sem cobrança). O resumo
   mostra "conferir / decidir", acordos a confirmar e o deslocamento do cronograma.
7. **Na migração (F3)**: a fatura da parcela quitada por acordo nasce PAGA (em atraso) na
   data do contrato, com o principal + proteção + taxa e os juros do acordo como ENCARGO, sem
   cobrança própria no Asaas (as do acordo ficam como prova nas partes); a fatura da semana
   composta leva só a parcela (o pedaço de acordo sai do total e do pago). Em acordo ainda em
   pagamento, a fatura fica FECHADA sem cobrança nova.
8. Decisões do operador anteriores continuam valendo: cobrança marcada à mão como "Acordo"
   inteira não é decomposta pela regra — use "desfazer" na leitura para a regra reler, e
   "desvincular" nos vínculos manuais que a sequência tornou desnecessários.

9. **Recomeçar a conciliação** (botão, 06/10 à tarde): o trabalho manual feito no método antigo
   (leituras à mão, vínculos, reconhecimentos, confirmações de acordo) sai de uma vez, as
   regras releem tudo e o operador decide de novo só o que sobrar; cobranças e termos ficam;
   auditado. Na SEQUÊNCIA, vínculo manual de parcela é **ignorado** (e contado no resumo) — era
   artefato do modo DATA e prendia as cobranças compostas, deslocando o cronograma.

### 26.15 Conciliação declarada — validação caso a caso (decisão Luís, 2026-10-13)

As regras da bancada (§26.7, §26.14) não dão conta de todo histórico; o Luís decidiu validar os
contratos **caso a caso, fora da tela**, e subir o resultado de alguma forma. A forma é a
**conciliação declarada**: o cronograma validado é gravado no caso parcela a parcela e passa a
valer no lugar das regras.

1. **Fluxo**: Luís manda, por cliente, a exportação do Asaas (com as cobranças removidas
   visíveis), o PDF do contrato e a situação em texto; Claude monta a planilha do cronograma
   (nº, vencimento, valor, pago em, valor pago, encargo, situação, observação); Luís aprova em
   texto; Claude converte em JSON e sobe pelo script `deploy/declarar-conciliacao.sh` (ou pela API,
   `PUT /migracao-legado/casos/:id/conciliacao-declarada`, ADMIN/DIRETOR).
2. **Formato** (`DeclaracaoConciliacao`, @azit/utils): `entrada {valor, pagoEm, cobrancas[]}`,
   `parcelas[]` e `intermediarias[]` com `numero, vencimento, situacao, cobrancas[] (ids pay_… como
   prova), pagoEm, pagoValor (principal, sem juros), encargo, valor, observacao`; `fora[]` lista as
   cobranças avulsas que viram fatura própria. Situações: paga, paga_com_encargo, paga_por_acordo,
   **em_acordo**, vencida, pendente, nao_cobrada, **adiada** (vai ao fim do cronograma), futura.
   `periodicidade` (semanal | quinzenal | mensal, default semanal — caso Kaique 15/10, contrato
   mensal dia 12): manda na periodicidade do contrato e dos itens migrados, no passo das adiadas e
   das cotas do acordo; mensal anda por mês do calendário com clamp no fim do mês.
   `extra {valor, rotulo}` (decisão Luís 16/10, caso Rafael: "IPVA parcelado R$ 274,67" em 6
   semanas) declara a **despesa cobrada junto da parcela**: a fatura migrada vale parcela +
   despesa e a despesa vira item de **Reembolso Parcelado** (§26.8), fora do principal; parcelas
   consecutivas com o mesmo rótulo formam um só RP com N cotas (as já pagas nascem pagas). Sem
   `extra`, a despesa não existe no sistema — o modo declarado não lê descrições.
   `rotulo` troca o "Parcela n/N" do item da fatura (ex.: **"Resíduo da parcela 31"** — decisão
   Luís 13/10, caso Wallace: metade paga fica na parcela com `valor` reduzido, a outra metade vira
   parcela extra no fim do cronograma com o rótulo; a numeração "n/N" não muda).
   **Acordo em andamento** (`acordoEmAndamento`, caso Wallace 13/10): `parcelasCobertas[]`,
   `entrada {valor, pagoEm, cobrancas[]}`, `parcelas {quantidade, valor, primeiraEm}` (semanal),
   `pagas[] {numero, pagoEm, cobranca}`. As cobertas ficam `em_acordo`. Na migração o acordo nasce
   **ATIVO como um acordo nativo**: faturas/parcelas cobertas RENEGOCIADAS com vínculo (sem
   cobrança própria; a cobrança antiga do Asaas é apagada), item ACORDO no contrato com as N
   cotas como parcelas novas — cada cota entra na fatura da mesma semana como "Renegociação
   parcela n/N" (as já pagas no Asaas nascem pagas) —, entrada como lançamento
   ENTRADA_ACORDO. Depois da última cota a fatura volta ao valor normal.
3. **Efeito**: a bancada mostra o aviso "Conciliação declarada"; leitura das cobranças, acordos,
   vínculos e divergências deixam de contar na validação (só PDF, termos e CPF); o seletor de
   método mostra "cronograma declarado". A migração (F3) consome as linhas declaradas como
   consome as das regras: fatura da parcela = valor cheio, cobranças citadas ficam como prova,
   parcela paga sem cobrança = paga fora do Asaas, adiada vai ao fim, cobrança não declarada não
   vira fatura (fica só como prova no caso).
4. Removível (ADMIN/DIRETOR) enquanto o caso não migrou — o caso volta às regras. Tudo auditado.
5. **Parcela e fatura vencem no MESMO dia** (decisão Luís 2026-10-20, casos Carmo 2026030001 e
   Gerci 2026090017). Parcela, fatura e recebível são o mesmo compromisso; a ficha do titular, a
   régua e o bloqueio D+3 contam o atraso pela PARCELA, e a cobrança D-5 pela FATURA — com datas
   diferentes, o contrato aparecia "em atraso" com a fatura em dia, e o D+3 liberaria bloqueio
   antes de a cobrança vencer. Regra, válida para a conciliação declarada E para a por regras:
   - **parcela com cobrança própria no Asaas** → `parcela.dataVencimento = cobrança.dueDate`;
     a fatura e o `recebivel.dataPrevista` nascem na mesma data. Cobrança "própria" é a da
     parcela (inclusive a antiga de uma parcela `em_acordo`, que a migração apaga); as cotas de
     um acordo que quitou a parcela (`paga_por_acordo`) NÃO são — elas não ditam o ciclo;
   - **parcela sem cobrança** (futura, adiada, coberta por acordo sem cobrança, paga fora do
     Asaas) → continua a **cadência a partir da última data real**: semanal +7 dias, quinzenal
     +14, mensal o mesmo dia do mês (clamp no fim do mês), pelo passo do cronograma nativo
     (`avancarVencimento`/`avancarPeriodoISO`, @azit/utils — Regra 16). Sem nenhuma data real
     antes dela, fica na data do contrato até a primeira cobrança ancorar;
   - a **data do papel** (`vencimento` declarado ou cronograma dos termos) não some: vira a
     `dataPrimeiraParcela` do contrato (1ª parcela) e aparece na prévia ao lado da data
     efetiva, com aviso quando divergem ("contrato: segunda-feira · cobrança: sexta-feira —
     parcelas, faturas e recebíveis seguirão sexta-feira", caso Carmo); o snapshot do contrato registra a
     regra e quantas parcelas divergiram.
   O modo "vencimentos CONTRATO" do §26.9 item 4 deixou de existir (ver lá). Os dois casos de
   produção foram corrigidos à mão por SQL; a regra vale para as próximas migrações.
   Implementação: `alinharVencimentosLegado` (@azit/utils, puro, testado) e o planner da F3.
6. **Cobrança vencida, de hoje ou de amanhã nunca é apagada nem substituída** (decisão Luís
   2026-10-21, "já tínhamos combinado isso" — caso Jucileno Adami, contrato 2026090011). Na
   migração de 20/10 a parcela 6 (vencimento 19/10, não paga) estava declarada `pendente`; a
   migração apagou a cobrança do Asaas ANTES de criar a substituta, o Asaas recusou recriar com
   vencimento no passado (`invalid_dueDate`) e a fatura ficou presa a uma cobrança cancelada —
   restaurada à mão. Regra, válida para a declarada E para a por regras:
   - cobrança em aberto do Asaas cujo vencimento é **≤ amanhã** no dia da migração (fuso
     America/Sao_Paulo) **fica amarrada à fatura** (`asaasChargeId`, FECHADA) como uma vencida,
     **mesmo declarada `pendente`** — o planner a trata como `vencida`. Só a partir de **D+2**
     pode ser substituída. A prévia avisa por cobrança ("parcela 6 venceu em 19/10 — mantida a
     cobrança do Asaas, não será substituída") e não planeja DELETE para ela;
   - **criar antes de apagar**: na substituição que emite na hora (D-5), a cobrança do sistema
     é criada primeiro e a antiga só é apagada se a nova existir. Criação falhou → a antiga fica
     intacta e amarrada, e o erro vai ao resumo da migração. A antiga não saiu → a nova é
     desfeita (nunca duas cobranças vivas). Depois do D-5 (vencimento ≥ D+6) a antiga é apagada
     e o fechamento D-5 emite a do sistema — sem risco de data no passado;
   - a **limpeza de órfãs** (§26.5) nunca apaga cobrança que alguma fatura referencia
     (`asaasChargeId` — a amarrada não tem `externalReference` e parecia órfã) nem cobrança que
     vence até amanhã.
   Uma regra só: `cobrancaIntocavelNaMigracao(vencimento, hoje)` (@azit/utils — Regra 16), lida
   pelo planner, pelo corte (segunda trava) e pela limpeza de órfãs.


---

## 27. Visão da carteira por período (decisão Luís, 2026-10-30)

Protótipo validado em 30/10 (três rodadas: Asaas-like → layout novo → cartões clicáveis). Substitui
os 4 cartões de KPI da tela Carteira (carteira sob gestão / contratos ativos / inadimplência /
recebido na semana) e absorve a intenção da branch `feat/carteira-kpis-por-conta` (não mergeada).

### 27.1 O que é
Uma leitura da carteira por período, com um teto: *o que entra se todo mundo pagar*. O operador
escolhe o período (mês, semana, últimos 7 dias, de–até; navega mês a mês) e vê:

| Cartão | Base | Definição | Valor |
|---|---|---|---|
| **Teto** | vencimento | faturas cujo vencimento cai no período, exceto RENEGOCIADA/NOVADA (substituídas) | soma de `valorTotal` |
| **Recebido** | **data de pagamento (caixa)** | tudo que entrou na conta no período: pagamentos das faturas no seu dia (parcial inclusive, §27.13), de **qualquer vencimento**, + entradas de contrato e de acordo (`LancamentoConta`; entrada no cartão conta parcela a parcela no dia do crédito, §27.13) | valor de cada pagamento + valor das entradas (cartão: líquido creditado) |
| **Vencidas** | vencimento | ABERTA/FECHADA com vencimento < hoje (fuso Brasil) | `valorTotal` |
| **A vencer** | vencimento | ABERTA/FECHADA com vencimento ≥ hoje (inclui "vence hoje") | `valorTotal` |

Cada cartão traz **valor, faturas e clientes** (contas distintas). Internamente a agregação ainda
produz **Pagas** = faturas do período já pagas (`valorTotal`), para a barra e as projeções: Pagas +
Vencidas + A vencer = Teto, sempre. "Vencida"/"a vencer" são runtime (Regra 7) — nada disso é
gravado.

**Por que Recebido é caixa e o resto é vencimento** (decisão Luís, 30/10, depois de comparar a tela
com o painel do Asaas): "quero saber de fato quanto recebi esse mês, não se a fatura paga era do mês
anterior; isso só importa para quanto tenho a receber no mês e quanto tenho vencido". O teto só
existe por vencimento — é o denominador do que falta; o dinheiro é o que entrou. A primeira versão
(30/10, manhã) tinha Recebidas por vencimento e foi revisada no mesmo dia. O Recebido se decompõe
em **faturas do período**, **faturas de outros vencimentos** (atrasadas de antes, antecipadas) e
**entradas**; **encargos recebidos** = excedente pago sobre o `valorTotal` das faturas do caixa.

Conferência com o Asaas em 30/10 (outubro, por data de crédito): Asaas R$ 217.188,95 em 215
cobranças × sistema R$ 212.662,67 em 198 recebimentos. Diferença explicada: cliente de aluguel
(fora do sistema), Vinicius André (a migrar), entradas parceladas pagas por terceiros (não
modeladas), Pix direto na chave transformado em cobrança avulsa pelo Asaas, dois ex-clientes (um desistiu do
contrato; outro paga, fora do sistema, um acordo mensal do saldo que ficou devendo ao sair); e,
no outro sentido, faturas do legado pagas EM PARTES (uma em setembro, outra em outubro) que a
migração trouxe como UMA fatura paga pelo valor cheio na data da última parte (Leonardo Rosa,
Genival Silva, Peterson, Genival Oliveira, Edvan) — o total bate, muda só o mês. Limitação
conhecida: fatura paga em partes conta inteira no mês da última parte (uma data de pagamento por
fatura).

### 27.2 Por produto — só produto é linha

**Decisão Luís 31/10:** "Reembolso Parcelado e Proteção são produtos, ok, mas pagamento parcial
não é produto, entrada de acordo não é produto, intermediária não é produto — tudo isso faz parte
da Compra Parcelada ou dos demais produtos; acordo e renegociação também. É deixar cada um na
sua caixinha: a única diferenciação que faz sentido é só a VISÃO, o valor em si é dentro do
Compra Parcelada." A primeira versão (30/10) tinha linha própria para acordo, entradas,
intermediária e qualquer serviço pela descrição (apareceu "Pagamento parcial da parcela do dia
12/10/2026…" como produto).

A linha nasce do item da fatura (`chaveProdutoItemFatura`, @azit/utils — Regra 16), e cada
item recebe **produto** (linha) e **parte** (composição):

- `PRINCIPAL`/`INTERMEDIARIA` → o produto é o **tipo do contrato** da parcela
  (`classificarContrato`, §5.2): veículo → **Compra Parcelada**, reembolso → **Reembolso
  Parcelado**, crédito → **Crédito avulso**, Termo de novação. Cota de acordo (origem ACORDO,
  ou "renegociação" na descrição do legado) é a parte **acordo** do MESMO produto; intermediária
  é a parte **intermediária** da Compra Parcelada;
- `SERVICO` que é produto do Catálogo → linha própria: **Proteção veicular**, **Taxa de boleto
  e PIX**, **Clube de benefícios** (identificados pela descrição, numa lista única em
  `PRODUTOS_SERVICO`; produto de serviço novo no Catálogo entra ali). Qualquer outro serviço
  (pagamento parcial, pró-rata, avulso do legado) é a parte **avulso** do produto do contrato —
  Compra Parcelada quando o item não tem parcela;
- entradas de contrato e de acordo (lançamentos da conta) → partes **entrada de contrato** /
  **entrada de acordo** da Compra Parcelada — não são linha;
- `ENCARGO` → **fora do teto** (receita de atraso). Encargo recebido = **excedente pago**
  (`valorPago − valorTotal`), que é o padrão do sistema: a conciliação nativa não cria item de
  encargo, só registra o pago maior; o item ENCARGO do legado é a mesma coisa escrita como
  linha (informativo, não somado). Decisão Luís 30/10: "como está o padrão atual".

Cada linha mostra **recebido (caixa)**, **teto** e a barra de **% do teto já pago** (faturas do
período pagas ÷ teto); no mês, também o recebido do mês anterior. Quando a linha tem mais de uma
parte, mostra embaixo, em texto miúdo, a **composição** ("inclui parcelas R$ x · acordo /
renegociação R$ y · entradas de contrato R$ z…") — a soma das partes é o valor da linha. Entradas
não têm teto (não são cronograma): entram só no recebido da Compra Parcelada.

### 27.3 Mês a mês, comparação e projeção

- **Mês a mês**: a mesma agregação por mês de vencimento (18 meses); no hover, recebido por
  produto; clique seleciona o mês. Meses futuros = o que já está contratado.
- **Comparado com o mês anterior, mesmo trecho** (§27.4): teto, recebido (caixa) e vencido de 1–29/out
  × 1–29/set. **Vencido só compara entre períodos fechados**: um mês já fechado teve mais tempo
  de cobrança, a comparação enganaria — a tela marca "n/c".
- **O que vem aí**: próximos 7 dias a vencer; mês seguinte já contratado; fim do período se tudo
  que falta vencer entrar × se nada mais entrar.

### 27.4 Períodos

Tudo em data-calendário no fuso do negócio (Regra 15). O período em curso é cortado em hoje;
o anterior tem o **mesmo tamanho**, começando no mesmo ponto do mês anterior (mês) ou
imediatamente antes (semana/de–até). Período inteiramente futuro não tem comparação.
Função única: `periodoAnteriorMesmoTrecho` (@azit/utils).

### 27.5 Todo dado é link

Clicar em Recebido/Vencidas/A vencer abre a lista de clientes daquele conjunto no período
(Recebido: quem pagou no período, com recebimentos e último pagamento)
(valor, faturas, vencimento mais antigo, bloqueio), cada um ligando à ficha do titular, e um
"Abrir na Carteira" que filtra a lista de contas pela URL (`/carteira?situacao=…`). Regra
geral do sistema (feedback 30/10): número que representa um conjunto abre o conjunto.

### 27.6 Layout e componentes (padrão a estender ao sistema)

Bloco (rótulo em caixa-alta + conteúdo + **Leitura do Hub** em linguagem natural + link
"Explorar"), cartão de indicador clicável, seletor de período, lista de clientes, linha de
comparação e gráfico de barras empilhadas são componentes genéricos (props), usados aqui
primeiro e depois nas demais telas. **Tema claro/escuro é preferência global do usuário**, não da
tela. **Mobile first**: tudo cabe em 390 px (reclamação real de operadores sobre telas que não
funcionam no telefone).

### 27.7 API

`GET /contas/carteira/visao?de&ate`, `GET /contas/carteira/visao/mensal?de=YYYY-MM&ate=YYYY-MM`,
`GET /contas/carteira/visao/clientes?de&ate&estado=recebidas|vencidas|a_vencer` — todos sobre a
mesma agregação (`agregarVisaoCarteira`). Detalhe em `api-spec.md` §4.8.

### 27.8 Clientes da carteira — a grade continua (decisão Luís, 30/10)

A visão por período NÃO substitui a grade titular-cêntrica (posição consolidada por conta):
ela vira tela própria do módulo Carteira, `/carteira/clientes`, para onde apontam os cartões da
visão geral ("Abrir na Carteira" → `?situacao=em_atraso`). Mudanças na grade:

- os indicadores de cobrança saíram (vivem na visão geral);
- **Valor sob gestão passa a VALOR PRESENTE**: antes era a soma nominal das parcelas em aberto;
  agora é a soma, contrato a contrato, do mesmo cálculo da quitação antecipada (§7.4, liquidação
  total — `QuitacaoService.simular`), com o nominal ao lado como referência. Uma conta só
  (Regra 16): a Carteira não refaz VP;
- indicadores restantes: contratos ativos, em atraso (valor e contas), bloqueadas — clicáveis,
  filtram a grade;
- busca por nome/CPF; no celular a grade vira cartões.

API: `GET /contas/carteira/resumo` → `{ contas, contasEmAtraso, contasBloqueadas, contratosAtivos,
valorSobGestaoPresente, valorSobGestaoNominal, valorEmAtraso }` (centavos).

### 27.9 Conferência Asaas × sistema das faturas em aberto (2026-11-12)

Contexto: em 12/11 a Carteira mostrava **42** faturas vencidas em novembro (todas FECHADA, todas
com cobrança emitida) e o painel do Asaas, **35** cobranças vencidas no mesmo filtro. As 7 a mais
eram cobranças já pagas lá e ainda abertas aqui (webhook perdido ou não conciliado) ou alteradas /
removidas no painel. Não havia como enxergar isso sem abrir o Asaas cobrança por cobrança.

**O que é.** Uma leitura lado a lado, só leitura por padrão: as faturas **em aberto aqui**
(ABERTA/FECHADA, com `asaasChargeId`, vencimento no período — sem período, tudo que está vencido até
ontem, fuso Brasil) são lidas uma a uma no Asaas (`GET /payments/{id}`, pelo `AsaasLeituraService`,
em lotes pequenos, com cache de 60 s) e cada linha recebe UMA classificação, calculada em
`@azit/utils` (`classificarConferenciaAsaas`, Regra 16):

| classificação | significa | ação |
|---|---|---|
| `ok` | aberta nos dois lados, mesmo vencimento e valor | nenhuma (linhas recolhidas na tela) |
| `paga_no_asaas` | Asaas registra o recebimento (RECEIVED, CONFIRMED, RECEIVED_IN_CASH, DUNNING_RECEIVED); aqui segue aberta | **Reconciliar** |
| `removida_no_asaas` | 404, `deleted` ou DELETED — a cobrança não existe mais | decidir: reemitir (§7.3) ou tratar |
| `estornada_no_asaas` | REFUNDED / REFUND_* / CHARGEBACK_* — o dinheiro voltou ou está em disputa; a fatura continua devida, mas essa cobrança não serve mais | decidir |
| `vencimento_diferente` | aberta nos dois, mas o vencimento foi alterado no painel | sinalizar (muda raia e régua) |
| `valor_diferente` | aberta nos dois, mas o valor foi alterado no painel | sinalizar |

Ordem de precedência: removida → estornada → paga → vencimento → valor → ok (vencimento antes de
valor porque é o que muda a raia). Status desconhecido do Asaas é tratado como "em aberto".
`estornada_no_asaas` não estava no pedido original: entrou porque juntar estorno em "removida" ou
em "ok" esconderia a situação — **decisão de modelagem a validar com o Luís**.

**Reconciliar.** Só para `paga_no_asaas`. Lê a cobrança **ao vivo** (sem cache), confirma a
classificação e enfileira o **MESMO** job `conciliar` da fila `pagamento-recebido` que o webhook
geraria (`eventoConciliacaoDe`: `paymentDate = clientPaymentDate ?? paymentDate ?? confirmedDate`,
`valor = value` pago em centavos), respondendo **202**. Nunca marca paga de forma síncrona (Regra
4) e **nada é alterado no Asaas** (Regra 1). É a generalização, em lista, do "Conferir pagamento no
Asaas" de uma fatura (§7.3).

**Tela.** Carteira › cartão **Vencidas** › "Conferir com o Asaas": modal com cliente, fatura
(nº + id da cobrança), vencimento e valor nos dois lados (o do Asaas só aparece quando difere),
situação aqui, situação no Asaas (rótulo + status cru + data do pagamento), classificação com cor
de `statusColors.ts` (`CONFERENCIA_ASAAS_COLORS`), botão **Reconciliar** só nas linhas
`paga_no_asaas`, com confirmação que mostra data e valor que serão conciliados. Linhas `ok`
recolhidas por padrão; cobranças que não deu para ler (rede, 5xx) aparecem à parte como "sem
leitura", nunca como "removida".

API: `GET /cobranca/conferencia-asaas?de&ate` e `POST /cobranca/conferencia-asaas/:faturaId/reconciliar`
(ADMIN/OPERADOR). Detalhe em `api-spec.md` §4.2-A.

#### 27.9.1 Conferência automática diária (2026-11-18)

**Origem.** Em 18/11 a v1.9.0 entrou em produção com um defeito no webhook do Asaas: o aviso de
pagamento por Pix de cobrança comum trazia `pixQrCodeId`, era desviado para o fluxo do Pix sob
demanda (§32.4-A) e a fatura não era baixada — casos Leonardo (fatura 191) e Pedro Jose (fatura 49,
que vencia no próprio dia). O defeito foi corrigido na v1.9.1; os dois casos foram baixados à mão,
pelo "Conferir pagamento no Asaas" da fatura. Pedido do Luís: o sistema passa a fazer essa
conferência sozinho, uma vez por dia, para não depender só do webhook nem do botão.

**O que é.** A mesma conferência do §27.9, rodada sem ninguém abrir a tela, com uma diferença de
alcance e uma ação automática:

1. **Quando.** Todo dia às **3h30, fuso do Brasil** (Regra 15) — antes da régua das 4h, para quem
   já pagou não entrar em ação de cobrança. O agendamento só **enfileira** a rodada (fila
   `conferencia-asaas`, chave do job pelo dia: `conferencia-asaas-AAAA-MM-DD`); quem lê o Asaas é
   o worker (Regra 4). *Horário confirmado pelo Luís em 20/11/2026 (v1.10.0); fica numa constante
   só (`HORARIO_CONFERENCIA_ASAAS_AUTOMATICA`).*
2. **Alcance.** **Toda** fatura em aberto aqui (ABERTA/FECHADA) com cobrança emitida
   (`asaasChargeId`), **sem limite de vencimento**: vencida, que vence hoje e a vencer — a do Pedro
   Jose vencia no dia e foi paga antes. Fatura do Pix sob demanda (`modeloEncargo = AZIT`) fica de
   fora: não tem cobrança pré-criada e a baixa dela é pela conta (§32.4-A). A leitura segue o ritmo
   do §27.9 (uma a uma, em lotes pequenos, com o compasso e a espera no limite do `AsaasLeituraService`).
3. **O que baixa sozinho.** Só a linha `paga_no_asaas`: o Asaas registra o recebimento e aqui a
   fatura segue em aberto. A baixa é o **Reconciliar** do §27.9 — relê a cobrança ao vivo, confirma
   que está paga e enfileira o **mesmo** job `conciliar` do webhook. Nada é baixado sem o Asaas
   confirmar o recebimento e **nada é alterado no Asaas** (Regra 1).
4. **O que NÃO baixa sozinho.** Todas as outras divergências (`removida_no_asaas`,
   `estornada_no_asaas`, `vencimento_diferente`, `valor_diferente`) e as cobranças que não deu para
   ler ficam **listadas para o operador**, sem correção automática. Também fica para o operador a
   fatura paga no Asaas cujo pagamento **já foi imputado aqui como parcial** (o valor pago gravado na
   fatura é igual ao valor recebido no Asaas, e a fatura segue em aberto porque o pagamento não
   cobriu o devido, §7.3): reconciliar de novo não muda nada e a rodada diria todo dia que "baixou".
   Classificação própria da rodada: **pago a menor, já registrado**.
5. **Idempotente.** Rodar duas vezes no mesmo dia não baixa nada em dobro: a fatura já baixada sai
   do alcance (não está mais em aberto); a que ainda está na fila tem chave por dia e por fatura no
   job `conciliar` (`conferencia-auto-AAAA-MM-DD-<faturaId>`), e a fila recusa a repetida; e a
   conciliação em si não baixa fatura já paga (`ja_conciliada`).
6. **Asaas simulado.** Em ambiente sem chave do Asaas a rodada é registrada, mas não baixa nada.

**Registro.** Cada rodada vira uma linha em `logs_auditoria` (`acao = conferencia_asaas_automatica`,
`entidade = conferencia_asaas`, `entidadeId` = o dia), com: quando começou e terminou, como foi
disparada (agendada ou "rodar agora"), o ambiente do Asaas, quantas faturas leu (vencidas, que
vencem hoje, a vencer), as que baixou (cliente, fatura, data e valor pagos no Asaas), as divergências
que ficaram para olhar e as cobranças sem leitura. Sem tabela nova.

**Aviso.** Pelo sino (`NotificacaoService`), área **Carteira e cobrança**, quando a rodada baixar
alguma fatura, quando aparecer divergência que não estava na rodada anterior, ou quando alguma
cobrança não puder ser lida. Divergência que já estava na rodada anterior não gera aviso de novo
(senão o mesmo aviso tocaria todo dia). O aviso abre a Carteira com a conferência aberta.
*Por onde avisa (sino da Carteira) e o critério de "divergência nova" confirmados pelo Luís em
20/11/2026 (v1.10.0).*

**Tela.** No modal "Conferir com o Asaas" (§27.9), um bloco **Conferência automática** acima da
lista: quando rodou, quantas faturas leu, quais baixou e quais divergências ficaram para olhar, com
link para a ficha do cliente. Botão **Rodar agora** (ADMIN/OPERADOR, os mesmos que reconciliam
uma a uma) enfileira a mesma rodada fora do horário — serve ao homolog e ao dia em que o operador
quer conferir na hora.

API: `GET /cobranca/conferencia-asaas/automatica` (última rodada + as anteriores) e
`POST /cobranca/conferencia-asaas/automatica/rodar` (202). Detalhe em `api-spec.md` §4.2-B.

### 27.10 A tela se explica: clientes ativos × clientes no teto, e por que o teto muda de mês (2026-11-16)

**Origem.** Em produção a tela mostrava "65 clientes" em novembro, com mais clientes ativos que isso,
e um teto de dezembro bem maior que o de janeiro — "são coisas que não estão me passando muita
confiança" (Luís, 16/11). A conferência no banco mostrou que os números estavam certos: havia 66
clientes ativos, um deles com a primeira fatura só em dezembro; e 31 clientes têm cinco vencimentos
em dezembro e quatro em janeiro. Faltava a tela dizer isso.

**Definições.**

- **Cliente ativo** = conta com pelo menos um contrato em status ATIVO.
- **Clientes do teto** = contas com pelo menos uma fatura contável (ABERTA, FECHADA, PAGA,
  PAGA_EM_ATRASO) vencendo no período. Os dois números aparecem juntos, e a tela lista quem é ativo
  e não tem fatura no período, com a data da próxima fatura.

**Uma definição, as duas telas.** A grade "Clientes da carteira" lista toda conta que tem contrato,
inclusive as que não têm mais nenhum contrato ATIVO (tudo encerrado, ou contrato ainda em
formalização) — é histórico. Ela dizia "68 contratos ativos · 67 contas", e o 67 era o total da grade,
não os clientes ativos; a visão geral dizia 66. Agora o cartão diz "68 contratos ativos em 66 clientes
ativos · 1 conta sem contrato ativo", essas contas têm situação própria (**Sem contrato ativo**, com
filtro) e o "em atraso" é contado sobre os clientes ativos. Contrato apagado não conta.

**Por que o teto muda de um mês para o outro.** A diferença entre o teto de dois meses é decomposta
cliente a cliente em cinco motivos, que **somam exatamente a diferença** (função única
`explicarVariacaoTeto`, em `packages/utils`, Regra 16):

| Motivo | O que é |
|---|---|
| Calendário | o dia de vencimento do cliente cai mais (ou menos) vezes no mês |
| Entrou | cliente com fatura no mês de destino e nenhuma no de origem |
| Saiu | o contrário |
| Fatura a mais/a menos | fatura que o calendário não explica — algo com fatura própria começa ou termina |
| Valor | mesma fatura, valor diferente — item que começa ou deixa de ser cobrado |

Quem sobe e quem desce fica em linhas separadas (não se mostra saldo). Como as faturas de um cliente
são casadas: valores iguais nos dois meses se anulam; do que sobra, casa-se do maior para o menor (a
diferença é "valor"); o que fica sem par é fatura a mais ou a menos — "calendário" quando todas as
faturas do cliente caem no mesmo dia da semana e o número de ocorrências desse dia nos dois meses
explica a diferença de quantidade; senão, "fatura a mais/a menos".

**Na tela.** Abaixo do gráfico mês a mês, dois quadros: mês seguinte × mês selecionado, e o
seguinte a ele. Cada linha abre a lista dos clientes, com link para a ficha. Valores com centavos,
para a soma das linhas conferir com a diferença.

API: `GET /contas/carteira/visao/variacao?de=AAAA-MM&para=AAAA-MM`; `ativos` em
`GET /contas/carteira/visao`. Conferência no banco: `deploy/sql/conferencia-carteira-clientes.sql`.


### 27.11 A carteira no tempo: o gráfico "Mês a mês" até a última fatura (pedido Luís, 2026-11-18)

**Origem.** O gráfico parava dois meses à frente de hoje, e a seta do período também. Pedido do
Luís: ver a projeção do que já está contratado, uma linha passando pelo topo das barras, nada
estático — e, depois do primeiro protótipo ("meio grotesco"), **mais limpo**. Só o gráfico muda:
Cobranças, Por produto e O que vem aí ficam como estavam.

- **Alcance.** O gráfico e as setas do período vão da **primeira à última fatura** que conta para o
  teto (`GET /contas/carteira/visao/limites`). O limite de "hoje + 2 meses" deixa de existir.
- **Desenho.** Barras finas: o que já aconteceu nas cores de sempre (pago, vencido, a vencer); o que
  está contratado e ainda não venceu, em cinza-claro, sem hachura. **Uma linha** suave pelo topo
  das barras, que se desenha quando a visão muda. Sem caixa flutuante: o número grande acima do
  gráfico acompanha o mês sob o ponteiro (ou o dedo); sem ponteiro, mostra o mês selecionado na
  tela, ou o de hoje.
- **Horizonte.** 1 ano e 2 anos (seis meses de história + 12 ou 24 à frente) e Tudo; setas andam de
  três em três meses. Acima de 32 pontos o gráfico agrupa por **trimestre** sozinho.
- **Barras por** situação ou por produto (o mesmo recorte do bloco "Por produto").
- **Recebido no mês** (caixa, só em mês fechado) liga e desliga na legenda — mesmo eixo em reais.
- **Leitura.** Uma frase: pico do que está contratado, quando cai abaixo de 75% do pico se nada
  mais for vendido e quando vence a última fatura (`escoamentoDaCarteira`).
- **Simular vendas novas** (recolhido; **provisório**, Regra 12): contratos novos por mês,
  recebimento esperado e meta desenham por cima do contratado e **não gravam nada**. Cada contrato
  novo vale o que um cliente de hoje tem de fatura por mês, em média (`ticketMedioMensal`), por
  `PRAZO_SIMULACAO_MESES` (36). Meta e recebimento esperado viram parâmetro quando o Luís definir.
- **Contas** em `packages/utils/src/carteira-tempo.ts` (Regra 16): `pontosDaCarteira`,
  `escoamentoDaCarteira`, `ticketMedioMensal`, `simularVendasNovas`.

**Fora desta entrega (aguardam decisão):** barras por safra do contrato, visão por semana e a
linha de **vencido acumulado** dos meses passados — o sistema sabe o que está vencido hoje, não a
foto de cada fim de mês; reconstituir pelos pagamentos tem ressalva nos meses da migração.

### 27.12 Foto do início do mês (decisão Luís, 2026-11-27)

**Origem.** O teto da Carteira é calculado a cada abertura da tela, então muda o mês inteiro:
entra contrato novo, saem faturas por novação, acordo ou rescisão, vencimentos mudam de data. O
Luís não conseguia comparar "como comecei o mês" com "como terminei". Pedido: manter a visão
dinâmica e ganhar a foto do início.

- **Uma foto por mês**, tirada **no dia 1 à 0h** (America/Sao_Paulo, Regra 15), com nova
  tentativa às 6h do mesmo dia se a primeira não rodou. **Foto atrasada (decisão Luís, 01/12):**
  se o sistema estava fora do ar no dia 1 (ou a versão ainda não estava publicada — caso de
  dezembro/2026), a foto é tirada **ao subir**, desde que seja até o **dia 3** do mês; depois disso o
  mês fica sem foto (foto do meio do mês não é "o início"). A tela sempre mostra o instante exato
  da foto ("foto de 01/12 14:32"). A foto guarda **fatura a fatura** as
  faturas que vencem no mês, com status, vencimento, valor e itens daquele momento
  (`fotos_carteira` / `fotos_carteira_faturas`). É foto: nunca é recalculada nem corrigida depois.
- **Começa agora**: novembro/2026 fica **sem foto do início** (o sistema não sabe como as faturas
  estavam no dia 1); dezembro/2026 é o primeiro mês completo. Não há reconstrução aproximada.
- **Na tela** (bloco de comparação, período "Mês"): teto, faturas e clientes **no início do mês**
  × **agora**, a diferença, o mesmo por produto, e a **ponte** — o que explica a diferença.
- **Ponte** (soma exata da diferença, `explicarMudancaDesdeFoto` em `packages/utils`, Regra 16),
  fatura a fatura entre a foto e agora:
  - **Contrato novo** — fatura criada depois da foto, de contrato que não nasceu de novação nem
    de acordo;
  - **Novação** — sai: fatura da foto que agora está NOVADA; entra: fatura do contrato nascido da
    novação;
  - **Acordo** — sai: fatura da foto que agora está RENEGOCIADA; entra ou muda: parcelas de acordo
    (item de origem ACORDO) em fatura nova ou já existente;
  - **Rescisão** — sai: fatura da foto que agora está RESCINDIDA;
  - **Mudou de data** — sai: o vencimento foi para outro mês; entra: fatura que já existia na foto
    em outro mês e agora vence neste;
  - **Removida** — fatura da foto que não existe mais;
  - **Valor** — mesma fatura, valor diferente, fora de acordo.
- **Quitação antecipada não move o teto do mês**: a fatura do mês paga na quitação continua no
  teto, como paga. Não é motivo da ponte.
- Fora de produção há o botão "Tirar foto agora (teste)", para homologar sem esperar o dia 1.

### 27.13 Recebido como o dinheiro cai: cartão por crédito e pagamento parcial no dia (decisão Luís, 2026-12-14)

Origem: conferência Asaas × Carteira de dezembro (14/12). Pela **data de recebimento** o Asaas
mostrava R$ 110.142,66 e a Carteira R$ 101.414,27. A diferença, conferida cliente a cliente, vinha
de fora do sistema (franquia de locação, acordo antigo, parcelas de cartão de vendas anteriores ao
sistema) e de duas regras da Carteira que não seguiam o caixa. Luís: "preciso que ele seja como eu
recebo". (O painel inicial do Asaas filtra por **data de vencimento** — não serve de comparação.)

1. **Entrada paga no cartão conta parcela a parcela, no dia do crédito.** A entrada vale para o
   cliente no pagamento (§4-A.3: o contrato ativa, o cliente não deve nada dela), mas o **Recebido**
   da Carteira só conta cada parcela do cartão quando o Asaas credita na conta (`RecebimentoCartao`
   CREDITADO, pelo dia `creditadoEm`), pelo **valor líquido** — o que a Azit recebe; a soma dos
   líquidos é a entrada (o acréscimo do cartão cobre a tarifa). Parcela ainda a creditar não conta;
   estornada não conta. O lançamento da entrada na conta (`LancamentoConta` ENTRADA_CONTRATO)
   continua existindo para o contrato e a ficha, mas **sai do caixa** quando a entrada foi paga no
   cartão. Vale para os dois caminhos: cartão feito à mão e ligado pelo botão "Entrada já paga no
   Asaas", e entrada cobrada no cartão pelo sistema. Entrada **dividida** entre cartão e Pix (§4-A.3, 16/12): só a
   parte do cartão sai do caixa; a do Pix conta no dia do pagamento. Entrada paga por Pix ou boleto segue contando
   no dia do pagamento. Caso Wanderson (2026120004): os R$ 1.990,00 saem de novembro; entram
   R$ 497,50 em cada mês de crédito (previstos 28/12, 29/01, 02/03 e 05/04).
2. **Pagamento parcial conta no dia em que entra.** Cada pagamento registrado na fatura
   (`PagamentoFatura`, Fatura Azit §32) conta no Recebido do seu dia — antes só contava a fatura
   quitada, e o parcial ficava fora até a quitação (caso Alessandro: R$ 350,00 em 12/12 e R$ 281,00
   em 14/12 na fatura 2, ainda em aberto). O encargo recebido de cada pagamento é o que a cascata
   alocou em multa/atualização; o resto é principal, rateado pelos itens da fatura no "por produto".
   Fatura paga sem pagamento registrado (legado, baixa pela cobrança) conta como antes, pelo
   `valorPago` no dia da baixa; se a fatura quitada tiver pagamentos registrados que não somam o
   `valorPago`, a diferença conta no dia da baixa.
3. **Conferência diária das parcelas do cartão.** O aviso do Asaas (webhook PAYMENT_RECEIVED, fila —
   Regra 4) marca a parcela como creditada. Como reserva, todo dia às 7h o sistema relê no Asaas as
   parcelas confirmadas cuja previsão de crédito já chegou e atualiza crédito, estorno ou
   chargeback — um aviso perdido não deixa o caixa para trás.

Fora do sistema e fora do Recebido (como antes): cobranças avulsas sem contrato (franquia de
locação), acordos antigos não migrados e parcelas de cartão de vendas anteriores ao sistema.

---

## 28. Lembretes de pagamento pelo WhatsApp (decisão Luís, 2026-10-30; revisto em 2026-11-15)

> **Revisão 2026-11-21 (Luís) — o módulo volta para homologação.** O canal, os lembretes D-2/D0 e
> a tela Conversas saem do estacionamento e voltam ao homolog sobre a v1.11.0 (branch
> `integracao/whatsapp-v1.11`), porque podem ter que subir para produção. Nada muda na regra
> abaixo: chave geral desligada por padrão, produção nunca simula, consentimento por titular. A
> nota de 17/11 fica como registro; a divisão de papel com o CRM da V4 continua em aberto.
>
> **Decisão 2026-11-17 (Luís) — o WhatsApp sai do sistema.** A Azit fechou um pacote com a V4 e o
> WhatsApp passa a viver no **CRM da V4**, onde as conversas ficam unificadas (lead e pós-venda).
> O sistema **não** fala mais com a Meta: o canal (Meta Cloud API), os lembretes D-2/D0 e a tela
> Conversas, construídos e testados em homologação em 15–16/11, ficam **estacionados** nas branches
> `claude/whatsapp-lembretes-ace870` e `integracao/f2-whatsapp` e **não vão para a main**. O que
> vai para produção sai de `integracao/fatura-ficha-carteira`, sem esse módulo. Esta seção e a POP
> por WhatsApp (§23) ficam como registro do que foi desenhado.
>
> **O que continua valendo:** o link da Fatura Azit como destino de qualquer aviso (§32.7) e o
> envio manual pelo operador na ficha (`wa.me`, sai do aparelho dele, não depende da Meta).
>
> **Em aberto (decisão do Luís, na integração com o CRM da V4):** quem dispara o aviso de fatura
> disponível e de vencimento — o CRM, a partir de uma lista que o sistema entrega (cliente,
> telefone, valor, vencimento, link), ou outro canal; e por onde sai a notificação formal de
> cobrança da POP. Enquanto isso não existir, vale a pendência 8 do §32.10.

Contexto: o aviso por SMS do Asaas vem falhando e custa à parte. Decisão: o próprio sistema
avisa o cliente pelo **mesmo número de WhatsApp dedicado da POP** (§23, branch
`feat/notificacoes-cobranca`), com o link de pagamento da cobrança. Lembrete é coisa distinta da
notificação formal: não abre caso de cobrança, não conta entre as seis etapas da POP, não gera
PDF nem prova e nasce ANTES do atraso. A partir do D+1 quem fala é a POP.

**Revisão de 15/11/2026 (Luís).** Com o Pix sob demanda (§32.4-A) a fatura deixa de nascer com
cobrança no Asaas, então o Asaas deixa de avisar: os lembretes passam a ser **pré-requisito**
para ligar o modelo novo em produção e são construídos agora, pelo caminho enxuto (§23). Três
coisas mudam em relação ao texto de 30/10: o link é o da **Fatura Azit** (§28.2); o "sem dobro"
não depende mais de `asaasInvoiceUrl` (§28.1); e os lembretes saem **antes** da notificação
formal da POP, que fica adiada (§28.5).

### 28.1 Os momentos de uma fatura

| Momento | Mensagem | Regra |
|---|---|---|
| **D-2** | fatura disponível: valor, vencimento e **link da Fatura Azit** | sai qualquer dia da semana, das 9h às 20h |
| **D0** (vence hoje) | lembrete curto com o mesmo link | só se a fatura ainda estiver em aberto no dia |
| **D+1 em diante** | sem mensagem automática nesta fase | cobrança humana pela régua; a notificação formal da POP volta depois (§23.5). **Revisto em 22/11 (§28.6): um aviso de atraso no D+2**, depois nada |

- **Unidade é a fatura, não o contrato.** A fatura já consolida os itens da conta (veículo +
  proteção + reembolso parcelado…): o cliente recebe UMA mensagem com UM link por vencimento.
- **Sábado existe.** A maior parte da base vence na segunda (decisão 04/07), logo D-2 cai no
  sábado. Os lembretes saem todo dia, 9h–20h (America/Sao_Paulo, Regra 15), porque é no fim de
  semana que o motorista tem o dinheiro da semana na mão.
- **Só manda se ainda devo.** Recebe lembrete a fatura **fechada** (já passou pelo D-5), com
  saldo em aberto, de titular com o lembrete ligado e com WhatsApp válido. Fatura PAGA,
  PAGA_EM_ATRASO, RENEGOCIADA, NOVADA, RESCINDIDA ou coberta por acordo (vínculo de acordo na
  fatura, ou em todas as suas parcelas) não recebe. Pagou pelo link no sábado, não recebe nada
  na segunda. Pagou uma parte: o lembrete sai com o **saldo**, não com o valor cheio.
- **Um lembrete por fatura por momento**, garantido pela chave única `(fatura, momento)`. Não
  há reenvio automático: se o D-2 falhou na Meta, a falha fica registrada, o operador é
  avisado no sino e pode mandar o link à mão (§32.7); o D0 sai normalmente.
- **Varredura de hora em hora dentro da janela.** O job roda a cada hora cheia das 9h às 19h
  (fuso do Brasil), em fila, com a chave do job pelo dia e hora no fuso do Brasil. Cada rodada
  procura as faturas que vencem daqui a 2 dias (D-2) e as que vencem hoje (D0) e ainda não têm
  o lembrete daquele momento. Assim, um titular ligado às 15h do D-2 ainda recebe no mesmo dia,
  e uma rodada que falhou é coberta pela seguinte. Passado o dia, o momento perdido **não** é
  enviado com atraso.
- **Retido** (produção sem credencial, §23.1): o lembrete fica registrado como RETIDO e é
  tentado de novo nas rodadas seguintes **do mesmo dia**. Virou o dia, fica retido para sempre,
  como registro de que não saiu.
- **Sem dobro com o Asaas.** Com o lembrete ligado para um titular, o aviso do próprio Asaas é
  desligado para aquele cliente (Regra 1: a régua é do Azit; o Asaas só cobra). O Asaas trata
  isso no **cadastro do cliente**: campo `notificationDisabled` (`PUT /v3/customers/{id}`).
  - Desligar altera um cadastro fora do sistema, então é **ato explícito do operador** na ficha
    ("Desligar o aviso do Asaas"), separado de ligar o lembrete e disponível só com o lembrete
    ligado, com registro de quem fez e quando. Ligar o lembrete, sozinho, não mexe no Asaas.
  - Cliente que **já existe** no Asaas: o cadastro é alterado na hora. Cliente que **ainda não
    existe** lá: a decisão fica registrada e o cliente nasce com o aviso desligado quando for
    criado (ponto único: `AsaasService.criarCliente`).
  - Religar o aviso do Asaas segue o mesmo caminho. Desligar o lembrete **não** religa o Asaas
    sozinho: a ficha destaca o titular que ficou sem aviso nenhum, para o operador decidir.
  - Enquanto o operador não desligar, o Asaas continua avisando como hoje.

### 28.2 Link de pagamento

O link é a **página pública da Fatura Azit** (§32.2 e §32.7): `<endereço da fatura>/<token>`,
montado sempre a partir do token da fatura (`Fatura.tokenPublico`) e do endereço-base do
ambiente. Vale para os dois modelos de fatura (cobrança no Asaas ou Pix sob demanda): a página
mostra os itens, o valor do dia e o Pix. O `invoiceUrl` do Asaas, previsto no texto de 30/10,
**não é usado** e a fatura não ganha o campo `asaasInvoiceUrl`.

No modelo da Meta o botão de link tem o domínio fixo e recebe só o **token** como variável
(§23.3). Fatura sem token (anterior à Fatura Azit e não preenchida) não recebe lembrete; a
tela mostra o motivo.

### 28.3 Canal, consentimento e ambientes

- Tudo passa pela regra única de envio do §23: chave geral desligada por padrão, números
  autorizados fora de produção, produção nunca simula. As respostas do cliente caem na tela
  Conversas do WhatsApp (§24).
- **Modelos da Meta**: categoria utilidade, corpo curto, **botão de link dinâmico**. Um modelo
  por momento (D-2 e D0), com nome e idioma parametrizados por ambiente (§23.3). Variáveis do
  corpo, nesta ordem: primeiro nome, número da fatura, valor, vencimento. Variável do botão: o
  token da fatura. O texto é provisório até a revisão do jurídico/V4 (§32.10 item 3) e segue o
  vocabulário de 24/10 (sem "financiar", "taxa", "juros").
- **Consentimento**: o titular precisa ter aceitado receber avisos por WhatsApp. Conferir com
  o jurídico se o contrato atual cobre isso. ~~Até lá o lembrete nasce desligado por titular~~
  (regra original, substituída em 17/12/2026).
- **Nasce ligado (decisão Luís, 2026-12-17)**: o lembrete **liga sozinho no dia zero do contrato**
  (quando o cronograma nasce: ativação pela entrada, novação, crédito avulso). Na ficha aparece
  "Ligado automaticamente (contrato ativo)". O operador continua podendo **desligar** na ficha, com
  registro de quem e quando; quem foi desligado à mão **não é religado** por um contrato novo. Os
  clientes já ativos que ficaram desligados (entraram depois do lote de 22/11) foram ligados de uma
  vez pela migração de 17/12, exceto os desligados à mão. Motivo: um cliente ativo estava sem
  lembrete e o Luís esperava que todos nascessem ligados.
- **Número do cadastro (correção 17/12/2026)**: o número só vale se for celular brasileiro
  plausível — DDD sem zero e, com 9 dígitos depois do DDD, começando em 9 (`normalizarWhatsapp`).
  A tela do atendimento cortava o número colado com o DDI ("5517992145313" virava
  "(55) 17992-1453"), e o lembrete ia para um número que não existe. Agora a tela tira o 55 da
  frente, e o cadastro recusa o número que não for plausível. Os cadastros já gravados assim foram
  corrigidos pelo número da conversa (`deploy/sql/acerto-whatsapp-cortado.sql`).

### 28.4 Registro e tela

Cada lembrete é um registro (`LembretePagamento`: fatura, momento, destino, texto montado,
modelo usado, id da mensagem na Meta, carimbos de envio, entrega, leitura e falha, e a
situação: PREPARADO, ENVIADO, ENTREGUE, LIDO, FALHOU, SIMULADO ou RETIDO, com o motivo quando
não saiu). Aparece:

- na **ficha do titular**, ao lado das faturas: o estado do lembrete do titular (ligado ou
  desligado, por quem e quando), o aviso do Asaas e a lista dos lembretes de cada fatura com a
  situação;
- na **tela Conversas** (§24), dentro da conversa do número;
- em **Configuração › WhatsApp**: a chave geral, os números autorizados, os modelos e o que
  está retido.

Não entra na prova formal da POP.

### 28.5 Ordem de construção

Decisão de 15/11: (1) canal — cliente da Meta, parâmetros, regra de envio e webhook (§23);
(2) lembretes D-2 e D0 com o link da Fatura Azit; (3) tela Conversas (§24). **Os lembretes saem
antes da notificação formal da POP**, que fica adiada (§23.5) e será reconstruída sobre este
canal; a branch `feat/notificacoes-cobranca` serve só de fonte e não é incorporada. E-mail
como segundo canal dos mesmos momentos (§32.7) fica para depois.

Nada sai de verdade antes de: a conta da Meta concluir a configuração da plataforma WhatsApp
(pendência desde 06/10), o número dedicado estar registrado na API, os modelos serem aprovados
e o jurídico confirmar o consentimento.

### 28.6 Pix na mensagem e aviso de atraso (decisão Luís, 2026-11-22)

**Contexto.** Em 22/11 o WhatsApp entrou em produção (v1.12.0), com a chave geral ligada, o
lembrete ligado para os 90 titulares com conta ativa (em lote, decisão do Luís, que dispensou
esperar o jurídico) e o Pix sob demanda ligado no Faturamento. O número dedicado fica no
sistema; a divisão com o CRM da V4 é decidida depois. No mesmo dia o Luís pediu duas mudanças.

**(a) O Pix vai dentro da mensagem — só para quem tem UMA fatura em aberto.**

- Quem tem **uma única fatura em aberto** na conta recebe, no **D-2**, a mensagem com o **código
  Pix copia e cola** do valor da fatura, no formato de pedido da Meta (cartão com o valor e o
  botão **"Copiar código Pix"**, modelo de "detalhes do pedido" do Brasil). O **link da Fatura
  Azit continua na mensagem**, no texto, para ver os itens ou pagar outro valor.
- O Pix desse lembrete é uma **intenção de pagamento** (§32.4-A) de origem **lembrete**, com o
  valor da fatura, e vale **até as 23h59 do dia do vencimento** (fuso do Brasil, Regra 15) — é a
  única intenção que atravessa a virada do dia; as outras continuam valendo só até 23h59 do dia
  em que nascem. Antes de vencer o valor não muda (não há encargo), então o mesmo código serve
  para os dois momentos.
- No **D0** a mensagem leva **o mesmo Pix** do D-2, se ele ainda estiver ativo. Se deixou de
  valer (o cliente pagou uma parte pela página e o pagamento cancelou as outras intenções, ou
  qualquer outra baixa), o D0 gera um Pix novo com o **saldo** do dia, válido até 23h59.
- Quem tem **duas ou mais faturas em aberto** não recebe Pix na mensagem: segue com o lembrete
  só com o link (§28.1–28.2), e o Pix nasce sob demanda na página, como hoje.
- O cartão de pedido some com a validade (a Meta desliga o botão depois dela). O cliente que já
  copiou o código ainda pode pagá-lo depois; o Pix expirado também é apagado no gateway, e
  "o dinheiro manda" (§32.4-A) continua valendo se ele entrar mesmo assim.
- **Padrão provisório (Regra 12):** se o modelo de pedido não estiver aprovado na Meta, se o
  Pix não puder ser gerado (gateway fora, sem chave Pix ativa) ou se a fatura for do modelo
  antigo (cobrança no Asaas), o lembrete sai no formato de hoje, só com o link — o aviso nunca
  deixa de sair por causa do Pix.
- **Nome do recebedor no cartão** (decisão Luís, 22/11): a **razão social do cartão CNPJ**,
  "AZIT COMERCIO DE VEICULOS LTDA" — o mesmo nome que o código Pix do Asaas já leva (conferido no
  copia-e-cola de uma fatura de produção em 22/11: recebedor "AZIT COMERCIO DE VEICULOS", cidade
  Vitória). Parâmetro em Configuração › WhatsApp, não chumbado.

**(b) Aviso de atraso no D+2 — uma vez só.**

| Momento | Mensagem | Regra |
|---|---|---|
| **D+2** | "Sua fatura nº X, que venceu em DD/MM, ainda não foi paga. Hoje o valor é R$ Y. Pague pelo botão abaixo para evitar o bloqueio do seu veículo." — com o **link da fatura**, sem Pix | mesma janela (9h–20h, todos os dias) e os mesmos filtros do §28.1: só fatura fechada, com saldo, sem acordo, de titular com o lembrete ligado |

- **R$ Y é o valor atualizado do dia** (com multa e atualização, §32.6), o mesmo que a página
  mostra. Pago em parte, sai o saldo atualizado.
- **Uma vez por fatura** (chave única fatura + momento). Depois do D+2 **o sistema não manda mais
  nada** sobre aquela fatura até ela ser paga: o caso passa para o time de cobrança, pela régua
  (§7). A notificação formal da POP (§23.5) continua adiada e **o D+2 não é etapa da POP** nem
  prova.
- **"Evitar o bloqueio" é aviso, não gatilho.** O bloqueio só fica disponível a partir da raia
  "Vencida até 14 dias" (Regra 6, `DIAS_BLOQUEIO_DISPONIVEL`); a mensagem não muda a regra.
- O "D+1 em diante: sem mensagem automática" do §28.1 passa a ser "D+1 sem mensagem; **D+2 um
  aviso**; depois, só a cobrança humana".
- Modelos novos na Meta (Utilidade, pt_BR), **enviados para análise em 22/11**; os nomes ficam
  em Configuração › WhatsApp de cada ambiente, como os atuais:
  - atraso: `azit_fatura_atraso` (produção) e `azit_fatura_atraso_hml` (homolog) — botão "Ver
    fatura" com o endereço fixo do ambiente e o token como variável, igual aos de hoje;
  - pedido com Pix: `azit_fatura_pix_disponivel` (D-2) e `azit_fatura_pix_vence_hoje` (D0),
    **os mesmos nos dois ambientes**, porque o link vai inteiro no texto (variável 5). Corpo:
    nome, nº da fatura, valor, vencimento, link. Botão único fixo da Meta ("Copiar código Pix");
    a Meta **não aceita** botão de link junto — confirmado na criação. O cartão do pedido (nº,
    item, total) e o código Pix são preenchidos no envio.

---

## 29. Rescisão por inadimplência e recuperação do veículo (decisão Luís, 2026-11-04)

> **Contexto.** O contrato de venda (cláusulas 8.3, 8.4, 8.4.1 e 8.4.2 do modelo em
> `contrato-veiculo.template.ts`) prevê retomada administrativa do veículo, vencimento antecipado
> após 30 dias de atraso, cláusula resolutiva expressa e retenção de **80% dos valores pagos** pelo
> VENDEDOR (os 20% restantes voltam ao comprador). O Luís rescindiu um contrato por inadimplência
> em 11/2026 sem apoio do sistema: a fase `Encerrado / Rescisão` (§5.2) existia no enum mas nenhum
> fluxo a produzia, e o carimbo `recuperacaoIniciadaEm` nunca era gravado. Esta seção modela os
> dois mecanismos. Vocabulário: "rescisão" e "recuperação do veículo" — sem "financiamento".

### 29.1 Recuperação do veículo (intervenção, camada 3 do §5.2)

- **Iniciar recuperação** é ato manual do operador (régua ou ficha do contrato), disponível a
  partir da raia **"Vencida até 30 dias"** (22 dias de atraso — constante única
  `DIAS_RECUPERACAO_DISPONIVEL` em `@azit/utils`, mesma mecânica de `DIAS_BLOQUEIO_DISPONIVEL`;
  valor provisório, substituível sem tocar em código de tela). Grava `recuperacaoIniciadaEm`,
  auditado (`recuperacao_iniciada`). O contrato segue **Ativo** (é intervenção, não fase).
- **Encerrar recuperação** (cliente regularizou, ou a retomada não aconteceu) limpa o carimbo,
  auditado (`recuperacao_encerrada`). Como no desbloqueio, é sempre manual.
- A régua mostra o caso com o selo "Em recuperação" e mantém-no no quadro enquanto a intervenção
  durar (como já faz com o bloqueio).

### 29.2 Rescisão por inadimplência

**Pré-condições:** contrato na fase **Ativo**, com veículo (`ativoId`), com ao menos uma parcela
vencida fora de acordo. O operador informa a **data-base** (data da retomada do veículo — não pode
ser futura) e uma observação. A rescisão **passa pelo motor de aprovação** (§7.9-A), tipo de
operação `rescisao`, **uma aprovação** (decisão Luís: alçada de um aprovador — APROVADOR, DIRETOR e
ADMIN sem limite; editável na tela de Alçadas). Valor da solicitação = saldo em aberto do contrato
na data-base (o que deixa de ser cobrado pelo cronograma). Uma rescisão pendente por contrato;
reprovada ou cancelada, pode-se pedir outra.

> **Revisto em 20–21/11/2026 (decisões Luís, §29.3): a rescisão deixa de passar por aprovação.**
> "Rescindir contrato" efetiva **na hora**, só para **ADMIN e DIRETOR**, com uma tela de confirmação
> que diz o que vai acontecer. Vale para o carro **retomado** e para o carro **devolvido pelo
> cliente** (de boa-fé), então **não exige mais parcela vencida** nem recuperação iniciada. O texto
> acima sobre o motor de aprovação fica como histórico; o efetivador do tipo `rescisao` continua
> registrado só para concluir pedido que já estivesse pendente na Central.

**O acerto (decisões Luís 04/11, uma função única `calcularAcertoRescisao` em `@azit/utils`):**

1. **Base dos 20% = só o principal pago: entrada + parcelas.** Principal pago da parcela =
   (valor pago − encargos de atraso pagos) − proteção veicular embutida na parcela (item SERVICO
   da parcela na fatura). Ficam **fora** da base: proteção, taxa de boleto/PIX, reembolsos
   parcelados, encargos de atraso. Entrada = `valorEntradaPago`.
2. **Crédito do cliente = 20% do principal pago** (`PERCENTUAL_CREDITO_RESCISAO`, constante única).
3. **Os 20% quitam as parcelas atrasadas até a data-base** — e só elas. Dívida vencida = parcelas
   do contrato em aberto (fora de acordo) com vencimento ≤ data-base, pelo valor nominal **mais o
   encargo de atraso** calculado na data-base pela fórmula única (`calcularEncargoAtraso`, taxas do
   contrato). Compensação = mín(crédito, dívida).
   **Ampliado em 20/11 (§29.3):** a dívida passa a somar também os custos da recuperação e as
   multas do veículo que são do cliente, e os 20% abatem a dívida toda.
4. **Resultado:** crédito > dívida → **valor a devolver ao cliente**; dívida > crédito → **saldo
   remanescente devido pelo cliente** ("ele ainda fica com o restante do débito").
5. **Parcelas futuras** (vencimento > data-base) não são cobradas: o contrato se resolve com a
   retomada — não se aplica o vencimento antecipado da cláusula 8.4 ao acerto (decisão Luís: os
   20% quitam as atrasadas, não o saldo inteiro).

**Efetivação (ao aprovar, transação única, idempotente):**

- Contrato → `Encerrado` / motivo **Rescisão** / `dataEncerramento` = data-base;
  `recuperacaoIniciadaEm` recebe a data-base se ainda não havia recuperação iniciada.
- Parcelas em aberto do contrato (vencidas e futuras) → status **`RESCINDIDA`** (novo valor nos
  enums de parcela e fatura — Regra 3: nada se apaga; a memória do acerto diz quais foram
  compensadas). Recebíveis esperados → `CANCELADO`. Itens contratados do contrato → `ENCERRADO`.
- Faturas não pagas da conta que contêm **só** itens deste contrato → **`RESCINDIDA`**, e a cobrança
  no Asaas sai do ar (como na novação). Fatura **mista** (itens de outro contrato da mesma conta):
  os itens deste contrato saem dela, o total é recalculado; se já tinha cobrança, a cobrança sai do
  ar e a fatura volta a `ABERTA` para a emissão normal reemitir com o valor certo — o acerto avisa.
- Ativo → **`RECUPERADO`** (volta à venda por **Liberar para venda** → Em preparação → pronto, §25.8; a data do fato para responsabilidade de
  multas, §25.2, passa a ser a data-base).
- Registro `RescisaoContrato` guarda o snapshot do acerto (entrada, principal das parcelas, crédito,
  parcelas vencidas com encargo, compensado, a devolver, saldo remanescente, memória), quem pediu,
  quem aprovou e quando efetivou. Auditoria `contrato_rescindido`.

**Depois da efetivação (placeholders funcionais, Regra 12):**

- **Devolução ao cliente** (quando há valor a devolver): fica **pendente na ficha do contrato** até o
  operador registrar "Devolução feita" (data + observação, auditado). O pagamento em si acontece
  fora do sistema por enquanto — gerar título em Contas a Pagar é decisão futura (ligada ao papel
  gestor e ao lugar do desembolso, pendência do §18).
- **Saldo remanescente** (quando a dívida supera o crédito): fica registrado na rescisão e visível na
  ficha do contrato; **não gera cobrança no Asaas** nem entra na régua — a cobrança desse resto é
  fora do cronograma (acordo avulso ou judicial; o dossiê para judicialização é o próximo bloco).
  Emitir cobrança automática desse saldo é decisão futura. **Substituído em 20/11 (§29.3):** o saldo
  vira uma cobrança única no Asaas, com 15 dias úteis para pagar, que serve para negativar.
- Acordo ativo da conta cujo plano pertence só a este contrato → `CANCELADO` (as cotas viram
  `RESCINDIDA` junto com as demais parcelas). Acordo que mistura contratos não é tocado — o acerto
  avisa.

**Tela:** ficha do contrato ganha "Iniciar/Encerrar recuperação" e "Rescindir contrato" (prévia do
acerto com memória antes de pedir aprovação); a Central de Aprovações mostra o dossiê da rescisão
(acerto, parcelas vencidas, veículo, atraso, histórico de recuperação da conta); contrato encerrado
por rescisão mostra o acerto, a devolução pendente/feita e o saldo remanescente. A régua ganha o
botão "Iniciar recuperação" a partir da raia "Vencida até 30 dias".

### 29.3 Custos da recuperação, rescisão direta e cobrança do saldo (decisões Luís, 20–21/11/2026)

> **Contexto.** Quando o carro volta, a Azit gasta com a retomada e com o próprio carro (guincho,
> pátio, chave, avarias, pneu, rastreador). O contrato põe esses custos na conta do cliente
> (cláusula 8.6, despesas de retomada; cláusula 12.2, danos ao veículo). Até aqui o acerto só via
> parcelas e encargo, e a rescisão pedia aprovação. Protótipo da conversa:
> https://claude.ai/artifact/9UuXr5c9zvbaaNmVX1KuWK (o fluxo final é o descrito abaixo).

**O fluxo, de ponta a ponta (palavras do Luís):**

1. **Cliente inadimplente → "Iniciar recuperação"** (§29.1). Serve para saber que o carro está sendo
   buscado e para gerar o dossiê judicial (§30). **As parcelas continuam vencendo normalmente.**
2. **O carro volta → "Rescindir contrato"** na ficha do contrato: informa-se a **data em que o carro
   voltou** (data-base), **como voltou** (`RETOMADA` pela Azit ou `DEVOLUCAO` pelo cliente) e os
   **custos**. Efetiva na hora, **sem aprovação**, só ADMIN e DIRETOR, depois de uma confirmação que
   lista as consequências. O botão existe em todo contrato Ativo com veículo, com ou sem recuperação
   iniciada e com ou sem parcela vencida (devolução de boa-fé também entra na conta dos 20%).
3. **Corte na data-base.** Parcela com vencimento depois da data em que o carro voltou **não é
   cobrada**, mesmo que a rescisão seja lançada no sistema dias depois e a parcela já apareça como
   vencida. O encargo de atraso também para na data-base.
4. **Todas as cobranças do contrato saem do ar** (as futuras e as vencidas): o que o cliente deve
   passa a ser um número só, o **saldo do acerto**.

**O custo.** Cada custo é um **lançamento de custo do veículo** (`LancamentoCustoAtivo`, o mesmo da
aba Custos da ficha do veículo, §25.7), agora ligado ao contrato, com: tipo (retomada,
guincho/transporte, pátio/diárias, chave/chaveiro, avaria/reparo, pneu/roda, rastreador, limpeza,
documento/despachante, custas e honorários, outro — lista única em `@azit/types`), descrição,
valor, data, fornecedor (texto, opcional), comprovante (foto, orçamento ou nota), **situação**
`ORCADO` ou `PAGO` e **quem paga** `CLIENTE` ou `AZIT`. Não existe cadastro paralelo.

- Lança-se **antes, durante e depois** da rescisão: na ficha do contrato Ativo com veículo, dentro
  da própria janela de rescindir, e na ficha do contrato já rescindido (orçamento que virou nota,
  avaria achada na oficina). Alterar valor/situação/quem paga ou retirar um custo é permitido,
  auditado.
- **Custo orçado entra no acerto** pelo valor orçado, marcado como estimativa (o dossiê judicial
  precisa dele mesmo só orçado). Quando a nota chega, troca-se o valor e o saldo se ajusta.
- **No resultado do veículo** (centro de custo, §4.4-A) custo `ORCADO` aparece na lista mas **não
  soma** no gasto até virar `PAGO` — ainda não saiu dinheiro.
- **Multas do veículo** (ocorrências do §25 deste contrato, responsável = cliente, data do fato até
  a data-base, status *Registrada*) entram sozinhas na dívida. Ao efetivar, a ocorrência vira
  **Repassada** com vínculo à rescisão (`rescisaoId`) e não pode mais ir para fatura. Ocorrência em
  recurso ou aguardando comprovante **não entra** (o acerto avisa quantas ficaram de fora).

**O acerto (altera o item 3 do §29.2; mesma função única `calcularAcertoRescisao`):**

- dívida = parcelas vencidas até a data-base + encargo na data-base + custos do cliente (orçados e
  pagos) + multas do veículo;
- **os 20% abatem a dívida toda** (parcelas, encargo, custos e multas);
- crédito > dívida → **a devolver ao cliente**; dívida > crédito → **saldo remanescente**.

**Depois da rescisão:** lançar, alterar ou retirar custo **recalcula o resultado** com o mesmo
crédito e a mesma data-base. **Não pede aprovação** (decisão Luís); cada ajuste fica na auditoria e
no histórico do saldo, visível na ficha do contrato. Se a devolução ao cliente já foi registrada
como feita, o ajuste é recusado (o dinheiro já saiu) — trata-se à parte.

**Cobrança do saldo remanescente (substitui o placeholder do §29.2):**

- O saldo vira **um boleto único** no Asaas (boleto, não só Pix — é o que se negativa), com
  vencimento em **15 dias úteis** (`adicionarDiasUteis` de `@azit/utils`; feriados ainda não contam —
  placeholder do calendário). Referência `rescisao:<id>`.
- Nasce por **botão** ("Gerar boleto do saldo"), quando os custos estiverem fechados — não sozinho
  na rescisão. Se o saldo mudar antes do pagamento, o boleto é **substituído** pelo valor novo (o
  antigo sai do ar), com novo prazo de 15 dias úteis.
- **Pago** (webhook, Regra 4: fila): o saldo fica quitado, entra no caixa da Carteira como
  lançamento da conta (`SALDO_RESCISAO`) e os custos não podem mais ser alterados.
- **Venceu sem pagamento:** a carteira é avisada e a ficha mostra que o boleto está vencido. A
  **negativação é feita à mão no painel do Asaas**, sobre esse boleto (o Asaas exige CPF, telefone e
  endereço completo do cliente). Negativar pelo sistema é decisão futura.
- Fica fora da régua e do cronograma (o contrato está encerrado).

**Dossiê judicial (§30):** contrato rescindido passa a trazer o acerto completo — parcelas
vencidas, custos um a um (com a marca de orçado) e multas — e os **comprovantes dos custos** como
anexos.

**Fica para depois:**

- **Multas contratuais** da cláusula 12.2 (5% da FIPE quando há dano) e da 12.3 (1% da FIPE por dia
  de atraso na devolução): **não entram agora**; o Luís vai validar (20/11).
- **Cliente que regulariza** e recebe o carro de volta com custos já lançados: como ele paga esses
  custos não foi decidido (hoje ficam só como custo do veículo).
- Pagar guincho e oficina por Contas a Pagar: depende do papel gestor (§18).
- Multa que chega depois da rescisão (fato anterior à data-base): por ora lança-se como custo do
  tipo *outro*; incluir a ocorrência no acerto com um clique é evolução.

---

## 30. Dossiê para cobrança judicial (pedido Luís, 2026-11-04)

> **Contexto.** Quando a recuperação não acontece, o caso vai para o jurídico. Em 10/2026 o dossiê
> do João Gabriel (contrato 2026030012) foi montado à mão: contrato assinado, histórico de pagamentos,
> capturas da conversa de WhatsApp (duas por página, numeradas), relatório do rastreador e o contrato
> social da Azit. O Luís pediu que o sistema gere "aquele artefato em PDF", pedindo ao operador **só
> as capturas do WhatsApp** — o resto o sistema já tem.

**O que o sistema monta (um PDF, nesta ordem):**

1. **Capa com sumário** (contrato, titular, veículo, data de emissão, seções com página inicial) e avisos
   do que faltou.
2. **Contrato assinado** — o PDF da assinatura digital (ZapSign) do contrato ou do contrato-âncora do
   mesmo pacote; para contrato migrado, o PDF do legado (`DocumentoAssinatura` com provedor `legado`,
   ou o PDF anexado ao caso de migração). Sem PDF, entra o instrumento em texto gerado pelo sistema
   (snapshot da formalização) e o dossiê avisa.
3. **Histórico do contrato** (gerado): cliente, contrato, veículo, parcela e composição; pílulas
   (entrada paga, total pago, em atraso desde); tabela entrada + parcelas (vencimento, valor, pagamento,
   valor pago, situação); parcelas a vencer agrupadas depois das 6 primeiras; totais pago e em atraso
   (valor de face) e nota explicando multa/juros do contrato, última parcela paga e desde quando não
   há pagamento. Mesma fonte dos números da ficha (parcelas, `valorEntradaPago`), Regra 7.
4. **Anexo — Comunicações com o cliente**: capa + capturas de tela do WhatsApp, duas por página,
   numeradas em ordem (ordem dos arquivos como enviados pelo operador; o nome do arquivo ordena).
5. **Anexo — Notificação extrajudicial** (opcional, PDF enviado pelo operador; o modelo é feito fora
   do sistema por enquanto — gerar pelo sistema é bloco futuro).
6. **Anexo — Rastreamento Infleet** (opcional, PDF exportado da plataforma; o robô do §25 só importa
   multas, não gera relatório de localização).
7. **Anexo — Contrato social da Azit**: PDF guardado em **Configuração › Documentos da empresa**
   (com descrição, ex.: "Alteração contratual de 30/12/2025"). Sem ele o dossiê sai sem a seção e
   avisa.

Rodapé em toda página: "Dossiê · contrato N · titular — página x de y". Cada geração vira um
`DossieContrato` (quem gerou, quando, páginas, capturas, tamanho, composição com as páginas de cada
seção e avisos), com o PDF em `uploads/dossies/`, auditado (`dossie_gerado`); a ficha do contrato lista
os dossiês gerados para baixar. Gerar de novo não apaga o anterior.

**Mecânica:** as capturas sobem uma a uma (base64, como todo upload do sistema) para uma área de
entrada e são apagadas depois da montagem; as páginas geradas são HTML no padrão visual do Hub
renderizado pelo Chromium que já está na imagem (Playwright); os PDFs são juntados com `pdf-lib`.
Disponível para qualquer contrato que já virou obrigação (ativo ou encerrado por rescisão).

---

## 31. Aprovação por veículo de referência e lista de espera (decisão Luís, 2026-11-03)

> **Contexto.** Estoque curto e leads chegando — muita procura por HB20 sem HB20 disponível. O
> Luís quer aprovar a pessoa **antes** de ter o carro, segurar o aprovado numa lista de espera e,
> quando o carro entrar, atribuí-lo e efetivar o contrato. Até aqui o funil parava no passo 5 da
> jornada (§20): a simulação aceitava valor manual, mas a **Proposta exigia o ativo** e tudo que
> vem depois (Camada 1, cadastro, documentos, análise) pende dela.
>
> **Decisões (Luís, 03/11):** validade da aprovação na fila **60 dias**; cria-se o estado
> **Reservado** do ativo; a fila **sugere o mais antigo** e o operador escolhe. E uma correção
> que vale para TODO o funil: **a análise passa a olhar o veículo** (quilometragem, se é novo na
> operação ou veio de outro contrato, recuperação) — não olhar era um erro.

### 31.1 Veículo de referência ≠ ativo

- **Ativo** é o carro físico: placa, chassi, quilometragem, status de estoque, frota, multas.
- **Veículo de referência** (`VeiculoReferencia`) é só uma descrição com preço, congelada no dia:
  `marca`, `modelo`, `anoModelo`, `fipeCodigo`, `fipeModelo`, `valorFipe`, `fipeReferencia`
  (mês), `consultadoEm`. Não tem placa, não tem status, **não aparece no estoque nem na frota**.
  O valor vem **sempre da consulta FIPE oficial** (`FipeService`, o mesmo da migração §26.11) —
  nunca digitado.
- A referência nasce na **simulação** (passo 4: "escolher o ativo OU informar um modelo de
  referência"; o valor manual livre continua existindo para o que não é carro) e é copiada para a
  **proposta**. Proposta tem `ativoId` OU `referenciaId` — regra de runtime, nunca os dois até a
  atribuição. Simulação por referência usa a variante `carro` do Catálogo (como o valor manual).
- Na tela, o cartão mostra "HB20 1.0 2020 · referência FIPE R$ 62.300" com selo próprio, no lugar
  de "HB20 · TDA5F09". Quando o carro real é atribuído, o ativo entra e a referência **fica no
  histórico da proposta** — é o valor com que a pessoa foi aprovada.
- **Proibido** cadastrar "ativo fictício" sem placa para contornar: sujaria estoque, frota,
  multas e alguém formalizaria um contrato em cima dele.

### 31.2 A análise olha o veículo (toda proposta, não só a da fila)

O dossiê da análise ganha o bloco **Veículo**. Com ativo:

- modelo, ano, placa e idade do carro;
- quilometragem de entrada e origem da compra (locadora / particular / concessionária);
- **novo na operação ou já veio de outro contrato**: quantos contratos anteriores no ativo e o
  desfecho de cada um (encerrado, novado, recuperado, sinistrado);
- valor de venda contra a FIPE do mês e a diferença.

Com referência: "**sem veículo — aprovação por referência FIPE R$ X (modelo, mês)**". Nada é
decidido automaticamente por esse bloco (segue a política §14: é insumo do analista).

### 31.3 Lista de espera

- É a **proposta APROVADA sem ativo** — não há status novo (Regra 7: "na fila", "em conferência"
  e "expirada" são calculados).
- Tela **Comercial > Lista de espera**: pessoa, modelo de referência e valor FIPE, parcela /
  entrada / prazo aprovados, data da aprovação, validade restante, situação. Ordem: **mais antiga
  primeiro** (sugestão; o operador escolhe quem atende).
- **Validade: 60 dias** a partir do parecer favorável — constante única
  `DIAS_VALIDADE_APROVACAO_ESPERA` em `packages/utils` (Regra 16). Expirada: a atribuição exige
  **nova Camada 1** (a consulta do birô vale 30 dias) e passa pela conferência do analista; o
  cadastro e os documentos **não** são refeitos.

### 31.4 Atribuição do veículo e estado Reservado

> **Revisto em 2026-12-16 (§31.7, decisão Luís):** a atribuição da lista de espera passou a ser
> um caso da **confirmação do veículo** do fluxo único. O OK do carro real é uma **aprovação na
> Central** (`confirmacao_veiculo`), não mais a conferência da análise (itens 4 e 6 abaixo ficam
> como histórico); devolvida/reprovada, a proposta volta à fila sobre a mesma referência.

1. O operador abre a proposta na lista e escolhe um ativo **disponível** (busca por modelo/placa).
2. O sistema **reserva** o ativo: `status = RESERVADO`, `reservadoPropostaId`, `reservadoEm`.
   Reservado **não aparece** como disponível para simulação nem para outra atribuição; aparece na
   lista de ativos e na frota como "Reservado · nome do cliente".
3. O sistema **recalcula a oferta com o carro real** (mesmo motor, mesmos parâmetros versionados,
   mesmo prazo/frequência e mesma entrada) e guarda o resultado como **proposta de ajuste**
   (`conferenciaVeiculo`: parcela nova, nº de parcelas, fora de parâmetro, calculado em) — a
   proposta **não é sobrescrita** até a conferência.
4. **Conferência pela análise** (passo curto, minutos — não é análise nova): o analista vê o bloco
   Veículo do carro real e a parcela nova contra a aprovada, e **confirma** ou **devolve**.
   Confirmada → os valores do ajuste entram na proposta, `veiculoConferidoEm` é carimbado, e
   segue para os passos 12 e 13 da jornada (resumo, datas, gerar contrato) como hoje. Fora de
   parâmetro → **alçada**, exatamente como já existe (`foraParametro`). Devolvida → o ativo volta
   a DISPONIVEL, o ajuste é descartado e a proposta volta à fila com os valores de referência.
5. A reserva **cai sozinha** (ativo volta a DISPONIVEL) quando a proposta é cancelada ou devolvida.
   Na formalização o ativo vira EM_CONTRATO como hoje. Formalizar exige `ativoId` — proposta por
   referência **sem conferência confirmada não gera contrato**.
6. O analista é avisado pela notificação de área (Análise) quando um veículo é atribuído.

### 31.5 Pelo lado do estoque (fase seguinte)

Ao cadastrar ou abrir um ativo disponível, mostrar os aprovados que esperam modelo parecido
(mesma marca e modelo). Útil, não bloqueia a primeira entrega.

### 31.6 Ordem de construção

(1) `VeiculoReferencia` + `Proposta.ativoId` opcional + `StatusAtivo.RESERVADO`; (2) busca FIPE
no passo 4 do atendimento e simulação por referência; (3) proposta sem ativo liberada, Camada 1 e
análise iguais; (4) bloco Veículo no dossiê (toda proposta); (5) tela Lista de espera + atribuir
veículo + conferência do analista + notificação; (6) ativos reservados fora da simulação; guarda
na formalização. Marco de validação: lead sem carro aprovado, carro cadastrado, atribuído,
conferido e contrato gerado — ponta a ponta em homolog.

### 31.7 Confirmação do veículo antes da formalização — fluxo único (decisão Luís, 2026-12-16)

> **Contexto.** Pergunta do Luís (16/12): dá para trocar a placa de uma proposta já aprovada?
> Não dava — só a lista de espera (§31.4) recebia carro depois da aprovação, e a primeira
> resposta foi uma regra própria para a troca. O Luís recusou o puxadinho: **um fluxo só para
> todas as situações**. O cliente é aprovado sobre uma **base** (um carro do estoque ou um modelo
> de referência da lista de espera) e, depois de aprovado, **todo** veículo passa por uma
> **confirmação** antes de liberar a formalização.
>
> **Brecha que o fluxo fecha (achada na varredura de 16/12):** o carro de uma proposta aprovada
> não ficava reservado — continuava Disponível, podia ser aprovado para outra pessoa, e a
> formalização só conferia preparação aberta; o segundo contrato passaria por cima do primeiro.
>
> **Decisões (Luís, 16/12):** o OK de carro diferente da base é **sempre uma aprovação na
> Central** (motor único §7.9-A) — inclusive na lista de espera, onde substitui a conferência da
> análise; a troca **não volta para a análise** (o cadastro aprovado não muda com o carro); a
> troca com contrato em *Aguardando assinatura* deixa de existir, porque o contrato só nasce com o
> carro confirmado.

1. **A análise aprova a pessoa sobre uma base.** Base = o carro do estoque escolhido na simulação
   (proposta com `ativoId`) ou o modelo de referência FIPE (`referenciaId`, §31.1). A base **não
   reserva** o carro: ele segue Disponível e pode ser base de outra proposta. Nada muda na
   análise (§14, §31.2).
2. **Depois do parecer favorável, a proposta fica "Aguardando confirmação do veículo"** (situação
   calculada, Regra 7: aprovada sem `veiculoConferidoEm`). Sem confirmação, **nenhuma** proposta
   gera contrato — com placa ou por referência.
   Na liberação o Comercial recebe um aviso: *"Cadastro aprovado — confirme o veículo"* (base
   com carro, leva à proposta) ou *"Cadastro aprovado — cliente na lista de espera"* (base por
   referência e sem carro, leva à Lista de espera) — ajuste do homolog de 17/12.
3. **Confirmar o veículo** (Admin e Operador, no detalhe da proposta e na lista de espera): o
   operador indica o carro que o cliente vai levar — o mesmo da base ou outro do estoque que
   possa ser oferecido (Disponível ou Em preparação, com o alerta do §25.8; nunca Reservado nem
   Em contrato). O sistema recalcula pelo mesmo motor, mesmos parâmetros versionados, mesmo
   prazo/frequência e **mesma entrada em reais**, e compara com os valores aprovados.
   - **Mesmo carro e mesmos valores** → confirmação direta: `veiculoConferidoEm` é carimbado, o
     carro vira **Reservado** para a proposta e ela segue para formalizar.
   - **Carro diferente da base, ou valores diferentes** (carro com outro preço desde a aprovação,
     lista de espera — que sempre troca a referência por um carro real) → **aprovação na
     Central**. O carro escolhido fica **Reservado** para a proposta enquanto o pedido corre; o
     carro da base não é tocado.
   - **Motivo** (obrigatório quando o carro muda): *cliente pediu outro carro* · *carro vendido
     ou indisponível* · *problema no carro* · *carro chegou* (lista de espera) · *outro* (texto).
4. **Aprovação na Central** — tipo de operação **`confirmacao_veiculo`** no catálogo de alçadas
   (papéis, limites e quantas aprovações em Configurações › Alçadas, como os demais). Valor da
   solicitação = **valor de venda do carro escolhido** (padrão provisório, Regra 12). Vale tudo do
   motor: segregação, recomendar, pedir complemento, trilha.
   - **Dossiê:** base e carro escolhido lado a lado (bloco Veículo do §31.2 para cada um; para
     referência, modelo e FIPE), parcela, prazo, entrada e proteção — aprovado × novo —, o motivo,
     a validade restante da aprovação e o aviso **"fora de parâmetro"** quando o carro novo sai da
     política.
   - **Aprovada** → efetivação: os valores novos entram na proposta, o carro escolhido vira o
     `ativoId` (a referência fica no histórico, §31.1), `veiculoConferidoEm` é carimbado e a
     proposta segue para formalizar.
   - **Reprovada ou cancelada** → o carro escolhido é solto (`statusAoSoltarReserva`) e a
     proposta volta a "Aguardando confirmação do veículo" sobre a mesma base, para outra escolha.
5. **Reserva:** o carro só fica preso na confirmação (direta ou pedida). Dois clientes aprovados
   sobre o mesmo carro: **quem confirma primeiro leva**; o outro vê "carro reservado para outra
   proposta" e escolhe outro (pela Central). A reserva cai sozinha quando a proposta é cancelada
   ou expira (§31.3).
6. **Trocar depois de confirmado:** enquanto não houver contrato, "Trocar veículo" refaz o item 3
   com outro carro (sempre pela Central); o carro confirmado só é solto quando a troca é
   aprovada. Depois do contrato gerado não há troca nesta regra; contrato assinado/ativo troca de
   carro por **novação** (§7.7b).
7. **Formalização exige** veículo confirmado e o carro **Reservado para esta proposta**, sem
   pedido de confirmação pendente. Na formalização ele vira Em contrato, como hoje.
8. **Validade e histórico:** a aprovação continua contando **60 dias** do parecer
   (`DIAS_VALIDADE_APROVACAO_ESPERA`); vencida, confirmar exige nova Camada 1 (§31.3). Cada
   confirmação e troca fica no histórico da proposta (base → carro, motivo, quem pediu, quem
   aprovou). Um pedido por vez; trocas livres (padrão provisório, Regra 12). Auditoria:
   `veiculo_confirmado`, `confirmacao_veiculo_pedida`, `proposta_veiculo_trocado` e as decisões
   na trilha do motor.
9. **Avisos:** pedidos chegam a quem tem alçada pela Central; quem pediu é avisado da decisão. A
   notificação de área da Análise ao atribuir carro (§31.4 item 6) deixa de existir.
10. **Na entrada em produção:** propostas já aprovadas e ainda sem contrato aparecem como
    "Aguardando confirmação do veículo" — com o mesmo carro e os mesmos valores, é um clique.
    Propostas da lista de espera com conferência já confirmada contam como confirmadas.

**Entrada na troca de carro (decisão Luís, 16/12):** mantida **em reais** — o valor aprovado não
muda com o carro; o que muda é o saldo parcelado.

---

## 32. Fatura Azit — página pública da fatura, encargo pela Azit e pagamento parcial (decisão Luís, 2026-11-09/10)

Fonte: documento interno **"Módulo de Faturamento e Cobrança — Azit Hub V1.0"** (código FAT,
02/11/2026) + decisões do Luís em 09–10/11 sobre o protótipo (artefato *Fatura Azit*, cinco
cenários). Onde o FAT e este doc divergem, vale o que está aqui; o FAT fica como referência de
origem.

> **Revisão 2026-11-14 (homologação do protótipo pelo Vicente em 13/11 + decisões do Luís):** o
> Vicente percorreu o protótipo v2 (artefato *Fatura Azit · várias em aberto*) com um roteiro de
> 127 passos, 21 divergências e 25 melhorias (planilha *Homologação Fatura Azit · Roteiro de
> testes*). Resultado consolidado no **protótipo v3** (https://claude.ai/artifact/QF2rdPR1PTmQN5Etcn5M8g)
> e nas decisões marcadas **(14/11)** ao longo desta seção: mínimo do parcial pelo FAT (35% do valor
> de face ou R$ 200, o maior), atualização só a partir do último pagamento, regra para mais de uma
> fatura em aberto (§32.6-A), bloco de pagamento no topo da página, link abrindo na lista,
> comprovante com hora e identificador do Pix, fatura única com recebedores diferentes (split).

### 32.1 O que muda e o que não muda

| Tema | FAT v1.0 pedia | Decisão (Luís) |
|---|---|---|
| Página da fatura | Página web pública "Fatura Azit" com itens, PIX/QR, PDF, status ao vivo | **Sim.** Substitui a página do Asaas (`invoiceUrl`) em tudo que vai ao cliente |
| Régua | D-5/D-1 preventivos; D+1/3/5/10/15 | **Não.** Fica a nossa: lembretes §28 (D-2, D0) e POP §23 a partir do D+1; bloqueio pela Regra 6 |
| Papel do Asaas | Passivo: gera PIX e devolve webhook | **Sim.** O Azit calcula encargo e saldo; o Asaas só emite a cobrança do valor que o Azit manda. Troca de plataforma será estudada — o gateway fica atrás de uma interface, nada da regra conhece o Asaas |
| Pagamento parcial | Cliente digita valor livre, mínimo R$ 200 e/ou 35% | **Parcial com mínimo** (parâmetro FAT004). Em 10/11 ficou 50% do saldo; **em 14/11 voltou ao FAT: o maior entre 35% do valor de face e R$ 200**, nunca sobre o saldo atualizado (§32.6). Valor livre, não |
| Cascata de baixa | Lista ordenada parametrizável + rateio proporcional no nível | **Sim** (substitui a ordem fixa do §7.3) |
| Crédito do cliente (pagamento a maior) | Carteira de crédito abatida na próxima fatura | **Depois.** Fora desta entrega; a sobra é só exibida |
| E-mail | Canal da régua junto com WhatsApp | **Sim**, entra como canal |
| Itens "Principal, Comissão, Proteção, Acordos" | — | "Comissão" era exemplo do FAT. Os itens são os da fatura real (§32.3) |

O que **não** muda: Regra 1 (Asaas executa, Azit controla — agora com menos no Asaas), Regra 4
(webhook assíncrono), Regra 7 (status e encargo calculados, não gravados), Regra 15 (fuso),
Regra 16 (encargo e cascata numa função só, em `packages/utils`), §27.2 (só produto é linha).

### 32.2 A página pública

- Endereço `fatura.azitmove.com.br/<token>`. **Token da fatura**: longo, aleatório, gerado na
  emissão (`Fatura.tokenPublico`), dá acesso só àquela fatura, sem login, e **não expira**: em
  aberto mostra a cobrança; paga, vira comprovante. Não há "gerar novo link" na operação; só o
  administrador regenera (vazamento), e o link antigo passa a responder "fatura indisponível".
- **É a primeira página pública do sistema.** O SPA continua 100% autenticado (doc 04). A Fatura
  Azit é um **app mínimo separado**, servido pelo mesmo backend por rotas públicas próprias:
  `GET /publico/faturas/:token` (projeção só com o que a página mostra — primeiro nome do
  titular, nº da fatura, conta, itens, recebidos, saldo, PIX) e
  `POST /publico/faturas/:token/pagar-parcial`. Nenhuma rota do app autenticado é exposta e o
  domínio público não compartilha sessão com o `app`. Limite de requisições por token e por IP.
- **Dados pessoais na página (decisão Luís 2026-11-11):** qualquer pessoa com o link abre a página, então
  ela mostra só **primeiro nome**, **placa do veículo** e **CPF mascarado** (`***.456.789-**`). Nunca
  endereço, telefone, e-mail ou CPF completo. A projeção pública exclui esses campos na origem.
- **Fatura do modelo antigo (`modeloEncargo = ASAAS_NATIVO`) na F1 (decisão Luís 2026-11-11):** enquanto
  o encargo é nativo do Asaas, o **total da página é o valor da cobrança no Asaas** (é o que o PIX
  cobra); a conta nossa (§7.2) serve só para compor as linhas de encargo. A partir da F2, nas faturas
  AZIT, inverte: o total é o nosso e o Asaas recebe o valor.
- **Domínio (decisão Luís 2026-11-11):** `fatura.azitmove.com.br` em produção (DNS → EasyPanel, pelo
  Luís). Em homolog, subdomínio provisório do mesmo padrão (`fatura-hml.azitmove.com.br`); em dev, porta
  local do app. O endereço-base é parâmetro de ambiente do backend (`FATURA_PUBLICA_URL`), nunca montado à mão.
- **"Tempo real" significa:** a página é montada a cada abertura a partir do banco (nada é
  arquivo gerado); encargo é calculado pelo dia de hoje no fuso do Brasil; pagamento entra pelo
  webhook e aparece ao recarregar; com a página aberta, ela consulta o saldo a cada ~30 s e muda
  sozinha para *Paga*.
- **Disponibilidade:** a fatura fica disponível ao cliente **5 dias antes do vencimento** (como
  sempre foi na operação; confirmado 14/11). Antes disso o link ainda não é enviado.
- **Blocos, nesta ordem** (protótipo v3, decisão 14/11 — o v2 de 10/11 tinha o Pix no fim e o
  Vicente mediu duas a três telas de rolagem até ele no celular): **cabeçalho** navy com marca, nº
  da fatura, conta e placa, saudação pelo primeiro nome, situação (Em aberto / Vence hoje /
  Vencida / Paga parcialmente / Paga), valor grande (**"Total a pagar"**; quando já houve parcial,
  a linha "Você já pagou R$ X desta fatura" logo abaixo) e vencimento; **Pagar** logo abaixo do
  cabeçalho — valor, **"Copiar código Pix" como ação principal**, QR Code recolhido ("para pagar
  por outro aparelho"), nome e CNPJ do recebedor e validade do código; ações **Pagar outro valor**
  e **Ver fatura em PDF**; **Valores já recebidos** (só se houver — cada Pix expande e mostra o que
  quitou, com hora e identificador da transação); **Itens da fatura** (linhas do §32.3, encargos no
  fim, total); rodapé com contrato, CPF mascarado, **botão "Falar com a Azit no WhatsApp"** e
  aviso de saldo atualizado a cada abertura. Paga: caixa verde "Fatura paga", com **data, hora e
  identificador do Pix**, os encargos pagos listados entre os itens (para a soma fechar com o
  total pago) e **Baixar comprovante em PDF**.
- **Três rótulos de valor, e só esses:** "Total a pagar" (fatura), "Total em aberto" (conta, com
  "Vencido" e "A vencer" em linhas separadas quando há dos dois) e "Total pago".
- **Textos para o cliente, nunca internos:** "Pix de R$ 600,00 pronto. Copie o código ou leia o
  QR.", "Recebemos R$ 600,00. Faltam R$ 472,43 desta fatura." Nada de "gateway", "webhook",
  "cobrança atualizada". Na janela de outro valor, o aviso muda com a situação: fatura a vencer
  diz "se o restante não for pago até o vencimento, passa a ter multa e atualização"; vencida diz
  "o que ficar em aberto continua com atualização por dia de atraso".
- **Erros com orientação:** link inválido ou regenerado → "Não encontramos esta fatura", sem
  revelar nada da conta, com o WhatsApp; falha ao gerar o Pix → a fatura carrega com o valor,
  "Tentar de novo" e o WhatsApp; o saldo não muda por causa da falha.
- **PDF (D-20 do Vicente):** dois documentos, gerados pela mesma projeção da página — a **fatura**
  (itens, encargos do dia, Pix copia-e-cola e validade) e o **comprovante** (itens, encargos pagos,
  pagamentos com data, hora e identificador). Não existe "extrato de faturas em aberto".
- Nomes que o cliente lê (vocabulário 24/10, sem "juros"/"taxa"): **"Multa por atraso"** ("2%
  sobre o saldo em atraso, cobrada uma única vez") e **"Atualização por dias de atraso"** ("1% ao
  mês, proporcional: N dias desde o vencimento/desde o pagamento de dd/mm, só sobre R$ X · muda a
  cada dia"). Multa já quitada aparece como "R$ 0,00 (paga)". O mesmo nome de item vale na lista de
  itens, no detalhe do pagamento e no PDF.

### 32.3 Itens da fatura — de onde vêm as linhas

A página **não monta produto**: ela renderiza os `ItemFatura` da fatura, classificados pela
mesma função que a carteira usa (`chaveProdutoItemFatura`, §27.2, Regra 16). Em concreto:

- `PRINCIPAL` da parcela do veículo → **Compra Parcelada — <modelo>**, "Parcela n de N";
- `SERVICO` **Proteção veicular** → **linha própria**, como já é gravado desde 18/08 (a parcela
  que embute proteção gera DOIS itens: PRINCIPAL = nominal − proteção, SERVICO = proteção). Na
  página ela aparece separada, com seu valor, nunca "incluída" no texto da parcela. Para o total
  devido vale o §7.3: a soma dos itens é o nominal da parcela — a proteção não é somada de novo;
- `PRINCIPAL` de contrato de reembolso → **Reembolso Parcelado — <objeto>**;
- cota de item de origem ACORDO → **Acordo de pagamento**, "Parcela n de N";
- `INTERMEDIARIA` → parte da Compra Parcelada, linha "Entrada — parcela intermediária";
- outros `SERVICO` do Catálogo (Taxa de boleto e PIX, Clube) → linha própria pelo nome;
- **encargo** não é item gravado: é linha calculada na hora (§32.4).

Fatura de contrato migrado do legado (§26) segue a mesma regra sobre os itens que tem.

### 32.4 Encargo calculado pela Azit (evolução do §7.2)

- Fórmula continua a do §7.2 (`calcularEncargoAtraso`, uma só, em `packages/utils`), com os
  percentuais vindos do contrato como hoje. O que muda é **quem aplica**: a Azit calcula e **manda o
  valor exato** para a cobrança; a cobrança no gateway nasce **sem** multa/juros nativos.
- **Base = saldo nominal remanescente** da fatura (RFAT-04 do FAT): o que já foi amortizado em
  parcial não gera encargo novo.
- **Multa única** (RFAT-05): 2% sobre o saldo nominal no primeiro cálculo em atraso; quitada num
  parcial, não volta. A atualização diária continua sobre o que resta.
- **Atualização reinicia a cada pagamento (D-03 do Vicente, 14/11):** depois de um pagamento, os
  dias de atraso para a atualização contam **a partir da data desse pagamento**, sobre o saldo que
  ficou — nunca de novo desde o vencimento. Exemplo conferido: fatura de R$ 1.049 vencida em
  02/11, R$ 540 pagos em 07/11 (quitaram multa R$ 20,98 + atualização de 5 dias R$ 1,75 + proteção
  + acessórios + R$ 167,27 do principal); em 09/11 correm **2 dias** sobre R$ 531,73 = R$ 0,35, total
  R$ 532,08. O protótipo v2 recontava os 7 dias (R$ 532,97) e foi reprovado nesse ponto.
  Encargo lançado e não coberto por um parcial fica pendente e entra no próximo cálculo; não há
  multa nova.
- ~~Quando o dia vira, o valor da cobrança no gateway é atualizado para o total de hoje.~~
  **Substituído em 2026-11-15 pelo Pix sob demanda (§32.4-A):** a fatura do modelo AZIT não tem
  cobrança pré-criada para atualizar; o Pix nasce na hora, com o valor do dia. O que o cliente vê
  na página e o que o Pix cobra continuam sendo sempre o mesmo número.
- Conciliação: a "Opção 2" atual (excedente pago = encargo do Asaas) **deixa de valer** para
  faturas emitidas neste modelo; o encargo passa a ser alocado pela cascata (§32.5) e fica
  registrado por pagamento. Faturas antigas (cobrança com encargo nativo) continuam no modelo
  antigo até liquidar — a fatura carrega qual modelo usa (`modeloEncargo`).

### 32.4-A Pix sob demanda — a cobrança deixa de nascer com a fatura (decisão Luís, 2026-11-15)

**O que muda.** Até aqui cada fatura fechada (D-5) criava uma cobrança no Asaas, e "parcela =
fatura = cobrança real" (decisão 20/10). Para as faturas do modelo **AZIT** isso deixa de valer:
a fatura fecha e fica disponível **sem cobrança no gateway**. O Pix é criado **no momento em que o
cliente vai pagar**, com o valor exato escolhido (uma fatura, várias "da mais antiga até…", ou
outro valor), válido **até as 23h59 do dia** (fuso do Brasil, Regra 15) — exceção desde 22/11: o
Pix que vai no lembrete de quem tem uma fatura só vale até 23h59 do **dia do vencimento**
(§28.6). Origem: o Vicente apontou
que pagar duas faturas exigia uma terceira cobrança e a conciliação das duas originais; o Pix
dinâmico torna a cobrança descartável.

**Intenção de pagamento.** É o registro do Azit para "o cliente pediu um Pix de R$ X para a conta
Y": conta, valor, as faturas que o valor pretende cobrir (retrato do momento), validade, origem
(página pública ou operador), identificador e copia-e-cola devolvidos pelo gateway, situação
(ATIVA, PAGA, EXPIRADA, SUBSTITUIDA). A referência enviada ao gateway é `intencao:<id>`. No modo
**cobrança** o webhook volta por ela; no modo **QR estático** (padrão, abaixo) volta pelo
**identificador do QR**, que é o identificador guardado na intenção.

- **Reuso:** pedir de novo o mesmo valor para a mesma conta no mesmo dia devolve a intenção ativa
  **daquele valor**; não cria outra. Há teto de **valores distintos** por conta por dia (padrão
  provisório: 10, Regra 12) para a página pública não virar fábrica de cobranças; voltar a um
  valor já pedido no dia não conta de novo.
- ~~**Uma ativa por vez:** criar uma intenção de outro valor marca a anterior como SUBSTITUIDA e
  cancela o Pix dela no gateway.~~ **Várias ativas, uma por valor (decisão Luís, 2026-11-15, à
  noite — substitui "uma ativa por vez"):** gerar um Pix novo **não cancela** os anteriores. Até
  pagar, o cliente pode mudar de ideia e voltar a uma opção que já tinha gerado; o código dela
  continua valendo. Nada é cancelado nem marcado na criação.
  - **Quem cancela é o pagamento:** quando um pagamento é baixado na conta, **todas as outras**
    intenções ativas daquela conta deixam de valer (situação SUBSTITUIDA — é o único uso que
    restou para ela) e os Pix são cancelados no gateway **pela fila**, fora do caminho do webhook:
    os valores delas já não correspondem ao que se deve.
  - **Virada do dia:** um job expira **todas** as ativas e cancela os Pix, como antes.
- **O dinheiro manda, a intenção só anuncia.** Se um Pix de intenção cancelada ou expirada for
  pago mesmo assim (corrida entre cancelar e pagar), ou se o cliente pagar **duas** intenções
  antes do cancelamento, cada valor **é aceito** e aplicado pela regra normal na data do
  pagamento: o segundo cai na próxima fatura em aberto ou, se não houver, fica registrado como
  excedente (§32.5). Nunca se recusa nem se devolve dinheiro automaticamente.

**Como o Pix nasce no gateway — QR estático com valor (decisão Luís, 2026-11-15, noite).** O Pix
sob demanda passa a ser um **QR Code estático com valor**, e não mais uma cobrança Pix seguida da
consulta do código.

- **Por quê (medido no homolog em 15/11):** no ambiente de teste do Asaas a cobrança nascia em
  ~0,7 s, mas a consulta do código Pix dela não respondia nem em 30 s — toda intenção falhava e a
  cobrança era removida. O "dinâmico" do Asaas não dava nada em troca (não deixa mudar o valor
  mantendo o código); era usado só por reaproveitar a cobrança.
- **O que é pedido ao gateway, em UMA chamada:** QR com o **valor exato**, **pagamento único**,
  **validade até 23h59 do dia** (fuso do Brasil, Regra 15), descrição curta e a referência
  `intencao:<id>`. A resposta já traz o copia-e-cola e a imagem. **Não se cria cobrança nem
  cadastro de cliente** no gateway para gerar o Pix.
- **Quem recebe:** a **chave Pix ativa** da conta da Azit no gateway (a primeira ativa). Sem chave
  ativa não há Pix: a geração falha com erro claro ("Pix indisponível") e Configurações ›
  Faturamento mostra o aviso com o motivo.
- **Baixa:** ao receber, o gateway **cria sozinho** uma cobrança já recebida, que traz o
  identificador do QR. É por esse identificador que o pagamento é ligado à intenção; a referência
  `intencao:<id>` pode não vir copiada e **não é condição**. O pagador que o gateway registra
  nessa cobrança (dados importados do banco de quem pagou) **não é usado para nada**: não cria nem
  altera titular ou cliente, e quem paga pode ser um terceiro.
- **Cancelar** (virada do dia, outras ativas depois de um pagamento, operação que muda a dívida):
  antes de apagar o QR, pergunta-se ao gateway se ele já recebeu; se recebeu, **não apaga** e o
  pagamento é baixado ("o dinheiro manda").
- **Aviso do gateway ao cliente:** como não existe cobrança aberta em nome do cliente, o gateway
  **não avisa o cliente** a cada Pix gerado. Isso resolve, para o modelo AZIT, o receio do aviso
  em dobro (§32.12 item 10). Continua valendo que alguém precisa avisar o cliente da fatura
  (lembretes do §28, pendência 8 do §32.10).
- **Sem desvio:** o recebimento de um QR de intenção vai **só** para a baixa da conta
  (idempotente pelo id do pagamento). Não passa pela conciliação de fatura do modelo antigo, não
  entra como "Pix recebido na chave sem fatura" (proposta de 31/10, ainda fora desta branch: quando
  entrar, vem **depois** desta identificação) e não aparece como divergência
  na conferência com o gateway (§27.9), que parte das faturas que têm cobrança.
- **Modo do Pix é parâmetro versionado** (Configurações › Faturamento, §32.8): **ESTATICO**
  (padrão) ou **COBRANCA** (o anterior, mantido como opção de volta). Trocar o modo vale para os
  Pix gerados dali em diante; os já gerados seguem pelo modo em que nasceram.

**Baixa pela conta.** O pagamento recebido é **da conta**, não de uma fatura: aplica-se fatura a
fatura, da mais antiga para a mais nova (§32.6-A), com a cascata do §32.5 dentro de cada uma,
calculando o encargo na **data do pagamento**. O resultado são os `PagamentoFatura` e
`AlocacaoPagamento` do §32.5, um por fatura tocada, todos ligados à mesma intenção.

**Encargo sem estado gravado (Regra 7).** Multa lançada, atualização já paga e "desde quando
conta a atualização" (§32.4) não são colunas: saem de **refazer a conta** sobre os itens da fatura
e os pagamentos registrados, numa função única em `packages/utils` (Regra 16) usada pela página,
pela baixa e pela ficha. O motor do protótipo v3 é a referência, com os números conferidos pelo
Vicente.

**Gateway atrás de interface.** O domínio fala com `GatewayPix` (criar Pix de valor X com
validade e referência; cancelar; consultar; ler o webhook; dizer qual chave recebe). A
implementação de hoje é o Asaas, em dois modos: **QR estático com valor** (padrão) e cobrança
avulsa PIX com vencimento no dia, **sem multa nem juros nativos**; trocar por um banco no padrão
do Banco Central (Itaú foi avaliado em 15/11) ou acrescentar split (§32.8) é trocar a
implementação, não a regra. Nada fora do adaptador conhece o Asaas.

> **Decisão 2026-11-17 (Luís):** não seguimos com o Itaú; o desenho continua com o Asaas.

**O que NÃO muda:** entrada de contrato (`ativacao:`), entrada de acordo (`acordo:`), recebimento
de novação (`novacao:`) e crédito avulso continuam com cobrança própria e fluxo próprio. Faturas
já emitidas no modelo antigo (`ASAAS_NATIVO`) seguem com a cobrança que têm até liquidar (§32.4 e
regra de 21/10: cobrança vencida, de hoje ou de amanhã não se apaga). A migração do legado (§26)
não é tocada.

**Chave de virada.** Parâmetro em Configurações › Faturamento, **desligado por padrão**: ligado,
as faturas que fecharem dali em diante nascem AZIT. Nada muda em produção até o Luís ligar.

**Consequências que precisam de decisão antes de ligar em produção** (pendências 8 e 9 do §32.10):
(a) hoje quem avisa o cliente da fatura é o **próprio Asaas**, porque a cobrança nasce no D-5 e o
cadastro do cliente lá não desliga as notificações; sem cobrança pré-criada o Asaas não avisa
ninguém, e os lembretes do §28 passam a ser pré-requisito; (b) conta com faturas dos dois modelos
em aberto ao mesmo tempo. Até decidir, o padrão provisório é: a fatura antiga é paga pela cobrança
que já tem, sozinha, e as opções "da mais antiga até…" e "outro valor" só aparecem quando todas as
faturas em aberto da conta são AZIT.

### 32.5 Cascata de baixa parametrizável e rateio (substitui a ordem fixa do §7.3)

- Parâmetro **FAT003**, lista ordenada editável em Configurações › Faturamento, padrão:
  **1º Encargos** (multa, atualização) → **2º Proteção veicular** → **3º Acessórios** (cotas de
  acordo, Reembolso Parcelado, outros serviços) → **4º Principal** (parcela do veículo,
  intermediária). Sem `if` de ordem no código: o motor percorre a lista.
- **Rateio proporcional no nível** (RFAT-03): se o dinheiro acaba no meio de um nível, cada item
  daquele nível recebe na proporção do seu saldo. Último item do nível absorve o centavo.
- Cada pagamento gera `PagamentoFatura` (valor, data, origem: gateway/conferência) e suas
  `AlocacaoPagamento` (item ou encargo, valor, nível) — é isso que a página mostra em "o que este
  valor quitou" e que a ficha do titular mostra ao operador. Parcela coberta por inteiro é baixada
  como hoje; coberta em parte fica em aberto com o alocado registrado.
- Pagamento acima do saldo: a sobra fica **registrada** no `PagamentoFatura` (`valorExcedente`) e
  aparece na página como informação. Virar crédito é fase posterior; nada é criado agora.

### 32.6 Pagamento parcial com mínimo

- Botão **"Pagar outro valor"** só em fatura em aberto. **Mínimo (FAT004, decisão 14/11, pelo
  FAT):** o **maior** entre **35% do valor de face da fatura** e **R$ 200**. O percentual é sobre
  o valor de face (soma dos itens na emissão), **nunca sobre o saldo atualizado** — o Vicente
  mostrou que "50% do saldo" a cada parcial nunca liquida a fatura. Na fatura de R$ 1.049 o mínimo
  é R$ 367,15, no primeiro parcial e nos seguintes. **Exceção:** o pagamento que **liquida** a
  fatura pode ser menor que o mínimo; quando o saldo já é menor ou igual ao mínimo, a página não
  oferece "outro valor", só o total. Acima do que se deve não aceita ("para pagar tudo use R$ X").
  Atalhos: mínimo / 75% / total. O campo formata em reais enquanto o cliente digita e o botão só
  ativa com valor válido.
- Confirmado, o Azit cria uma **intenção de pagamento** do valor escolhido (§32.4-A) e mostra o
  Pix dela. Recebido o webhook, aplica a baixa pela conta; para pagar o resto, o cliente abre o
  mesmo link e a página gera o Pix do saldo do dia. (Texto de 10/11 falava em atualizar o valor de
  uma cobrança fixa; substituído em 15/11.)
- Quantidade de parciais por fatura: **livre até quitar** como padrão provisório (Regra 12);
  pendência 32.10 para teto.
- **O parcial vale só para fatura (decisão 2026-11-15, Luís).** Entrada de contrato (§4-A.3),
  entrada de acordo (§7.7) e recebimento inicial de novação (§7.7b) **não aceitam pagamento em
  parte**: abaixo do valor inteiro, nada é ativado nem efetivado, o recebimento é registrado e a
  Carteira é avisada (notificação de FALHA) para tratar à mão.
- Situação da fatura com parcial: continua pelo cálculo de runtime (Regra 7) — `vencida` ou
  `em aberto` conforme a data, com `valorPago` parcial; a página rotula "Paga parcialmente".

### 32.6-A Mais de uma fatura em aberto na mesma conta (decisão Luís 2026-11-11, fechada em 14/11)

Caso que motivou a regra: cliente pagou a fatura mais nova por um boleto antigo do Asaas e deixou
a vencida para trás. O FAT v1.0 não trata; o protótipo v2 propôs e o Vicente aprovou (D-06).

- **O pagamento quita sempre a fatura mais antiga primeiro.** Qualquer valor recebido na conta é
  aplicado fatura a fatura, da mais antiga para a mais nova, com a cascata do §32.5 dentro de
  cada uma. Não existe forma de pagar só a mais nova, nem de pular uma fatura.
- **O link abre na lista "Suas faturas"** quando há mais de uma em aberto (decisão 14/11; o modo
  "direto na mais antiga" fica como alternativa não usada). A lista mostra o total em aberto, com
  "Vencido" e "A vencer" separados, os cartões na ordem (a mais antiga com "Pague esta primeiro",
  a segunda com "Paga junto com a de dd/mm", da terceira em diante "Paga junto com as anteriores")
  e uma linha explicando o motivo: é assim que a dívida mais velha para de gerar atualização.
  Com uma fatura só em aberto, o link abre direto nela (quando o cliente quita as antigas e sobra
  uma, o mesmo link passa a abrir nela).
- **Opções de pagamento sempre "da mais antiga até…":** só a mais antiga; as 2 mais antigas; …;
  todas. **Padrão marcado (S-04): da mais antiga até a última que está vencida ou vence hoje.** A
  fatura que ainda vai vencer fica disponível na lista, mas desmarcada.
- **No detalhe de uma fatura que não é a mais antiga**, o Pix já vem com as anteriores incluídas e
  o cabeçalho avisa que o total inclui a vencida de dd/mm; há a opção de pagar primeiro só a mais
  antiga. Os itens aparecem agrupados por fatura, com subtotal.
- **"Pagar outro valor" com mais de uma em aberto (D-07, opção A, decisão 14/11):** só conta,
  para esta regra, fatura **vencida ou que vence hoje**. Com **uma única** vencida, o parcial
  dela continua liberado pelo FAT004, mesmo com a próxima já disponível (ela aparece 5 dias antes
  de vencer, então quase todo cliente em atraso teria duas em aberto e perderia o parcial). Com
  **duas ou mais** vencidas, o mínimo é a **mais antiga inteira** e o que passar disso abate a
  seguinte, na ordem. O máximo é sempre o total em aberto da conta.
- Depois de um pagamento, a página diz o que aconteceu em linguagem do cliente: "Recebemos
  R$ 1.272,43. Fatura de 02/11 quitada. Faltam R$ 849,00 da fatura de 09/11."

### 32.7 Como a fatura chega ao cliente — e como o operador manda

- **Automático:** o link da Fatura Azit entra no lugar do `invoiceUrl` no §28 (D-2 e D0) e na
  1ª notificação da POP (§23). **E-mail** passa a ser canal dos mesmos momentos, com o mesmo texto
  e o mesmo link, quando o titular tem e-mail; o "sem dobro" do §28 vale para os dois canais.
- **Manual, pelo operador** (pedido Luís 10/11): o link é atributo da fatura, logo aparece onde a
  fatura aparece:
  - **Ficha do titular › fatura** (lugar principal): **Copiar link** e **Enviar pelo WhatsApp** —
    abre `wa.me/<telefone do titular>` com a mensagem pronta (nome, valor, vencimento, link); sai
    do aparelho do operador e **não depende da Meta**. Fica registrado na fatura "link enviado por
    <usuário> em <data>" (`EnvioLinkFatura`, sem prova de entrega). Na lista de faturas da ficha,
    "Copiar link" como ação de linha.
  - **Caso de cobrança (POP)**, no dossiê, para a fatura em atraso — mesmas duas ações.
  - **Carteira**: não repete a ação; leva à ficha.
  - Com o lembrete automático ligado para o titular, a tela avisa "lembrete automático sai no
    D-2/D0" antes do envio manual.

### 32.8 Parâmetros (Configurações › Faturamento)

| Código | Parâmetro | Padrão provisório |
|---|---|---|
| FAT001 | Multa por atraso | 2% (vem do contrato; parâmetro é o padrão de novos contratos) |
| FAT002 | Atualização por dia de atraso | 1% a.m. pro-rata (idem) |
| FAT003 | Cascata de baixa | Encargos → Proteção → Acessórios → Principal |
| FAT004 | Mínimo do pagamento parcial | **35% do valor de face ou R$ 200, o maior** (14/11; dois campos: percentual e piso) |
| FAT007 | Pagamento a maior | Só registrar (crédito desligado) |
| — | Modo do Pix sob demanda (§32.4-A) | **ESTATICO** (QR estático com valor); alternativa **COBRANCA** (cobrança Pix + consulta do código) |

FAT005/FAT006 (régua do FAT) **não existem**: a régua é a do §28/§23. Os parâmetros ficam em
**Configurações › Faturamento** (D-14 do Vicente), versionados (`ParametroFaturamento`), e a
homologação deles é pela tela do operador, não pela página do cliente.

**Recebedores (D-17 do Vicente, decisão 14/11): fatura única, recebedores diferentes.** O cliente
vê e paga uma fatura só; a parte da **Proteção veicular** é repassada à empresa da proteção no
mesmo Pix (split no gateway, quando implementado — faz parte da implementação do split payment,
não desta seção). Na página, o recebedor exibido perto do Pix é a Azit Move (nome e CNPJ) e o
rodapé do PDF informa a empresa da proteção. Nomes e CNPJs no protótipo são ilustrativos.

### 32.9 Modelo de dados (resumo)

`Fatura.tokenPublico` (único), `Fatura.modeloEncargo` (ASAAS_NATIVO | AZIT), `PagamentoFatura`
(faturaId, valor, data, origem, gatewayPaymentId, valorExcedente), `AlocacaoPagamento`
(pagamentoId, itemFaturaId | encargo, tipoEncargo, valor, nivel), `EnvioLinkFatura` (faturaId,
usuarioId, canal, data), `ParametroFaturamento` (versões, com cascata em JSON ordenado e
`modoPix` ESTATICO | COBRANCA),
`IntencaoPagamento` (contaId, valor, faturas pretendidas em JSON, validoAte, origem, situação,
gatewayId — identificador do QR estático ou da cobrança, conforme o modo —, payload do copia-e-cola; `PagamentoFatura.intencaoId` liga cada baixa à intenção). O
`asaasInvoiceUrl` do §28.2 **não é mais necessário** no fluxo novo (fica para faturas antigas).

### 32.10 Pendências (decisão do Luís antes da fase correspondente)

1. ~~Piso em reais para o parcial?~~ **Decidido 14/11:** R$ 200, junto com os 35% do valor de
   face (FAT004, §32.6).
2. Teto de parciais por fatura? — F3. (Com o mínimo sobre o valor de face, a fatura liquida em no
   máximo três pagamentos; o teto perde urgência.)
3. Texto das mensagens (WhatsApp manual, e-mail, lembretes com o link novo) — jurídico/V4.
4. Crédito do cliente: estrutura contábil — fase posterior (FAT pendência 1).
5. Como a proteção reage a parcial que não a cobre (cenário C do FAT: "pode ser suspensa") —
   hoje a proteção é operada pela Azit; decidir se parcial sem cobrir a proteção gera aviso ou
   nada. Até lá: só aviso na ficha. (Com o mínimo de 35%/R$ 200 e a cascata, a proteção é sempre
   coberta pelo primeiro parcial; o caso só existe para pagamento fora da página.)
6. Split do Pix entre Azit Move e a empresa da proteção (D-17): nomes, CNPJs e o que o cliente vê
   como recebedor no app do banco — na implementação do split payment.
7. Testes de pagamento com o Asaas em ambiente de teste antes de liberar a F2 (D-16 do Vicente).
8. **Quem avisa o cliente quando o Asaas parar de avisar** (§32.4-A): lembretes do §28 por e-mail
   (o módulo de e-mail do doc 06 §12 já existe, aguardando homolog) e por WhatsApp (Meta, parado),
   ou envio manual pelo operador enquanto isso. Pré-requisito para ligar a chave em produção.
   **Atualização 15/11 (QR estático, §32.4-A):** no modo ESTATICO o Asaas não tem cobrança em
   nome do cliente e portanto não o avisa de nada — some o risco de aviso em dobro, e o aviso da
   fatura passa a ser **só** dos lembretes do §28 (que continuam pré-requisito).
   **Atualização 17/11 (WhatsApp sai do sistema, §28):** os lembretes automáticos pelo sistema
   não vão existir. Quem avisa o cliente passa a ser decidido na integração com o CRM da V4; até
   lá o único aviso é o **operador mandar o link pela ficha**. Continua sendo pré-requisito para
   ligar a chave em produção: sem aviso automático, ligar a chave significa mandar o link à mão a
   cada fatura — decisão do Luís.
   **Atualização 21/11:** o módulo de WhatsApp volta ao homolog (§28, revisão de 21/11); se subir
   para produção, os lembretes D-2/D0 voltam a ser o aviso automático da fatura.
9. **Transição das faturas já emitidas** (§32.4-A): ficam no modelo antigo até liquidar (padrão
   provisório) ou o operador converte a conta, apagando as cobranças antigas? Contas em atraso
   ficam mistas por mais tempo.
   **DECIDIDO (Luís, 26/11): ficam no modelo antigo até liquidar, sem conversão.** Caso que levou à
   decisão: fatura que fechou no D-5 (21/11) antes de a chave ser ligada (22/11) saiu no modelo
   antigo, sem "Pagar outro valor". Conta com fatura antiga **fechada** em aberto é mista: nem as do
   modelo novo oferecem parcial até a antiga ser paga.
10. Teto de intenções de pagamento por conta por dia (provisório: 10).

### 32.11 Ordem de construção e homologação

- **F1 — Página + link:** token na fatura, app público, projeção da fatura (itens pelo §32.3),
  PIX do saldo, PDF, situação ao vivo, Copiar link / Enviar pelo WhatsApp na ficha, link no §28 e
  na 1ª da POP. Encargo ainda calculado como hoje para exibir. Marco: cliente abre, paga o total
  pelo QR, página vira comprovante; operador manda o link pela ficha.
  > **Construída em 2026-11-11 (branch `feat/fatura-azit`)**: `Fatura.tokenPublico` (64 hex,
  > gerado por `novoTokenFatura` nos três pontos de emissão; migração preenche o histórico),
  > `Fatura.modeloEncargo` (ASAAS_NATIVO por padrão), `EnvioLinkFatura`; rotas públicas
  > `GET /publico/faturas/:token`, `/:token/situacao` (polling) e `/:token/pdf`, com limite por
  > IP/token em memória; app `apps/fatura` (Vite + React, serviço `fatura` no Swarm, imagem
  > `azit-fatura`); ações na ficha do titular (linha + modal) e no caso de cobrança da régua
  > (`LinkFaturaAcoes`). O total da página no modelo ASAAS_NATIVO vem do payload PIX da
  > cobrança (campo 54) quando o Asaas responde; senão, da conta nossa.
  > **Pendente desta fase, por dependência:** o link no §28 (lembretes ainda não construídos) e
  > na 1ª da POP (§23, branch `feat/notificacoes-cobranca`, não mergeada) entra quando essas
  > peças chegarem à main — a mensagem-base está em `mensagemLinkFatura`.
- **F2 — Encargo pela Azit + cascata + Pix sob demanda (revisto 15/11):** motor único em
  `packages/utils` (encargo com reinício a cada pagamento, cascata com rateio, baixa pela conta da
  mais antiga para a mais nova); `modeloEncargo` AZIT para faturas que fecharem com a chave
  ligada, **sem cobrança pré-criada**; `IntencaoPagamento` e `GatewayPix` (§32.4-A);
  `PagamentoFatura`/`AlocacaoPagamento`; página com "Valores já recebidos", várias faturas
  (§32.6-A) e a ordem de blocos do v3; Configurações › Faturamento com a chave e os parâmetros.
  Marco: cenários A, B, C e D do FAT e os do roteiro do Vicente reproduzidos em homolog com os
  valores conferidos à mão; chave desligada em produção.
  > **Construída em 2026-11-15 (branch `claude/fatura-azit-f2-dcb0a4`, a partir de `feat/fatura-azit` +
  > `main`)** — detalhe e divergências em §32.12. Aguarda homologação do Luís; a chave nasce
  > desligada e nada vai para `main` antes disso.
- **F3 — Parcial com mínimo:** ~~botão, validação, atualização da cobrança, saldo remanescente.~~
  **Entregue junto com a F2 (15/11):** com o Pix sob demanda não há cobrança para atualizar; o
  "Pagar outro valor" (botão, mínimo, validação no servidor, saldo remanescente) já faz parte da
  página do modelo AZIT. Marco: dois parciais e a quitação, com encargo só sobre o resto.
- **F4 — E-mail** como canal da régua. **F5 — Crédito do cliente** (quando a pendência 4 fechar).

Nada disso altera a régua, o bloqueio (Regra 6) ou a POP; só o **link** que vai nas mensagens.

### 32.12 F2 — o que foi aplicado e o que ficou sinalizado (2026-11-15)

**Aplicado.**

- **Motor único** em `packages/utils/src/fatura-motor.ts` (centavos, datas do Brasil, sem estado
  gravado): `encargoAte`, `aplicarPagamentoNaConta`, `reconstituirFatura`, `projetarConta`,
  `regraParcial`, `minimoParcialFatura`, `validarValorPagamento`. A cascata com rateio é
  `imputarEmNiveis` (`imputacao.ts`); a ordem fixa do §7.3 (`imputarPagamento`, modelo antigo)
  passou a rodar sobre a mesma função. Encargo reaproveita `detalharEncargoAtraso` (§7.2). Os
  testes reproduzem os valores conferidos pelo Vicente: 1.072,43 · 532,08 · 472,43 · 1.072,08
  (encargos pagos 20,98 e 2,10) · 3.196,31 → 1.196,31 · 849,00 · mínimo 367,15.
- **Refazer a conta usa as alocações gravadas**, não recalcula a cascata: mudar o FAT003 vale para
  os próximos pagamentos e não reescreve o que os anteriores quitaram.
- **Dados** (migração aditiva `20261115120000_fatura_azit_f2`): `pagamentos_fatura`,
  `alocacoes_pagamento`, `intencoes_pagamento`, `parametros_faturamento`. Enums e contratos em
  `@azit/types` (inclusive os tipos de entrada do motor, que trafegam até a página).
- **Configurações › Faturamento** (área Configurações; escrita ADMIN/DIRETOR, auditada): chave do
  Pix sob demanda, FAT001–FAT004, ordem de quitação reordenável, limite de Pix por dia, histórico
  de versões. Sem nada salvo valem os padrões, com a chave **desligada**.
- **Emissão:** chave ligada, `fechar` marca `modeloEncargo = AZIT` e não enfileira cobrança;
  varredura e alerta de "fatura sem cobrança" só olham o modelo antigo; emissão manual é recusada
  para fatura AZIT e a ação não aparece na ficha. Chave desligada: idêntico ao anterior (teste de
  regressão). Fatura AZIT sem link público ganha o token no fechamento.
- **Gateway:** interface `GatewayPix` (criar, cancelar, consultar, ler webhook, dizer de qual Pix
  veio um pagamento, dizer qual chave recebe) com o Asaas como implementação (`GATEWAY_PIX`), em
  dois modos (item 14): QR estático com valor (padrão) e cobrança Pix avulsa com vencimento no
  dia, sem `fine` nem `interest`. Valor exato, referência `intencao:<id>`, modo simulado.
- **Intenção de pagamento:** valor validado no servidor pela regra do motor; reuso do mesmo valor
  no dia; **várias ativas por conta, uma por valor** (regra de 15/11: nada é cancelado na criação);
  teto diário de valores distintos por conta; job de virada do dia às 00h05 (fila
  `intencao-pagamento`) que expira e cancela todas. Cancelar nunca apaga cobrança paga: se o
  gateway disser que pagou, a baixa é enfileirada.
- **Webhook e baixa:** referência `intencao:` responde 202 e enfileira; o worker trava a conta,
  aplica da fatura mais antiga para a mais nova na data do pagamento, grava `PagamentoFatura` +
  `AlocacaoPagamento` e mantém parcela, recebível, encerramento por quitação,
  `cumprirAcordosSePagos` e status da fatura. Idempotente pelo id do pagamento. Pix de intenção
  substituída ou expirada é aceito. Faturas `ASAAS_NATIVO` seguem em `conciliarPagamento`, que
  passou a ignorar fatura AZIT.
- **Página pública:** tela do protótipo v3 para fatura AZIT (lista "Suas faturas", Pagar no topo,
  outro valor com prévia, recebidos com o que cada Pix quitou, comprovante, telas de erro);
  `POST /publico/faturas/:token/intencao`; PDF de fatura e de comprovante. Fatura do modelo antigo
  continua na tela da F1.
- **Ficha do titular:** bloco "Pix sob demanda" no detalhe da fatura (saldo de hoje, pagamentos e
  alocações, Pix ativo), "Conferir Pix no gateway" e, fora de produção, "Simular pagamento do Pix".

**Divergências e padrões provisórios — para validação do Luís (Regra 12).**

1. **Cascata de itens que o §32.5 não cita:** *Termo de novação* entra como **Principal** (substitui
   o contrato do veículo) e *Crédito avulso* como **Acessórios** (análogo ao Reembolso Parcelado).
2. **Correção sobre o protótipo:** pagamento feito **antes** do vencimento não antecipa a contagem
   da atualização (o protótipo contaria os dias desde esse pagamento). A atualização conta do
   vencimento ou do último pagamento, o que for mais recente.
3. **Alcance do link (§32.2 × §32.6-A):** o §32.2 diz que o token dá acesso só àquela fatura; a
   lista do §32.6-A exige mostrar as demais em aberto. Aplicado: o link de uma fatura AZIT mostra
   as faturas AZIT **em aberto da mesma conta** e as pagas nos últimos 7 dias (para o comprovante
   logo após o pagamento); **não** expõe o link das outras (o PDF delas sai por
   `?fatura=<nº>` no link em uso). Se o token de uma fatura vazar, quem o tem vê as faturas em
   aberto da conta — o administrador regenera o token como já previsto.
4. **Quando o Pix nasce — no botão "Gerar Pix" (decisão Luís, 2026-12-10; substitui a pré-geração
   de 15/11):** abrir a página **não** gera Pix. O bloco Pagar mostra o valor da opção escolhida e o
   botão **"Gerar Pix de R$ X"**; o toque nele é o gatilho que cria a intenção (§32.4-A). O código
   aparece com **"Copiar código Pix"** e o QR recolhido. Assim só nasce Pix para quem vai
   pagar: quem só confere o valor, o operador que abre o link ou o cliente que passa pelas opções
   não criam Pix no gateway, não geram cancelamento na virada do dia e não gastam o limite diário de
   valores distintos.
   - **Por que agora pode:** a pré-geração existia para o código estar pronto no toque. Com o QR
     estático (§32.4-A) o Pix nasce em 0,4–0,8 s (medido no homolog em 15/11), espera aceitável
     depois de um toque.
   - **Pix que já existe aparece pronto:** um Pix ativo de hoje para aquele valor (gerado antes ou
     o do lembrete do WhatsApp, §28.6) aparece direto com "Copiar código Pix", sem o botão
     Gerar; a página que encontra um Pix ativo abre na opção dele. Trocar de opção mostra o botão
     de novo; voltar a uma opção já gerada mostra o código dela (várias ativas, uma por valor).
   - **Pagar outro valor:** o botão do modal já é "Gerar Pix deste valor" — confirmar é o gatilho.
   - **Cópia em toque próprio:** gerar e copiar são dois toques. A cópia nunca acontece depois de
     esperar a rede (o Safari do iPhone recusa cópia fora do toque).
   - **O Pix do lembrete continua (decisão Luís, 10/12):** o lembrete do D-2/D0 (§28.6) segue
     levando o código na mensagem — é o único Pix que nasce sem o cliente pedir.
   - **Fora do caminho da resposta:** gerar um Pix não cancela nada (regra de 15/11, §32.4-A); o
     cancelamento que existe — o das outras ativas depois de um pagamento — vai para a fila
     (job `cancelar`, com repetição); as chamadas ao Asaas têm tempo limite de 8 s (erro claro →
     tela "Não conseguimos gerar o Pix agora", com "Tentar de novo").
   - **Medição:** o backend registra a duração de cada chamada ao gateway e da rota
     `POST …/intencao`.
   - **Limite:** cada valor **novo** gerado no dia conta no limite de valores distintos por conta
     (padrão 10, pendência 10 do §32.10); voltar a um valor já gerado não conta. No limite, a
     página avisa ao tocar em Gerar.
   - ~~Pré-geração (ajuste Luís, 15/11): a página pedia o Pix da opção selecionada assim que
     carregava e a cada troca de opção; o toque em "Copiar" só copiava.~~ Substituída em 10/12.
5. **Dinheiro sem fatura em aberto:** Pix de intenção antiga pago depois de a conta estar quitada
   é registrado **inteiro como excedente** na fatura AZIT mais recente (`PagamentoFatura` de valor
   zero), com aviso à carteira. Nada é devolvido nem vira crédito.
6. **Depois de qualquer baixa**, **todas** as outras intenções ativas da conta passam a SUBSTITUIDA
   e os Pix delas são cancelados pela fila (o valor já não corresponde ao que se deve). Com a
   regra de 15/11 (várias ativas, §32.4-A) este é o **único** ponto que cancela intenção além da
   virada do dia; conferido que cobre todas as ativas da conta, de qualquer dia. A página aberta
   recarrega e passa a mostrar só os Pix que continuam valendo.
7. **`Parcela.valorEncargo` no modelo AZIT:** o encargo é da fatura; para o extrato, o encargo
   pago é rateado entre as parcelas pelo valor nominal (informativo — a verdade é a
   `AlocacaoPagamento`).
8. **FAT001/FAT002** passaram a ser o padrão de contrato criado **sem** percentual informado
   (antes: default fixo do schema, com os mesmos 2% e 1%).
9. **Recebedor na página:** nome e CNPJ vêm do ambiente (`FATURA_RECEBEDOR_NOME`,
   `FATURA_RECEBEDOR_CNPJ`); padrão = a vendedora dos contratos (Azit Comércio de Veículos Ltda,
   57.265.780/0001-19). Conferir com o titular da conta no gateway. A linha da empresa da proteção
   no PDF não foi incluída (depende do split, §32.8).
10. **Notificações do Asaas (pendência 8):** a API não tem campo para desligar notificação **por
    cobrança** (conferido na documentação em 15/11); só `notificationDisabled` no cadastro do
    cliente, que **não** foi alterado. Enquanto o gateway for o Asaas, cada Pix gerado pode disparar
    o aviso do Asaas ao cliente, conforme o cadastro dele. **Resolvido para o modo ESTATICO
    (decisão 15/11, §32.4-A):** o QR estático não cria cobrança em nome do cliente, então não há o
    que o Asaas avisar. O texto acima só vale para o modo COBRANCA.
11. **Origem OPERADOR da intenção:** existe no modelo, mas nenhuma tela cria Pix pelo operador
    nesta entrega (ele manda o link). A origem CONFERENCIA do pagamento é usada por "Conferir Pix
    no gateway".
12. **Acordo, novação, rescisão, quitação e sinistro com fatura AZIT paga em parte — CORRIGIDO
    (2026-11-15, após revisão independente).** O defeito: esses fluxos liam a parcela
    (`valorNominal − valorPago`, encargo desde o vencimento) e cobravam de novo o que o Pix parcial
    já tinha quitado. No roteiro do Vicente (fatura de R$ 1.049 vencida em 02/11, R$ 540 pagos em
    07/11, conta em 09/11) o motor dá **532,08** e os fluxos davam 765,73 (acordo, novação, dívida
    da rescisão) e 749,00 (quitação). O que mudou:
    - **Uma leitura só, a do motor.** `ContaFaturaService.saldosEmAberto(conta, data)` devolve, por
      parcela de fatura AZIT em aberto, o que falta (nominal, com a proteção separada), a multa e a
      atualização na data (com o reinício da contagem a cada pagamento) e o principal já pago. A
      conta por item é `saldosPorItem`, em `fatura-motor.ts` (Regra 16); o encargo da fatura é
      repartido entre os itens pelo saldo, o último absorve o centavo.
    - **Acordo:** seleção das vencidas, parcela vincenda e rateio do plano usam esse saldo (parcela
      que a baixa já quitou está PAGA e não é selecionável).
    - **Novação:** os componentes vencidos entram pelo saldo e pelo encargo do motor (veículo e
      proteção separados); item de fatura sem parcela (reembolso, crédito) entra pelo saldo do item.
    - **Rescisão:** a dívida usa o saldo e o encargo do motor na data-base; a base dos 20% passa a
      contar o **principal já pago em parte** de parcela ainda aberta (antes só parcela inteira).
    - **Sinistro:** a indenização cobre o que **falta** da parcela; a baixa grava `PagamentoFatura`
      (origem nova `SINISTRO`, migração `20261115200000_fatura_azit_origem_sinistro`) e
      `AlocacaoPagamento` nos itens da parcela, **soma** ao `valorPago` e a fatura só vira PAGA
      quando o motor zerar — fatura com parcela de outro contrato continua em aberto pelo resto. Na
      ficha, o pagamento aparece como "Quitado pela indenização do sinistro".
    - **Quitação antecipada — a fatura já disponível fica DE FORA (opção A, decisão Luís
      2026-11-28).** Parcela que está em fatura AZIT já disponível (FECHADA) **não é antecipada**:
      a quitação não grava fatura PAGA por cima de Pix parcial. Até 28/11 a recusa (422) valia já na
      **simulação**, e a tela não deixava escolher parcelas — com o Pix ligado (22/11), quase
      nenhum cliente conseguia nem simular (caso Marcos 202509005, fatura #65). Agora:
      - a simulação e a quitação **deixam essa fatura de fora** e levam as demais parcelas; a
        resposta traz `faturasForaDaQuitacao` (número, vencimento, parcelas e o **valor de hoje**
        pelo motor da conta — o mesmo da página);
      - a tela (contrato e aba Quitação das Conversas, inclusive a mensagem ao cliente) mostra a
        fatura à parte: "paga pelo link da fatura, no valor do dia";
      - conta como **liquidação total** (isenções do Catálogo valem) quando tudo o que está em
        aberto é antecipado ou está nessa fatura; o contrato **encerra quando a fatura for paga**
        (a baixa da conta encerra o contrato sem parcela em aberto, §5.2);
      - se só resta a fatura, quitar é recusado (422 `so_resta_fatura_pix`) e a tela só mostra o
        caminho (sem botão de confirmar); seleção **explícita** de parcela faturada (via API)
        continua recusada (422 `parcela_em_fatura_pix_sob_demanda`).
      A opção B (a fatura entrar na quitação, com baixa própria e desconto na parcela já faturada)
      **não foi adotada**. Como a quitação não mexe em fatura AZIT em aberto, ela não cancela Pix.
    - **Pix ativos:** acordo, novação, rescisão e sinistro, ao efetivar, tiram a validade de
      **todas** as intenções ativas da conta (SUBSTITUIDA) e mandam o cancelamento no gateway para a
      fila. Pix já pago continua sendo aceito ("o dinheiro manda").
    - **Rescisão de fatura mista:** item que já recebeu pagamento **não é apagado** — fica na fatura
      pelo valor pago (a alocação continua apontando para ele); só o que não recebeu nada sai, e o
      operador é avisado.
    - **Excedente:** dinheiro sem fatura em aberto vai para a fatura AZIT **viva** mais recente
      (FECHADA ou paga, não excluída); só se não houver nenhuma cai na mais recente de qualquer
      estado, com o aviso à carteira que já existia.
    - **Fatura fantasma:** fatura que o banco diz PAGA sem os pagamentos que a quitam (efeito da
      quitação e do sinistro antigos) fica fora da conta do motor e não reaparece em aberto na
      página.
    - **Pago em parte na fatura ≠ entrada (decisão 2026-11-15, Luís).** No acordo e na novação,
      o que o cliente já pagou em parte nas faturas **reduz o saldo renegociado/novado** (é o
      saldo do motor acima), mas **nunca** é contado como entrada do acordo nem como recebimento
      inicial da novação: esses continuam sendo cobranças próprias, pagas pelo valor inteiro. O
      webhook passou a levar o valor recebido nos jobs `ativar`, `efetivar` e
      `novacao-recebida`; abaixo da entrada, nada é efetivado, o recebimento é registrado
      (auditoria `entrada_paga_a_menor`, idempotente pelo id do pagamento) e a Carteira recebe
      notificação de FALHA (§4-A.3, §7.7, §7.7b, §32.6). Job sem valor (simulador de
      desenvolvimento, novação sem recebimento inicial) não passa por essa conferência.
    - **Testes:** cada fluxo tem o caso acima rodando "antes" (765,73) e "depois" (532,08) em
      `operacoes/fluxos-fatura-azit.spec.ts`; saldo por parcela em
      `faturamento/conta-fatura.service.spec.ts`; motor em `fatura-motor.test.ts`.

    **Ainda aberto neste item (não entrou, não trava os fluxos acima):**
    - Cartão de vencidas da Carteira e `valorVencido` da régua seguem pelo valor cheio da fatura,
      sem abater o pagamento em parte.
    - `saldoDevedor` e `valorEmAtraso` da ficha e do resumo do contrato não abatem o parcial.
    - O extrato não mostra o pagamento em parte como linha própria.
    - O bloco "Pix sob demanda" da ficha não aparece em fatura extinta (renegociada, novada,
      rescindida) que tenha recebido Pix.
    - **Sinistro e a mora da parcela vencida — decisão do Luís.** A indenização sempre cobriu só o
      nominal da parcela. No modelo antigo a fatura virava PAGA e a mora sumia sem registro; no
      modelo AZIT a multa e a atualização da parcela vencida **continuam devidas na fatura** (ela
      segue em aberto só pelo encargo, visível na página e na ficha, e fica fora de um acordo
      posterior, porque a parcela já está paga). Decidir: a indenização paga também o encargo, o
      encargo é dispensado, ou fica como está.
    - Quitação antecipada **não cobra mora** de parcela vencida (já era assim antes da F2).
    - Nesses fluxos o encargo é repartido por parcela; no motor é por fatura. A soma fecha, mas a
      repartição entre parcelas pode diferir em centavos de uma conta feita parcela a parcela.
13. **Modo simulado:** o id de cliente simulado usava 8 caracteres do titular e colidia entre
    cadastros criados juntos; passou a usar o id inteiro. Só afeta ambiente sem chave do gateway.
14. **Pix por QR estático com valor — construído (decisão 15/11, §32.4-A).**
    - **Parâmetro versionado** `modoPix` (ESTATICO padrão | COBRANCA), em Configurações ›
      Faturamento, com a explicação de cada modo; migração aditiva
      `20261115230000_fatura_azit_modo_pix`. As versões salvas antes desta data aparecem como
      ESTATICO no histórico, embora os Pix daquele período tenham nascido como cobrança.
    - **Criar (ESTATICO):** a chave Pix ativa da conta (primeira ativa, guardada em memória) e uma
      chamada só, `POST /pix/qrCodes/static`, com valor, pagamento único, validade
      `<dia> 23:59:59`, texto curto ("Azit Move fatura 22") e a referência da intenção. Não cria
      cobrança nem cliente. Se a criação falhar com a chave guardada, a chave é recarregada e, se
      for outra, tenta-se mais uma vez. O log de tempo continua: `criarPix … [QR estático]: ok em
      X ms · chave Y ms · POST /pix/qrCodes/static Z ms`.
    - **Sem chave Pix ativa:** a geração falha ("Pix indisponível" para o cliente, motivo no log) e
      Configurações › Faturamento mostra a chave que recebe (mascarada) ou o motivo de não haver.
      A tela **avisa, não trava**: dá para salvar o modo ESTATICO sem chave (provisório).
    - **Cancelar e consultar seguem o modo em que o Pix nasceu**, não o parâmetro do dia: o
      identificador guardado na intenção diz qual é (cobrança do Asaas começa com `pay_`; o resto
      é QR). QR: consulta `GET /payments?pixQrCodeId=` antes de apagar; recebido não é apagado.
    - **Webhook (roteamento):** o Pix sob demanda é lido **antes** de qualquer outro fluxo.
      (1) referência `intencao:<id>` → baixa enfileirada; (2) `pixQrCodeId` no aviso → job
      `identificar`, que acha a intenção pelo identificador do QR e enfileira a mesma baixa;
      (3) Pix recebido sem referência, sem `pixQrCodeId` e que não é cobrança de fatura nossa →
      o mesmo job, que pergunta ao Asaas de qual QR veio (o webhook nunca consulta o gateway).
      Pagamento que não é de nenhuma intenção deste ambiente termina sem efeito. Tudo idempotente
      pelo id do pagamento (o job de baixa é o mesmo dos outros caminhos). Se a identificação
      falhar em todas as tentativas (gateway fora do ar), a Carteira recebe a mesma notificação de
      FALHA "Pix recebido e NÃO aplicado à conta" da baixa.
    - **Varredura de integração:** conciliação de fatura do modelo antigo (só casa por referência
      de fatura ou pelo id da cobrança amarrada), conferência com o Asaas (§27.9, parte das faturas
      com cobrança), limpeza de cobranças órfãs da migração (só cobrança pendente) e "Conferir Pix
      no gateway" da ficha (consulta por identificador, nos dois modos) — nenhum deles pega a
      cobrança que o Asaas cria ao receber o QR. O pagador registrado nela não é lido.
    - **Simulador de pagamento** (fora de produção) passa pelo job `identificar` com o
      identificador do Pix: o mesmo caminho do webhook do QR.

    **Provisório ou a confirmar no homolog (Regra 12):**
    - O Asaas **não documenta** se o aviso de pagamento traz `pixQrCodeId` nem se copia a
      referência; por isso os três caminhos acima. Conferir no log qual deles acontece.
    - Fuso do `expirationDate`: a documentação mostra só o formato; assumido horário do Brasil.
      Se o Asaas ler em outro fuso, o QR expira na hora errada — a virada do dia (00h05) remove o
      QR de qualquer forma.
    - Limite do texto do QR: 37 caracteres, sem acento (espaço que sobra no QR com chave aleatória).
    - Chave usada: a **primeira** ativa que o Asaas devolve. Com mais de uma chave ativa, não há
      escolha na tela.
    - O Asaas liga a cobrança criada a um cliente pelos dados de quem pagou; se coincidir com um
      cliente ainda **não migrado**, ela aparece na coleta da migração do legado como uma cobrança
      a mais. Não tratado.
    - A remoção de QR estático no ambiente de teste do Asaas não está confirmada na documentação.
      Se falhar, o job de cancelamento repete e desiste sem avisar a carteira; o QR expira sozinho
      às 23h59.
    - "Pix recebido na chave sem fatura" (proposta de 31/10, outra branch): quando for construído,
      entra **depois** da identificação — só para o pagamento que o job devolve como
      `pix_desconhecido` ou `sem_pix_de_origem`.
    - **Evolução, só se o estático não resolver a latência:** tela "gerando seu Pix" e pré-geração
      na virada do dia. Fora desta entrega.

**Pendências que continuam valendo antes de ligar em produção:** 8 (quem avisa o cliente) e 9
(transição das faturas já emitidas) do §32.10, e o teste com o Asaas em ambiente de teste (7).

---

## 33. Ficha do titular — posição de hoje, faturas por visão e pagamentos (pedido Luís, 2026-11-16/18)

**Origem.** A ficha foi desenhada antes da Fatura Azit, do pagamento parcial e da Carteira. Pedido do
Luís em 16/11: ver na lista quanto foi pago e quanto falta de verdade, acabar com a paginação que
volta para a página 1 e pisca, e rever a tela inteira. Protótipo publicado em 17/11 e aprovado em
18/11 ("gostei muito do protótipo, pode desenvolver").

A ficha continua sendo o hub da conta (Regra 8: um titular, uma conta). O que muda é a ordem: a
tela responde primeiro **como está este cliente hoje** e guarda o resto em abas.

### 33.1 Posição de hoje

Bloco do topo, calculado na leitura (Regra 7) por `GET /contas/:contaId/posicao`:

- **Falta pagar hoje** — soma do que falta em cada fatura **vencida**, a quantidade delas e os dias
  de atraso da mais antiga. Em fatura do Pix sob demanda (§32.4-A) o valor é o do motor, com multa e
  atualização, igual ao da página do cliente. Em fatura do modelo antigo é o valor da fatura menos
  o que já entrou, **mais a multa e a atualização de hoje**, pela mesma função que a página do
  cliente usa (`encargoHojeDaFatura`, Regra 16). Sem nada vencido, o bloco mostra a situação da conta.
  > **Correção 2026-11-18 (Luís, em produção):** a primeira versão mostrava o valor de face da
  > fatura antiga vencida (R$ 989,54) enquanto a página do cliente mostrava o atualizado
  > (R$ 1.011,64). Duas telas, dois números. Agora as duas chamam a mesma conta. A cobrança do Asaas
  > pode diferir em centavos; a página do cliente continua ajustando pelo valor da cobrança.
- **Próxima fatura** — a primeira disponível que ainda não venceu; sem ela, a primeira ainda não
  emitida. Diz se já está disponível para o cliente.
- **Último pagamento** — o dinheiro mais recente que entrou e para qual fatura ele foi.
- **Cronograma da conta** — pagas, em atraso e a vencer em uma barra, com o valor de cada parte.
- O aviso "bloqueio do veículo disponível" aparece a partir do limiar da Regra 6
  (`bloqueioDisponivel`); o bloqueio em si continua sendo feito pela régua.
- Entrada de contrato ou de acordo com cobrança gerada e ainda não paga aparece como aviso acima
  do bloco.

**Situação da conta** (selo ao lado do nome): sem contrato ativo → bloqueada → em atraso → em acordo
→ em dia, nessa ordem. É **uma** função, `situacaoDaConta` (`packages/utils`, Regra 16), usada pela
grade "Clientes da carteira" (§27.10) e pela ficha, com as mesmas entradas.

### 33.2 Faturas por visão

A lista paginada dá lugar a quatro visões calculadas (Regra 7 — nenhuma é estado gravado):

| Visão | O que entra | Ordem |
|---|---|---|
| **Agora** | fatura disponível (FECHADA) ou vencida | da mais antiga para a mais nova, inteira |
| **A vencer** | ainda não disponível (ABERTA, vence de hoje em diante) | idem, em blocos |
| **Pagas** | PAGA e PAGA_EM_ATRASO | da mais recente para a mais antiga, em blocos |
| **Fora do cronograma** | RENEGOCIADA, NOVADA, RESCINDIDA | idem; só aparece se houver alguma |

- A tela abre sempre em **Agora**. As demais crescem com "carregar mais" — nada volta ao começo.
- Selos: o "em aberto" calculado se desdobra pelo estado real — FECHADA ainda não vencida é
  **Disponível**; ABERTA é **Prevista**. Vencida mostra há quantos dias; fatura em aberto com
  dinheiro recebido leva também **Paga em parte**.
- A fatura abre **na própria linha** (composição, o que já entrou, link para o cliente, Pix sob
  demanda e as ações de contingência) — o modal por cima da lista deixa de existir.
- Substitui o filtro "novadas ocultas" de 13/10: faturas extintas ficam na visão própria.

### 33.3 Pagamentos da conta

Aba nova, por `GET /contas/:contaId/pagamentos`: **cada dinheiro que entrou**, do mais recente
para o mais antigo, e a fatura que ele quitou. Três origens na mesma linha do tempo:

1. pagamentos do Pix sob demanda, da conferência no gateway e da indenização de sinistro
   (`PagamentoFatura`) — um Pix que cobre mais de uma fatura aparece **uma vez**, com os destinos
   lado a lado e a parte de multa e atualização separada;
2. fatura paga pela cobrança do Asaas (modelo antigo), que não tem registro de pagamento próprio:
   vale o que a fatura guarda (valor e dia);
3. lançamentos da conta — entrada de contrato e de acordo (§4-A.3).

"Quitou" é do último pagamento de uma fatura que está quitada; os anteriores foram "em parte".

### 33.4 O que saiu da frente

- Dados pessoais, documentos e consultas de birô foram para a aba **Cadastro e documentos**.
- Os sete indicadores do bloco "Relacionamento" viraram os três números do cronograma. "Em contrato
  ativo" e a contagem de acordos deixam de ser indicador; o atalho para os acordos e novações do
  titular continua, ao lado do cronograma. "Multa e atualização pagas" ficou na aba Pagamentos.
- Contratos e "Entradas e lançamentos" ficam na aba **Contratos**.
- O link da fatura para o cliente (copiar / WhatsApp do operador, §32.7) fica no topo e dentro da
  fatura aberta, não mais em cada linha.

### 33.5 Editar o cadastro pela ficha (pedido Luís, 2026-11-27)

Caso: lembrete do João Rios Neto voltando "131026 Message undeliverable" — número errado no
cadastro, e a ficha nova não deixava corrigir. Agora a aba **Cadastro e documentos** tem
**Editar cadastro** (Admin e Operador, como antes na lista de titulares; o mesmo formulário nos dois
lugares).

- Vale para o **cadastro vivo**, daqui para frente: lembretes, Conversas, cobranças novas e a página
  da fatura leem o cadastro **na hora** de usar. **Contrato assinado é snapshot e não muda**
  (Regra 8 / formalização).
- WhatsApp é validado (DDD + número) antes de gravar; campo opcional apagado fica vazio.
- **Nome, e-mail e WhatsApp vão também para o cliente no Asaas** (`PUT /customers/{id}`), para o
  aviso do próprio Asaas usar o dado novo. Se o Asaas recusar, a edição no sistema vale e a tela diz
  o que faltou. Toda alteração fica na auditoria (`titular_alterado`, antes e depois).


## 34. Conversas como atendimento — painel ao lado, mídia, lista e etiquetas (decisão Luís, 2026-11-25)

**Origem.** O número oficial está na Cloud API desde a v1.12.0 (22/11) e só é atendido pela tela
**Conversas do WhatsApp** (§24). Na produção, o Luís apontou quatro problemas:

1. ele não consegue mandar áudio nem imagem, então descreve a proposta à mão;
2. a lista fixa as não lidas no topo;
3. chegam leads que não são clientes, e ele não consegue separá-los;
4. quem só recebeu lembrete não aparece na lista. O caso foi um cliente com D0 em 25/11: lembrete lido, nenhuma
   resposta, nenhuma conversa na lista.

Ideia dele em 25/11: dividir a página, com a conversa de um lado e, do outro, as informações e as simulações. O
protótipo publicado em 25/11 foi **aprovado** ("Protótipo aprovado"; "Quero que todo cliente que recebeu lembrete
entre na lista"). Depois ele respondeu às perguntas do protótipo, também em 25/11, e mudou uma delas: o CPF passa a ser exigido para simular.
As duas que ficaram sem resposta seguem o padrão mais conservador, a confirmar. Tudo está no §34.9.

**O que muda no §24.** A tela deixa de servir só à cobrança e passa a ser **o atendimento do número oficial**:
clientes, ex-clientes, leads e números desconhecidos. Ela continua sendo da **área Carteira e cobrança**.

### 34.1 A tela em três partes

Lista à esquerda, conversa no meio e **painel de atendimento** à direita. Em tela estreita, o painel abre por
cima, pelo botão "Atendimento". No celular, a conversa ocupa a tela. O painel **não tem conta própria** (Regra 16):
chama os mesmos serviços do funil, da ficha e da carteira.

### 34.2 A lista

- **Entra todo número com atividade na conversa**: mensagem trocada, em qualquer direção, ou lembrete de pagamento
  enviado (situações ENVIADO, ENTREGUE, LIDO e SIMULADO, as mesmas que a conversa já mostrava, §24 item 4). Quem só
  recebeu lembrete aparece com o aviso "só lembrete, nunca respondeu".
- **Ordem: a última atividade primeiro**, como no WhatsApp. O lembrete conta como atividade e sobe a conversa
  (opção (a), decisão do Luís). Mensagem não lida **não fixa** a conversa no topo. O contador de não lidas continua no
  item e no menu.
- **Filtros**: *Todas*, *Não lidas* e *Só quem respondeu* (quem mandou ao menos uma mensagem), mais o filtro por
  etiqueta (§34.3) e a **busca** por nome (titular, lead ou perfil do WhatsApp) ou por número.
- **Marcar como não lida** (pedido do Luís, 26/11): abrir a conversa marca como lida; quem abriu e precisou sair usa
  "Marcar como não lida" no topo da conversa. A **última mensagem recebida** volta a contar como não lida (no item, no
  filtro e no contador do menu) e a conversa fecha, para não ser lida de novo na hora. A marca é **só interna**: o visto
  azul que o cliente já recebeu não volta atrás. Aparece só em conversa com mensagem recebida (quem só recebeu
  lembrete não tem o que marcar).

### 34.3 Etiquetas automáticas (derivadas, nunca gravadas — Regras 7 e 8)

Calculadas na leitura, pelo cadastro de agora, por uma função única (`etiquetaDoContato`, `packages/utils`):

| Etiqueta | Quando |
|---|---|
| **Cliente** | o número é de um titular que tem contrato de crédito **ATIVO** |
| **Ex-cliente** | titular com contratos, **todos ENCERRADO** (quitação, novação, rescisão ou cancelamento) |
| **Lead** | titular sem contrato ativo e sem histórico encerrado, incluindo quem tem contrato em rascunho, em assinatura ou aguardando a entrada; ou número de um lead do funil ainda não promovido |
| **Não cadastrado** | o número não bate com nenhum titular nem com nenhum lead |

Na precedência vem primeiro o titular: se o número bate com um titular, a etiqueta sai dos contratos dele, e o
lead só é olhado quando não há titular. O número do lead é comparado em todas as formas, como no §24 item 2.

**Lead que virou titular (correção 17/12/2026)**: se o número não bate com o cadastro de nenhum titular, mas
bate com um lead que já foi promovido (o lead guarda o titular), a conversa passa a ser desse titular e a
etiqueta sai dos contratos dele. Antes ela continuava como Lead quando o cadastro ficou com outro número.

**Etiquetas livres** (criadas pelo operador): **fora desta fase**. É o padrão conservador, porque o Luís não
respondeu a pergunta 2.

### 34.4 O painel, por etiqueta

| Etiqueta | Abas | De onde vem |
|---|---|---|
| Não cadastrado | **Quem é** (criar lead) · **Simular compra** | `POST /leads`; `GET /ativos?status=disponivel`; `POST /simulacoes` e `/simulacoes/:id/opcoes` |
| Lead | **Lead** (dados, simulações, abrir no atendimento) · **Simular compra** | idem, com o `leadId` |
| Cliente | **Posição de hoje** · **Acordo** · **Novação** · **Quitação** | `GET /contas/:id/posicao` e `/faturas?visao=agora` (§33); `POST /contas/:id/renegociacao/simular`; `POST /contas/:id/novacao/simular`; `POST /contratos/:id/quitacao/simular` |
| Ex-cliente | **Histórico** · **Simular compra** | contratos do titular; simulação com o `titularId` |

- **Simular compra** é a simulação do funil (§4-A.2), com o mesmo motor e os mesmos parâmetros, e **fica gravada**
  como qualquer simulação do funil, no lead ou no titular. **Exige CPF** (§34.5). O operador escolhe um carro **disponível** do estoque ou informa o valor à vista.
  **Prazos: 36, 48 e 60 meses**, o padrão da Azit (decisão Luís, 26/11), começando em 36 como na tela do funil. A
  lista é uma constante única (`PRAZOS_PADRAO_COMPRA_MESES`, `packages/utils`, Regra 16). A novação no painel oferece
  12, 24, 36, 48 e 60 meses (60 é o máximo do produto novação).
  Daqui, "Seguir no atendimento" abre a tela do funil já nessa simulação (`/atendimento?simulacao=`).
- **Carro em preparação** aparece com alerta quando existir o estado de preparação do veículo. Esse bloco **não está
  na main** em 25/11: até lá, só aparecem os carros DISPONÍVEIS.
- **Acordo, novação e quitação no painel só simulam e mandam ao cliente** (pergunta 5, sugestão do protótipo).
  Registrar o acordo, pedir a novação ou executar a quitação continua na ficha e no contrato, com a aprovação de
  sempre; o painel leva até lá.
- **Regra "não mostrar o que não pode"**: as abas de lead e de compra aparecem só para quem tem também a **área
  Comercial**, porque o funil é dela. Acordo, novação e quitação seguem as áreas que esses serviços já exigem.

### 34.5 Lead nascido no WhatsApp (muda o §4-A.1)

- O lead nasce **pelo painel**, com o nome (o do perfil, editável), o número da conversa e o canal **WhatsApp**.
- **O CPF pode faltar no cadastro do lead, mas é obrigatório para SIMULAR** (decisão Luís, 25/11; substitui o padrão
  "CPF só no Enviar proposta" da primeira versão). Do WhatsApp só vêm o nome e o número. O lead pode ser registrado
  sem CPF, para a conversa ganhar a etiqueta Lead. A aba **Simular compra**, porém, só mostra o simulador quando o
  contato tem CPF: titular, ou lead com CPF. Sem CPF, ela pede o CPF primeiro. Se o número ainda não é lead, ela pede
  nome e CPF e cria o lead. Se o lead já existe, grava o CPF nele.
- O backend garante a regra: `POST /simulacoes` com `leadId` de lead sem CPF responde 422 `lead_sem_cpf`. As simulações
  ficam sempre no lead ou no titular, como no funil, e não há simulação "do número".
- **CPF de titular**: se o CPF informado já for de um titular, não nasce lead e o CPF não é gravado no lead. A tela
  avisa de quem é o CPF, para o operador acertar o WhatsApp do cadastro e a conversa passar ao titular (§24 item 2).

### 34.6 Mídia pela tela

- **Imagem** (JPEG ou PNG, até 5 MB, limite da Meta), **documento** (PDF, Word ou Excel, até 20 MB, o que cabe no limite
  de envio do sistema) e **áudio gravado na tela**, até **5 minutos** por áudio (pergunta 6, sugestão do protótipo).
- O navegador grava em webm/opus, formato que a Meta não aceita. O servidor converte para **ogg/opus** (ffmpeg na
  imagem do backend), e o áudio chega ao cliente **como mensagem de voz**.
- O arquivo sobe para a Meta (`/media`) e a mensagem sai pela **regra única de envio** (§23): fora de produção, só
  para número autorizado, e o resto fica SIMULADO. Vale a **mesma janela de 24 horas** do texto: fora dela, nem o
  campo nem o clipe nem o microfone aparecem.
- O arquivo enviado fica guardado com a conversa, como a mídia recebida (§24 item 1), e abre pela mesma rota.
- **Correção 26/11 (produção):** quase metade dos áudios voltava "131053 Media upload error · Media file scrutiny
  failed". A conversão passou a gerar um ogg limpo (só a trilha de áudio, sem metadados do navegador, tempo começando
  em zero, opus mono 48 kHz em perfil de voz) e o envio declara `audio/ogg; codecs=opus`, como a documentação da Meta
  pede. Se ainda falhar, a mensagem mostra "Falhou" com o motivo e o operador grava de novo.
- **Mensagem que a Meta não repassa** (tipo `unsupported`, erro 131051): enquete, mensagem editada, visualização
  única e outros. O conteúdo **nunca chega** ao sistema, por nenhum caminho. A conversa mostra o que foi, quando a
  Meta informa (edição, enquete, mensagem fixada), e orienta a pedir ao cliente para reenviar como mensagem normal.

### 34.7 Mandar ao cliente

O resultado de qualquer simulação do painel vira mensagem na conversa: **texto formatado sempre** e, se o operador
marcar, **também o PDF** (pergunta 1, sugestão do protótipo). O texto é montado pela tela com os valores que o
serviço devolveu, e o operador pode editá-lo antes de mandar. O PDF leva os mesmos valores, nunca outra conta,
gerado pelo mesmo gerador do dossiê e da fatura (Playwright). A linguagem segue o vocabulário do produto: compra
parcelada, entrada, parcela, desconto por antecipar. Nunca "financiamento", "taxa" ou "juros".

Na conversa do cliente, a fatura em aberto ganha **"Mandar link"**: o link da Fatura Azit (§32.7) vai como texto. Esse
botão só aparece dentro da janela de 24 horas.

### 34.8 O que fica fora

Etiquetas livres, respostas prontas, atribuir a conversa a um operador, a mensagem na régua e a prova no dossiê (os
dois últimos já estavam fora no §24). Também fica fora mandar **modelo** fora da janela de 24 horas a partir desta
tela: para falar antes de o cliente escrever, continua o "Enviar pelo WhatsApp" da ficha, que sai do aparelho do
operador (§32.7).

### 34.9 Respostas do Luís às perguntas do protótipo (25/11) e padrões a confirmar

| # | Pergunta do protótipo | Decisão |
|---|---|---|
| 1 | Mandar simulação: texto, PDF ou os dois? | texto sempre, PDF como opção marcável (**decidido**, como sugerido) |
| 2 | Etiquetas livres? | **não** nesta fase. Padrão conservador, **a confirmar** (sem resposta) |
| 3 | Abrir a tela para a área Comercial? | **não**: continua só Carteira e cobrança, e as abas de lead e compra exigem também a área Comercial. Padrão conservador, **a confirmar** (sem resposta) |
| 4 | Lead sem CPF? | lead pode ser registrado sem CPF, mas **o CPF é obrigatório para simular** (**decidido**, mudou a sugestão; §34.5) |
| 5 | Acordo e novação pelo painel? | só simulam e mandam; a efetivação continua no fluxo atual, com aprovação (**decidido**, como sugerido) |
| 6 | Limite do áudio gravado | 5 minutos (**decidido**, como sugerido) |
| 7 | Lembrete na lista | todos entram e o lembrete sobe a conversa, com o filtro "Só quem respondeu" (**decidido**) |
| 8 | Prazos da simulação de compra (26/11, pós-produção) | 36, 48 e 60 meses; o painel saía com 6 a 48 e não deixava 60 (**decidido**, §34.4) |
| 9 | Marcar conversa como não lida (26/11) | sim, no topo da conversa; a última recebida volta a não lida, só no sistema (**decidido**, §34.2) |

---

## 35. Notificação extrajudicial e protesto (decisões Luís, 2026-12-01)

> **Contexto.** Para entrar com a busca e apreensão, a Azit precisa antes **protestar** a dívida
> na CENPROT (central de protestos, pesquisaprotesto.com.br), com o certificado digital do CNPJ —
> acesso criado pelo Luís em 18/11. A advogada (VNB Advogados) passou o roteiro em 18/11, com o
> anexo do protesto do João Gabriel (contrato 2026030012) como modelo. Até aqui tudo era feito à
> mão: a notificação da Elizabete (contrato 2026080001, 30/11) saiu com um campo sem preencher
> ("Cláusulas [NÚMEROS DAS CLÁUSULAS]"), com cláusulas trocadas (3.6 e 7.4 no lugar de 3.2 e 8.x)
> e com o e-mail errado. O Luís quer que o sistema faça a notificação e o protesto de **todos** os
> clientes que se enquadram.

### 35.1 A notificação extrajudicial é o início da recuperação — não é rescisão

- A notificação **não rescinde** o contrato. Rescisão só quando o carro volta para a Azit (§29.2 e
  §29.3); até lá o contrato segue **Ativo** e as parcelas **continuam vencendo** e somando dívida
  (ex.: João Gabriel, notificado em 19/08, ainda não rescindido porque o carro não foi recuperado).
- Ela nasce do **"Iniciar recuperação"** (§29.1), que já existe e grava `recuperacaoIniciadaEm`:
  iniciar a recuperação passa a gerar a notificação. Contrato já em recuperação ganha o botão
  **"Gerar notificação"** na ficha do contrato. Nada de campo paralelo: a notificação é um registro
  ligado ao contrato, e a recuperação continua sendo o carimbo do §29.1.
- **O sistema gera** o PDF a partir de um modelo próprio, com os dados do contrato (partes, veículo,
  número e data do contrato), semanas de atraso e **débito atualizado** no dia (as parcelas **do
  contrato do carro** que venceram e não foram pagas, mais o encargo de atraso calculado pela função única de
  `@azit/utils`, Regra 16). As **cláusulas citadas saem do modelo de contrato do sistema**
  (parcelas 3.2; penalidades por atraso 3.6; inadimplência 8.1; bloqueio e retomada 8.3; vencimento
  antecipado e resolução 8.4 e 8.4.1; penalidades 12.1 e 12.3) — nunca digitadas.
  *Placeholder funcional (Regra 12):* o texto parte da notificação usada pela Azit em 30/11,
  corrigida; **a advogada valida o modelo** antes do primeiro envio real. Contrato migrado do
  legado usa a mesma numeração (o contrato do João Gabriel, SuperSign, confere); se aparecer
  contrato com outra numeração, a notificação avisa e não sai.
- **Assinatura:** ZapSign, só pela Azit — o signatário da Azit de **Configuração › Assinatura
  digital** (hoje João Pedro). Sem testemunhas.
- **Envio**, depois de assinada, pelos canais oficiais da cláusula 1.1 do contrato:
  - **WhatsApp** com o modelo aprovado pela Meta `azit_notificacao_extrajudicial` (Utilidade,
    cabeçalho documento com o PDF; {{1}} primeiro nome, {{2}} número do contrato, {{3}} placa) —
    enviado para análise em 01/12/2026;
  - **e-mail** do cadastro do titular, com o mesmo PDF.
- **Registro** (`NotificacaoExtrajudicial`): contrato, data de referência, valor e semanas de atraso
  informados, PDF gerado, documento ZapSign, assinada em, enviada por WhatsApp em / por e-mail em
  (com o retorno de cada canal), quem gerou — auditado (`notificacao_gerada`,
  `notificacao_assinada`, `notificacao_enviada`). A ficha do contrato lista as notificações para
  baixar; a régua mostra o selo **"Notificado em dd/mm"**.
- **Notificação feita fora do sistema** (as que já foram enviadas, como a da Elizabete): o operador
  **registra** com o PDF e a data de envio. Ela vale para o protesto igual à gerada.

#### 35.1-A Notificação gerada pelo sistema — F2 (Luís, 07/12)

- **Modelo:** o texto da notificação da Elizabete (30/11), com as cláusulas apontadas para onde o
  contrato trata de cada assunto (decisão Luís 07/12: "o modelo é o mesmo, só referenciar as
  cláusulas certas"): parcelas **3.2**; multa e juros **3.6**; inadimplência **8.1**; bloqueio e
  retomada **8.3**; vencimento antecipado e rescisão **8.4 e 8.4.1**; penalidades **12.1 e 12.3**.
  Notificante com os dados do VENDEDOR do contrato padrão (e-mail contato@azitmove.com.br).
  Notificado com a qualificação do cadastro (mesmo texto do contrato).
- **Débito informado** = parcelas do cronograma do contrato do carro vencidas (até a véspera) e em
  aberto + multa e juros pela função única de encargo (Regra 16); **semanas de atraso** = semanas
  completas desde a mais antiga em aberto (`semanasDeAtraso`, `@azit/utils`). A data da notificação
  é o dia em que foi gerada — é ela o corte do protesto (§35.3).
- **"Gerar notificação"** (ficha do contrato e tela Protestos) → PDF → **ZapSign, só a Azit**
  (signatário de Configuração › Assinatura digital), `external_id = notificacao:<id>`. Uma por vez
  por contrato; enquanto espera assinatura pode ser **cancelada** (cancela na ZapSign). Assinada, o
  PDF assinado substitui o gerado e grava o início da recuperação (§29.1) se ainda não havia.
- **Só serve ao protesto depois de assinada.** O envio ao cliente é do operador (WhatsApp e e-mail
  da cláusula 1.1, com o PDF assinado); depois ele **registra a data do envio**. O envio automático
  pelo WhatsApp (`azit_notificacao_extrajudicial`) e por e-mail fica para quando o modelo da Meta
  for aprovado.
- **Divergência sinalizada (07/12):** a seção 3 do modelo dá ao cliente **ciência da rescisão**
  (cl. 8.4.1), mas no sistema o contrato segue **Ativo** até o carro voltar (§35.1, §29). Mantido o
  texto por decisão do Luís (é o modelo em uso); a advogada valida o modelo.

### 35.2 Quem pode ser protestado

Entra na lista **"Para protestar"** o contrato que, no dia:

1. está **Ativo** (não rescindido) e tem uma **notificação extrajudicial** enviada ou registrada;
2. tem parcela **do próprio contrato** vencida e não paga há **31 dias ou mais** — lida no
   **cronograma do contrato** (vencimento de cada parcela), não nas faturas da conta — constante única
   `DIAS_PROTESTO_DISPONIVEL = 31` em `@azit/utils` (casa com a cláusula 8.4: inadimplência acima de
   30 dias);
3. **está sem pagar há 31 dias ou mais, contando da primeira parcela em aberto depois da última
   paga.** *(Ajuste Luís, 07/12 — caso Max 202510002: deixou a 22ª para trás, pagou até a 29ª e
   parou em junho; a regra anterior, "não pagou nenhuma parcela mais recente", o deixava de fora
   para sempre por causa de um buraco antigo.)* Quem está no modelo antigo de fatura e paga a
   semana mais recente continua **fora** — o atraso "depois da última paga" dele é curto; está
   pagando, só carrega um atraso velho. Quando o pagamento das recentes também para há 31 dias ou
   mais, ele **volta** à regra. Sem nenhuma parcela paga, conta da mais antiga em aberto.

A régua mostra o caso; a lista explica por que cada contrato está nela (dias de atraso da mais
antiga, data da notificação).

### 35.3 O que se protesta

- **Só a dívida do carro** (correção Luís, 01/12 — substitui o "tudo junto" da mesma manhã): as
  parcelas **do contrato do veículo** que venceram até a data da notificação e não foram pagas, num
  protesto só, não semana a semana. Reembolsos e outros contratos da conta **não entram** —
  o contrato do carro é um título separado. O que vencer depois fica para um **protesto novo**, que
  pede uma notificação nova.
- Parcela que já entrou num protesto não entra de novo.
- **Campos da CENPROT**, prontos na tela para copiar:
  - **Valor** = soma, em valor de face, do que entrou;
  - **Data de emissão** = data de celebração do contrato;
  - **Data de vencimento** = vencimento da última parcela incluída.

### 35.4 Demonstrativo de débito

Página gerada pelo sistema, no padrão do demonstrativo do João Gabriel:

- credor (Azit, CNPJ) e devedor (nome, CPF); título (contrato nº, data de emissão); valor total do
  contrato e da parcela;
- tabela do que entra no protesto (nº, vencimento, valor de face, situação) e o **valor a
  protestar**;
- **atualização** até a data do demonstrativo: multa e juros do contrato (cláusula 3.6), pela função
  única de encargo — informação, o título continua no valor de face;
- conciliação com o histórico de pagamentos; local e data;
- **assinado pela Azit na ZapSign** (mesmo signatário da notificação). O anexo só sai depois da
  assinatura.

### 35.5 O anexo único (ordem da advogada)

Um PDF, nesta ordem — mesma mecânica do dossiê do §30 (páginas geradas + PDFs juntados), sem
capa e sem capturas de WhatsApp:

1. contrato de compra e venda **assinado** (ZapSign ou PDF do legado, como no §30);
2. contrato social da Azit (**Configuração › Documentos da empresa**);
3. demonstrativo de débito **assinado** (§35.4);
4. histórico de pagamentos do contrato (o mesmo do §30);
5. notificação extrajudicial (§35.1);
6. **CRLV** em nome da Azit (documentos do veículo, tipo `crlv`).

Procuração não entra (o protesto é em nome da Azit). Faltou peça (sem contrato assinado, sem
contrato social, sem CRLV): o anexo **não é gerado** e a tela diz o que falta e onde subir.

### 35.6 Andamento do protesto

`Protesto` por contrato: itens incluídos, valor, datas da CENPROT, anexo gerado, demonstrativo
(documento ZapSign) e situação:

- **A enviar** — anexo pronto, aguardando o envio na CENPROT (feito pelo Luís, com o certificado);
- **Enviado** — o operador marca, com data e protocolo da CENPROT;
- **Protestado** — o cartório lavrou o protesto;
- **Pago no cartório** / **Cancelado** — encerram.

Cada mudança é auditada. *Provisório (Regra 12):* o envio à CENPROT é manual pela tela dela; envio
por integração, baixa do pagamento feito no cartório e a carta de anuência para cancelar protesto
quando o cliente paga direto à Azit ficam **a definir** — por enquanto o operador registra.

### 35.7 Telas

- **Régua:** selos "Notificado em dd/mm" e "Protestado"; ação "Gerar notificação" junto do
  "Iniciar recuperação".
- **Protestos** (menu de cobrança): abas **Para protestar** (com o motivo de cada um),
  **A enviar / Enviados** e **Protestados**; em cada linha, os três campos da CENPROT, o anexo
  para baixar e a troca de situação.
- **Ficha do contrato:** bloco "Recuperação e protesto" com notificações e protestos.

### 35.8 Primeiro caso e pendências

- **Primeiro caso: Elizabete** (contrato 2026080001, HB20S SJD1G12): notificação feita fora do
  sistema em 30/11 → registrada; protesto com o que venceu até 30/11.
- Pendências: modelo da notificação validado pela advogada; aprovação da Meta do
  `azit_notificacao_extrajudicial`; itens provisórios do §35.6.
- **Estado (07/12, F2):** notificação **gerada** pelo sistema e assinada pela Azit na ZapSign (§35.1-A),
  com registro da data de envio; envio automático (WhatsApp/e-mail) e selo na régua ainda não.
- **Estado (01/12, F1):** construídos o registro da notificação (que grava o início da recuperação),
  a lista "Para protestar", a preparação (itens congelados, demonstrativo, ZapSign), o anexo único e o
  andamento — tela **Protestos** (Carteira e cobrança) e bloco "Recuperação e protesto" na ficha do contrato.
  **Fase seguinte:** notificação GERADA pelo sistema (modelo + ZapSign + envio por WhatsApp/e-mail) e selos
  na régua.
