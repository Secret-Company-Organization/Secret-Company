# Painel administrativo financeiro — pacote de integração para o Codex (Ordem 13, #66)

Este documento é o mapeamento de telas/campos/ações/permissões para o Codex construir o painel
administrativo financeiro sobre as RPCs já implementadas e testadas (ver
`docs/v30-financial-integration-contract.md`, especialmente a referência consolidada da §10).
Nenhuma migration foi aplicada em produção, nenhum valor comercial foi definido, nenhum layout
existente foi alterado — este arquivo não cria nem modifica HTML/CSS/JS, só especifica o que o
painel precisa chamar.

## Regra geral de permissão

Toda tela e toda ação deste painel exige sessão staff com `aal2` (mesmo padrão de MFA
administrativo já usado em qualquer outro painel do projeto) — a checagem acontece dentro de
cada RPC (erro `42501` se faltar), então o frontend só precisa impedir que a tela abra sem essa
sessão; não há necessidade de duplicar a regra de autorização no cliente, só espelhá-la para dar
uma mensagem amigável antes de chamar a RPC.

**Valores ainda não configurados por Max** (preço, tarifa, comissão) devem ser exibidos como
"não configurado" — nunca como `R$ 0,00` ou "grátis". Isso é uma distinção real no banco
(`price_cents null`/`active=false`), não um detalhe de apresentação: tratar como "grátis" seria
mostrar um dado errado.

## 1. Visão Geral (dashboard)

- **RPCs**: `sc_admin_financial_overview(since)`, `sc_admin_financial_alerts()`,
  `sc_financial_system_status()` (ou `sc_admin_financial_system_status()` para o motivo
  completo).
- **Campos**: receita, estornos, chargebacks, comissão bruta, repasses pagos/pendentes,
  assinaturas ativas/vencidas, pagamentos pendentes, saldo total em carteiras
  (`wallet_total_liability_cents`), valor a repassar ainda não pago
  (`advertiser_payable_unpaid_cents`) — todos de `sc_admin_financial_overview`. Seletor de
  período (`since`) com padrão de 30 dias.
- **Alertas**: lista de `sc_admin_financial_alerts()`, cor por `severity` (`critical` vermelho,
  `warning` amarelo). Se houver qualquer linha com `alert_type='system_suspended'`, mostrar um
  banner fixo no topo de TODO o painel (não só nesta tela), com o motivo, até que staff desative
  a suspensão.
- **Ações**: nenhuma ação de escrita nesta tela, só leitura e navegação para as outras.
- **Permissão**: staff + aal2 (leitura).

## 2. Assinaturas e planos

- **RPCs de leitura**: `sc_admin_subscriptions_list(expired)`, `sc_public_pricing()`.
- **Campos por assinatura**: usuário, tier, status, vigência (`tier_expires_at`),
  `cancel_at_period_end`, `auto_renew`. Filtro: ativas / vencidas.
- **Ações**:
  | Botão | RPC | Campos do formulário |
  |---|---|---|
  | Conceder/alterar plano | `sc_admin_set_advertiser_tier(user_id, tier, expires_at, auto_renew)` | usuário, tier (lista de `sc_plan_tiers`), data de expiração, renovação automática |
  | Renovar | `sc_admin_renew_advertiser_plan(user_id, period_days)` | dias a estender |
  | Cancelar | `sc_admin_cancel_advertiser_plan(user_id, immediate)` | imediato ou só "não renovar" |
  | Definir preço | `sc_admin_set_pricing(tier, period_days, price_cents, active, currency)` | **bloqueado/com aviso explícito até Max autorizar valores comerciais** |
- **Permissão**: staff + aal2 em todas as ações.

## 3. Carteiras e extratos

- **RPCs**: `sc_admin_wallet_statement(user_id, limit)`.
- **Campos**: busca por usuário → saldo atual (soma do extrato) e lista paginada do extrato
  (`kind`, `amount_cents`, `balance_after_cents`, `reference_type`/`reference_id`, `created_at`,
  `created_by`).
- **Ações**:
  | Botão | RPC | Observação |
  |---|---|---|
  | Recarga manual | `sc_admin_wallet_topup(user_id, amount_cents, reference_id, note)` | só homologação/correção pontual, nunca para simular cobrança real — para isso usar o simulador (tela 4) |
  | Ajuste manual | `sc_admin_wallet_adjust(user_id, amount_cents, reference_id, note)` | aceita valor negativo; exigir campo `note` preenchido no frontend (a RPC aceita nulo, mas o painel deve exigir, para rastreabilidade) |
- **Permissão**: staff + aal2.

## 4. Pagamentos e simulador

- **RPCs de leitura**: `sc_admin_pending_payments()`.
- **Campos**: lista de intenções `pending` (usuário, propósito, valor, provedor, criado em).
- **Ações de produção** (quando um provedor real existir):
  | Botão | RPC |
  |---|---|
  | Cadastrar provedor | `sc_admin_set_payment_provider(id, label, mode, active)` |
  | Criar intenção manual | `sc_admin_create_payment_intent(user_id, purpose, amount_cents, provider, reference, metadata)` |
