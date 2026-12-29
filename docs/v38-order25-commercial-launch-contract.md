# V38 — Contrato definitivo da Ordem 25 (modelo comercial de lançamento) — backend → Codex

Branch `dev/claude-backend`. Migration: `supabase/migrations/20261231170000_order25_launch_commercial_model.sql` (aditiva, nada apagado,
**nenhum valor comercial gravado por ela**). Precedência: a **última instrução de Max** vence (Fechamento > Ajuste final > Correção >
complemento de 8174244094). Tudo nasce **desligado**: gating de assinatura, campanha e promo de Destaque. Pagamentos reais seguem 503.

## 1. Parametrização inicial (somente ambiente isolado)
`scripts/ops/seed-commercial-config-isolated.sh` → `sc_private.sc_seed_initial_commercial_config()` (idempotente). Recusa: host não-loopback,
sem GUC `sc.allow_commercial_seed=on`, modo ≠ `simulation`, ou qualquer intenção de provedor real. **Nunca roda em produção**; em produção a
staff (aal2) configura pelas RPCs `sc_admin_*` (todas auditadas em `sc_commercial_config_audit`).
Conteúdo do seed (centavos, vigência a partir de `now()`, nacional `*`): Básico 1990/5373/10149/17910 (30/90/180/365 d); Premium
30000/81000/153000/270000; Destaque `tier='destaque'`, `featured_level` 1 Bronze · 2 Ouro · 3 Platina · 4 Diamante · 5 Diamante Negro, períodos
1/7/14/30/90/180/365 d (anual = **365 dias**), tabela de Max ×100; quotas; pacotes `recarga-25/50/100/200/500/1000` (500→credita 55000, 1000→110000);
contribuições 500/1000/2000/5000/10000; comissão 20% (`live_minute`, `contribution`); tarifas; saque mínimo 15000, taxa 0, 2 dias úteis.
Preço por UF/cidade: `sc_admin_set_pricing(..., p_state_code, p_city)` (cidade > UF > nacional). Sem desconto cumulativo automático.

## 2. Contrato único de elegibilidade (assinatura / campanha / Destaque)
`sc_my_access_status()` → `companion, gating_enforced, state ('not_companion'|'active'|'campaign'|'featured'|'lapsed'), effective_tier,
entitlement_source ('paid'|'campaign'|'featured'|'unpaid'|'legacy'), panel_allowed, can_edit, can_broadcast, can_use_internal_chat,
public_profile_visible (sempre true), regularization_required, plan_tier, plan_expires_at, campaign_ends_at`.
Direito = plano pago vigente **ou** campanha ativa (perfil com candidatura `approved`) **ou** contrato de Destaque ativo. `sc_admin_set_subscription_gating(p_enforce)`
liga/desliga a aplicação (default **desligado** = comportamento anterior; rollback lógico).
Vencida (gating ligado, sem direito): perfil público **permanece** (moderação/segurança intactas); WhatsApp/Telegram externos preservados.
Negado server-side com `42501` + mensagem `subscription_required`: painel e histórico (`sc_advertiser_stats`, `sc_my_media_quota_status`, `sc_my_media_quota`,
`sc_my_media_quota_v2`, `sc_my_contact_channels`, `sc_my_advertiser_specialties`, `sc_my_featured_contracts`), edição (triggers em `advertiser_drafts`,
`advertiser_media`, `sc_advertiser_specialties`, `sc_advertiser_contact_channels`), chat interno (policies RESTRICTIVE em `sc_conversations`/`sc_conversation_messages`
→ vale p/ RLS e Realtime), qualquer transmissão (trigger em `sc_live_rooms` para draft/scheduled/live; API `advertiserEligible` → `sc_live_host_enabled`;
token de host; novas sessões e cobrança por minuto: `sc_charge_private_broadcast_minute` recusa anfitriã sem direito; contribuição recusada).
Sessão ativa que perde o direito: a API varre a cada 15 s (`sc_live_lapsed_active_rooms` → `endRoom`: encerra, revoga publicação no provedor, saldo legítimo preservado).
Sempre permitido a vencida: login, `sc_my_plan`, `sc_my_checkout_quote/simulate` (regularização, sem cobrança automática), carteira/extrato
(`sc_wallet_breakdown`, `sc_wallet_statement`), saque (`sc_my_request_payout`/`sc_my_withdrawal_terms`), `sc_my_withdraw_ad()` (retirada voluntária, audita `unpublished`),
revogação de consentimento de contato (UPDATE com `consented_at=null`), apagar mídia/dados próprios, notificações. Papéis isolados: assinante comum e staff não são afetados.

