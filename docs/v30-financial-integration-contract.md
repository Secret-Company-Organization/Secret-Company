# Contrato de integração financeira — Secret Company (Ordens 11 e 12, issue #66)

Status: **implementado, auditado e corrigido em ambiente isolado; nenhuma migration aplicada em
produção.** Nenhum valor comercial definido, nenhum serviço de pagamento contratado, ProntoID
continua desativado. Este documento é para o Codex integrar o painel administrativo financeiro
e, quando Max autorizar, para quem conectar um provedor de pagamentos real.

## Atualização (Ordem 12, #66) — auditoria técnica e correção de defeitos

A Ordem 12 auditou tecnicamente a arquitetura da Ordem 11 e corrigiu, nas próprias migrations
(nenhuma delas havia sido aplicada em nenhum ambiente, então editar em vez de empilhar patches
segue a mesma prática já usada neste projeto), defeitos reais de concorrência, de cobertura de
estorno/chargeback e de controle de repasse. Resumo dos achados e correções nas seções 2, 3 e 4
abaixo (marcados "Ordem 12"); evidência completa de reprodução e validação na seção 7. Nenhum
defeito chegou a ser aplicado em produção — todos foram encontrados e corrigidos dentro do
próprio ambiente isolado desta auditoria, antes do commit.

## 0. O que existe e onde

| Migration (não aplicada) | Etapa | Conteúdo |
|---|---|---|
| `supabase/migrations/20261228130000_plan_tier_quota_infrastructure.sql` | 1 | `sc_plan_tiers`, `sc_advertiser_plan` (vigência/renovação/cancelamento), `sc_plan_media_quota`, `sc_pricing_config` + RPCs |
| `supabase/migrations/20261230110000_financial_operational_controls.sql` | 5 (Ordem 12) | Interruptor único de suspensão de emergência (`sc_financial_system_config`) + RPCs de ativação/consulta |
| `supabase/migrations/20261230120000_financial_wallet_credits.sql` | 2 | `sc_wallet`, `sc_wallet_ledger`, créditos para transmissão privada e presentes virtuais + RPCs |
| `supabase/migrations/20261230130000_financial_billing_payouts.sql` | 3 | `sc_payment_providers`, `sc_commission_rules`, `sc_payment_intents`, `sc_webhook_events`, `sc_refunds`, `sc_chargebacks`, `sc_payouts` + RPCs |
| `supabase/migrations/20261230140000_financial_admin_reporting.sql` | 4 | RPCs de leitura para o painel administrativo (Codex) + conciliação (Ordem 12) |

Todas as cinco foram validadas juntas, em ordem, num container Docker `postgres:17`
descartável (schema `auth`/`sc_is_staff()` simulados via `current_setting`, sem nenhum dado
real nem conexão com o projeto Supabase do Secret Company — mesmo padrão de testes isolados já
usado em rodadas anteriores). Evidência resumida na seção 7.

## 1. Planos e assinaturas (Etapa 1)

- `sc_plan_tiers`: catálogo único dos tiers — `gratuito` (piso implícito), `basico`, `premium`,
  `destaque`. Qualquer tabela que precise de "tier válido" referencia esta, em vez de repetir um
  `CHECK` em cada lugar.
- `sc_advertiser_plan`: um anunciante tem um tier, `status` (`active`/`canceled`/`expired`),
  `tier_expires_at` (fim da vigência), `cancel_at_period_end`, `canceled_at`, `auto_renew`.
  Ausência de linha = `gratuito` implícito (nunca erro).
- `sc_my_plan()` (self-service): devolve o tier gravado **e** o `effective_tier` (cai para
  `gratuito` sozinho quando `tier_expires_at < now()`, sem nenhum cron).
- `sc_cancel_my_plan()` (self-service): só marca "não renovar" — acesso contínua até o fim do
  período já pago, igual a qualquer SaaS.
