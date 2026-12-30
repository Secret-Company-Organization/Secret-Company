-- Ordem 15 (#66, rótulo do pedido de Max: "Ordem 15 — Consolidação financeira e preparação final
-- para produção"), sobre o commit 0fa5ee8 (dev/claude-backend). Só aditiva sobre as 9 migrations
-- financeiras já existentes: nenhuma tabela/coluna/função anterior é removida.
--
-- Item 1 (conflito 20261228130000): já resolvido na Ordem 14 (dfef2e0) e reconfirmado nesta ordem
-- por introspecção somente-leitura do projeto Supabase real — list_migrations não traz nenhuma
-- migration financeira aplicada e a base de planos aplicada é exatamente `plan_tier_quota_
-- infrastructure` (versão 20261227142554), sem nenhuma mudança desde a última checagem. Nenhum
-- apontamento novo do Codex na issue desde o comentário já respondido. Nada a corrigir aqui de
-- novo — só confirmação.
--
-- Item 6 (simulador separado de transações reais): achado real ao revisar sc_admin_financial_
-- overview/sc_admin_commission_summary (Ordem 11/13) — ambas somam TODO sc_payment_intents/
-- sc_payouts, sem excluir o provedor 'simulator'. Hoje isso é inofensivo (zero linhas em
-- produção), mas no dia em que Max autorizar a implantação e staff usar o simulador para
-- homologar o provedor real já em produção (prática comum de "smoke test" antes de liberar
-- cobrança real), essas somas de receita/comissão ficariam contaminadas por dinheiro que nunca
-- existiu. Corrigido abaixo: as duas RPCs ganham p_include_simulator (default false).

-- 1) Suspensão/substituição de provedor individual (item 3) ------------------------------------
create or replace function public.sc_admin_set_payment_provider_lifecycle(
  p_provider_id text, p_new_lifecycle text, p_reason text default null
) returns void language plpgsql security definer set search_path = '' as $$
declare
  v_before jsonb;
  v_was_default boolean;