## 3. Campanha de lançamento (Premium grátis) e avisos
`sc_admin_set_launch_campaign(p_enabled, p_starts_at, p_ends_at)` (staff+aal2; exige datas; **prorrogar = chamar de novo**; histórico em `sc_commercial_config_audit`
chave `launch_campaign`; fuso de referência `America/Sao_Paulo`, datas são `timestamptz` explícitas). Inicialmente desligada, **sem data real** (decisão aberta).
Efeito dinâmico (sem job, expiração idempotente por relógio do servidor): elegível = candidatura `approved`, inclusive cadastros no meio da janela, até o fim comum;
não é compra (sem intenção/ledger), não dá posição de vitrine, não substitui verificação. Fim: quem tem plano pago mantém o contratado; os demais voltam a **Básico**
(quota Básico; excedente preservado e não servido na galeria pública; sem dívida, cobrança, renovação ou exclusão).
`sc_my_campaign_status()` → `campaign_enabled, state ('inactive'|'upcoming'|'active'|'ended'), starts_at, ends_at, eligible, promo_active, days_remaining,
paid_tier, effective_tier, post_end_tier ('basico'), must_subscribe_to_keep_active, notice_days {30,15,7}`.
Avisos: `sc_dispatch_subscription_notices()` (service_role; a API chama de hora em hora) cria `sc_notifications` kind `campaign_ending`/`subscription_expiring`
no marco 30/15/7 dias, uma vez por marco (`sc_notice_log`). Painel de staff: `sc_admin_commercial_launch_state()`.

## 4. Destaque por UF (100 posições, DF incluído)
Posição ≠ nível. Unicidade `(UF, posição)` no banco (`sc_public_listings_uf_slot_key`; UF vem **do perfil validado**, nunca do cliente; legado sem UF cai no balde `--`).
Categorias administráveis `sc_admin_set_featured_category(level,slug,label,pos_from,pos_to,active,promo)`: Bronze 81–100, Ouro 61–80, Platina 41–60,
Diamante 21–40, Diamante Negro 1–20 (20 por categoria) + categoria promocional nível 6 (1–100, preenche do fim). Colocação (`sc_admin_place_featured_contract`, atômica por
advisory lock da UF): mapeamento nível→posição da Ordem 22 tem precedência se configurado; senão primeira posição livre da faixa; cheia → `53400`; posição ativa de outro perfil nunca é
sobrescrita (`23505`). Ocupação: `sc_admin_featured_slots(p_state)`; leitura pública: `sc_public_home_featured(p_state_code default null)` → `listing_id, state_code, home_featured_position, category_level, promo`.
Compra do anunciante (simulada): `sc_my_featured_quote(p_level, p_period_days, p_promo default false)` → `level, period_days, promo, state_code, list_cents, final_cents, currency, slots_free, available, reason`
(`reason`: `published_listing_required|state_required|promo_unavailable|invalid_period|promo_capacity_full|category_unavailable|price_not_configured|already_has_active_contract|no_slot_available`);
`sc_my_featured_checkout_simulate(p_level, p_period_days, p_idempotency_key, p_promo default false)` → id da intenção (`purpose='featured'`). Contrato congela preço/validade/UF
(`price_cents`, `list_cents`, `valid_until`, `state_code`, `promo`). Destaque **não** cobra Premium junto. Relação Destaque×Premium: **comportamento atual preservado** (independentes) — decisão aberta.
Promo: `sc_admin_set_featured_promo(p_enabled,p_starts_at,p_ends_at,p_price_cents,p_period_days,p_capacity_per_uf)` (default R$59,90/30 d, 100 por UF, desligada); só 30 d (nunca 3×30 com desconto);
após a janela não é oferecida a novos e contratos promo valem até o fim com preço congelado. Estorno de intenção `featured` não cancela contrato automaticamente (decisão aberta).

