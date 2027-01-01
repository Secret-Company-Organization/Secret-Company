# Revant Pay — contrato de integração e estado real (#66, Ordem 33)

> Ordem de Max: "Integração Revant Pay e homologação do Pix" — prioridade máxima, início do
> faturamento. Este documento é o relatório conclusivo pedido no item 4 ("Encerramento"): o que
> está pronto e testado, o que falta, e os impedimentos reais para ativar cobrança de verdade.
> Nenhuma cobrança real foi criada. Nenhum dado real foi tocado. Nenhum merge/deploy.

## 1. O que mudou nesta ordem

- **`apps/api/providers/revant_pay.mjs`** deixou de ser o placeholder "nenhuma documentação
  encontrada" (28/12/2026) e passou a ser um adaptador real, no mesmo padrão de
  `sushipay.mjs`/`ggpix.mjs`, baseado em documentação pública confirmada byte a byte em duas
  fontes oficiais e consistentes entre si, lidas em 31/12/2026:
  - `https://www.revantpay.com/openapi.json` (OpenAPI 3.1 oficial do fornecedor);
  - `https://revantpay.com/llms-full.txt` (guia de integração oficial, mesmo conteúdo técnico).
  A página HTML `https://revantpay.com/api/docs/tutorial` citada na ordem é uma SPA renderizada
  só no navegador (sem conteúdo no HTML bruto) — as duas fontes acima são o que essa página
  efetivamente carrega, e foram lidas diretamente, sem JavaScript.
- **Continua seguindo o "contrato universal"** de `docs/v31-payment-provider-architecture.md` §3:
  `createCharge`/`getChargeStatus`/`createRefund`/`createTransfer` sempre chamam `callBlocked()`,
  incondicionalmente — nenhuma chamada de rede real a partir do adaptador. `payments-gateway.mjs`
  continua devolvendo 503 para todo provedor enquanto `REAL_OPERATIONS_BLOCKED` for verdadeiro
  (nunca alterado nesta ordem). **Nenhuma rota nova foi exposta no servidor.**
- **Única chamada de rede real desta ordem:** `scripts/ops/revant-pay-health-check.mjs`, que faz
  só `GET /v1/health` (valida a chave, não cria nem toca nenhuma cobrança). Testado com uma chave
  falsa (confirma conectividade real e o formato exato do erro documentado — ver §4). Não pude
  testar com a `REVANT_PAY_API_KEY` real: ela está só no Railway, e este agente não deve manusear
  essa credencial (mesma regra já aplicada à `SUPABASE_SERVICE_ROLE_KEY` na Ordem 26). **Pendente
  de Max**: rodar o script com a chave real.
- **Catálogo** (`supabase/migrations/20261231210000_order33_revant_pay_catalog_update.sql`):
  atualiza `sc_payment_providers.capabilities`/`docs_url`/`credential_ref`/`webhook_secret_ref`
  para `revant_pay` com os valores reais confirmados, substituindo os `"desconhecido"` da Ordem
  15. **Escrita e testada em container Postgres isolado (abaixo), não aplicada em produção.**
  `credential_ref`/`webhook_secret_ref` guardam só os NOMES `REVANT_PAY_API_KEY`/
  `REVANT_PAY_WEBHOOK_SECRET` (já configurados no Railway) — nunca o valor, mesmo formato
  (`^[A-Z][A-Z0-9_]*$`) já exigido pela Ordem 15. `sc_payment_provider_features` **não foi tocada**
  — `charge`/`query`/`webhook`/`refund`/`split`/`transfer` continuam `enabled = false` para
  `revant_pay`, exatamente como a Ordem 15 deixou.
- **Testes isolados** (`tests/financial-provider-adapters.test.mjs`): as 5 verificações antigas
  "sem documentação pública" foram substituídas por 20 verificações reais (conversão reais↔
  centavos, mínimo documentado, exigência de CPF acima de R$1.000, mapeamento de status do
  webhook, assinatura HMAC válida/inválida/expirada, limites do saque). **44/44 no arquivo
  completo (SushiPay + GGPix + Revant Pay), 0 falhas** — sem rede, sem banco.

## 2. Achado real: falta um RPC de autoatendimento para cobrança REAL