begin
  perform sc_private.sc_require_financial_staff();
  if p_provider_id = 'simulator' then
    raise exception 'the simulator provider lifecycle cannot be changed' using errcode = '22023';
  end if;
  if p_new_lifecycle not in ('adapter_ready','planned','disabled') then
    raise exception 'invalid lifecycle for a non-simulator provider' using errcode = '22023';
  end if;
  select to_jsonb(p.*), p.is_default into v_before, v_was_default
    from public.sc_payment_providers p where id = p_provider_id;
  if v_before is null then
    raise exception 'unknown provider' using errcode = '22023';
  end if;

  update public.sc_payment_providers set lifecycle = p_new_lifecycle, updated_at = now() where id = p_provider_id;

  -- Suspender (lifecycle 'disabled') desliga TODA funcionalidade do provedor — suspensão real,
  -- não só um rótulo: uma nova tentativa de cobrança/repasse é recusada pelas mesmas checagens
  -- já existentes em sc_admin_create_payment_intent/sc_admin_create_payout.
  if p_new_lifecycle = 'disabled' then
    update public.sc_payment_provider_features set enabled = false, updated_at = now()
      where provider_id = p_provider_id and enabled;
  end if;

  -- Se o provedor suspenso/rebaixado era o padrão, o sistema nunca fica sem nenhum padrão: cai
  -- de volta para o simulador automaticamente (nunca para outro adaptador, para não "redirecionar
  -- automaticamente" para um provedor que ninguém escolheu explicitamente).
  if v_was_default and p_new_lifecycle in ('planned','disabled') then
    update public.sc_payment_providers set is_default = false where id = p_provider_id;
    update public.sc_payment_providers set is_default = true, updated_at = now() where id = 'simulator';
    perform sc_private.sc_payment_provider_log(p_provider_id, 'lifecycle_change_default_fallback', v_before,
      jsonb_build_object('lifecycle', p_new_lifecycle, 'reason', p_reason, 'fallback_default', 'simulator'));
  else
    perform sc_private.sc_payment_provider_log(p_provider_id, 'lifecycle_change', v_before,
      jsonb_build_object('lifecycle', p_new_lifecycle, 'reason', p_reason));
  end if;
end;
$$;
revoke all on function public.sc_admin_set_payment_provider_lifecycle(text,text,text) from public, anon;
grant execute on function public.sc_admin_set_payment_provider_lifecycle(text,text,text) to authenticated;

-- Substituição (item 3): troca o padrão e, opcionalmente, suspende o antigo numa única operação
-- auditável — reaproveita as duas funções acima, nunca duplica a validação delas.
create or replace function public.sc_admin_replace_default_payment_provider(
  p_new_provider_id text, p_suspend_old boolean default false, p_reason text default null
) returns void language plpgsql security definer set search_path = '' as $$
declare v_old_id text;
begin
  perform sc_private.sc_require_financial_staff();
  select id into v_old_id from public.sc_payment_providers where is_default;
  perform public.sc_admin_set_default_payment_provider(p_new_provider_id);
  if p_suspend_old and v_old_id is not null and v_old_id <> p_new_provider_id and v_old_id <> 'simulator' then
    perform public.sc_admin_set_payment_provider_lifecycle(v_old_id, 'disabled', coalesce(p_reason, 'substituído por ' || p_new_provider_id));
  end if;
end;
$$;
revoke all on function public.sc_admin_replace_default_payment_provider(text,boolean,text) from public, anon;
grant execute on function public.sc_admin_replace_default_payment_provider(text,boolean,text) to authenticated;

-- Histórico de operações (item 3): combina configuração (audit log) e atividade de transação por
-- provedor numa única linha do tempo, para o painel administrativo não precisar juntar duas
-- fontes na tela.
create or replace function public.sc_admin_payment_provider_history(p_provider_id text, p_limit int default 100)
returns table(occurred_at timestamptz, kind text, detail text, actor_id uuid)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform sc_private.sc_require_financial_staff();
  return query
  (
    select l.created_at, 'config:' || l.action, coalesce(l.after::text, l.before::text, ''), l.actor_id
    from public.sc_payment_provider_audit_log l where l.provider_id = p_provider_id
    union all
    select pi.created_at, 'transaction:' || pi.status, 'purpose=' || pi.purpose || ' amount_cents=' || pi.amount_cents, null::uuid
    from public.sc_payment_intents pi where pi.provider = p_provider_id
    union all
    select po.created_at, 'payout:' || po.status, 'net_cents=' || po.net_cents, po.created_by
    from public.sc_payouts po where po.provider = p_provider_id
  )
  order by 1 desc
  limit greatest(least(coalesce(p_limit, 100), 500), 1);
end;
$$;
revoke all on function public.sc_admin_payment_provider_history(text,int) from public, anon;
grant execute on function public.sc_admin_payment_provider_history(text,int) to authenticated;

-- 2) Separação real do simulador nos relatórios comerciais (item 6) -----------------------------
drop function if exists public.sc_admin_financial_overview(timestamptz);
create or replace function public.sc_admin_financial_overview(
  p_since timestamptz default now() - interval '30 days', p_include_simulator boolean default false
)
returns table(
  revenue_cents bigint, refunds_cents bigint, chargebacks_cents bigint, gross_commission_cents bigint,
  payouts_paid_cents bigint, payouts_pending_cents bigint, active_subscriptions bigint,
  expired_subscriptions bigint, pending_payments bigint, wallet_total_liability_cents bigint,
  advertiser_payable_unpaid_cents bigint
)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform sc_private.sc_require_financial_staff();
  return query
  select
    coalesce((select sum(amount_cents) from public.sc_payment_intents
      where status = 'succeeded' and created_at >= p_since
        and (p_include_simulator or provider is distinct from 'simulator')), 0)::bigint,
    coalesce((select sum(r.amount_cents) from public.sc_refunds r join public.sc_payment_intents pi on pi.id = r.payment_intent_id
      where r.created_at >= p_since and (p_include_simulator or pi.provider is distinct from 'simulator')), 0)::bigint,
    coalesce((select sum(c.amount_cents) from public.sc_chargebacks c join public.sc_payment_intents pi on pi.id = c.payment_intent_id
      where c.opened_at >= p_since and (p_include_simulator or pi.provider is distinct from 'simulator')), 0)::bigint,
    (coalesce((select sum(platform_fee_cents) from public.sc_gift_events where created_at >= p_since), 0)
      + coalesce((select sum(commission_cents) from public.sc_payouts
          where created_at >= p_since and (p_include_simulator or provider is distinct from 'simulator')), 0))::bigint,
    coalesce((select sum(net_cents) from public.sc_payouts
      where status = 'paid' and paid_at >= p_since and (p_include_simulator or provider is distinct from 'simulator')), 0)::bigint,
    coalesce((select sum(net_cents) from public.sc_payouts
      where status = 'pending' and (p_include_simulator or provider is distinct from 'simulator')), 0)::bigint,
    -- Assinaturas e o passivo total de carteira não são atribuíveis a um provedor específico com
    -- segurança (sc_advertiser_plan/sc_wallet não guardam qual pagamento originou o estado atual)
    -- — ficam fora do filtro de simulador deliberadamente; ver nota na Ordem 15 na documentação.
    (select count(*) from public.sc_advertiser_plan where tier <> 'gratuito' and status = 'active' and (tier_expires_at is null or tier_expires_at > now())),
    (select count(*) from public.sc_advertiser_plan where tier <> 'gratuito' and tier_expires_at is not null and tier_expires_at < now()),
    (select count(*) from public.sc_payment_intents where status = 'pending' and (p_include_simulator or provider is distinct from 'simulator')),
    coalesce((select sum(balance_cents) from public.sc_wallet), 0)::bigint,
    (coalesce((select sum(amount_cents) from public.sc_wallet_ledger where kind in ('gift_received','private_call_payout')), 0)
      + coalesce((select sum(amount_cents) from public.sc_wallet_ledger where kind = 'payout'), 0))::bigint;