## 5. Quotas (server-side, sem apagar)
`sc_plan_media_quota` + `max_private_photos/videos`; `advertiser_media.visibility ('public'|'private')`. Básico 5/1/0/0 · Premium 20/5/20/5 · Destaque (qualquer nível, contrato ativo) 40/10/40/10.
Insert/troca de visibilidade acima da quota → `23514`. `sc_my_media_quota_v2()` → `media_type, visibility, used, max_allowed, over_limit, tier`. `sc_admin_set_private_media_quota(tier, photos, videos)`.
Galeria pública serve só `visibility='public'` e só até a quota vigente; mídia privada não vai à vitrine (entrega a participantes autorizados = decisão aberta).

## 6. Carteira, bônus, contribuições, comissão
1 crédito = R$1. Bônus = crédito acima do pago do pacote (`credit_cents − price_cents`), gravado em `sc_wallet.bonus_balance_cents` e `sc_wallet_ledger.bonus_delta_cents`.
Consumo (minuto privado, presente, contribuição) usa **bônus primeiro**; a acompanhante recebe 80% do valor consumido de qualquer origem (bônus financiado pela plataforma; passivo em `sc_admin_bonus_liability()`).
Bônus: não sacável (fora do elegível), não transferível, não reembolsável em dinheiro; estorno/chargeback anula o bônus não consumido (proporcional) e recupera o pago até o saldo, nunca negativo.
`sc_wallet_breakdown()` → `total_cents, paid_cents, bonus_cents, withdrawable_cents`.
Contribuição: `sc_send_contribution(p_room_id, p_amount_cents, p_idempotency_key)` → id (valores de `sc_public_contribution_options()`; sala `live`; assinante verificado; anfitriã com direito); duplicada devolve o mesmo id sem cobrar;
`sc_my_contribution_receipts(p_limit)`; contador agregado `sc_room_contribution_summary(p_room_id)` (só anfitriã da sala e staff aal2); notificação `contribution_received`. Admin: `sc_admin_set_contribution_option`, `sc_admin_preview_commission(scope, amount)`.
Tarifas: `sc_admin_set_live_modality_rate(modality,rate,active)` / `sc_public_live_modality_rates()` — sala pública R$0, coletiva paga R$3/min **desligada** (nenhuma modalidade nova ativada), privada R$5/min; 20/80 só em modalidades pagas; cobrança real continua só no minuto privado existente.

## 7. Saque
Mínimo R$150 (`sc_admin_set_withdrawal_terms(min,fee_bps,provider_fee_cents,sla_business_days,active)`), sem taxa de plataforma; custo de provedor parametrizável (default 0, informado em `sc_my_withdrawal_terms()`: `min_cents, fee_bps, provider_fee_cents, sla_business_days, rules_active, destination_status, eligible_cents, held_cents, blocked, can_request, reason`).
Pix titularidade: `sc_my_set_payout_destination(type,key,holder)` (volta a `pending` ao mudar) → `sc_admin_verify_payout_destination(user, approve)`; saque exige destino `verified`. Elegível = ganhos (presentes, minutos, contribuições) líquidos de saques − reservas;
`sc_admin_hold_payout(user, amount, reason, blocks_all)` / `sc_admin_release_payout_hold`; disputa (`blocks_all`) bloqueia tudo; suspensão financeira bloqueia (`55000`); duplo saque impedido (pendente + débito atômico + unicidade).
`sc_admin_approve_payout(id)` define `expected_pay_by` = +2 dias úteis (sem feriados). Saque **não** é bloqueado por assinatura vencida (via de saída de valores legítimos — validar com Max).