`sc_my_checkout_simulate` (Ordem 13, reforçada na 15/25) é a única função que um assinante pode
chamar com o próprio JWT (`to authenticated`, roda sob `auth.uid()`) para criar uma compra — mas
ela está **hardcoded para `provider = 'simulator'`** e marca sucesso imediatamente (sem provedor
real nenhum). A função que cria intenções para QUALQUER provedor real, `sc_admin_create_payment_intent`,
exige `sc_private.sc_require_financial_staff()` — `auth.uid() is null` já barra (`42501`) qualquer
chamada feita com a service-role key do `apps/api`, e mesmo com uma sessão real ela exige papel de
staff com MFA (`aal2`). **Não existe hoje nenhum caminho de autoatendimento (assinante comum,
sem ser staff) para criar uma cobrança Pix com um provedor real.** Isto não é uma limitação da
Revant Pay nem deste adaptador — é uma lacuna na camada de banco que antecede qualquer provedor
real, só não encontrada antes porque SushiPay/GGPix nunca chegaram a este ponto.

**Por que não fechei essa lacuna nesta ordem:** criar uma nova RPC de autoatendimento que efetivamente
gera dinheiro a pagar é uma mudança financeira nova, não uma adaptação do que já existe — a própria
Ordem pede para reaproveitar a arquitetura existente e não criar funcionalidade sem necessidade
comprovada. Prefiro entregar o achado com precisão e o desenho pronto (abaixo) a inventar uma RPC
de cobrança real sem revisão específica de Max.

### Desenho proposto (não implementado — para a próxima ordem/autorização)

Um novo `sc_my_checkout_create_charge(p_purpose, p_idempotency_key, p_provider, ...)`, mesmo corpo
de validação/preço/idempotência de `sc_my_checkout_simulate` (reaproveitado, não duplicado), mas:
1. Recusa se `p_provider <> 'simulator'` e a feature `charge` daquele provedor não estiver
   `enabled = true` (já é o que `sc_admin_create_payment_intent` faz — replicar aqui sob `auth.uid()`).
2. Cria o `sc_payment_intents` com `status = 'pending'` e **sem** chamar
   `sc_process_payment_webhook_event` (diferente do simulador — aqui ninguém paga ainda).
3. Devolve `id`/`amount_cents` para o `apps/api`, que SÓ ENTÃO chama
   `revantPay.createCharge()` (hoje bloqueado por `callBlocked`) com esse valor, grava o
   `charge_id` retornado como `provider_reference` (via uma RPC de atualização dedicada,
   `security definer`, só preenchendo `provider_reference` de uma intenção `pending` própria — a
   coluna `provider` já é imutável por trigger desde a Ordem 15, então isso nunca reatribui o
   provedor) e devolve o QR code ao Codex.
4. O webhook (`POST /v1/payments/webhooks/revant_pay`) valida `X-Revantpay-Signature` com
   `revantPay.verifyWebhookSignature` e chama `sc_process_payment_webhook_event('revant_pay', ...)`
   — essa parte do banco já existe e não muda (Ordem 11/15).

## 3. Contrato HTTP pretendido para o Codex (ainda não servido — ver §2)

Quando o item acima existir, o checkout do Codex chamará **o nosso backend**, nunca a Revant Pay
diretamente (a doc deles é explícita: a chave é secreta, só backend):

| Chamada do Codex | Efeito |
|---|---|
| `POST /v1/payments/charges/revant_pay` (JWT do assinante) | Cria a cobrança Pix; resposta inclui `qr_code` (copia-e-cola), `qr_code_url` (data URI, pronto para `<img>`) e `expires_at` (~30 min, segundo a doc) |
| `GET /v1/payments/charges/revant_pay/{id}` ou polling de `sc_my_payment_intent_status` (se existir um equivalente de leitura) | Status atual, para quando o Codex não conseguir depender só do webhook |
| Liberação do benefício | **Nunca** na resposta da criação — só depois do webhook `charge.paid` (ou da consulta retornando `approved`), exatamente como a doc da Revant Pay exige e como `sc_process_payment_webhook_event` já impõe |

Isto é a INTENÇÃO documentada, não uma rota que já responde hoje — `payments-gateway.mjs` devolve
503 para qualquer uma delas enquanto `REAL_OPERATIONS_BLOCKED` for verdadeiro, e mesmo sem esse
bloqueio a rota de criação ainda não existe (depende do §2).

## 4. Verificação real feita (sem mover dinheiro)