end;
$$;
revoke all on function public.sc_admin_financial_overview(timestamptz,boolean) from public, anon;
grant execute on function public.sc_admin_financial_overview(timestamptz,boolean) to authenticated;

drop function if exists public.sc_admin_commission_summary(timestamptz);
create or replace function public.sc_admin_commission_summary(
  p_since timestamptz default now() - interval '30 days', p_include_simulator boolean default false
)
returns table(scope text, commission_cents bigint, count bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform sc_private.sc_require_financial_staff();
  return query
  select 'gift', coalesce(sum(g.platform_fee_cents), 0)::bigint, count(*)
  from public.sc_gift_events g where g.created_at >= p_since
  union all
  select 'payout', coalesce(sum(o.commission_cents), 0)::bigint, count(*)
  from public.sc_payouts o where o.created_at >= p_since and (p_include_simulator or o.provider is distinct from 'simulator')
  union all
  select 'live_minute', coalesce(sum(charge.gross_cents - payout.net_cents), 0)::bigint, count(*)
  from (
    select reference_id, -amount_cents as gross_cents from public.sc_wallet_ledger
    where kind = 'private_call_charge' and created_at >= p_since
  ) charge
  join (
    select reference_id, amount_cents as net_cents from public.sc_wallet_ledger
    where kind = 'private_call_payout'
  ) payout on payout.reference_id = charge.reference_id;
end;
$$;
revoke all on function public.sc_admin_commission_summary(timestamptz,boolean) from public, anon;
grant execute on function public.sc_admin_commission_summary(timestamptz,boolean) to authenticated;

-- 3) Lacuna real para o painel do Acompanhante (item 5): hoje o anunciante só pode ler os
-- próprios repasses direto da tabela via RLS (policy payouts_owner_read, Ordem 11) — sem uma RPC
-- própria, ao contrário de todo outro dado self-service (sc_wallet_statement, sc_my_plan). Esta
-- função fecha essa lacuna, no mesmo padrão das demais.
create or replace function public.sc_my_payouts(p_limit int default 50)
returns setof public.sc_payouts
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  return query select * from public.sc_payouts
    where advertiser_id = auth.uid()
    order by period_end desc
    limit greatest(least(coalesce(p_limit, 50), 200), 1);
