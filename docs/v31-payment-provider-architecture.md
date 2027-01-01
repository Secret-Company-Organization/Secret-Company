# Arquitetura financeira multiprovedor (#66, Ordem 15)

> Rótulo usado pelo pedido de Max: "Ordem 14 — Arquitetura financeira multiprovedor". Chamada aqui
> de **Ordem 15** só para não colidir com a Ordem 14 já concluída e registrada (commit `dfef2e0`,
> correção da causa raiz do conflito de migration). O conteúdo é exatamente o que Max pediu.

**Status:** infraestrutura de gerenciamento de provedores pronta, testada em ambiente isolado,
desacoplada dos planos/carteira/presentes/comissões/repasses existentes. Nenhum provedor real foi
contratado, nenhuma credencial real existe em nenhum lugar deste repositório, nenhuma cobrança real
é aceita (bloqueio técnico, não só documental). Pendente apenas decisão comercial de Max (qual
provedor contratar, valores — ver `docs/v30-financial-integration-contract.md` §6) e configuração
das credenciais reais fora deste repositório, por Max/Roxane.

> **Ordem 15 (#66)** — consolidação do gerenciamento multiprovedor (suspensão/substituição real de
> um provedor individual, histórico de operações), Segpay/CCBill/Epoch.com documentados,
> contratos dos painéis Acompanhante/Assinante, separação do simulador nos relatórios comerciais e
> checklist de pendências técnicas para produção — tudo em
> `docs/v32-financial-production-readiness.md`, em cima deste documento.

## 0. O que já existia (Ordens 11-14) e o que esta ordem adiciona

As Ordens 11-14 entregaram planos, carteira, cobranças/repasses, simulador e o modelo de dados de
`sc_payment_providers`/`sc_payment_intents`/`sc_webhook_events` — ver
`docs/v30-financial-integration-contract.md`. Esta ordem (15) **não repete** nada disso: adiciona,
em cima do que já existe, uma camada de **gerenciamento** de provedores (catálogo, funcionalidades,
histórico, saúde, isolamento de credenciais) e os **adaptadores preparados** dos três primeiros
provedores, tudo na migration `supabase/migrations/20261231110000_financial_provider_manager.sql`.
Nenhuma tabela ou função das Ordens 11-14 foi removida; a migration é aditiva (ver §7 e §8).

## 1. Matriz de compatibilidade técnica

Convenções: ✅ confirmado na documentação oficial · ⚠️ parcialmente confirmado/resumo de terceiro,
não lido byte a byte · ❓ não encontrado/não comprovado · ❌ confirmado como NÃO disponível
(diferente de ❓: a própria doc oficial confirma a ausência do recurso) · — recurso não documentado.