## 8. Decisões abertas (não inventadas)
1) Data real de lançamento / janela 3 meses (propõe-se 3 meses de calendário em America/Sao_Paulo, datas explícitas). 2) Relação Destaque×Premium (incluso × pré-requisito); alternativas: exigir plano pago para comprar Destaque ou conceder Premium com Destaque.
3) Duração anual = 365 d. 4) Provedor/taxa de saque e calendário de feriados. 5) Canais mínimos de suporte/privacidade/recuperação de conta para vencida (hoje: retirada voluntária, consentimento, extrato/saque, login; suporte por ticket depende de Max validar canal).
6) Exceção operacional de saque a vencida. 7) Entrega da galeria privada a participantes autorizados. 8) Refund de Destaque cancelar contrato. 9) Avisos: marcos 30/15/7 enviados como notificação interna (sem e-mail/push).

## 9. Evidências (stack local descartável: PostgREST+GoTrue reais, JWT, MFA TOTP)
`supabase db reset --local` (89 migrations) → Ordem 22: **72/72**; **Ordem 25: 130/130** (`tests/homologation/order25-commercial-launch.mjs`, requer reset + seed isolado); `frontend-backend-contract`: 81 RPCs, 0 incompatibilidades contra o frontend `cb4cf1e` e HEAD `57f7d4f`;
`node --test` 8/8 (backend) e 19/19 (integração com frontend); `verify-pending-migration-order.sh`: 18 pendentes aplicadas isoladamente ≡ replay completo.
Cobertura: 100º/101º em SP, mesma posição em UFs distintas, concorrência 21→20, preservação de contratos, 40 preços de Destaque/assinatura, quotas 3 tiers, desconto não cumulativo (recarga 500 = 550 sem desconto extra),
bônus (consumo, estorno total/parcial/pós-consumo), contribuição duplicada, comissão, saque 149,99/150, elegível, reserva, disputa, suspensão, duplo saque, campanha (janela, meio da janela, borda 1 s, prorrogação, concorrência, avisos), promo, vencida (painel, edição, chat, live, regularização, papéis).

## 10. Checklist de liberação (nada executado em produção)
Aplicar as 18 migrations de `scripts/ops/pending-migrations.txt` na janela autorizada → NÃO rodar o seed → configurar valores pela staff (aal2) → manter gating/campanha/promo **desligados** até Max confirmar datas → ligar gating só após campanha configurada e comunicado → deploy da API (`advertiserEligible`, varredura) → monitorar `sc_live_lapsed_active_rooms`. Rollback: `sc_admin_set_subscription_gating(false)` desliga todos os bloqueios sem reverter dados.

---

# Delta Ordem 27 — fechamento das 8 decisões (migration `20261231180000_order27_v38_closure.sql`)

Substitui o §8 (decisões abertas). Aditivo; nenhum valor comercial gravado pela migration. Restam pendentes **só**: data real de lançamento, provedor/tarifa real de saque e autorização de produção.

