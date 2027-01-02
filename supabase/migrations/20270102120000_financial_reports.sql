-- Relatório contábil, alertas das novas operações e avisos de renovação (#66). Só leitura, exceto os avisos.

-- Recebimentos entram pela data de liquidação; estornos, contestações e repasses pela data em que ocorreram.
create or replace function public.sc_admin_accounting_entries(p_since timestamptz, p_until timestamptz default now(), p_limit int default 1000)
returns table(occurred_at timestamptz, entry text, purpose text, method text, intent_id uuid, reference_id text, user_id uuid,
              amount_cents bigint, fee_cents bigint, net_cents bigint, status text)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  perform sc_private.sc_require_financial_staff();
  if p_since is null or p_until is null or p_until <= p_since then
    raise exception 'invalid period' using errcode = '22023';
  end if;
  return query
  select * from (
    select (i.metadata->>'settled_at')::timestamptz as at, 'payment'::text, i.purpose, coalesce(i.metadata->>'method', 'pix'), i.id, i.provider_reference, i.user_id,
           i.amount_cents::bigint, f.fee_cents::bigint, f.net_cents::bigint, i.status
    from public.sc_payment_intents i left join sc_private.sc_payment_fees f on f.intent_id = i.id
    where i.provider = 'revant_pay' and i.metadata ? 'settled_at'
    union all
    select r.created_at, 'refund', i.purpose, coalesce(i.metadata->>'method', 'pix'), i.id, r.id::text, i.user_id,
           -r.amount_cents::bigint, null, -r.amount_cents::bigint, r.status
    from public.sc_refunds r join public.sc_payment_intents i on i.id = r.payment_intent_id
    where i.provider = 'revant_pay' and r.status = 'succeeded' and i.metadata ? 'settled_at'
    union all
    select c.opened_at, 'chargeback', i.purpose, coalesce(i.metadata->>'method', 'pix'), i.id, c.id::text, i.user_id,
           -c.amount_cents::bigint, null, -c.amount_cents::bigint, c.status
    from public.sc_chargebacks c join public.sc_payment_intents i on i.id = c.payment_intent_id
    where i.provider = 'revant_pay' and i.metadata ? 'settled_at'
    union all
    select c.resolved_at, 'chargeback_won', i.purpose, coalesce(i.metadata->>'method', 'pix'), i.id, c.id::text, i.user_id,
           c.amount_cents::bigint, null, c.amount_cents::bigint, c.status
    from public.sc_chargebacks c join public.sc_payment_intents i on i.id = c.payment_intent_id
    where i.provider = 'revant_pay' and c.status = 'won' and i.metadata ? 'settled_at'
    union all
    select p.paid_at, 'payout', null, 'pix', null, p.id::text, p.advertiser_id,
           -p.net_cents, null, -p.net_cents, p.status
    from public.sc_payouts p where p.status = 'paid' and p.provider is distinct from 'simulator'
  ) e(at, entry, purpose, method, intent_id, reference_id, user_id, amount_cents, fee_cents, net_cents, status)
  where e.at >= p_since and e.at < p_until
  order by e.at desc limit least(greatest(coalesce(p_limit, 1000), 1), 5000);
end;
$$;
revoke all on function public.sc_admin_accounting_entries(timestamptz,timestamptz,int) from public, anon;
grant execute on function public.sc_admin_accounting_entries(timestamptz,timestamptz,int) to authenticated;

create or replace function public.sc_admin_accounting_report(p_since timestamptz, p_until timestamptz default now())
returns table(line text, item_count bigint, amount_cents bigint)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_pay bigint; v_gross bigint; v_fee bigint; v_nofee bigint;
begin
  perform sc_private.sc_require_financial_staff();
  if p_since is null or p_until is null or p_until <= p_since then
    raise exception 'invalid period' using errcode = '22023';
  end if;
  select count(*), coalesce(sum(i.amount_cents), 0), coalesce(sum(f.fee_cents), 0), count(*) filter (where f.intent_id is null)
    into v_pay, v_gross, v_fee, v_nofee
    from public.sc_payment_intents i left join sc_private.sc_payment_fees f on f.intent_id = i.id
    where i.provider = 'revant_pay' and (i.metadata->>'settled_at')::timestamptz >= p_since and (i.metadata->>'settled_at')::timestamptz < p_until;
  return query
  select 'gross_received'::text, v_pay, v_gross
  union all select 'provider_fees', v_pay - v_nofee, -v_fee
  union all select 'received_net', v_pay, v_gross - v_fee
  union all select 'missing_fee', v_nofee, null::bigint
  union all select 'refunds_total', count(*), -coalesce(sum(r.amount_cents), 0)::bigint
    from public.sc_refunds r join public.sc_payment_intents i on i.id = r.payment_intent_id
    where i.provider = 'revant_pay' and r.status = 'succeeded' and i.metadata ? 'settled_at' and r.created_at >= p_since and r.created_at < p_until
  union all select 'chargebacks_total', count(*), -coalesce(sum(c.amount_cents), 0)::bigint
    from public.sc_chargebacks c join public.sc_payment_intents i on i.id = c.payment_intent_id
    where i.provider = 'revant_pay' and i.metadata ? 'settled_at' and c.opened_at >= p_since and c.opened_at < p_until
  union all select 'chargebacks_won', count(*), coalesce(sum(c.amount_cents), 0)::bigint
    from public.sc_chargebacks c join public.sc_payment_intents i on i.id = c.payment_intent_id
    where i.provider = 'revant_pay' and i.metadata ? 'settled_at' and c.status = 'won' and c.resolved_at >= p_since and c.resolved_at < p_until
  union all select 'payouts_paid', count(*), -coalesce(sum(p.net_cents), 0)::bigint
    from public.sc_payouts p where p.status = 'paid' and p.provider is distinct from 'simulator' and p.paid_at >= p_since and p.paid_at < p_until
  union all select 'payouts_open', count(*), coalesce(sum(p.net_cents), 0)::bigint
    from public.sc_payouts p where p.status = 'pending' and p.provider is distinct from 'simulator'
  union all select 'wallet_liability', count(*) filter (where w.balance_cents > 0), coalesce(sum(w.balance_cents), 0)::bigint from public.sc_wallet w;
end;
$$;
revoke all on function public.sc_admin_accounting_report(timestamptz,timestamptz) from public, anon;
grant execute on function public.sc_admin_accounting_report(timestamptz,timestamptz) to authenticated;

create or replace function public.sc_admin_financial_alerts()
returns table(severity text, alert_type text, detail text, reference_id text, amount_cents bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or coalesce((select auth.jwt()->>'aal'),'') <> 'aal2' or not public.sc_is_staff() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  return query
  select 'critical'::text, 'system_suspended'::text,
         coalesce(c.reason, 'sistema financeiro em suspensão de emergência'), null::text, null::bigint
  from public.sc_financial_system_config c
  where c.id and c.suspended
  union all
  select 'critical'::text, r.check_type, r.detail, r.reference_id, r.amount_cents
  from public.sc_admin_financial_reconciliation() r
  union all
  select 'critical'::text, 'payment_incident'::text,
         'evento de pagamento recusado (' || t.occurrences || 'x): ' || t.message, t.id::text, null::bigint
  from public.sc_admin_payment_incidents(true) t
  union all
  select 'critical'::text, 'paid_without_benefit'::text,
         case pi.purpose when 'featured' then 'Destaque pago sem contrato: anunciante sem perfil publicado'
                         else 'assinatura paga sem plano correspondente' end, pi.id::text, pi.amount_cents::bigint
  from public.sc_payment_intents pi
  where pi.status = 'succeeded' and pi.provider <> 'simulator'
    and ((pi.purpose = 'featured' and not exists (select 1 from public.sc_featured_contracts k where k.intent_id = pi.id))
      or (pi.purpose = 'subscription' and not exists (select 1 from public.sc_advertiser_plan a where a.user_id = pi.user_id)))
  union all
  select 'critical'::text, 'featured_not_placed'::text,
         'Destaque pago sem posição na vitrine: a posição é tentada a cada minuto', k.id::text, pi.amount_cents::bigint
  from public.sc_featured_contracts k join public.sc_payment_intents pi on pi.id = k.intent_id
  where pi.status = 'succeeded' and pi.provider <> 'simulator' and k.placed_position is null and k.valid_until > now()
  union all
  select 'warning'::text, 'reversed_subscription_active'::text,
         'assinatura estornada com plano ainda ativo: revisar o plano do titular', pi.user_id::text, pi.amount_cents::bigint
  from public.sc_payment_intents pi join public.sc_advertiser_plan a on a.user_id = pi.user_id
  where pi.purpose = 'subscription' and pi.status in ('refunded','chargeback') and pi.provider <> 'simulator'
    and a.status = 'active' and a.tier <> 'gratuito' and a.tier_expires_at > now()
    and not exists (select 1 from public.sc_payment_intents o where o.user_id = pi.user_id
                    and o.purpose = 'subscription' and o.status = 'succeeded')
  union all
  select 'warning'::text, 'contingency_disabled'::text,
         'cobrança ligada com a consulta de contingência desligada', null::text, null::bigint
  from public.sc_financial_system_config c
  where c.id and c.operating_mode = 'production'
    and exists (select 1 from public.sc_payment_provider_features f where f.provider_id = 'revant_pay' and f.feature = 'charge' and f.enabled)
    and not exists (select 1 from public.sc_payment_provider_features f where f.provider_id = 'revant_pay' and f.feature = 'query' and f.enabled)
  union all
  select 'warning'::text, 'payment_intent_stuck_pending'::text,
         'pagamento pendente além do prazo esperado', pi.id::text, pi.amount_cents::bigint
  from public.sc_payment_intents pi
  where pi.status = 'pending'
    and pi.created_at < now() - case when pi.metadata->>'method' = 'boleto' then interval '9 days' else interval '24 hours' end
  union all
  select 'warning'::text, 'payout_stuck_pending'::text,
         'repasse pendente há mais de 7 dias', p.id::text, p.net_cents::bigint
  from public.sc_payouts p
  where p.status = 'pending' and p.created_at < now() - interval '7 days'
  union all
  select case when q.status = 'submitted' then 'warning' else 'critical' end::text, 'refund_pending'::text,
         case when q.status = 'submitted' then 'estorno aceito pelo provedor ainda sem confirmação há mais de 3 dias'
              else 'resposta do pedido de estorno não recebida: consultar o provedor antes de repetir' end, pi.id::text, pi.amount_cents::bigint
  from sc_private.sc_refund_requests q join public.sc_payment_intents pi on pi.id = q.intent_id
  where pi.status = 'succeeded' and ((q.status = 'submitted' and q.requested_at < now() - interval '3 days')
    or (q.status in ('sending','uncertain') and q.requested_at < now() - interval '15 minutes'))
  union all
  select 'critical'::text, 'payout_transfer_unconfirmed'::text,
         case when t.status = 'submitted' then 'transferência aceita sem confirmação final há mais de 24 horas' ||
                coalesce(' (situação no provedor: ' || t.provider_status || ')', '')
              else 'resposta da transferência não recebida: conferir no painel da Revant Pay antes de reenviar' end, p.id::text, p.net_cents::bigint
  from sc_private.sc_payout_transfers t join public.sc_payouts p on p.id = t.payout_id
  where p.status = 'pending' and ((t.status = 'submitted' and t.requested_at < now() - interval '24 hours')
    or (t.status in ('sending','uncertain') and t.requested_at < now() - interval '15 minutes'))
  union all
  select 'critical'::text, 'chargeback_open'::text, 'contestação aberta: responder no painel da Revant Pay e registrar o desfecho', c.id::text, c.amount_cents::bigint
  from public.sc_chargebacks c join public.sc_payment_intents pi on pi.id = c.payment_intent_id
  where c.status = 'open' and pi.provider <> 'simulator'
  order by 1, 2;
end;
$$;
revoke all on function public.sc_admin_financial_alerts() from public, anon;
grant execute on function public.sc_admin_financial_alerts() to authenticated;

-- Renovação assistida: a Revant Pay não tem cartão recorrente, então o titular paga a cada período. O novo
-- pagamento estende a partir do vencimento; estes avisos ganham os marcos de 3 e 1 dia.
create or replace function public.sc_dispatch_subscription_notices()
returns int language plpgsql security definer set search_path = '' as $$
declare r record; t int; n int := 0; v_days numeric; v_ins int;
begin
  for r in
    select a.user_id, 'campaign_ending'::text as kind, c.ends_at as ref_at
      from public.advertiser_applications a, public.sc_launch_campaign c
      where a.status = 'approved' and c.enabled and now() >= c.starts_at and now() < c.ends_at
        and sc_private.sc_paid_tier(a.user_id) is null
    union all
    select p.user_id, 'subscription_expiring', p.tier_expires_at from public.sc_advertiser_plan p
      where p.tier <> 'gratuito' and p.status <> 'expired' and p.tier_expires_at > now() and p.tier_expires_at < now() + interval '30 days'
  loop
    v_days := extract(epoch from (r.ref_at - now())) / 86400.0;
    select min(x) into t from unnest(array[30,15,7,3,1]) x where v_days <= x;
    if t is null then continue; end if;
    insert into public.sc_notice_log(user_id, kind, threshold_days, ref_at) values (r.user_id, r.kind, t, r.ref_at)
      on conflict do nothing;
    get diagnostics v_ins = row_count;
    if v_ins > 0 then
      insert into public.sc_notifications(user_id, kind, payload)
      values (r.user_id, r.kind, jsonb_build_object('threshold_days', t, 'ends_at', r.ref_at));
      n := n + 1;
    end if;
  end loop;
  return n;
end; $$;
revoke all on function public.sc_dispatch_subscription_notices() from public, anon, authenticated;
grant execute on function public.sc_dispatch_subscription_notices() to service_role;