> **Atualização de 31/12/2026 (Ordem 33, #66):** a Revant Pay publicou sua API entre 28/12 e
> 31/12/2026 — a linha abaixo, antes toda ❓, está confirmada byte a byte em duas fontes oficiais
> consistentes entre si: `https://www.revantpay.com/openapi.json` (OpenAPI 3.1) e
> `https://revantpay.com/llms-full.txt` (guia de integração). Detalhe completo, migration do
> catálogo e impedimentos reais para ativar cobrança de verdade em
> `docs/v34-revant-pay-integration-contract.md`.

| Provedor | Autenticação | Cobrança | Consulta | Webhook + assinatura | Estorno | Split | Repasse/transferência | Sandbox | Limites |
|---|---|---|---|---|---|---|---|---|---|
| **Simulador** (padrão) | interno, sem rede | ✅ RPC `sc_admin_simulate_payment_intent` | ✅ | ✅ idempotente por evento | ✅ parcial/total | — | — | ✅ (é o próprio sandbox) | nenhum |
| **SushiPay** | ✅ `Authorization: Bearer <chave>`, escopo por operação | ✅ `POST /pix/charges` (centavos, mín. 100) | ✅ `GET /pix/charges/{id}` | ✅ `X-SushiPay-Timestamp`+`X-SushiPay-Signature-V2`, HMAC-SHA256(`timestamp.rawBody`) | ❓ não documentado | ❓ não documentado | ✅ `POST /withdrawals` (Pix) | ❓ não encontrado | ✅ 60 req/min padrão |
| **GGPix** | ✅ `X-API-Key` + allowlist de IP em rotas que movem dinheiro | ✅ `POST /pix/in` | ⚠️ `GET /transactions/:id` (resumo) | ✅ `X-Webhook-Signature: t=..,v1=..`, HMAC-SHA256(`timestamp.rawBody`), **assinatura opcional** (sem secret configurado, nenhum header é enviado) | ⚠️ fluxo `verify-refund`→`refund-status`, só PIX_OUT/COPIAECOLA, janela de 10 dias (resumo) | ⚠️ array `split` com `percentageSplit` 1-85% (resumo) | ✅ `POST /pix/out`, `/ted`, `/boleto/out` | ❓ não encontrado (doc orienta não presumir) | ✅ 600 req/min/IP |
| **Revant Pay** | ✅ `x-api-key` (ou `Authorization: Bearer`), chave `rpay_live_...` | ✅ `POST /v1/charges/pix` (reais, decimal, mín. R$3) | ✅ `GET /v1/charges/{id}` | ✅ `X-Revantpay-Signature: t=..,v1=..`, HMAC-SHA256(`timestamp.rawBody`), janela 300s | ✅ `POST /v1/charges/{id}/refund` (sem valor parcial documentado) | ❌ confirmado indisponível na API pública | ✅ `POST /v1/payouts` (Pix; exige `allow_withdrawals=true` na chave, off por padrão) | ❌ confirmado sem sandbox REST público | ✅ 100 req/min por chave |
| Nitro Pagamentos | ❓ | ⚠️ cria cobrança, `postbackUrl` | ❓ | ⚠️ webhook ao pagar; assinatura não lida | ❓ | ⚠️ aparece na resposta, configuração não comprovada | ❓ | ❓ não encontrado | ❓ |
| Woovi (OpenPix) | ⚠️ | ❓ | ❓ | ⚠️ `X-Webhook-Signature`, algoritmo não comprovado | ❓ | ❓ | ❓ | ✅ `api.woovi-sandbox.com` existe | ❓ |
| Efí Bank (Gerencianet) | ⚠️ mTLS + escopo (detalhe não comprovado) | ✅ cob/cobv Pix (padrão Bacen Pix v2) | ❓ | ⚠️ requer mTLS + `webhook.write` | ❓ | ❓ não encontrado | ⚠️ envio Pix requer webhook do pagador | ⚠️ hosts de homologação citados por terceiros, não oficiais | ❓ |
| Iugu | ⚠️ API key (esquema exato não comprovado) | ✅ faturas/invoices | ❓ | ✅ existe | ⚠️ sub-contas de marketplace, documentado como recurso | ⚠️ baseado em sub-contas | ⚠️ chave de teste separada (SDK de comunidade) | ❓ |
| Asaas | ⚠️ header de API key (nome exato não comprovado) | ✅ | ✅ | ✅ `PAYMENT_SPLIT_DONE`/`PAYMENT_SPLIT_DIVERGENCE_BLOCK` | ❓ não coberto nesta pesquisa | ✅ `walletId` por sub-conta, liquidação automática | ✅ subcontas/BaaS (20/dia em sandbox, 10 titulares distintos em avaliação) | ✅ ambiente/credenciais separados | ✅ limites de subconta documentados |
| Pagar.me (v5) | ✅ HTTP Basic, secret key como usuário | ✅ Orders API v5 | ❓ nome exato do endpoint | ⚠️ eventos assinados (`order.paid`, `charge.refunded`), esquema de assinatura não comprovado | ❓ | ✅ múltiplos `recipients`, `recipient_id`+`amount` (recurso restrito a clientes PSP) | ✅ Recipients API + Transfers API existem | ⚠️ SDK de comunidade alega mesma URL com chaves diferentes (não oficial) | ❓ |

Fontes e detalhes completos por provedor ficam também em `capabilities` (jsonb) de cada linha de
`sc_payment_providers` — consultável via `sc_admin_payment_providers_list()` — com a chave
`unverified` listando explicitamente o que não foi comprovado, nunca omitindo a incerteza.

## 2. Gerenciador de provedores — desenho

Migration `supabase/migrations/20261231110000_financial_provider_manager.sql`, só aditiva sobre o
que já existia:

- **Catálogo** (`sc_payment_providers`, estendida): `lifecycle` (`simulator`/`adapter_ready`/
  `planned`/`disabled`), `is_default` (um só por vez, índice único parcial), `capabilities` (jsonb
  da matriz acima), `docs_url`, `health_status`/`health_checked_at`/`health_note`.
- **Isolamento de credenciais**: `credential_ref`/`webhook_secret_ref` guardam só o **nome** da
  variável de ambiente/segredo da Edge Function (ex.: `'SUSHIPAY_API_KEY'`), nunca o valor — um
  `CHECK` de formato (`^[A-Z][A-Z0-9_]*$`) recusa qualquer string que pareça um valor real colado
  por engano. A credencial de verdade só existe fora deste repositório, configurada por Max/Roxane
  diretamente no ambiente de execução (igual ao padrão já usado para LiveKit/ProntoID em
  `apps/api/server.js`).
- **Funcionalidades por provedor** (`sc_payment_provider_features`): liga/desliga `charge`,
  `query`, `webhook`, `refund`, `split`, `transfer` individualmente. `sc_admin_create_payment_intent`
  e `sc_admin_create_payout` **recusam de verdade** (erro `55000`, não é só uma checagem de UI) uma
  operação num provedor cuja funcionalidade correspondente não está habilitada — é por isso que
  SushiPay/GGPix/Revant Pay não aceitam nenhuma cobrança real mesmo com a migration aplicada: toda
  funcionalidade deles nasce com `enabled = false`.
- **Histórico de alterações** (`sc_payment_provider_audit_log`): toda RPC administrativa desta
  camada grava quem mudou o quê e quando; leitura por `sc_admin_payment_provider_audit_log()`.
- **Indicadores de disponibilidade**: `health_status` (`unknown`/`up`/`degraded`/`down`), reportado
  por `sc_admin_report_payment_provider_health()`. Um provedor marcado `down` também é
  tecnicamente recusado por `sc_admin_create_payment_intent`.
- **Provedor padrão**: `sc_admin_set_default_payment_provider()` só aceita um provedor com
  `lifecycle` `simulator`/`adapter_ready` (nunca um `planned` sem adaptador). O simulador nasce como
  padrão e continua padrão até Max decidir trocar — a troca nunca move transações já existentes
  (ver imutabilidade abaixo), só direciona criações futuras.
- **Preservação do provedor original de cada transação**: `sc_payment_intents.provider` e
  `sc_payouts.provider` (nova coluna) são **imutáveis por trigger** (`sc_private.
  sc_provider_column_immutable`) — não existe nenhum caminho de código, inclusive um erro de
  implementação futura, que consiga trocar o provedor de uma transação já criada.
- **Idempotência de criação** ("pagamentos duplicados"): `sc_payment_intents.idempotency_key`
  (único por `user_id`+`purpose`) — chamar `sc_admin_create_payment_intent` duas vezes com a mesma
  chave devolve a mesma intenção, nunca cria uma segunda linha.
- **Conciliação por provedor**: `sc_admin_provider_reconciliation_summary()`, complementando (não
  substituindo) `sc_admin_financial_reconciliation()` da Ordem 12.

### Correção real encontrada ao desenhar o teste de "eventos atrasados" (item 9 da Ordem)

Auditando `sc_process_payment_webhook_event` (Ordem 11/12) para desenhar o cenário de evento
atrasado pedido pela Ordem, confirmei um defeito real: a função só era idempotente por **evento**
(`provider`+`provider_event_id`), não por **transição de estado**. Um provedor real tipicamente
reenvia ou duplica notificações para a mesma cobrança (comum em Pix — confirmação + reenvio por
timeout) — dois eventos diferentes, ambos "succeeded", para a mesma `provider_reference`,
creditavam a carteira **duas vezes**; um "failed" atrasado chegando depois de um "succeeded" já
aplicado **revertia** o status indevidamente. Corrigido na mesma migration: cada transição agora
exige que a intenção esteja no estado de origem esperado (`pending`→sucesso/falha,
`succeeded`/`partially_refunded`→estorno/chargeback); fora disso, o evento é reconhecido
(idempotente) mas não aplica nenhum efeito. Testado em container isolado (ver §4).

## 3. Contrato universal de adaptador

Todo adaptador em `apps/api/providers/*.mjs` implementa a mesma forma, sem depender uns dos
outros e **sem nenhuma chamada de rede real nesta entrega**:

```
code                 // identificador, igual ao id em sc_payment_providers
capabilities          // espelha a matriz acima, para checagem cruzada em teste
buildChargeRequest()  // puro: monta {method, path, body/headers} a partir de parâmetros
parseChargeResponse() // puro: interpreta a resposta documentada do provedor
buildStatusRequest()  // puro
verifyWebhookSignature({rawBody, headers, secret}) // puro, nunca lança, nunca "confia" sem segredo
parseWebhookEvent()   // puro: mapeia o payload do provedor para {providerEventId,
                      //   providerReference, newStatus, amountCents} — vocabulário que
                      //   sc_process_payment_webhook_event já espera
buildRefundRequest()  // puro, só quando documentado
buildTransferRequest()// puro, só quando documentado
createCharge/getChargeStatus/createRefund/createTransfer // SEMPRE chamam callBlocked() e lançam
                      //   — nenhuma delas chega perto de um fetch() nesta entrega
```

`apps/api/providers/contract.mjs` concentra o bloqueio (`callBlocked`, sem flag de ambiente — é
incondicional) e os utilitários de assinatura (`hmacSha256Hex`, `constantTimeHexEqual`, mesmo
padrão de comparação em tempo constante já usado no webhook do ProntoID em `server.js`). Nenhum
destes arquivos é importado por `server.js`: eles existem preparados, nunca conectados ao fluxo
real da API, até autorização comercial explícita.

> **Atualização de 31/12/2026 (Ordem 34, #66):** o parágrafo acima descreve `sushipay.mjs` e
> `ggpix.mjs`, intocados. Para `revant_pay.mjs`, a Ordem 34 pediu explicitamente as rotas reais de
> criação/consulta/confirmação de Pix — `createCharge`/`getChargeStatus`/`createRefund` deste
> adaptador agora fazem o `fetch()` de verdade (`callBlocked()` só continua em `createTransfer`,
> saque, fora do escopo). A segurança deixou de depender de `callBlocked()` dentro do adaptador e
> passou a depender inteiramente dos interruptores de banco já existentes — `operating_mode`
> (Ordem 22) e `sc_payment_provider_features` (Ordem 15) — mais a nova RPC
> `sc_my_checkout_create_charge` (ver §3a abaixo e `docs/v34-revant-pay-integration-contract.md`).
> `server.js` importa `revant_pay.mjs` e intercepta `/v1/payments/{charges,webhooks}/revant_pay`
> antes de `payments-gateway.mjs` — que continua bloqueando os mesmos caminhos para SushiPay e
> GGPix exatamente como antes (`REAL_OPERATIONS_BLOCKED`, inalterado).

### 3a. Checkout de autoatendimento para provedor real (Ordem 34)

A lacuna encontrada na Ordem 33 — nenhuma RPC de autoatendimento criava uma intenção de pagamento
para um provedor real — está fechada: `public.sc_my_checkout_create_charge` (mesma migration
`20261231220000_order34_revant_pay_self_checkout.sql`) roda sob o JWT do próprio assinante
(como `sc_my_checkout_simulate`), mas em vez de marcar sucesso na hora, cria a intenção como
`pending` e devolve o id/valor para o `apps/api` chamar o provedor de verdade. Depois que a
Revant Pay responde, `public.sc_checkout_attach_provider_reference` (service-role only, nunca
exposta a `authenticated`) grava a referência real — nunca o cliente, que não teria como inventar
uma. Reaproveita sem nenhuma alteração: `sc_private.sc_checkout_price` (preço),
`sc_private.sc_require_provider_mode` (isolamento simulado×real da Ordem 22) e
`sc_payment_provider_features` (Ordem 15). Testado em container Postgres 17 descartável (ver
`memory/CLAUDE_LOG.md`, Ordem 34): rejeição correta em cada camada (sem auth, provedor simulador,
provedor desconhecido/planejado, `operating_mode` ainda `simulation`, feature `charge` desligada),
idempotência (mesma chave devolve a mesma intenção; chave reaproveitada com parâmetros diferentes
é recusada), anexação de referência só uma vez, e confirmação via webhook creditando a carteira
exatamente uma vez mesmo com o evento duplicado.

### 3b. Checkout de Destaques por UF para provedor real (Ordem 35)

Mesmo padrão de 3a, agora para `purpose = 'featured'` (Destaque por UF), que não era coberto pela
Ordem 34: `public.sc_my_featured_checkout_create_charge` (migration
`20261231230000_order35_featured_real_checkout.sql`) reaproveita `sc_private.sc_featured_quote`
(Ordem 25 — preço por UF, vaga disponível, promoção) em vez de `sc_checkout_price`, que continua
recusando `'featured'` sem nenhuma mudança; `sc_checkout_attach_provider_reference` (Ordem 34) é
reaproveitada tal como está. Achado real corrigido nesta ordem: `sc_process_payment_webhook_event`
recebia o valor confirmado pelo webhook mas nunca o comparava ao valor da intenção antes de liberar
qualquer benefício (carteira, assinatura ou Destaque) — agora valida valor e moeda antes de
qualquer efeito, para os três propósitos. O efeito de sucesso para `'featured'` (criar
`sc_featured_contracts` e posicionar na vitrine) foi extraído de `sc_my_featured_checkout_simulate`
para `sc_private.sc_fulfill_featured_intent`, reutilizada pelo simulador e por qualquer provedor
real; corrige a corrida entre cotação e confirmação assíncrona do Pix sem nunca desfazer um
pagamento já confirmado — contrato fica sempre gravado, só a posição pode ficar pendente para a
staff resolver com `sc_admin_place_featured_contract` (já existente). Detalhe completo em
`docs/v34-revant-pay-integration-contract.md`.

**Complemento final da Ordem 35** (migration
`20261231240000_order35b_revant_pay_reconciliation_hardening.sql`, exclusivo para a Revant Pay):
valor confirmado passa a ser obrigatório (não nulo) para qualquer provedor real na transição para
`'succeeded'`; `revant_pay.mjs` passa a extrair `external_id` da resposta de criação e do payload do
webhook, e `sc_process_payment_webhook_event` confere esse identificador contra o próprio `id` da
intenção quando informado por um provedor real; `handleRevantPayChargeStatus` sempre devolve uma
leitura fresca de `sc_payment_intents` feita depois da tentativa de reconciliação, nunca um valor
calculado localmente. Simulador inteiramente inalterado (toda validação nova é restrita a
`p_provider <> 'simulator'`). Detalhe completo, incluindo a lição sobre `create or replace function`
não substituir uma função quando a assinatura muda, em `docs/v34-revant-pay-integration-contract.md`.

**Encerramento da Ordem 35** (migration
`20261231250000_order35_fix_featured_contract_duplication.sql`): corrige um bug real introduzido
pela própria Ordem 35 — `sc_my_featured_checkout_simulate` (Ordem 25) criava um `sc_featured_contracts`
duplicado, porque o novo branch de `sc_process_payment_webhook_event` para `'featured'` (que chama
`sc_private.sc_fulfill_featured_intent`) passou a criar o contrato dentro do webhook, sem que o
código antigo da função de simulação (que também criava o contrato) fosse removido. Corrigido
removendo a criação duplicada; criação de contrato e posicionamento na vitrine agora acontecem
exclusivamente dentro de `sc_fulfill_featured_intent`, para simulador e provedor real igualmente.
Detalhe completo, incluindo os testes de regressão (15 cenários da Ordem 35 + 6 do complemento,
reexecutados do zero com a correção aplicada), em `docs/v34-revant-pay-integration-contract.md`.

### Adaptadores entregues

- **`sushipay.mjs`** — `POST /pix/charges`, `GET /pix/charges/{id}`, webhook com assinatura
  HMAC confirmada, `POST /withdrawals`. Estorno e split: não documentados, não implementados
  (`createRefund`/`createSplit` são `undefined`, nunca inventados).
- **`ggpix.mjs`** — `POST /pix/in`, `GET /transactions/:id`, webhook com assinatura HMAC
  **opcional** (o adaptador nunca reporta sucesso sem segredo configurado), fluxo de estorno e
  split de dois passos (marcados como resumo, não lidos verbatim), `POST /pix/out`/`/ted`/
  `/boleto/out`.
- **`revant_pay.mjs`** — **atualizado na Ordem 33 (31/12/2026):** a Revant Pay publicou sua API
  pública entre 28/12 e 31/12/2026 (confirmado em `https://www.revantpay.com/openapi.json` e
  `https://revantpay.com/llms-full.txt`, consistentes entre si). `POST /v1/charges/pix`,
  `GET /v1/charges/{id}`, `POST /v1/charges/{id}/refund`, `POST /v1/charges/{id}/cancel`,
  `POST /v1/payouts`, webhook com assinatura HMAC confirmada (`X-Revantpay-Signature`). Detalhe
  completo em `docs/v34-revant-pay-integration-contract.md`. **Ordem 34:** `createCharge`/
  `getChargeStatus`/`createRefund` passaram a ser reais (fetch de verdade, apiKey sempre recebida
  por parâmetro, nunca lida do ambiente pelo próprio arquivo); só `createTransfer` (saque) continua
  chamando `callBlocked()`, fora do escopo pedido. `server.js` agora importa este adaptador e
  expõe `/v1/payments/charges/revant_pay` (criação/consulta) e `/v1/payments/webhooks/revant_pay`
  (confirmação), gated inteiramente pelos interruptores de banco da §3a — nunca por uma variável
  de ambiente nova.

Nitro, Woovi, Efí Bank, Iugu, Asaas e Pagar.me ficam só no catálogo (`lifecycle = 'planned'`, linha
em `sc_payment_providers` com a matriz de capacidades), sem arquivo de adaptador — exatamente o
"extensões planejadas" pedido no item 4.

## 4. Evidência de testes (ambiente isolado, sem rede, sem dado real)

**Migration chain** (PostgreSQL 17 descartável, Docker): stub de `auth.uid()`/`auth.jwt()`/
`sc_is_staff()` + as 9 migrations financeiras reais em sequência, a partir da versão de
`20261228130000` já restaurada (Ordem 14) — a mesma estrutura hoje em produção — até a nova
`20261231110000`. Aplicação limpa, sem erro, em container recriado do zero.

**35 verificações funcionais** (2 blocos, container único, sem reuso de estado):
- Acesso não autorizado a toda RPC nova (usuário comum e staff-sem-MFA): 10/10 recusadas com
  `42501`.
- Catálogo completo (10 provedores), simulador como padrão inicial.
- Provedor `planned` recusado para cobrança (`55000`), funcionalidade desligada recusada,
  provedor desconhecido recusado, provedor habilitado aceito, provedor marcado `down` recusado.
- Pagamento duplicado: mesma `idempotency_key` devolve a mesma intenção, uma única linha.
- Troca de provedor padrão, restrição a `simulator`/`adapter_ready`, restauração ao simulador.
- Credencial gravada só como nome, formato inválido recusado (`23514`).
- Histórico de alterações com entradas reais.
- **Evento atrasado/duplicado**: "succeeded" duplicado não credita duas vezes; "failed" atrasado
  não reverte um pagamento já concluído.
- Estorno parcial e total continuam funcionando após o novo guard de transição; estorno sobre
  intenção nunca bem-sucedida é ignorado (nunca cria um reembolso).
- Imutabilidade do provedor (`UPDATE` recusado com `22023`) em intenção e em repasse.
- Repasse com provedor indisponível recusado; repasse sem provedor (fluxo manual de hoje)
  continua funcionando sem nenhuma mudança.

**Regressão de compatibilidade** (reaproveitando o harness da Ordem 14 e o `financial-client.mjs`
real do Codex, commit `1b166ecebe900ef84a81c6fc633f426e9953c743`, sem nenhuma modificação): as
mesmas 19 consultas + 3 RPCs do simulador — **21/21 verificações, 0 falhas** — confirmando que a
Ordem 15 não quebrou nada da integração já validada na Ordem 14, incluindo a chamada do simulador
com 6 argumentos posicionais resolvendo corretamente para o novo overload de 7 (a mesma disciplina
de "nunca reescrever uma função aplicada sob a mesma assinatura" da Ordem 14, aplicada aqui a
`sc_admin_create_payment_intent`: a versão antiga de 6 argumentos foi explicitamente apagada antes
de criar a de 7, para nunca coexistirem como overloads ambíguos).

**Testes isolados dos adaptadores** (`tests/financial-provider-adapters.test.mjs`, sem rede, sem
banco): **31/31 verificações, 0 falhas** — validação de payload, verificação de assinatura
(aceita/rejeita/expira), mapeamento de eventos, limites documentados, e confirmação de que toda
função de chamada real rejeita sem nunca tentar uma requisição de rede.

Total: 35 + 21 + 31 = **87 verificações, 0 falhas**, mais a aplicação limpa da cadeia completa de
migrations.

## 5. Segurança e rollback

- Nenhuma credencial real foi lida, solicitada ou armazenada neste repositório, em nenhum momento
  desta ordem.
- Nenhuma chamada de rede real foi feita a nenhum dos 9 provedores pesquisados — só leitura pública
  de documentação.
- Nenhuma migration foi aplicada em produção; `20261231110000_financial_provider_manager.sql` é
  aditiva (sem `DROP TABLE`/`DELETE`, só `ADD COLUMN IF NOT EXISTS`/`CREATE TABLE IF NOT EXISTS`/
  `ON CONFLICT DO NOTHING`), seguindo o mesmo padrão de reversibilidade das Ordens 11-14: reverter é
  simplesmente não aplicar o arquivo; depois de aplicado, uma configuração pontual errada (ex.: um
  provedor marcado padrão por engano) se desfaz com a própria RPC administrativa que a criou, nunca
  com uma migration nova.
- ProntoID continua desativado; nenhum arquivo de frontend foi alterado.

## 6. Contrato técnico para o Codex — painel administrativo de provedores

RPCs disponíveis (staff + MFA/aal2 já exigido por cada uma; nenhuma delas precisa de checagem
adicional no frontend além de capturar o desafio de MFA como já é feito hoje nos demais painéis
administrativos):

| RPC | Uso no painel |
|---|---|
| `sc_admin_payment_providers_list()` | Tabela principal: id, label, lifecycle (badge: Simulador/Adaptador pronto/Planejado/Desativado), is_default (selo "Padrão"), capabilities (expansível), health_status (verde/amarelo/vermelho/cinza), features (interruptores), updated_at |
| `sc_admin_set_payment_provider_feature(p_provider_id, p_feature, p_enabled)` | Interruptor por funcionalidade (`charge`/`query`/`webhook`/`refund`/`split`/`transfer`) |
| `sc_admin_set_default_payment_provider(p_provider_id)` | Botão "Definir como padrão" — desabilitado na UI para provedores `planned`/`disabled` (a RPC também recusa) |
| `sc_admin_set_payment_provider_credential_ref(p_provider_id, p_credential_ref, p_webhook_secret_ref)` | Dois campos de **texto livre com o nome da variável** (ex. `SUSHIPAY_API_KEY`) — **nunca** um campo de senha/segredo. O painel deve deixar claro que isto não configura a credencial em si, só documenta onde ela mora |
| `sc_admin_report_payment_provider_health(p_provider_id, p_status, p_note)` | Formulário simples (status + nota) — enquanto não há healthcheck automático |
| `sc_admin_payment_provider_audit_log(p_provider_id, p_limit)` | Tabela de histórico (ator, ação, antes/depois, quando) |
| `sc_admin_register_payment_provider(...)` | Só para cadastrar um provedor novo fora dos 10 já seedados — uso raro, tela separada/avançada |
| `sc_admin_provider_reconciliation_summary()` | Painel de conciliação por provedor (contagens e valores por status) |
| `sc_admin_financial_alerts()` / `sc_admin_set_financial_suspension()` | Já existentes (Ordem 12/13) — sem mudança, continuam valendo para o kill-switch global |

Regras de UI que o contrato exige:
- Nenhum campo de senha/token/segredo real em nenhuma tela — só os dois campos de **nome de
  referência** acima.
- O selo de funcionalidade "Cobrança" só pode ser ativado pela UI se `lifecycle` do provedor for
  `simulator`/`adapter_ready` — refletir a mesma regra que a RPC já aplica, para nunca mostrar um
  controle que a API vai recusar.
- Qualquer provedor com `health_status = 'down'` deve aparecer com aviso visível (ex.: banner
  vermelho) na lista e ser **bloqueado para novas cobranças** mesmo que `active`/funcionalidades
  estejam ligadas — a API já recusa; a UI deve explicar o motivo em vez de só mostrar um erro cru.
- Trocar o provedor padrão não afeta nenhuma transação já existente — o painel deve deixar isso
  explícito no texto de confirmação do botão (ex.: "Isto só afeta novas cobranças a partir de
  agora").

## 7. Pendências comerciais (inalteradas desde a Ordem 13 — ver v30 §6)

Preços, comissões, moeda além de BRL continuam decisões exclusivas de Max. **Atualização da Ordem
33 (31/12/2026): Max escolheu Revant Pay** como primeiro provedor e já cadastrou
`REVANT_PAY_API_KEY` no Railway (`secret-live-api`, deploy SUCCESS). **Atualização da Ordem 34
(31/12/2026):** as rotas reais de checkout (criação/consulta/confirmação) e a RPC de
autoatendimento que faltava (§3a) já existem e foram testadas em ambiente isolado. **Atualização da
Ordem 35 (31/12/2026):** o mesmo checkout self-service para provedor real agora cobre também
Destaques por UF (§3b), com validação de valor/moeda antes de liberar qualquer benefício e
idempotência entre webhook/consulta/reenvio — ver `docs/v34-revant-pay-integration-contract.md`
para o estado técnico real e os impedimentos comerciais que ainda faltam (aceitação comercial da
Revant Pay, `allow_withdrawals` para saques, URL pública de webhook registrada na conta deles,
confirmação da chave real via `scripts/ops/revant-pay-health-check.mjs`, e as duas ações
administrativas deliberadas e irreversíveis — `operating_mode='production'` e as features
`charge`/`webhook` habilitadas — que só Max pode executar, e que valem igualmente para
carteira/assinatura e Destaque). SushiPay e GGPix continuam só pesquisados, sem escolha comercial.
