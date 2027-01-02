-- Monitoramento financeiro (#66): incidentes, alertas e manutenção periódica.
-- Não liga feature nenhuma, não movimenta saldo e não toca em saque, transferência ou estorno.

-- 1) Incidentes. Uma recusa do processador desfaz a transação inteira, inclusive sc_webhook_events,
--    e a divergência só existia no log da API. Aqui ela fica registrada, sem payload e sem dado pessoal.
create table if not exists sc_private.sc_payment_incidents (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('webhook_rejected','reconcile_rejected','charge_inconsistent')),
  provider_reference text not null default '',
  event_status text not null default '',
  message text not null,
  code text,
  occurrences int not null default 1,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid,
  resolution_note text,
  unique (kind, provider_reference, event_status, message)
);
alter table sc_private.sc_payment_incidents enable row level security;
revoke all on sc_private.sc_payment_incidents from public, anon, authenticated;

create or replace function public.sc_log_payment_incident(
  p_kind text, p_provider_reference text, p_event_status text, p_code text, p_message text
) returns void language sql security definer set search_path = '' as $$
  insert into sc_private.sc_payment_incidents as t (kind, provider_reference, event_status, code, message)
  values (p_kind, left(coalesce(p_provider_reference, ''), 200), left(coalesce(p_event_status, ''), 40),
          left(p_code, 20), left(coalesce(p_message, 'sem detalhe'), 300))
  on conflict (kind, provider_reference, event_status, message) do update set
    occurrences = t.occurrences + 1, last_seen_at = now(), code = excluded.code,
    resolved_at = null, resolved_by = null, resolution_note = null;
$$;
revoke all on function public.sc_log_payment_incident(text,text,text,text,text) from public, anon, authenticated;
grant execute on function public.sc_log_payment_incident(text,text,text,text,text) to service_role;

-- Aberto = não resolvido pela equipe e ainda não corrigido sozinho (a reentrega ou a consulta
-- levou a intenção ao mesmo estado que o evento recusado informava).
create or replace function public.sc_admin_payment_incidents(p_open boolean default true)
returns table(id uuid, kind text, provider_reference text, event_status text, message text, occurrences int,
              first_seen_at timestamptz, last_seen_at timestamptz, resolved_at timestamptz, resolution_note text)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform sc_private.sc_require_financial_staff();
  return query
  select t.id, t.kind, t.provider_reference, t.event_status, t.message, t.occurrences,
         t.first_seen_at, t.last_seen_at, t.resolved_at, t.resolution_note
  from sc_private.sc_payment_incidents t
  where coalesce(p_open, true) = (t.resolved_at is null and not exists (
    select 1 from public.sc_payment_intents i
    where i.provider = 'revant_pay' and i.provider_reference = t.provider_reference and i.status = t.event_status))
  order by t.last_seen_at desc limit 200;
end;
$$;
revoke all on function public.sc_admin_payment_incidents(boolean) from public, anon;
grant execute on function public.sc_admin_payment_incidents(boolean) to authenticated;

create or replace function public.sc_admin_resolve_payment_incident(p_incident uuid, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform sc_private.sc_require_financial_staff();
  if length(trim(coalesce(p_note, ''))) < 3 then
    raise exception 'resolution note required' using errcode = '22023';
  end if;
  update sc_private.sc_payment_incidents t
    set resolved_at = now(), resolved_by = auth.uid(), resolution_note = left(trim(p_note), 500)
    where t.id = p_incident and t.resolved_at is null;
  if not found then
    raise exception 'open incident not found' using errcode = '22023';
  end if;
end;
$$;
revoke all on function public.sc_admin_resolve_payment_incident(uuid,text) from public, anon;
grant execute on function public.sc_admin_resolve_payment_incident(uuid,text) to authenticated;

-- 2) Conciliação: só muda o filtro de estorno/chargeback. Crédito a recuperar existe apenas em recarga
--    que chegou a ser creditada; assinatura, Destaque e estorno anterior ao pagamento acusavam
--    prejuízo inexistente.
create or replace function sc_private.sc_topup_was_credited(p_intent uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.sc_payment_intents i join public.sc_wallet_ledger l
    on l.user_id = i.user_id and l.reference_type = 'payment_intent' and l.reference_id = i.id::text
    where i.id = p_intent and i.purpose = 'wallet_topup');