```
$ REVANT_PAY_API_KEY="<chave de teste, não a real>" node scripts/ops/revant-pay-health-check.mjs
GET https://api.revantpay.com/v1/health -> HTTP 401 em 689ms
x-revantpay-version: v1
corpo da resposta: {"error":"API Key inválida ou revogada"}

Resultado: chave ausente, inválida ou revogada (HTTP 401, documentado).
```

Confirma: conectividade real com `api.revantpay.com` a partir do ambiente de desenvolvimento,
versionamento (`x-revantpay-version: v1`, exatamente como documentado na FAQ) e formato de erro
(`{"error": "..."}`, exatamente como documentado em "13. Erros"). **Não prova que a chave real do
Railway funciona** — só Max (ou quem tiver acesso ao Railway) pode rodar o mesmo script com ela,
sem que este agente a veja.

## 5. Impedimentos reais para ativar faturamento de verdade (item 4 da Ordem)

1. **RPC de autoatendimento para cobrança real não existe** (§2) — sem ela, não há como o Codex
   conectar um checkout real, mesmo com tudo o mais pronto.
2. **Rota HTTP real não existe** — `payments-gateway.mjs`/`server.js` precisam de handlers novos
   (criação de cobrança + webhook), análogos aos já existentes para o ProntoID
   (`handleProntoidAgeWebhook` em `server.js`), e isso depende do item 1 estar definido primeiro.
3. **Autenticação real não confirmada por mim** — preciso que Max rode
   `scripts/ops/revant-pay-health-check.mjs` com a `REVANT_PAY_API_KEY` real do Railway.
4. **Aceitação comercial/KYC da Revant Pay para a conta do Secret Company** — a doc é explícita:
   `403` se "KYC não aprovado"; sem isso, nenhuma chamada de cobrança real funcionaria mesmo com
   tudo implementado. Item exclusivo de Max junto à Revant Pay, fora deste repositório.
5. **URL pública de webhook** — a Revant Pay precisa de uma URL HTTPS nossa configurada em
   `https://revantpay.com/api-keys` (ou por `webhook_url` em cada cobrança). Isso só existe depois
   do item 2, e expor essa URL é uma mudança de ambiente/rede fora do escopo local desta ordem.
6. **Saques (`allow_withdrawals`)** — desligado por padrão em chaves novas, segundo a doc. A Ordem
   já instruiu não habilitar saques reais sem validar o contrato correspondente; mantenho essa
   restrição — `buildTransferRequest` está pronto e testado, mas `createTransfer` continua
   bloqueado e eu não sei se a chave do Secret Company tem essa permissão ligada.
7. **Divergência na própria documentação da Revant Pay**: "Regras de negócio" (§3) e o schema
   OpenAPI confirmam mínimo de PIX em R$ 3,00, mas a tabela de campos da seção "4. Cobrança PIX"
   do mesmo guia diz "reais, >= 5". Usei o valor confirmado em dois lugares (R$ 3,00/300 centavos)
   em `MIN_PIX_CENTS`, mas vale confirmar com o suporte da Revant Pay antes de depender disso em
   produção — um valor real abaixo de R$ 5,00 pode ser recusado pela API de verdade apesar do
   schema dizer `minimum: 3`.
8. **Ativação final é sempre um código revisado, nunca automática**: mesmo com os itens acima
   resolvidos, ativar cobrança real exige (a) `sc_admin_set_payment_provider_feature('revant_pay',
   'charge', true)` via o painel administrativo (RPC já existente, Ordem 15) e (b) uma mudança de
   código explícita e revisada em `REAL_OPERATIONS_BLOCKED`/`payments-gateway.mjs` — nunca uma
   variável de ambiente, por desenho da Ordem 15, preservado integralmente aqui.

## 6. O que NÃO foi feito (por desenho, não por esquecimento)

- Nenhuma rota nova em `server.js`/`payments-gateway.mjs` (§2/§5.1-2).
- Nenhuma chamada real de cobrança, consulta, estorno, cancelamento ou saque — `createCharge` etc.
  continuam bloqueados por `callBlocked()`, sem exceção.
- Nenhuma migration aplicada em produção — só testada em Postgres 17 descartável (Docker): schema
  mínimo reproduzido (sc_payment_providers + sc_payment_provider_features + stub de auth.users),
  seed antigo da Ordem 15 aplicado, nova migration aplicada por cima, reaplicada uma segunda vez
  (idempotência confirmada), conferido que as 6 features de `revant_pay` continuam `false`.
- Nenhuma credencial real foi lida, pedida ou armazenada neste repositório.