| # | Decisão (Max) | Implementação |
|---|---|---|
| 1 | Campanha 3 meses, America/Sao_Paulo, datas explícitas, off por padrão | Sem mudança de código: `sc_admin_set_launch_campaign(p_enabled, p_starts_at, p_ends_at)` (staff+AAL2). Data real: autorização futura. |
| 2 | Destaque inclui Premium enquanto vigente | `sc_my_access_status` / `sc_entitlement`: `tier='destaque'`, `source='featured'`, sem exigir/cobrar assinatura; quotas próprias do Destaque preservadas; ao expirar, recalcula (plano pago → campanha → vencida). Campanha + Destaque: vale o Destaque. |
| 3 | Anual = 365 dias | Já vigente (config de período). |
| 4 | Provedor/custo do saque configuráveis; SLA 2 dias úteis c/ feriados | `sc_admin_set_withdrawal_provider(p_name, p_provider_fee_cents)` (nulo/0 por padrão; nada inventado). `sc_business_holidays` + `sc_private.sc_add_business_days(date,int)`; `sc_admin_set_business_holiday(day,name,source,active)` (staff+AAL2, auditado); `sc_public_business_holidays(p_year)`. Seed de **referência** 2026–2028 só no script isolado; **conferir fonte oficial vigente antes de produção**. |
| 5 | Conta vencida | Perfil público e WhatsApp/Telegram permanecem; painel/edição/histórico/chat interno/transmissão bloqueados (42501 `subscription_required`). Suporte/recuperação/privacidade: central existente `sc_subscriber_tickets` (source_role `advertiser`), sem painel; retirada voluntária e revogação de consentimento permanecem. |
| 6 | Saque separado | **`sc_my_financial_channel()`** (funciona para vencida): `account_state ('not_companion'/'active'/'lapsed'), eligible_cents, held_cents, blocked, destination_status, pending_payout, min_cents, sla_business_days, receipts jsonb[{id,gross_cents,fee_cents,net_cents,status,requested_at,expected_pay_by,paid_at}]`. Saque via `sc_my_request_payout()` (Pix verificado, mínimo R$150, disputas); crédito comprado/promocional não entra. `sc_my_withdrawal_terms()` retorna `min_cents, fee_bps, provider_name, provider_fee_cents, sla_business_days, rules_active, destination_status, eligible_cents, held_cents, blocked, can_request, reason`. |
| 7 | Galeria privada | Reaproveita #45 (gate de assinante verificado perdido na Ordem 25 restaurado: **regressão corrigida**). Novo: `sc_private_gallery_requests` (`pending/accepted/declined/revoked`, `expires_at`); RPCs `sc_request_private_gallery(listing)→uuid` (idempotente; notifica), `sc_my_private_gallery_requests()`, `sc_respond_private_gallery(request,'accept'/'decline'/'revoke',hours=72)` (accept exige direito vigente; revoke/decline sempre), `sc_private_gallery_access(listing)→(status,expires_at)` (inclui `expired`), `sc_private_gallery_items(listing)`, `sc_private_gallery_item_source(listing,media)`. Entrega: edge `catalog-gallery?scope=private` (JWT do usuário a cada requisição ⇒ revogação/expiração imediatas; sem URL durável; sem bypass de RLS). Sem nova modalidade de live. |
| 8 | Estorno do Destaque | Triggers em `sc_refunds`/`sc_chargebacks`: acumulado ≥ valor ⇒ cancela contrato e libera só a posição dele (atômico, `FOR UPDATE`, idempotente). Parcial ⇒ `sc_featured_refund_reviews` (conciliação). Admin: `sc_admin_featured_refund_reviews(p_status)`, `sc_admin_resolve_featured_refund_review(review,cancel,note)` (staff+AAL2, auditado). |

Outra correção: `sc_private.sc_entitlement`/`sc_is_companion` deixam de ser executáveis por `authenticated`.

**Delta para o Codex:** (a) tela financeira da conta vencida via `sc_my_financial_channel`; (b) `sc_my_withdrawal_terms` ganhou campos; (c) botão de solicitar galeria privada + estados de `sc_private_gallery_access`; solicitações no painel; (d) galeria privada em `catalog-gallery?scope=private&listing=…[&media=…]` com Authorization; (e) painel staff: feriados, provedor, conciliação; (f) notificações `private_gallery_request` e `private_gallery_decision`.

**Evidências (stack local real: PostgREST, GoTrue, JWT, MFA TOTP):** Ordem 27 62/62; Ordem 25 130/130; Ordem 22 72/72 (sem seed); contrato front↔back 111 RPCs, 0 incompatibilidades vs frontend `c4db4ec`; `node --test` 22/22; 20 pendentes isoladas ≡ replay completo (inclui a P0 do chat). Contagem de migrations: 88 versionadas em `1a77801` + 2 (closure e P0 do chat) = 90 no working tree; o "88/89" do relatório V38 era antes/depois da Ordem 25, sem divergência real.