- **Ações do simulador** (homologação, sempre disponíveis, claramente rotuladas "ambiente de
  teste — nenhum dinheiro real"):
  | Botão | RPC |
  |---|---|
  | Simular pagamento (confirma na hora) | `sc_admin_simulate_payment(user_id, purpose, amount_cents, outcome, metadata)` |
  | Simular intenção (passo 1, pendente) | `sc_admin_simulate_payment_intent(user_id, purpose, amount_cents, metadata)` |
  | Simular desfecho (passo 2, depois) | `sc_admin_simulate_payment_outcome(intent_id, outcome, amount_cents)` — `outcome` em `succeeded`/`failed`/`refunded`/`chargeback`; `amount_cents` opcional para estorno parcial |
- **Permissão**: staff + aal2 em todas.
- **Nota de produto**: a UI deve deixar visualmente óbvio qual seção é "simulador" (ambiente de
  teste) e qual é "produção" (dinheiro real), para nenhum staff confundir as duas depois que um
  provedor real for contratado.

## 5. Presentes virtuais e comissões

- **RPCs de leitura**: `sc_public_gifts()`, `sc_admin_commission_summary(since)`.
- **Campos**: catálogo de presentes (slug, nome, preço, ativo); comissão por escopo
  (`gift`/`payout`/`live_minute`) no período.
- **Ações**:
  | Botão | RPC |
  |---|---|
  | Cadastrar/editar presente | `sc_admin_set_gift(slug, name, price_cents, active)` — **bloqueado até Max definir catálogo/preços** |
  | Definir comissão por escopo | `sc_admin_set_commission_rule(scope, commission_bps, active)` — **bloqueado até Max definir percentuais** |
- **Permissão**: staff + aal2.

## 6. Transmissão privada (configuração)

- **RPCs**: `sc_admin_set_live_billing(rate_cents_per_minute, active)` (escrita);
  `sc_admin_commission_summary` já cobre o escopo `live_minute` (leitura, tela 5). A cobrança
  em si (`sc_charge_private_broadcast_minute`) é feita pelo backend durante a transmissão, nunca
  por uma ação do painel.
- **Campos**: tarifa atual por minuto, status ativo/inativo.
- **Ações**: definir tarifa — **bloqueado até Max definir o valor**.
- **Permissão**: staff + aal2.

## 7. Repasses

- **RPCs de leitura**: `sc_admin_payouts_list(status)`.
- **Campos**: anunciante, período, bruto, comissão, líquido, status, pago em.
- **Ações**:
  | Botão | RPC | Observação |
  |---|---|---|
  | Criar repasse | `sc_admin_create_payout(advertiser_id, period_start, period_end, gross_cents, commission_cents)` | idempotente por período (chamar de novo para o mesmo período não duplica); recusa se exceder o saldo disponível do anunciante — a UI deve mostrar essa mensagem de forma clara, não como erro genérico |
  | Marcar como pago | `sc_admin_mark_payout_paid(payout_id)` | só depois da transferência externa confirmada |
- **Permissão**: staff + aal2.

## 8. Estornos e chargebacks

- **RPCs**: `sc_admin_refunds_and_chargebacks(since)`.
- **Campos**: tipo (estorno/chargeback), usuário, valor solicitado (`amount_cents`), valor
  efetivamente recuperado da carteira (`clawed_back_cents` — **tela precisa expor os dois
  separadamente**: se forem diferentes, é prejuízo de crédito já consumido pelo usuário, não um
  erro do sistema), status, data.
- **Ações**: nenhuma ação de escrita direta nesta tela — estornos/chargebacks são sempre
  gerados pelo processamento de webhook (produção) ou pelo simulador (tela 4), nunca criados à
  mão aqui.
- **Permissão**: staff + aal2 (leitura).

## 9. Conciliação e auditoria

- **RPCs**: `sc_admin_financial_reconciliation()`, `sc_admin_financial_audit_log(since, limit)`.
- **Campos (conciliação)**: tipo de divergência, detalhe, referência, valor — **em operação
  saudável esta lista deve estar vazia**; qualquer linha aqui é algo real para investigar, não
  um relatório de rotina.
- **Campos (auditoria)**: data, ator (`created_by`), ação (`kind`), usuário afetado, valor,
  referência — trilha de toda recarga/ajuste/estorno feito manualmente por staff.
- **Ações**: nenhuma — só leitura.
- **Permissão**: staff + aal2.

## 10. Configurações / interruptor de emergência

- **RPCs**: `sc_admin_financial_system_status()` (leitura completa, com motivo),
  `sc_admin_set_financial_suspension(suspended, reason)` (escrita).
- **Campos**: estado atual (suspenso/normal), motivo, quem e quando mudou por último.
- **Ações**: suspender (pedir confirmação explícita e o motivo — campo obrigatório na UI) /
  reativar.
- **Permissão**: staff + aal2. Recomendação de produto (não imposta pela RPC): esta ação é
  grave o bastante para considerar uma segunda confirmação na UI, no estilo "digite SUSPENDER
  para confirmar" — decisão de UX do Codex, não deste contrato.

## Notas finais

- Todas as RPCs usam o padrão já estabelecido no projeto para RPCs administrativas: chamadas
  via PostgREST (`supabase.rpc(...)` no cliente autenticado do staff), nunca por uma rota HTTP
  própria em `apps/api/`.
- Nenhuma tela deste painel deve permitir que um valor comercial (preço, tarifa, comissão) seja
  salvo sem uma confirmação explícita de que Max autorizou aquele valor especificamente — a
  autorização é um processo de negócio fora deste contrato, não algo que a RPC impõe.