$$;
revoke all on function sc_private.sc_topup_was_credited(uuid) from public, anon, authenticated;
create or replace function public.sc_admin_financial_reconciliation()
returns table(check_type text, detail text, reference_id text, amount_cents bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or coalesce((select auth.jwt()->>'aal'),'') <> 'aal2' or not public.sc_is_staff() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  return query
  select 'wallet_ledger_mismatch'::text, 'saldo da carteira difere da soma do extrato'::text, w.user_id::text,
         (w.balance_cents - coalesce(l.sum_amount, 0))::bigint
  from public.sc_wallet w
  left join (select wl.user_id, sum(wl.amount_cents) as sum_amount from public.sc_wallet_ledger wl group by wl.user_id) l
    on l.user_id = w.user_id
  where w.balance_cents <> coalesce(l.sum_amount, 0)
  union all
  select 'topup_without_ledger_entry'::text,
         'pagamento succeeded sem lançamento correspondente no extrato da carteira'::text,
         pi.id::text, pi.amount_cents::bigint
  from public.sc_payment_intents pi
  where pi.purpose = 'wallet_topup' and pi.status = 'succeeded'
    and not exists (
      select 1 from public.sc_wallet_ledger l
      where l.user_id = pi.user_id and l.reference_type = 'payment_intent' and l.reference_id = pi.id::text
    )
  union all
  select 'payout_without_wallet_debit'::text,
         'repasse sem débito correspondente no extrato da carteira do anunciante'::text,
         p.id::text, p.net_cents::bigint
  from public.sc_payouts p
  where not exists (
    select 1 from public.sc_wallet_ledger l
    where l.user_id = p.advertiser_id and l.kind = 'payout' and l.reference_type = 'payout' and l.reference_id = p.id::text
  )
  union all
  select 'refund_shortfall'::text,
         'estorno não totalmente recuperável: usuário já havia consumido parte do crédito'::text,
         r.id::text, (r.amount_cents - r.clawed_back_cents)::bigint
  from public.sc_refunds r
  where r.clawed_back_cents < r.amount_cents and sc_private.sc_topup_was_credited(r.payment_intent_id)
  union all
  select 'chargeback_shortfall'::text,
         'chargeback não totalmente recuperável: usuário já havia consumido parte do crédito'::text,
         c.id::text, (c.amount_cents - c.clawed_back_cents)::bigint
  from public.sc_chargebacks c
  where c.clawed_back_cents < c.amount_cents and sc_private.sc_topup_was_credited(c.payment_intent_id);
end;
$$;
revoke all on function public.sc_admin_financial_reconciliation() from public, anon;
grant execute on function public.sc_admin_financial_reconciliation() to authenticated;

-- 3) Alertas: os existentes mais pagamento sem entrega, incidentes e contingência desligada.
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
         'cobrança Pix ligada com a consulta de contingência desligada', null::text, null::bigint
  from public.sc_financial_system_config c
  where c.id and c.operating_mode = 'production'
    and exists (select 1 from public.sc_payment_provider_features f where f.provider_id = 'revant_pay' and f.feature = 'charge' and f.enabled)
    and not exists (select 1 from public.sc_payment_provider_features f where f.provider_id = 'revant_pay' and f.feature = 'query' and f.enabled)
  union all
  select 'warning'::text, 'payment_intent_stuck_pending'::text,
         'intenção de pagamento pendente há mais de 24 horas', pi.id::text, pi.amount_cents::bigint
  from public.sc_payment_intents pi
  where pi.status = 'pending' and pi.created_at < now() - interval '24 hours'
  union all
  select 'warning'::text, 'payout_stuck_pending'::text,
         'repasse pendente há mais de 7 dias', p.id::text, p.net_cents::bigint
  from public.sc_payouts p
  where p.status = 'pending' and p.created_at < now() - interval '7 days'
  order by 1, 2;