**Runbook GO/NO-GO (produção, NÃO executado):** 1) backup + ponto de restauração; 2) aplicar `pending-migrations.txt` (20 arquivos) em ordem, janela exclusiva; 3) rollback não destrutivo: tudo aditivo com flags OFF (`sc_subscription_gating.enforce`, campanha, promo); reverter = desligar flags, sem dropar tabelas; 4) valores comerciais só pelas RPCs admin (staff+AAL2); 5) conferir feriados na fonte oficial; 6) deploy da edge `catalog-gallery` e da API; 7) smoke: `sc_my_access_status`, `sc_public_home_featured`, `sc_my_financial_channel`, galeria privada (autorizado/terceiro/revogado/expirado), estorno em simulador; 8) GO só com data de lançamento, provedor/tarifa e autorização de Max; NO-GO se qualquer smoke falhar.

---

# Complemento P0 da Ordem 27 — chat interno e Realtime (migration `20261231190000_order27_p0_chat_select_policies.sql`)

**Causa (reproduzida):** as políticas de SELECT de `sc_conversations` e `sc_conversation_messages` foram criadas direto em produção e nunca versionadas (mesmo drift #2 de `20261126170500`). No replay só havia INSERT permissivo + ALL restritivo (Ordem 25) ⇒ PostgREST devolvia 0/1 conversa e 0/4 mensagens e o Realtime não entregava. **Não** era regressão da Ordem 25: a restritiva só restringe; sem permissiva nunca há linha. O commit `4a93713` não tocava no chat (correto, mas sem evidência). **Correção mínima:** `conversations_participant_select` (`auth.uid()` ∈ participantes) e `messages_participant_select` (via `sc_private.sc_is_conversation_participant`), ambas idempotentes (no-op em produção se o nome já existir). Restritivas da Ordem 25 e bloqueio entre participantes preservados.

**Evidência (`tests/homologation/order27-p0-chat-realtime.mjs`, 30/30, stack local real PostgREST+GoTrue+Realtime+Storage, JWT):** ambos os participantes leem 1 conversa/4 mensagens; terceiro lê só a sua; anon/forja de sender/envio alheio negados; só SELECT/INSERT concedidos; **Realtime real (WebSocket postgres_changes)**: entrega apenas aos participantes, terceiro e outra conversa isolados; conta vencida do acompanhante: leitura 0, envio negado, inscrições já abertas não recebem (RLS reavaliada por evento); reativação: inscrições abertas voltam a receber; nova expiração bloqueia de novo; mensagem do período vencido não é entregue retroativamente. **Controle negativo:** removendo as duas políticas o teste falha (8 falhas, inclusive Realtime). Pendentes 20 isoladas ≡ replay completo.

**Auth/Storage (local):** Auth health/JWT 200 e sem JWT 401; Storage status 200; bucket privado `advertiser-gallery-private`: dono envia e lê no próprio prefixo; terceiro não envia, não lê, não lista; anônimo e URL pública negados. As "sondas internas com falha" do relatório do Codex **não reproduziram** neste stack (login+MFA ok); provável sonda sem apikey/JWT ou rota interna — peço o comando exato do Codex para reproduzir, sem declarar resolvido o que não vi falhar.

**LiveKit externo — status real: NÃO homologado.** `apps/api/server.js` só habilita mídia com `LIVEKIT_URL` (wss), chave e segredo; sem eles, fail-closed (sem sala/token). Cobertura local: elegibilidade do host (`sc_live_host_enabled`), encerramento de sala por vencimento e cobrança de minuto com simulador. **Plano de teste (sem contratar nem acessar produção):** LiveKit local em container (`livekit/livekit-server --dev`, chaves de desenvolvimento, `ws://` só no teste) para emissão de token de 60 s, entrada/saída, `removeParticipant` no vencimento e fechamento de sala; depois, em janela autorizada, projeto LiveKit de staging com chaves próprias e smoke de ponta a ponta. Bloqueia GO de live.