end;
$$;
revoke all on function public.sc_my_payouts(int) from public, anon;
grant execute on function public.sc_my_payouts(int) to authenticated;

-- 4) Catálogo — alternativas internacionais documentadas (item 4), sem adaptador de código: a
-- documentação pública encontrada não é suficiente para implementar um adaptador real (CCBill e
-- Segpay não documentam publicamente o esquema de assinatura do webhook/postback; Epoch.com não
-- teve nenhuma documentação de API oficial localizada nesta pesquisa).
insert into public.sc_payment_providers (id, label, mode, active, lifecycle, capabilities, docs_url) values
('ccbill', 'CCBill', 'sandbox', false, 'planned',
  jsonb_build_object(
    'auth', 'RESTful Transaction API com OAuth bearer token, registro via suporte ao lojista (confirmado)',
    'webhook', true, 'webhook_detail', 'Webhooks event-driven, allowlist de IP documentada; esquema de assinatura NAO encontrado nesta pesquisa',
    'charge', 'nao_comprovado_nesta_pesquisa', 'query', 'nao_comprovado_nesta_pesquisa',
    'refund', 'nao_comprovado_nesta_pesquisa', 'split', 'nao_comprovado_nesta_pesquisa', 'transfer', 'nao_comprovado_nesta_pesquisa',
    'sandbox', 'nao_comprovado_nesta_pesquisa',
    'note', 'Especializada em billing para conteudo adulto/assinatura; API REST requer contato comercial para habilitar',
    'unverified', jsonb_build_array('webhook_signature','charge','query','refund','split','transfer','sandbox')
  ), 'https://ccbill.com/doc/'),
('segpay', 'Segpay', 'sandbox', false, 'planned',
  jsonb_build_object(
    'auth', 'Hosted Pay Page usa requisicao assinada com JWT (saida, para o Segpay) — nao e autenticacao da API de postback (confirmado que e diferente)',
    'webhook', true, 'webhook_detail', 'Postbacks HTTP (POST ou GET), allowlist de IP, strings de sucesso/erro configuraveis no portal, resposta em 10-30s; esquema de assinatura do postback de entrada NAO encontrado nesta pesquisa',
    'charge', 'nao_comprovado_nesta_pesquisa', 'query', 'Segpay Reporting Service existe para reconciliacao (confirmado), endpoint nao lido',
    'refund', 'nao_comprovado_nesta_pesquisa', 'split', 'nao_comprovado_nesta_pesquisa', 'transfer', 'nao_comprovado_nesta_pesquisa',
    'sandbox', 'nao_comprovado_nesta_pesquisa',
    'unverified', jsonb_build_array('postback_signature','charge','refund','split','transfer','sandbox')
  ), 'https://gethelp.segpay.com/docs/Content/GatewayDocs/Gateway.htm'),
('epoch', 'Epoch.com', 'sandbox', false, 'planned',
  jsonb_build_object(
    'auth', 'desconhecido', 'charge', 'desconhecido', 'query', 'desconhecido', 'webhook', 'desconhecido',
    'refund', 'desconhecido', 'split', 'desconhecido', 'transfer', 'desconhecido', 'sandbox', 'desconhecido',
    'note', 'Empresa de billing para conteudo adulto confirmada como existente (modelo facilitador, desde 1996) por fontes de terceiros; nenhuma documentacao oficial de API publica localizada nesta pesquisa (28/12/2026)',
    'unverified', jsonb_build_array('auth','charge','query','webhook','refund','split','transfer','sandbox')
  ), 'https://epoch.com')
on conflict (id) do update set capabilities = excluded.capabilities, docs_url = excluded.docs_url, lifecycle = excluded.lifecycle;