- `sc_admin_set_advertiser_tier` / `sc_admin_renew_advertiser_plan` /
  `sc_admin_cancel_advertiser_plan(p_immediate)` (staff + aal2): concessão, renovação por
  `p_period_days` e cancelamento (imediato ou só "não renovar") feitos por staff ou, depois de
  um pagamento confirmado, pelo próprio processador de webhook (seção 3).
- `sc_pricing_config` / `sc_public_pricing()` / `sc_admin_set_pricing()`: preço configurável por
  `(tier, period_days)`, **vazia** — `price_cents null` ou `active=false` nunca é tratado como
  grátis (fail closed). Implementa o desenho já proposto em `docs/pricing-access-contract.md`,
  agora com `basico` incluído via `sc_plan_tiers` em vez de `CHECK` duplicado.
- **Relação com "Destaque" de vitrine**: o tier `destaque` (assinatura) é só elegibilidade de
  produto — a posição física (`home_featured_position`, pool global de 20 vagas,
  `sc_assign_home_featured`) continua sendo concedida por staff, como hoje. Esta migration não
  liga as duas coisas automaticamente; a decisão de produto sobre como ligá-las (1 posição por
  assinatura? fila? por estado, como em `docs/pricing-access-contract.md` §"Limites de destaque
  por estado"?) é pendência de Max, não assumida aqui.
- `sc_plan_media_quota`: continua vazia (sem limite até Max definir números).

## 2. Carteira digital e créditos (Etapa 2)

- `sc_wallet` (saldo, nunca negativo — `CHECK balance_cents >= 0`) + `sc_wallet_ledger`
  (extrato append-only, nunca UPDATE/DELETE).
- Toda movimentação passa por `sc_private.sc_wallet_apply_entry()` (interna, sem grant a
  nenhum papel de cliente): trava a linha da carteira (`for update`), nunca deixa o saldo ficar
  negativo, e é **idempotente** por `(user_id, reference_type, reference_id)` — uma segunda
  chamada com a mesma referência não aplica de novo, só devolve o saldo já vigente.
- Self-service: `sc_wallet_balance()`, `sc_wallet_statement()`.
- Staff (homologação/correção, nunca para cobrar de verdade sem um provedor real por trás):
  `sc_admin_wallet_topup()`, `sc_admin_wallet_adjust()`.
- **Transmissão privada**: tarifa por minuto fica em `sc_live_billing_config` (singleton,
  `active=false` por padrão — nunca cobra um valor implícito). `sc_charge_private_broadcast_minute
  (room_id, minute_index, payer_id, host_id)` — chamada só pelo backend (sem grant a
  anon/authenticated, só service_role), idempotente por `room_id:minute_index` (um retry de rede
  do backend nunca cobra o mesmo minuto duas vezes).
- **Presentes virtuais**: catálogo `sc_virtual_gifts` (vazio), `sc_send_gift(recipient, slug,
  idempotency_key)` debita o remetente e credita o destinatário **na mesma transação** (se faltar
  saldo, a função inteira aborta — nunca debita sem creditar), menos a comissão de
  `sc_commission_rules` (escopo `gift`; sem regra ativa = comissão 0%, decisão pendente de Max).
  Idempotente em duas camadas: `sc_gift_events.idempotency_key` único e o próprio ledger.
- **Ordem 12 — correção de deadlock em operações de duas carteiras**: a auditoria reproduziu (ver
  seção 7) um deadlock real do Postgres quando duas transações concorrentes movem dinheiro em
  sentido oposto entre as mesmas duas carteiras (ex.: A manda presente pra B ao mesmo tempo que B
  manda pra A) — cada transação trava sua própria carteira primeiro e espera a outra, em ordem
  invertida. Corrigido com `sc_private.sc_wallet_lock_pair(user_a, user_b)`: trava as duas
  carteiras sempre na mesma ordem global (por uuid) antes de qualquer débito/crédito, chamada no
  início de `sc_send_gift` e `sc_charge_private_broadcast_minute`. Validado com 10 rodadas de
  presentes concorrentes em sentido oposto, zero erros.
- **Ordem 12 — interruptor de emergência**: toda chamada a `sc_private.sc_wallet_apply_entry`
  (ponto único por onde toda movimentação de carteira passa) e a `sc_process_payment_webhook_event`
  checa `sc_financial_system_config.suspended` primeiro (ver seção 5). Com o sistema suspenso,
  recarga, presente, cobrança por minuto, repasse e processamento de webhook são recusados com
  `55000`.

## 3. Cobranças e repasses (Etapa 3)

Nenhum provedor contratado — `sc_payment_providers` fica vazia. O desenho é agnóstico de
provedor:

- `sc_payment_intents`: uma linha por tentativa de cobrança (`wallet_topup` ou `subscription`),
  `(provider, provider_reference)` único.
- `sc_webhook_events`: todo evento recebido é gravado **antes** de qualquer efeito;
  `(provider, provider_event_id)` único garante que um webhook reenviado (comum em todo PSP)
  nunca é processado duas vezes.
- `sc_process_payment_webhook_event(provider, provider_event_id, provider_reference, new_status,
  payload, amount_cents default null)` — único ponto de entrada para qualquer provedor real no
  futuro: credita a carteira (`wallet_topup`) ou ativa a assinatura (`subscription`, lendo
  `tier`/`period_days` do `metadata` da intenção) quando `succeeded`; registra
  `sc_refunds`/`sc_chargebacks` e estorna a carteira quando `refunded`/`chargeback`. Sem grant a
  anon/authenticated — só a Edge Function do provedor (autenticada com a service role, depois de
  validar a assinatura do webhook do lado dela) deve chamar isto.
  **Ordem 12 — dois defeitos reais corrigidos** (reproduzidos e validados na seção 7):
  1. *Estorno após consumo de créditos*: a versão original sempre tentava estornar o valor cheio
     da intenção da carteira; se o usuário já tinha gastado parte/todo o crédito, o débito batia
     no saldo e a função inteira falhava (`insufficient balance`) — o estorno nunca era
     registrado. Agora `sc_private.sc_wallet_claw_back()` recupera só o que ainda existe na
     carteira (nunca deixa saldo negativo) e grava o valor efetivamente recuperado em
     `clawed_back_cents` (novo, em `sc_refunds`/`sc_chargebacks`); a diferença para `amount_cents`
     é prejuízo visível, não um erro engolido.
  2. *Estorno parcial*: o parâmetro `amount_cents` (novo, opcional) permite estornar uma fração
     da intenção — o status passa a `partially_refunded` (novo valor da coluna `status`) em vez
     de `refunded` até a soma de todos os estornos bem-sucedidos cobrir o valor total; um pedido
     que excederia o restante é recusado. Cada evento de estorno grava sua própria referência no
     extrato (inclui o id do evento de webhook) para que dois estornos parciais sobre a mesma
     intenção nunca sejam confundidos um com o outro pela idempotência.
- `sc_commission_rules` (escopo `gift`/`subscription`/`live_minute`) e `sc_payouts`
  (repasse a anunciante: bruto, comissão, líquido) — staff cria e marca como pago
  (`sc_admin_create_payout`, `sc_admin_mark_payout_paid`).
  **Ordem 12 — dois defeitos reais corrigidos**: a versão original aceitava qualquer
  bruto/comissão digitado por staff sem relação com o que o anunciante de fato acumulou em
  `sc_wallet_ledger` (presente/minuto recebidos), e sem nada impedindo dois repasses para o
  mesmo anunciante no mesmo período. Agora `sc_payouts` tem `unique(advertiser_id, period_start,
  period_end)` (uma segunda chamada para o mesmo período devolve o repasse já existente, sem
  debitar de novo) e a criação do repasse **debita o valor líquido diretamente da carteira do
  anunciante** pela mesma função central de todas as outras operações — se o saldo disponível for
  menor que o pedido, a criação inteira é recusada (`insufficient balance`), nunca gera uma
  obrigação maior do que a plataforma deve de fato.
- `sc_admin_create_payment_intent()` (staff, aal2): só para homologação/simulação enquanto não
  há provedor real — cria uma intenção sem nenhuma chamada de rede a nenhum PSP.

### Provedores — candidatos a avaliar (pendência de Max, nenhum contratado)
O modelo comercial do Secret Company é conteúdo adulto/serviços de acompanhamento — a maioria
dos PSPs brasileiros tradicionais recusa isso nos termos de uso. Candidatos que, por operarem
com conteúdo adulto/creator economy em outros mercados, tendem a aceitar esse perfil de negócio
e merecem contato direto para confirmação explícita por escrito antes de qualquer integração:
processadores especializados em "high-risk"/conteúdo adulto (ex. CCBill, Segpay, Epoch) para
cobrança internacional, e negociação direta com adquirentes/PSPs locais para Pix/boleto no
Brasil — nenhum tem hoje aceite confirmado; **nenhuma integração deve começar sem essa
confirmação por escrito**, para não repetir o risco de um PSP cancelar a conta depois de
operacional.

## 4. Gestão financeira administrativa (Etapa 4) — RPCs para o painel do Codex

Todas staff + aal2 (mesmo padrão de `sc_admin_set_advertiser_tier`), expostas via PostgREST
como qualquer outra RPC do projeto:

| RPC | Para o painel mostrar |
|---|---|
| `sc_admin_financial_overview(since)` | receita, estornos, chargebacks, comissão bruta, repasses pagos/pendentes, assinaturas ativas/vencidas, pagamentos pendentes |
| `sc_admin_subscriptions_list(expired)` | lista de assinaturas ativas ou vencidas |
| `sc_admin_pending_payments()` | intenções de pagamento com `status='pending'` |
| `sc_admin_payouts_list(status)` | repasses por status |
| `sc_admin_refunds_and_chargebacks(since)` | estornos e chargebacks unificados |
| `sc_admin_commission_summary(since)` | comissão por escopo (presentes, repasses) |
| `sc_admin_wallet_statement(user_id, limit)` | extrato de qualquer usuário (suporte/auditoria) |
| `sc_admin_financial_audit_log(since, limit)` | trilha de recargas/ajustes/estornos com ator e referência |
| `sc_admin_financial_reconciliation()` (Ordem 12) | linhas de **divergência** (nunca deveriam aparecer em operação saudável): saldo de carteira que não bate com o extrato, pagamento confirmado sem crédito correspondente, repasse sem débito correspondente, estorno/chargeback não totalmente recuperado |

Não há tabela de auditoria paralela: a trilha vem das próprias tabelas (`created_by`,
`reference_type`/`reference_id`, timestamps), já gravadas no momento de cada operação
staff-only — reaproveita o dado em vez de duplicá-lo.

`sc_admin_financial_overview` ganhou (Ordem 12) duas colunas: `wallet_total_liability_cents`
(soma de todo saldo em carteira de todos os usuários — o que a plataforma "deve" em créditos
ainda não gastos) e `advertiser_payable_unpaid_cents` (ganhos de anunciante — presente/minuto
recebidos — ainda não debitados por nenhum repasse). Nota de leitura: `revenue_cents` reflete
intenções **atualmente** com `status='succeeded'` — uma intenção que foi depois
parcial/totalmente estornada ou sofreu chargeback sai desse total (seu status mudou), o que é o
comportamento desde a Ordem 11; para "receita bruta histórica antes de qualquer estorno", somar
também `partially_refunded`, `refunded` e `chargeback`.

## 5. Procedimentos operacionais (Ordem 12, Etapa 5) — ativação, suspensão e rollback

- **Ativação de cada mecanismo**: já é o padrão desde a Ordem 11 — toda tabela de configuração
  (`sc_live_billing_config`, `sc_payment_providers`, `sc_pricing_config`, `sc_virtual_gifts`,
  `sc_commission_rules`) nasce vazia/`active=false`; ativar é Max/staff chamar a RPC
  `sc_admin_set_*` correspondente com valores reais. Nenhuma mudança de código é necessária para
  "ligar" um recurso.
- **Suspensão de emergência**: `sc_admin_set_financial_suspension(suspended, reason)`
  (staff + aal2, `supabase/migrations/20261230110000_financial_operational_controls.sql`) liga/
  desliga um único interruptor (`sc_financial_system_config.suspended`) checado no ponto central
  por onde toda movimentação de carteira e todo processamento de webhook passa — uma única
  chamada bloqueia recarga, presente, cobrança por minuto, repasse e webhook ao mesmo tempo, sem
  precisar desligar cada tabela de configuração uma a uma nem fazer deploy.
  `sc_financial_system_status()` (público, só o booleano) permite ao frontend do Codex mostrar um
  aviso de manutenção antes de tentar uma operação que será recusada;
  `sc_admin_financial_system_status()` (staff) devolve também o motivo e quem/quando suspendeu.
- **Rollback**: como nenhuma migration financeira foi aplicada em produção, reverter hoje é
  simplesmente não aplicar o arquivo. Depois de aplicadas, reverter uma configuração pontual (uma
  tarifa errada, um provedor ativado por engano) é sempre a mesma RPC administrativa que a criou
  — nunca uma migration nova. E qualquer operação que falhe no meio do caminho desfaz 100% do que
  tentou fazer (atomicidade transacional do Postgres): nenhuma linha fica "meio aplicada", o que
  já foi confirmado nos testes de saldo insuficiente da seção 7.

## 6. Decisões comerciais pendentes de Max (nenhuma assumida nesta rodada)

- Preços de `basico`/`premium`/`destaque` por período (`sc_pricing_config` fica com
  `price_cents = null`).
- Tarifa por minuto de transmissão privada (`sc_live_billing_config.active = false`).
- Catálogo e preço dos presentes virtuais (`sc_virtual_gifts` vazia).
- Percentual de comissão da plataforma por escopo (`sc_commission_rules` vazia — comissão
  efetiva é 0% em todo lugar até Max definir).
- Como a assinatura "Destaque" se relaciona com o pool de 20 posições de vitrine
  (`home_featured_position`) — hoje continuam desacoplados por decisão técnica, não comercial.
- Qual(is) provedor(es) de pagamento contratar (seção 3) — nenhum tem aceite confirmado do
  modelo de negócio do Secret Company.
- Moeda além de BRL, se houver.

## 7. Evidência de homologação (Ordens 11 e 12)

Ambiente: container Docker descartável `postgres:17` oficial, schema `auth`/`sc_is_staff()`
simulados via `current_setting` (sem Supabase Auth real), removido ao final de cada rodada.
Nenhum dado real, nenhuma gravação em produção. As cinco migrations foram aplicadas juntas,
nesta ordem, sem nenhum erro.

### Cenários da Ordem 11 (regressão confirmada nesta auditoria)
1. **Plano**: concessão → consulta (`sc_my_plan`) → renovação → autocancelamento
   (`cancel_at_period_end=true`, acesso mantido) → expiração forçada → `effective_tier` cai para
   `gratuito` sozinho. Tier inválido rejeitado (`invalid tier`).
2. **Carteira**: recarga simulada; recarga **duplicada com a mesma referência não dobrou o
   saldo** (idempotência confirmada); ajuste que levaria a saldo negativo **rejeitado**
   (`insufficient balance`).
3. **Presentes**: envio debita o remetente e credita o destinatário já líquido da comissão
   configurada (10% no teste); **reenvio com a mesma `idempotency_key` não cobrou nem creditou de
   novo**; presente para si mesmo **rejeitado**.
4. **Transmissão privada**: tarifa por minuto cobrada uma vez por `room_id:minute_index`; **retry
   do mesmo minuto não cobrou de novo** (reconfirmado com duas chamadas idênticas: 2 lançamentos
   no extrato, não 4).
5. **Webhook de pagamento**: intenção de recarga confirmada via webhook creditou a carteira;
   **reenvio do mesmo evento não creditou de novo**; intenção de assinatura confirmada via
   webhook ativou o tier/vigência corretos a partir do `metadata`.
6. **Relatórios administrativos**: as RPCs da Etapa 4 retornaram dados consistentes com os
   cenários acima; chamada por um usuário sem `aal2`/staff **rejeitada** em todas.

### Cenários novos da Ordem 12 — defeitos reais reproduzidos e corrigidos
7. **Deadlock de concorrência (achado real)**: duas transações travando as carteiras A e B em
   ordem invertida (exatamente o padrão de `sc_send_gift`/`sc_charge_private_broadcast_minute`
   antes da correção) produziram, de fato, `ERROR: deadlock detected` do Postgres ao serem
   executadas concorrentemente. Após a correção (`sc_private.sc_wallet_lock_pair`, trava as duas
   carteiras sempre na mesma ordem global), **10 rodadas de presentes concorrentes em sentido
   oposto (A→B e B→A simultâneos) rodaram sem nenhum erro**; saldos finais conferidos
   matematicamente (cada lado: -10×500 enviados +10×450 líquidos recebidos = -500, de 10000 para
   9500 nos dois usuários).
8. **Estorno após consumo de créditos (achado real)**: usuário recarregou 3000, gastou 2500 em
   presentes (saldo restante 500), depois chegou um chargeback do valor **cheio** (3000) via
   webhook. Antes da correção isso teria falhado inteiro (`insufficient balance`) sem registrar
   nada; com a correção, o chargeback foi registrado (`amount_cents=3000`,
   `clawed_back_cents=500`, saldo foi a zero) e o prejuízo não recuperável (2500) ficou visível —
   confirmado depois na conciliação (item 10).
9. **Estorno parcial (achado real, recurso novo)**: sobre uma intenção de 4000, dois estornos
   parciais sequenciais de 1000 e depois 1500 foram processados corretamente como eventos
   distintos (status `partially_refunded` em ambos, dois registros separados em `sc_refunds` com
   os valores certos); uma terceira tentativa de estornar 2000 (mais que o restante de 1500) foi
   **rejeitada**.
10. **Repasse — teto de saldo e idempotência (achados reais)**: pedido de repasse maior que o
    saldo disponível do anunciante **rejeitado** (`insufficient balance`), sem deixar nenhuma
    linha órfã em `sc_payouts` (confirmado por contagem = 0 após a rejeição); repasse dentro do
    saldo criado normalmente e debitado da carteira; **repetir a mesma chamada para o mesmo
    período devolveu o mesmo id, sem debitar de novo** (idempotência por
    `unique(advertiser_id, period_start, period_end)`).
11. **Conciliação (`sc_admin_financial_reconciliation`, recurso novo)**: depois dos cenários
    acima, a RPC voltou exatamente uma divergência real e esperada (`chargeback_shortfall` de
    2500, referente ao cenário 8) e nenhuma falsa divergência nos outros três tipos de checagem —
    confirmando que o detector fica silencioso em estado saudável e aponta só problemas reais.
12. **Interruptor de emergência (recurso novo)**: com o sistema suspenso
    (`sc_admin_set_financial_suspension(true, ...)`), uma recarga e um envio de presente foram
    **ambos recusados** (`55000`); um usuário comum tentando desativar a suspensão foi
    **rejeitado** (`42501`); staff reativou e um presente voltou a funcionar normalmente.
13. **Bug de SQL encontrado e corrigido durante esta própria auditoria**:
    `sc_admin_financial_reconciliation` tinha uma coluna `amount_cents` ambígua (mesmo padrão de
    bug já visto e corrigido na Ordem 11 em `sc_admin_commission_summary`) — corrigido
    qualificando a referência à tabela antes de qualquer commit.

Nenhuma migration foi aplicada em nenhum ambiente além destes containers descartáveis, ambos
removidos ao final.
