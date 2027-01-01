# Revant Pay — contrato de integração e estado real (#66, Ordem 33/34/35)

> Ordem 33 ("Integração Revant Pay e homologação do Pix") pediu o adaptador e o relatório dos
> impedimentos reais. Ordem 34 ("Conclusão do checkout Revant Pay") pediu a RPC de
> autoatendimento que faltava, as rotas reais de criação/consulta/confirmação, e a homologação dos
> fluxos financeiros — mantendo os pagamentos reais bloqueados até confirmação comercial,
> homologação e autorização final de Max. Ordem 35 ("Concluir o checkout dos Destaques por UF")
> pediu a conclusão do mesmo checkout para o produto de Destaque (vitrine por UF), validação de
> valor/moeda/referência antes de liberar qualquer benefício, e garantia de idempotência entre
> webhook, consulta e reenvio de cobrança. Um complemento final da Ordem 35 (explicitamente "sem
> abrir novas ordens") pediu, só para a Revant Pay: valor integral obrigatório em pagamentos reais,
> validação de moeda/referência/identificador externo, estado sempre lido do banco após a
> conciliação, e validação de concorrência/timeout/duplicidade — mantendo o simulador e as demais
> funcionalidades inalteradas. Um encerramento da Ordem 35 pediu, com prioridade máxima, corrigir
> definitivamente uma duplicidade real de `sc_featured_contracts` no autoatendimento simulado (ver
> §1) e validar simulador e Revant Pay de ponta a ponta antes da publicação conjunta. Este documento
> cobre as três ordens, o complemento e o encerramento; a seção 5 é o relatório conclusivo pedido em
> todas elas. **Nenhuma cobrança real foi criada em nenhum momento. Nenhum dado real foi tocado.
> Nenhum merge/deploy.**

## 1. O que existe agora (Ordem 33 + 34 + 35)

- **`apps/api/providers/revant_pay.mjs`** — adaptador real, baseado em documentação pública
  confirmada byte a byte em duas fontes oficiais e consistentes entre si (`openapi.json` e
  `llms-full.txt`, lidas em 31/12/2026). **Ordem 34:** `createCharge`/`getChargeStatus`/
  `createRefund` fazem a chamada de rede real (fetch) — deixaram de chamar `callBlocked()`.
  `createTransfer` (saque) continua bloqueado, fora do escopo de "criação, consulta e confirmação
  de pagamentos Pix" pedido. A `apiKey` é sempre recebida como argumento explícito — o arquivo
  nunca lê `process.env`, nunca loga nem repassa a chave em texto fora do header `x-api-key`.
- **`public.sc_my_checkout_create_charge`** (nova RPC, self-service, roda sob o JWT do próprio
  assinante) — fecha a lacuna que a Ordem 33 apontou: cria a intenção como `pending` (nunca marca
  sucesso — diferente de `sc_my_checkout_simulate`), calculando o valor exclusivamente no backend
  (mesmo `sc_private.sc_checkout_price` já usado pelo simulador), com idempotência por
  `(user_id, purpose, idempotency_key)`. Recusa explicitamente `provider = 'simulator'` (esse
  caminho continua por `sc_my_checkout_simulate`) e qualquer provedor cujo `lifecycle` não seja
  `adapter_ready`.
- **`public.sc_checkout_attach_provider_reference`** (nova RPC, **sem grant a `anon`/
  `authenticated`** — só a service-role key do `apps/api` pode chamá-la) — grava a referência real
  devolvida pela Revant Pay numa intenção `pending` própria, depois que o backend já confirmou uma
  resposta 2xx de verdade. Recusa reatribuir uma referência já gravada (idempotente por
  construção).
- **Rotas reais em `apps/api/server.js`** (novo — `server.js` agora importa `revant_pay.mjs`):
  - `POST /v1/payments/charges/revant_pay` — autenticado por JWT, chama
    `sc_my_checkout_create_charge`, depois `revantPay.createCharge`, depois
    `sc_checkout_attach_provider_reference`; devolve `qrCode`/`qrCodeImageDataUri`/`expiresAt`.
    Uma repetição idempotente (mesma `idempotencyKey`) nunca chama a Revant Pay de novo — devolve
    o QR já emitido, guardado em `metadata.provider_charge` no primeiro request (proteção central
    contra cobrança duplicada).
  - `GET /v1/payments/charges/revant_pay/{id}` — autenticado, só o dono da intenção (RLS); faz
    reconciliação best-effort consultando a Revant Pay de verdade se ainda `pending` e a feature
    `query` estiver habilitada, sem nunca derrubar a resposta por causa disso.
  - `POST /v1/payments/webhooks/revant_pay` — autenticado só por `X-Revantpay-Signature` (HMAC),
    nunca por Bearer; chama `sc_process_payment_webhook_event` (Ordem 11/15/22, sem alteração).
  - Estas três rotas são interceptadas **antes** de `payments-gateway.mjs`, que continua
    devolvendo 503 para SushiPay, GGPix, e qualquer caminho fora destes três exatos — intocado.
- **CPF/nome/e-mail/telefone do cliente nunca são persistidos** em `sc_payment_intents` — só
  repassados à Revant Pay no mesmo request HTTP (minimização de dado pessoal sensível).
- **Nenhum interruptor de segurança foi ligado.** A nova RPC de criação só aceita uma cobrança real
  se as TRÊS condições abaixo forem verdadeiras ao mesmo tempo — nenhuma delas alterada por esta
  entrega, todas no estado padrão seguro:
  1. `sc_private.sc_require_financial_system_active()` — sem suspensão de emergência (Ordem 12).
  2. `operating_mode = 'production'` — nasce `'simulation'`, só muda por
     `sc_admin_set_operating_mode('production', 'ENTER_PRODUCTION')` (staff+MFA, ledger limpo,
     **irreversível** — Ordem 22).
  3. `sc_payment_provider_features` com `(revant_pay, 'charge') = true` — nasce `false` (Ordem 15).

### Ordem 35 — Destaques por UF para provedor real

- **Achado**: `sc_my_featured_checkout_simulate` (Ordem 25) já cobria o autoatendimento de Destaque
  de ponta a ponta, mas só para `provider = 'simulator'` (sucesso síncrono). Não existia nenhum
  caminho equivalente para provedor real — `sc_checkout_price` (Ordem 24) recusa
  `purpose = 'featured'` de propósito, e `sc_process_payment_webhook_event` (usada por todo
  provedor real para confirmar pagamento de forma assíncrona) não tinha nenhum branch para
  `'featured'`. Ou seja: mesmo que uma cobrança real de Destaque fosse paga, nenhum
  `sc_featured_contracts` seria criado e o Destaque nunca apareceria na vitrine.
- **`public.sc_my_featured_checkout_create_charge`** (nova RPC, self-service, mesmo padrão de
  `sc_my_checkout_create_charge`) — reaproveita `sc_private.sc_featured_quote` (preço por UF, vaga
  disponível, promoção, "já tem contrato ativo") em vez de `sc_checkout_price`, que continua
  recusando `'featured'` sem nenhuma mudança. Cria a intenção como `pending`, nunca sucesso
  imediato. `sc_checkout_attach_provider_reference` (Ordem 34) é reaproveitada **sem nenhuma
  alteração** — já é genérica por propósito.
- **Validação de valor e moeda antes de liberar qualquer benefício** (item 2 da Ordem 35) — achado
  real em `sc_process_payment_webhook_event`: o valor confirmado pelo provedor (`p_amount_cents`,
  vindo do payload do webhook) chegava até a função mas nunca era comparado ao `amount_cents`
  travado na intenção no caminho de sucesso — só era usado no cálculo de estorno parcial. Agora, no
  branch `'succeeded'`, a moeda (`currency = 'BRL'`, defesa em profundidade — a coluna já só aceita
  BRL e a Revant Pay só opera em BRL) e o valor são validados **antes** de creditar carteira, liberar
  assinatura ou liberar Destaque; em caso de divergência, o evento é marcado como processado (nunca
  reprocessado por um retry idêntico) e a exceção impede qualquer efeito — nenhum crédito, nenhuma
  assinatura, nenhum Destaque. A referência (`provider` + `provider_reference`) já era validada
  antes desta ordem pelo próprio `where` que localiza a intenção — não havia o que adicionar aí.
- **`sc_private.sc_fulfill_featured_intent`** (novo, interno) — extrai a criação do
  `sc_featured_contracts` e o posicionamento na vitrine (`sc_private.sc_place_contract`) da segunda
  metade de `sc_my_featured_checkout_simulate`, agora reutilizável tanto pelo simulador quanto por
  qualquer provedor real, chamada de dentro de `sc_process_payment_webhook_event` na transição
  `pending -> succeeded` para `purpose = 'featured'`. Idempotente por construção (nunca cria um
  segundo contrato para a mesma intenção). **Corrige a corrida real** entre cotação (vaga livre) e
  confirmação assíncrona do Pix (vaga pode ter sido ocupada por outro pagamento nesse meio-tempo):
  dinheiro já recebido **nunca** é desfeito por causa disso — o contrato é sempre gravado (prova da
  compra), e só a posição na vitrine fica pendente se não houver vaga, resolvível depois pela staff
  com `sc_admin_place_featured_contract` (já existente, sem nenhuma mudança) — sem nenhuma fila ou
  tabela nova: basta consultar `sc_featured_contracts` com `placed_position is null and valid_until
  > now()`.
- **Estorno/chargeback de Destaque pago por provedor real**: nenhuma mudança necessária —
  `sc_private.sc_featured_refund_hook` (trigger já existente desde a Ordem 27 em `sc_refunds`/
  `sc_chargebacks`) já cancela/sinaliza o contrato pelo `purpose = 'featured'` e `intent_id`,
  independente de qual provedor pagou.
- Rotas novas em `apps/api/server.js`: `POST /v1/payments/featured/revant_pay` (criação, mesmo
  padrão de idempotência contra cobrança duplicada da rota de carteira/assinatura). A consulta
  reaproveita **sem nenhuma mudança** a rota já existente `GET
  /v1/payments/charges/revant_pay/{id}`, que já é genérica por propósito.

### Ordem 35 — complemento final (hardening da conciliação com a Revant Pay)

Max pediu, depois do commit `907c1bb` (Ordem 35), um complemento exclusivo para a Revant Pay,
"sem abrir novas ordens": exigir valor integral confirmado, validar moeda/referência/identificador
externo conforme o contrato do provedor, sempre devolver o estado efetivamente persistido no banco
após a conciliação, e validar concorrência/timeout/duplicidade entre webhook e consulta.

- **Item 1 — valor confirmado obrigatório para provedor real**: `sc_process_payment_webhook_event`
  já validava o valor **quando informado** (Ordem 35), mas um `p_amount_cents` nulo passava direto.
  Agora, na transição para `'succeeded'`, todo provedor diferente de `'simulator'` é obrigado a
  informar um valor não nulo — sem isso, a exceção impede qualquer liberação de benefício e o
  evento é marcado como processado (nunca reprocessado por um retry idêntico). O simulador continua
  podendo confirmar com valor nulo, exatamente como antes (item 5).
- **Item 2 — identificador externo do provedor**: `revant_pay.mjs` (`parseChargeResponse` e
  `parseWebhookEvent`) agora extrai `external_id` da resposta de criação e do payload do webhook
  (campo que a API real já devolve, mas que não era lido antes). `sc_process_payment_webhook_event`
  ganhou um parâmetro opcional `p_external_id`: quando informado por um provedor real, precisa bater
  com o próprio `id` da intenção — divergência recusa a confirmação (mesma defesa em profundidade da
  moeda/valor). `handleRevantPayCreateCharge`/`handleRevantPayFeaturedCreateCharge` também comparam o
  `external_id` devolvido na criação contra o `intent.id` enviado, e recusam com `502` se vierem
  diferentes (a Revant Pay ecoou algo que não faz sentido para essa cobrança).
- **Item 3 — estado sempre lido do banco após a conciliação**: `handleRevantPayChargeStatus` não
  confia mais num status calculado localmente depois de chamar a RPC de reconciliação (que pode ter
  sido um no-op, ter sido recusada, ou ter corrido contra um webhook concorrente) — sempre faz uma
  segunda leitura fresca de `sc_payment_intents` depois da tentativa de reconciliação (sucesso,
  recusa ou nem tentada) e devolve exatamente isso na resposta HTTP.
- **Item 4 — concorrência, timeout e duplicidade**: nenhum mecanismo novo de lock foi necessário — o
  `for update` que `sc_process_payment_webhook_event` já usa (desde ordens anteriores) serializa
  webhook e reconciliação/consulta na mesma intenção; quem chega depois vê o estado já atualizado e
  o guard de transição de estado evita qualquer duplicação. Recuperação após timeout de rede depende
  do `Idempotency-Key: intent.id` já enviado à Revant Pay em toda chamada de `createCharge` (Ordem
  34) — uma repetição após timeout é esperada para devolver a mesma cobrança, nunca criar uma
  segunda. Testado neste complemento: webhook confirma primeiro, reconciliação tardia para a mesma
  intenção chega depois e não duplica nem falha (ver §2).
- **Item 5 — simulador inalterado**: toda a validação nova (valor obrigatório, conferência de
  `external_id`) é restrita explicitamente a `p_provider <> 'simulator'` dentro de
  `sc_process_payment_webhook_event` — `sc_my_featured_checkout_simulate` e
  `sc_my_checkout_create_charge` continuam chamando a função exatamente como antes (6 argumentos
  posicionais, `amount`/`external_id` sempre nulos), sem nenhuma mudança de comportamento.
- **Lição de migration reaproveitável**: `create or replace function` não substitui uma função
  existente quando a lista de parâmetros muda — criar uma função com mais parâmetros do que a
  versão anterior gera uma segunda função *sobrecarregada*, em vez de substituir a original. A
  migration deste complemento precisou de um `drop function if exists
  public.sc_process_payment_webhook_event(text, text, text, text, jsonb, int);` explícito antes do
  `create or replace function` com a assinatura de 7 parâmetros — sem isso, chamadas antigas com
  `null` sem tipo (como as do simulador) ficavam ambíguas entre as duas versões coexistentes.

### Encerramento da Ordem 35 — correção da duplicidade real de `sc_featured_contracts`

**Achado (bug real introduzido pela própria Ordem 35, não pela Revant Pay)**: a Ordem 35 deu a
`sc_process_payment_webhook_event` um novo branch para `purpose = 'featured'` que chama
`sc_private.sc_fulfill_featured_intent` (cria o `sc_featured_contracts` + tenta posicionar na
vitrine) na transição `pending -> succeeded`, para cobrir provedor real. Só que
`public.sc_my_featured_checkout_simulate` (Ordem 25, nunca tocada pela Ordem 35) já chamava
`sc_process_payment_webhook_event('simulator', ...)` diretamente **e**, logo em seguida, inseria o
próprio `sc_featured_contracts` + chamava `sc_place_contract` de novo — código que fazia sentido
antes da Ordem 35 (quando o webhook não criava contrato nenhum para `'featured'`), mas que, desde a
Ordem 35, ficou redundante e passou a criar **dois contratos por compra simulada**: um dentro da
própria chamada ao webhook (via `sc_fulfill_featured_intent`) e outro logo depois, no corpo antigo
da função. `sc_fulfill_featured_intent` é idempotente por `intent_id` (nunca duplica para a *mesma*
chamada de webhook), mas isso não protegia contra este caso — são duas inserções distintas no mesmo
fluxo de execução, a segunda nunca passando por `sc_fulfill_featured_intent`.

**Por que passou despercebido em duas ordens seguidas**: nem o teste original da Ordem 35
(`order35_checks.sql`, 15 cenários) nem o teste do complemento (Ordem 35b, cenário E) jamais
chamavam `sc_my_featured_checkout_simulate` e contavam quantos `sc_featured_contracts` foram
criados — o cenário E só verificava que a intenção chegava a `status = 'succeeded'`, nunca a
contagem de contratos.

**Correção** (migration `20261231250000_order35_fix_featured_contract_duplication.sql`): removida a
criação duplicada de contrato do corpo de `sc_my_featured_checkout_simulate` — a criação do contrato
e a tentativa de posicionamento na vitrine passam a ser feitas **exclusivamente** por
`sc_private.sc_fulfill_featured_intent`, chamada de dentro do webhook, exatamente o mesmo caminho já
usado por qualquer provedor real. O simulador continua chamando
`sc_process_payment_webhook_event` com a mesma assinatura de 6 argumentos posicionais, sem nenhuma
mudança de contrato externo — só o efeito colateral duplicado foi removido; o valor de retorno da
função (o id da intenção de pagamento) não muda. De passagem, `sc_fulfill_featured_intent` também
teve a nota de auditoria corrigida (`note`, no `sc_featured_contracts`): antes fixava
`'self checkout (provedor real)'` mesmo para contratos vindos do simulador (porque, antes desta
correção, só um provedor real alcançava essa função); agora distingue `'self checkout (simulated)'`
de `'self checkout (provedor real)'` pelo `provider` da própria intenção.

**Testes específicos do achado**: cenários G/H/I, em container isolado (mesma restrição estrutural
de ledger limpo para `production` mode das Ordens 22/35b) — compra simulada cria exatamente 1
`sc_featured_contracts` (nunca 2), com `note` e `placed_position` corretos; reenvio com a mesma
`idempotency_key` continua devolvendo a mesma intenção e o mesmo único contrato (nenhum novo);
segundo usuário com compra simulada independente cria exatamente mais 1 contrato (2 no total, nunca
4). **Regressão completa**: os 15 cenários originais de `order35_checks.sql` (provedor real) e os 6
cenários do complemento da Ordem 35b (`order35b_checks.sql` + `order35b_checks_simulator.sql`) foram
reexecutados do zero, em containers descartáveis, com esta correção já aplicada por cima —
todos passando, nenhuma regressão.

## 2. Testes e homologação realizados

- **`tests/financial-provider-adapters.test.mjs`**: 46/46 no arquivo completo. Para
  `createCharge`/`getChargeStatus`/`createRefund`, os testes substituem `global.fetch` por um stub
  local (nunca rede real, nunca uma `apiKey` real) e confirmam: a chave vai só no header
  `x-api-key`; a conversão reais→centavos da resposta; que uma resposta não-OK vira um `Error`
  rejeitado com `.status`/`.providerError`, nunca um "sucesso" silencioso; e que sem `apiKey`
  nenhuma chamada de rede é sequer tentada. `createTransfer` continua testado como bloqueado.
- **`tests/payments-gateway.test.mjs`**: 7/7, inalterado — confirma que o roteador genérico
  continua recusando SushiPay/GGPix/Revant Pay com 503 quando chamado isoladamente (esse teste
  descreve o roteador legado; as três rotas novas da Revant Pay são interceptadas antes dele em
  `server.js`, nunca testadas por este arquivo — documentado explicitamente para não confundir).
- **Migration testada em container Postgres 17 descartável** (schema mínimo reproduzido:
  `sc_payment_providers`/`features`, `sc_payment_intents`/`webhook_events`/`refunds`/
  `chargebacks`, `sc_financial_system_config`+`operating_mode`, `sc_wallet`+`sc_wallet_ledger`,
  `sc_process_payment_webhook_event` — todos copiados verbatim das migrations reais), depois
  destruído:
  - Sem `auth.uid()` → `42501`. Provedor `simulator` → recusado. Provedor desconhecido/`planned`
    → recusado. `operating_mode` ainda `simulation` (mesmo com provedor `adapter_ready`) →
    recusado. Feature `charge` desligada (mesmo já em `production`) → recusado.
  - Depois de ligar `operating_mode='production'` e a feature `charge` (só dentro do container de
    teste, nunca em produção): criação bem-sucedida de uma intenção `pending`,
    `provider_reference` nula. Repetição idempotente (mesma chave) devolve a mesma intenção, sem
    criar uma segunda linha. Mesma chave com valor diferente → recusada.
  - `sc_checkout_attach_provider_reference`: grava a referência uma vez; uma segunda tentativa na
    mesma intenção é recusada; tentar com o provedor errado é recusada.
  - Webhook `charge.paid` confirmado → credita a carteira exatamente o valor da intenção; o MESMO
    evento reenviado (idempotência por `provider_event_id`) não credita uma segunda vez — o saldo
    permanece correto (protege contra "pagamentos duplicados ou falsos liberando benefícios",
    pedido nos itens 2/4 da Ordem).
  - Checagem de `information_schema.routine_privileges`: `sc_my_checkout_create_charge` tem
    `EXECUTE` só para `authenticated`; `sc_checkout_attach_provider_reference` **não tem nenhum
    grant para `anon`/`authenticated`** — só a service-role key do backend alcança.
  - Um achado real corrigido durante este teste: as colunas de saída da própria função
    (`returns table(id, provider, status, purpose, provider_reference, ...)`) viram variáveis
    implícitas dentro do corpo em PL/pgSQL — duas referências não qualificadas a `id`/`purpose`
    dentro de consultas contra `sc_payment_providers`/`sc_payment_intents` ficaram ambíguas
    (erro `42702`) até serem qualificadas com o nome da tabela. Corrigido na própria migration
    antes de publicar, com o achado documentado em comentário no código.
- **Smoke test do `server.js` real** (env de teste, sem Supabase/segredo real): confirma que as
  três rotas novas respondem 401 sem Bearer/assinatura válida, que uma assinatura HMAC corretamente
  computada passa a verificação (a falha seguinte é só a chamada de rede ao Supabase fake, erro
  gracioso, nunca um crash do processo), e que `/v1/payments/charges/sushipay` continua
  respondendo 503 exatamente como antes — nenhuma regressão nos dois provedores não tocados.
- **Não testado/impossível de testar por este agente**: qualquer chamada real contra
  `api.revantpay.com` com a `REVANT_PAY_API_KEY` verdadeira (só Max tem acesso a ela no Railway) e
  qualquer entrega de webhook real (exige uma URL pública registrada na conta da Revant Pay, que
  não existe ainda).

### Ordem 35 — testes da migration `20261231230000_order35_featured_real_checkout.sql`

Mesmo método das ordens anteriores: container Postgres 17 descartável, schema mínimo reproduzido
verbatim (agora incluindo `sc_public_listings`, `sc_featured_periods`/`categories`/`contracts`/
`promo`, `sc_pricing_config`+`sc_resolve_price`, `sc_private.sc_featured_quote`/`sc_place_contract`
— todos copiados das migrations reais de Ordem 11/24/25/27), migration real aplicada por cima tal
como está, depois destruído. 15 cenários, todos passando na mesma execução:

- Sem `auth.uid()` → `42501`; provedor real fora de `operating_mode = 'production'` → `55000`.
- Depois de ligar os dois interruptores (só dentro do container): intenção `featured` criada
  `pending`, valor igual ao de `sc_private.sc_featured_quote` (preço por UF). Mesma
  `idempotency_key`/mesmos parâmetros → mesma intenção (nunca duplica); mesma chave com parâmetros
  diferentes → recusada.
- Webhook `succeeded` com o valor correto → intenção `succeeded`, `sc_featured_contracts` criado
  **e posicionado** na vitrine da UF certa. Reenvio do mesmo evento (retry do provedor) → não
  duplica o contrato nem reaplica o posicionamento.
- Webhook `succeeded` com valor **divergente** do travado na intenção → recusado (`22023`) **antes**
  de qualquer efeito: intenção continua `pending`, nenhum `sc_featured_contracts` é criado. Reenvio
  do mesmo pagamento com o valor correto (novo `provider_event_id`) → confirma e libera normalmente.
- **Corrida real simulada**: usuário cota e cria a cobrança com a vitrine ainda com vaga livre;
  só depois outro perfil ocupa a última vaga da UF; quando o webhook do primeiro finalmente
  confirma, a vitrine já está cheia → pagamento succeeded normalmente, contrato **criado** (prova
  da compra) **sem posição**, nenhuma transação derrubada. Staff resolve em seguida com
  `sc_admin_place_featured_contract` (já existente) assim que uma vaga libera — confirmado no mesmo
  teste.
- `sc_payment_intents.currency` confirmada sempre `'BRL'` (estrutural). `wallet_topup` confirmado
  sem regressão (branch antigo intocado, só a validação de valor foi adicionada antes dele).
- `information_schema.routine_privileges`: `sc_my_featured_checkout_create_charge` só com `EXECUTE`
  para `authenticated`; `sc_fulfill_featured_intent` sem nenhum grant para `anon`/`authenticated`
  (só chamável por outra função `SECURITY DEFINER`, como já era o padrão da Ordem 34).
- `tests/financial-provider-adapters.test.mjs` (46/46) e `tests/payments-gateway.test.mjs` (7/7)
  continuam passando sem nenhuma mudança — `revant_pay.mjs` e
  `payments-gateway.mjs` não foram tocados por esta ordem. Smoke test do `server.js` real confirma
  a nova rota `POST /v1/payments/featured/revant_pay`: 401 sem Bearer, erro gracioso (nunca crash)
  contra um Supabase fake.

### Ordem 35 — complemento final: testes da migration
`20261231240000_order35b_revant_pay_reconciliation_hardening.sql`

Mesmo método, aplicado por cima da migration da Ordem 35 (mesmo container descartável). Seis
cenários, **em duas sessões separadas** (ver nota abaixo):

- **A/A2**: webhook `'succeeded'` para provedor real com `p_amount_cents` nulo → recusado (`22023`);
  intenção continua `pending`, nenhum benefício liberado.
- **B**: o mesmo pagamento, reenviado com o valor correto (novo `provider_event_id`) → confirma
  normalmente — prova que a recusa acima não "queima" a intenção.
- **C/C2**: webhook com valor correto mas `external_id` divergente do próprio `id` da intenção →
  recusado (`22023`); intenção continua `pending`.
- **D**: o mesmo pagamento, reenviado com o `external_id` correto → confirma normalmente.
- **F**: webhook confirma primeiro; uma reconciliação tardia (consulta) chega depois para a mesma
  intenção já resolvida → não duplica o contrato nem falha (exatamente 1 `sc_featured_contracts`
  depois dos dois eventos).
- **E** (simulador, item 5): `sc_my_featured_checkout_simulate` continua funcionando de ponta a
  ponta com a chamada de 6 argumentos posicionais inalterada.

**Nota de metodologia**: o teste E roda numa sessão/container **separado** dos demais — não porque
o código misture os dois caminhos, mas porque `sc_admin_set_operating_mode('production', ...)`
(usado pelos testes A-D/F, que precisam de provedor real habilitado) já exige, desde a Ordem 22,
um ledger **sem nenhuma entrada do provedor `'simulator'`**; usar o simulador primeiro impediria
permanentemente essa virada na mesma sessão. Isso é o comportamento real e correto do sistema — uma
conta que já usou o simulador para teste não pode virar production sem um ledger limpo — não uma
limitação deste complemento.

`tests/financial-provider-adapters.test.mjs` (47/47, uma verificação nova sobre `externalId`) e
`tests/payments-gateway.test.mjs` (8/8) continuam passando. Smoke test do `server.js` real (env
fake) confirma: processo não crasha, as três rotas (`featured/revant_pay`, `charges/revant_pay`,
rota desconhecida) respondem com erro de autenticação gracioso sem Bearer válido.

## 3. Contrato HTTP para o Codex (já serve hoje, mas recusa por estar desligado)

| Chamada do Codex | Efeito |
|---|---|
| `POST /v1/payments/charges/revant_pay` (JWT do assinante) `{purpose, idempotencyKey, amountCents \| tier+periodDays \| packageSlug, discountCode?, customerName, customerEmail, customerCpf?, customerPhone?}` | Cria a cobrança Pix (carteira/assinatura); resposta `{intentId, status:'pending', qrCode, qrCodeImageDataUri, expiresAt}` |
| `POST /v1/payments/featured/revant_pay` (JWT do assinante) `{level, periodDays, promo?, idempotencyKey, customerName, customerEmail, customerCpf?, customerPhone?}` | **Novo (Ordem 35).** Cria a cobrança Pix do Destaque (UF/vaga vêm do perfil publicado do próprio assinante, nunca do cliente); mesma resposta `{intentId, status:'pending', qrCode, qrCodeImageDataUri, expiresAt}`. Recusa se o perfil não tiver vaga/categoria disponível na UF (mesmas regras de `sc_my_featured_quote`) |
| `GET /v1/payments/charges/revant_pay/{intentId}` (JWT do assinante, só o dono) | `{id, status, amountCents, currency, purpose}` — serve **tanto** intenções de carteira/assinatura quanto de Destaque (rota genérica por propósito, sem nenhuma mudança nesta ordem); `status` pode já vir atualizado por reconciliação best-effort. **Desde o complemento final da Ordem 35**: a resposta é sempre uma leitura fresca de `sc_payment_intents` feita *depois* da tentativa de reconciliação — nunca um valor calculado localmente que poderia divergir do que o banco realmente persistiu |
| Liberação do benefício | **Nunca** na resposta da criação — só depois do webhook `charge.paid` (ou da consulta/reconciliação confirmando), exatamente como `sc_process_payment_webhook_event` já impõe. Para Destaque, "liberação" = `sc_featured_contracts` criado; a posição na vitrine pode ficar pendente se a UF estiver sem vaga no instante da confirmação (ver §1, corrida de vaga) — o pagamento em si nunca fica pendente por causa disso |

Hoje, qualquer uma destas chamadas reais é recusada com `503 {"error":"real providers require
production operating mode"}` (ou `"charge feature not enabled for this provider"`), porque os
três interruptores da seção 1 seguem desligados. O contrato não muda quando forem ligados — só o
resultado.

## 4. Verificação de conectividade feita na Ordem 33 (sem mover dinheiro)

```
$ REVANT_PAY_API_KEY="<chave de teste, não a real>" node scripts/ops/revant-pay-health-check.mjs
GET https://api.revantpay.com/v1/health -> HTTP 401 em 689ms
x-revantpay-version: v1
corpo da resposta: {"error":"API Key inválida ou revogada"}
```

Confirma conectividade real com `api.revantpay.com`, o header de versionamento documentado e o
formato de erro exato — sem jamais usar a chave real do Railway. **Continua pendente**: Max rodar
o mesmo script com a `REVANT_PAY_API_KEY` real para confirmar que ela autentica de verdade.

## 5. Impedimentos reais para ativar faturamento de verdade (relatório conclusivo)

Tudo que dependia de escrever código já está pronto e testado (seções 1-2). O que falta agora é
só o que só Max pode decidir ou executar:

1. **Confirmar a chave real** — rodar `scripts/ops/revant-pay-health-check.mjs` com a
   `REVANT_PAY_API_KEY` real do Railway.
2. **Aceitação comercial/KYC da Revant Pay** para a conta do Secret Company — a doc é explícita:
   `403` se "KYC não aprovado". Item exclusivo de Max junto ao fornecedor, fora deste repositório.
3. **URL pública de webhook** — registrar nossa URL HTTPS (`.../v1/payments/webhooks/revant_pay`)
   em `https://revantpay.com/api-keys` (ou via `REVANT_PAY_WEBHOOK_URL`, por cobrança). Sem isso, a
   Revant Pay não tem como nos avisar de um pagamento confirmado — a reconciliação por consulta
   (§1) ajuda, mas não substitui o webhook.
4. **`REVANT_PAY_WEBHOOK_SECRET` real** configurado (já está, no Railway, por Max) — confirmar que
   bate com o segredo da API key real; o autoteste local de `scripts/ops/revant-pay-health-check.mjs`
   ajuda a validar isso sem depender de uma entrega real de webhook.
5. **Saques (`allow_withdrawals`)** — continuam fora de escopo (`createTransfer` ainda chama
   `callBlocked()`); não habilitar sem validar esse contrato à parte com a Revant Pay, como já
   instruído na Ordem 33.
6. **Divergência na doc da Revant Pay** (R$3,00 vs. R$5,00 de mínimo de Pix) — usei o valor
   confirmado em dois lugares (R$3,00/300 centavos); vale confirmar com o suporte deles antes de
   depender disso com dinheiro de verdade.
7. **As duas ações administrativas deliberadas, que só Max deve executar, nesta ordem**:
   a. `sc_admin_set_operating_mode('production', 'ENTER_PRODUCTION')` — staff+MFA, **irreversível**
      (não existe caminho de volta para `'simulation'` — a função recusa explicitamente). Exige o
      ledger livre de qualquer intenção do provedor `simulator`.
   b. `sc_admin_set_payment_provider_feature('revant_pay', 'charge', true)` (e, quando pronto,
      `'webhook'`/`'query'`) — RPC já existente da Ordem 15, painel administrativo.
   Sem as duas, a rota de criação continua recusando com 503, mesmo com tudo o mais configurado —
   por desenho, não é um passo que código algum automatiza. **Estas duas ações valem igualmente
   para carteira/assinatura E Destaque** — não há um interruptor separado por produto; ligar as duas
   libera os três ao mesmo tempo.
8. **(Ordem 35) Capacidade de vitrine por UF configurada pela staff** — `sc_featured_categories`
   (faixas de posição por nível) e `sc_featured_periods` (períodos ativos) precisam ter pelo menos
   uma linha `active` para que `sc_private.sc_featured_quote` devolva `available = true` em
   qualquer UF; isso já é administrável desde a Ordem 25 (`sc_admin_set_featured_level_position`/
   `sc_admin_set_featured_period`), sem nenhuma mudança nesta ordem — só listado aqui porque, sem
   essa configuração comercial, o checkout de Destaque recusa com `'category_unavailable'`/
   `'invalid_period'` mesmo com os dois interruptores de pagamento ligados.

## 6. O que NÃO foi feito (por desenho, não por esquecimento)

- Nenhuma migration aplicada em produção — só testada em Postgres 17 descartável (destruído ao
  final).
- Nenhum dos três interruptores de segurança foi ligado (§1) — `operating_mode` permanece
  `'simulation'`, `sc_payment_provider_features` permanece com tudo `false` para `revant_pay`.
- `createTransfer` (saque) continua bloqueado — fora do escopo desta ordem.
- Nenhuma credencial real foi lida, pedida ou armazenada neste repositório.
- Nenhum merge/deploy.
- **(Ordem 35)** Nenhuma fila/tabela nova para "contrato pago sem vaga" — resolvido com a própria
  RPC de staff já existente (`sc_admin_place_featured_contract`) e uma consulta simples; nenhuma
  nova tela/fluxo de staff foi criada além disso, por não ter sido pedido.
- **(Ordem 35)** Validação de moeda em `sc_process_payment_webhook_event` é defesa em profundidade,
  não resolve uma lacuna viva hoje: `sc_payment_intents.currency` já é sempre `'BRL'` por padrão de
  coluna (nunca escolhida pelo cliente) e a Revant Pay só opera em BRL — não há caminho atual para
  criar uma intenção em outra moeda.
- **(Ordem 35)** Nenhuma regra comercial nova de Destaque (preço, vagas, promoção, "já tem contrato
  ativo") — tudo reaproveitado de `sc_private.sc_featured_quote` (Ordem 25), sem nenhuma mudança.
- **(Complemento final da Ordem 35)** Nenhum preço, comissão, LiveKit, ProntoID ou saque foi tocado
  — `createTransfer` segue bloqueado. Nenhuma ativação de cobrança real (os três interruptores de
  §1 seguem desligados). Nenhum novo mecanismo de lock — reaproveita o `for update` já existente em
  `sc_process_payment_webhook_event` desde ordens anteriores. Nenhuma validação nova de concorrência
  no nível HTTP — a defesa contra timeout/retry depende inteiramente do `Idempotency-Key` já
  enviado à Revant Pay desde a Ordem 34, não de um mecanismo novo.
- **(Encerramento da Ordem 35)** Nenhum layout, preço, comissão, LiveKit ou ProntoID tocado — a
  correção é só a remoção do efeito colateral duplicado em `sc_my_featured_checkout_simulate` e o
  texto da nota de auditoria em `sc_fulfill_featured_intent`; nenhuma regra de negócio, preço ou
  interruptor de segurança mudou. Cobranças reais seguem desativadas.