end;
$$;
revoke all on function public.sc_admin_financial_alerts() from public, anon;
grant execute on function public.sc_admin_financial_alerts() to authenticated;

-- 4) Manutenção periódica. Só entrega o que já foi pago e encerra o que nunca virou cobrança.
create or replace function sc_private.sc_payment_housekeeping() returns void
language plpgsql security definer set search_path = '' as $$
declare
  i public.sc_payment_intents%rowtype;
  v_contract uuid;
begin
  if not pg_try_advisory_xact_lock(hashtext('sc_payment_housekeeping')) then return; end if;
  if exists (select 1 from public.sc_financial_system_config c where c.id and c.suspended) then return; end if;

  -- Checkout interrompido antes de existir cobrança. Se um Pix dessa intenção aparecer depois, o
  -- processador ainda a recupera pelo external_id.
  update public.sc_payment_intents set status = 'failed', updated_at = now(), metadata = metadata || '{"abandoned":true}'::jsonb
    where provider = 'revant_pay' and status = 'pending' and provider_reference is null
      and created_at < now() - interval '24 hours';

  for i in
    select p.* from public.sc_payment_intents p
    where p.provider = 'revant_pay' and p.purpose = 'featured' and p.status = 'succeeded' and p.metadata ? 'fulfillment_review'
      -- sem perfil publicado não há o que tentar: fica só no alerta e não ocupa a fila dos demais
      and exists (select 1 from public.sc_public_listings l where l.advertiser_id = p.user_id and l.published)
    order by p.created_at limit 200 for update skip locked
  loop
    begin
      perform sc_private.sc_fulfill_featured_intent(i); -- não faz nada se o contrato já existe
      select k.id into v_contract from public.sc_featured_contracts k
        join public.sc_public_listings l on l.id = k.listing_id
        where k.intent_id = i.id and k.placed_position is null and k.valid_until > now()
          and (l.home_featured_position is null or l.home_featured_until <= now());
      if v_contract is not null then
        perform sc_private.sc_place_contract(v_contract, null);
      end if;
    exception when others then null; -- sem vaga ou perfil ainda: o alerta continua aberto
    end;
    if exists (select 1 from public.sc_featured_contracts k where k.intent_id = i.id
               and (k.placed_position is not null or k.valid_until <= now())) then
      update public.sc_payment_intents set metadata = metadata - 'fulfillment_review', updated_at = now() where id = i.id;
    elsif exists (select 1 from public.sc_featured_contracts k where k.intent_id = i.id) then
      update public.sc_payment_intents set metadata = jsonb_set(metadata, '{fulfillment_review}', '"not_placed"') where id = i.id;
    end if;
  end loop;
end;
$$;
revoke all on function sc_private.sc_payment_housekeeping() from public, anon, authenticated;

-- Existe pendência cuja consulta já venceu? Mesmas condições de sc_claim_payment_reconciliation.
create or replace function sc_private.sc_payment_reconciliation_due() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.sc_financial_system_config c where c.id and not c.suspended and c.operating_mode = 'production')
    and exists (select 1 from public.sc_payment_provider_features f where f.provider_id = 'revant_pay' and f.feature = 'query' and f.enabled)
    and exists (select 1 from public.sc_payment_intents i left join sc_private.sc_payment_reconciliation r on r.intent_id = i.id
      where i.provider = 'revant_pay' and i.status = 'pending' and i.provider_reference is not null
        and i.created_at between now() - interval '7 days' and now() - interval '1 minute'
        and (r.intent_id is null or r.next_attempt_at <= now()));
$$;
revoke all on function sc_private.sc_payment_reconciliation_due() from public, anon, authenticated;
