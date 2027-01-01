# Revant Pay — contrato de integração e estado real (#66, Ordem 33/34)

> Ordem 33 ("Integração Revant Pay e homologação do Pix") pediu o adaptador e o relatório dos
> impedimentos reais. Ordem 34 ("Conclusão do checkout Revant Pay") pediu a RPC de
> autoatendimento que faltava, as rotas reais de criação/consulta/confirmação, e a homologação dos
> fluxos financeiros — mantendo os pagamentos reais bloqueados até confirmação comercial,
> homologação e autorização final de Max. Este documento cobre as duas ordens; a seção 5 é o
> relatório conclusivo pedido em ambas. **Nenhuma cobrança real foi criada em nenhum momento.
> Nenhum dado real foi tocado. Nenhum merge/deploy.**

## 1. O que existe agora (Ordem 33 + 34)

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

## 3. Contrato HTTP para o Codex (já serve hoje, mas recusa por estar desligado)

| Chamada do Codex | Efeito |
|---|---|
| `POST /v1/payments/charges/revant_pay` (JWT do assinante) `{purpose, idempotencyKey, amountCents \| tier+periodDays \| packageSlug, discountCode?, customerName, customerEmail, customerCpf?, customerPhone?}` | Cria a cobrança Pix; resposta `{intentId, status:'pending', qrCode, qrCodeImageDataUri, expiresAt}` |
| `GET /v1/payments/charges/revant_pay/{intentId}` (JWT do assinante, só o dono) | `{id, status, amountCents, currency, purpose}` — `status` pode já vir atualizado por reconciliação best-effort |
| Liberação do benefício | **Nunca** na resposta da criação — só depois do webhook `charge.paid` (ou da consulta/reconciliação confirmando), exatamente como `sc_process_payment_webhook_event` já impõe |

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
   por desenho, não é um passo que código algum automatiza.

## 6. O que NÃO foi feito (por desenho, não por esquecimento)

- Nenhuma migration aplicada em produção — só testada em Postgres 17 descartável (destruído ao
  final).
- Nenhum dos três interruptores de segurança foi ligado (§1) — `operating_mode` permanece
  `'simulation'`, `sc_payment_provider_features` permanece com tudo `false` para `revant_pay`.
- `createTransfer` (saque) continua bloqueado — fora do escopo desta ordem.
- Nenhuma credencial real foi lida, pedida ou armazenada neste repositório.
- Nenhum merge/deploy.
