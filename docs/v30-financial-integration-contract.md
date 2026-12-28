# Contrato de integração financeira — Secret Company (Ordem 11, issue #66)

Status: **implementado e testado em ambiente isolado; nenhuma migration aplicada em
produção.** Nenhum valor comercial definido, nenhum serviço de pagamento contratado, ProntoID
continua desativado. Este documento é para o Codex integrar o painel administrativo financeiro
e, quando Max autorizar, para quem conectar um provedor de pagamentos real.

## 0. O que existe e onde

| Migration (não aplicada) | Etapa | Conteúdo |
|---|---|---|
| `supabase/migrations/20261228130000_plan_tier_quota_infrastructure.sql` | 1 | `sc_plan_tiers`, `sc_advertiser_plan` (vigência/renovação/cancelamento), `sc_plan_media_quota`, `sc_pricing_config` + RPCs |
| `supabase/migrations/20261230120000_financial_wallet_credits.sql` | 2 | `sc_wallet`, `sc_wallet_ledger`, créditos para transmissão privada e presentes virtuais + RPCs |
| `supabase/migrations/20261230130000_financial_billing_payouts.sql` | 3 | `sc_payment_providers`, `sc_commission_rules`, `sc_payment_intents`, `sc_webhook_events`, `sc_refunds`, `sc_chargebacks`, `sc_payouts` + RPCs |
| `supabase/migrations/20261230140000_financial_admin_reporting.sql` | 4 | RPCs de leitura para o painel administrativo (Codex) |

Todas as quatro foram validadas juntas, em ordem, num container Docker `postgres:17`
descartável (schema `auth`/`sc_is_staff()` simulados via `current_setting`, sem nenhum dado
real nem conexão com o projeto Supabase do Secret Company — mesmo padrão de testes isolados já
usado em rodadas anteriores). Evidência resumida na seção 6.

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

## 3. Cobranças e repasses (Etapa 3)

Nenhum provedor contratado — `sc_payment_providers` fica vazia. O desenho é agnóstico de
provedor:

- `sc_payment_intents`: uma linha por tentativa de cobrança (`wallet_topup` ou `subscription`),
  `(provider, provider_reference)` único.
- `sc_webhook_events`: todo evento recebido é gravado **antes** de qualquer efeito;
  `(provider, provider_event_id)` único garante que um webhook reenviado (comum em todo PSP)
  nunca é processado duas vezes.
- `sc_process_payment_webhook_event(provider, provider_event_id, provider_reference, new_status,
  payload)` — único ponto de entrada para qualquer provedor real no futuro: credita a carteira
  (`wallet_topup`) ou ativa a assinatura (`subscription`, lendo `tier`/`period_days` do
  `metadata` da intenção) quando `succeeded`; registra `sc_refunds`/`sc_chargebacks` e estorna a
  carteira quando `refunded`/`chargeback`. Sem grant a anon/authenticated — só a Edge Function do
  provedor (autenticada com a service role, depois de validar a assinatura do webhook do lado
  dela) deve chamar isto.
- `sc_commission_rules` (escopo `gift`/`subscription`/`live_minute`) e `sc_payouts`
  (repasse a anunciante: bruto, comissão, líquido) — staff cria e marca como pago
  (`sc_admin_create_payout`, `sc_admin_mark_payout_paid`); a conciliação de "quanto repassar"
  (ex.: soma de `private_call_payout` do período) é uma consulta de leitura, não uma função nova.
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

Não há tabela de auditoria paralela: a trilha vem das próprias tabelas (`created_by`,
`reference_type`/`reference_id`, timestamps), já gravadas no momento de cada operação
staff-only — reaproveita o dado em vez de duplicá-lo.

## 5. Decisões comerciais pendentes de Max (nenhuma assumida nesta rodada)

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

## 6. Evidência de homologação (Etapa 5)

Ambiente: container Docker descartável `postgres:17` oficial, schema `auth`/`sc_is_staff()`
simulados via `current_setting` (sem Supabase Auth real), removido ao final. Nenhum dado real,
nenhuma gravação em produção. As quatro migrations foram aplicadas juntas, nesta ordem, sem
nenhum erro.

Cenários simulados e validados:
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
   do mesmo minuto não cobrou de novo**; minuto seguinte cobrado normalmente.
5. **Webhook de pagamento**: intenção de recarga confirmada via webhook creditou a carteira;
   **reenvio do mesmo evento não creditou de novo**; intenção de assinatura confirmada via
   webhook ativou o tier/vigência corretos a partir do `metadata`; webhook de estorno reverteu o
   crédito da carteira e registrou a linha em `sc_refunds`.
6. **Relatórios administrativos**: todas as oito RPCs da Etapa 4 retornaram dados consistentes
   com os cenários acima; chamada por um usuário sem `aal2`/staff **rejeitada** em todas.

Nenhuma migration foi aplicada em nenhum ambiente além deste container descartável, já removido.
