-- Operações financeiras com dinheiro real (#66): estorno total, saque pelo provedor e chargeback.
-- Tudo nasce desligado: sem as features 'refund' e 'transfer' ligadas no painel (equipe com MFA), nenhuma
-- destas funções deixa uma operação sair. O acompanhamento do que já saiu não depende da feature.

-- 1) Estorno. A Revant Pay só estorna o total da cobrança. Uma solicitação por cobrança de cada vez.
create table if not exists sc_private.sc_refund_requests (
  id uuid primary key default gen_random_uuid(),
  intent_id uuid not null references public.sc_payment_intents(id),
  status text not null default 'sending' check (status in ('sending','submitted','uncertain','rejected')),
  reason text not null,
  message text,
  requested_by uuid,
  requested_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists sc_refund_requests_active_idx on sc_private.sc_refund_requests (intent_id) where status <> 'rejected';
alter table sc_private.sc_refund_requests enable row level security;
revoke all on sc_private.sc_refund_requests from public, anon, authenticated;

-- Exige operação em produção, sem suspensão e com a feature ligada. Vale para toda saída de dinheiro.
create or replace function sc_private.sc_require_revant_feature(p_feature text) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  perform sc_private.sc_require_financial_system_active();
  perform sc_private.sc_require_provider_mode('revant_pay');
  if not exists (select 1 from public.sc_payment_provider_features f
                 where f.provider_id = 'revant_pay' and f.feature = p_feature and f.enabled) then
    raise exception 'feature not enabled for this provider' using errcode = '55000';
  end if;
end;
$$;
revoke all on function sc_private.sc_require_revant_feature(text) from public, anon, authenticated;

create or replace function public.sc_admin_request_refund(p_intent_id uuid, p_reason text)
returns table(refund_id uuid, provider_reference text)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_intent public.sc_payment_intents%rowtype;
  v_id uuid;
begin
  perform sc_private.sc_require_financial_staff();
  perform sc_private.sc_require_revant_feature('refund');
  if length(trim(coalesce(p_reason, ''))) < 3 then
    raise exception 'refund reason required' using errcode = '22023';
  end if;
  select * into v_intent from public.sc_payment_intents i where i.id = p_intent_id and i.provider = 'revant_pay' for update;
  if v_intent.id is null then
    raise exception 'payment not found' using errcode = '22023';
  end if;
  if v_intent.status <> 'succeeded' or v_intent.provider_reference is null then
    raise exception 'only a confirmed payment can be fully refunded' using errcode = '55000';
  end if;
  insert into sc_private.sc_refund_requests (intent_id, reason, requested_by)
  values (v_intent.id, left(trim(p_reason), 500), auth.uid())
  on conflict do nothing returning id into v_id;
  if v_id is null then
    raise exception 'a refund is already in progress for this payment' using errcode = '55000';
  end if;
  -- Recomeça a contagem de consultas, agora para acompanhar o estorno.
  delete from sc_private.sc_payment_reconciliation r where r.intent_id = v_intent.id;
  perform sc_private.sc_payment_provider_log('revant_pay', 'refund_requested', null,
    jsonb_build_object('intent_id', v_intent.id, 'refund_id', v_id, 'amount_cents', v_intent.amount_cents, 'reason', left(trim(p_reason), 500)));
  return query select v_id, v_intent.provider_reference;
end;
$$;
revoke all on function public.sc_admin_request_refund(uuid,text) from public, anon;
grant execute on function public.sc_admin_request_refund(uuid,text) to authenticated;

-- Resposta do provedor ao pedido. O estorno em si só vale quando charge.refunded (ou a consulta) chega.
create or replace function public.sc_record_refund_result(p_refund_id uuid, p_status text, p_message text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_status not in ('submitted','uncertain','rejected') then
    raise exception 'invalid refund status' using errcode = '22023';
  end if;
  update sc_private.sc_refund_requests set status = p_status, message = left(p_message, 300), updated_at = now()
    where id = p_refund_id and status = 'sending';
end;
$$;
revoke all on function public.sc_record_refund_result(uuid,text,text) from public, anon, authenticated;
grant execute on function public.sc_record_refund_result(uuid,text,text) to service_role;

-- A consulta mostrou a cobrança ainda aprovada. Se a resposta ao pedido nunca chegou e já passaram 10 min,
-- o provedor não registrou o estorno: libera um novo pedido. Pedido aceito ('submitted') nunca é liberado aqui.
create or replace function public.sc_refund_still_approved(p_intent_id uuid)
returns void language sql security definer set search_path = '' as $$
  update sc_private.sc_refund_requests set status = 'rejected', updated_at = now(),
         message = 'O provedor não registrou o estorno. Um novo pedido pode ser feito.'
    where intent_id = p_intent_id and status in ('sending','uncertain') and requested_at < now() - interval '10 minutes';
$$;
revoke all on function public.sc_refund_still_approved(uuid) from public, anon, authenticated;
grant execute on function public.sc_refund_still_approved(uuid) to service_role;

create or replace function public.sc_admin_refund_requests()
returns table(id uuid, intent_id uuid, user_id uuid, amount_cents int, status text, reason text, message text, requested_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform sc_private.sc_require_financial_staff();
  return query
  select r.id, r.intent_id, i.user_id, i.amount_cents,
         case when i.status in ('refunded','chargeback') then i.status else r.status end, r.reason, r.message, r.requested_at
  from sc_private.sc_refund_requests r join public.sc_payment_intents i on i.id = r.intent_id
  order by r.requested_at desc limit 200;
end;
$$;
revoke all on function public.sc_admin_refund_requests() from public, anon;
grant execute on function public.sc_admin_refund_requests() to authenticated;

-- 2) Saque pelo provedor. Uma linha por repasse; 'rejected' é a única situação que permite reenviar.
create table if not exists sc_private.sc_payout_transfers (
  payout_id uuid primary key references public.sc_payouts(id),
  status text not null default 'sending' check (status in ('sending','submitted','uncertain','rejected','paid','failed')),
  provider_reference text unique,
  provider_status text,
  message text,
  attempts int not null default 1,
  checks int not null default 0,
  next_check_at timestamptz not null default now() + interval '2 minutes',
  requested_by uuid,
  requested_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table sc_private.sc_payout_transfers enable row level security;
revoke all on sc_private.sc_payout_transfers from public, anon, authenticated;

create or replace function public.sc_admin_begin_payout_transfer(p_payout uuid)
returns table(amount_cents bigint, pix_key text, pix_key_type text)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_p public.sc_payouts%rowtype;
  v_d public.sc_payout_destinations%rowtype;
  v_ok uuid;
begin
  perform sc_private.sc_require_financial_staff();
  perform sc_private.sc_require_revant_feature('transfer');
  select * into v_p from public.sc_payouts p where p.id = p_payout for update;
  if v_p.id is null or v_p.status <> 'pending' or v_p.approved_at is null then
    raise exception 'payout must be pending and approved' using errcode = '55000';
  end if;
  if v_p.provider is not null and v_p.provider <> 'revant_pay' then
    raise exception 'payout belongs to another provider' using errcode = '55000';
  end if;
  if v_p.net_cents < 500 then
    raise exception 'amount below the provider minimum' using errcode = '23514';
  end if;
  -- O débito na carteira precisa existir: é ele que impede pagar o mesmo ganho duas vezes.
  if not exists (select 1 from public.sc_wallet_ledger l where l.user_id = v_p.advertiser_id
                 and l.reference_type = 'payout' and l.reference_id = v_p.id::text and l.amount_cents < 0) then
    raise exception 'payout has no matching wallet debit' using errcode = '23514';
  end if;
  select * into v_d from public.sc_payout_destinations d where d.user_id = v_p.advertiser_id for share;
  if v_d.status is distinct from 'verified' then
    raise exception 'verified Pix destination required' using errcode = '55000';
  end if;
  if exists (select 1 from public.sc_payout_holds h where h.user_id = v_p.advertiser_id and h.status = 'open' and h.blocks_all) then
    raise exception 'payouts are on hold for this user' using errcode = '55000';
  end if;
  insert into sc_private.sc_payout_transfers as t (payout_id, requested_by) values (v_p.id, auth.uid())
  on conflict (payout_id) do update set status = 'sending', provider_reference = null, provider_status = null, message = null,
    attempts = t.attempts + 1, checks = 0, next_check_at = now() + interval '2 minutes',
    requested_by = auth.uid(), requested_at = now(), updated_at = now()
    where t.status = 'rejected'
  returning t.payout_id into v_ok;
  if v_ok is null then
    raise exception 'a transfer already exists for this payout' using errcode = '55000';
  end if;
  perform sc_private.sc_payment_provider_log('revant_pay', 'payout_transfer_requested', null,
    jsonb_build_object('payout_id', v_p.id, 'user_id', v_p.advertiser_id, 'amount_cents', v_p.net_cents));
  return query select v_p.net_cents, v_d.pix_key, v_d.pix_key_type;
end;
$$;
revoke all on function public.sc_admin_begin_payout_transfer(uuid) from public, anon;
grant execute on function public.sc_admin_begin_payout_transfer(uuid) to authenticated;

-- Devolve à carteira exatamente o que o repasse debitou. A referência única do extrato impede devolver 2x.
create or replace function sc_private.sc_return_payout(p_payout uuid, p_note text, p_actor uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid;
  v_debit bigint;
begin
  update public.sc_payouts set status = 'failed' where id = p_payout and status = 'pending' returning advertiser_id into v_user;
  if v_user is null then
    raise exception 'payout not found or not pending' using errcode = '22023';
  end if;
  select -l.amount_cents into v_debit from public.sc_wallet_ledger l
    where l.user_id = v_user and l.reference_type = 'payout' and l.reference_id = p_payout::text;
  if v_debit > 0 then
    perform sc_private.sc_wallet_apply_entry(v_user, v_debit, 'payout', 'payout_return', p_payout::text, left(p_note, 300), p_actor);
  end if;
end;
$$;
revoke all on function sc_private.sc_return_payout(uuid,text,uuid) from public, anon, authenticated;

-- Resultado informado pelo provedor. Só 'paid' e 'failed' mudam o repasse, e uma única vez.
create or replace function public.sc_settle_payout_transfer(
  p_payout uuid, p_status text, p_provider_reference text default null, p_provider_status text default null, p_message text default null
) returns void language plpgsql security definer set search_path = '' as $$
declare
  v_t sc_private.sc_payout_transfers%rowtype;
begin
  if p_status not in ('submitted','uncertain','rejected','paid','failed') then
    raise exception 'invalid transfer status' using errcode = '22023';
  end if;
  perform 1 from public.sc_payouts p where p.id = p_payout for update;
  select * into v_t from sc_private.sc_payout_transfers t where t.payout_id = p_payout for update;
  if v_t.payout_id is null or v_t.status in ('paid','failed','rejected') then return; end if;
  if v_t.provider_reference is not null and p_provider_reference is not null and v_t.provider_reference <> p_provider_reference then
    raise exception 'transfer already bound to another provider reference' using errcode = '22023';
  end if;
  -- Recusa só existe na resposta ao envio. Depois de aceito pelo provedor, não volta a ser reenviável.
  if p_status = 'rejected' and (v_t.status <> 'sending' or v_t.provider_reference is not null) then return; end if;
  update sc_private.sc_payout_transfers t set
    status = case when p_status = 'uncertain' and v_t.status = 'submitted' then 'submitted' else p_status end,
    provider_reference = coalesce(t.provider_reference, p_provider_reference),
    provider_status = coalesce(left(p_provider_status, 60), t.provider_status),
    message = left(p_message, 300), updated_at = now()
    where t.payout_id = p_payout;
  if p_status = 'paid' then
    update public.sc_payouts set status = 'paid', paid_at = now() where id = p_payout and status = 'pending';
  elsif p_status = 'failed' then
    perform sc_private.sc_return_payout(p_payout, 'Transferência recusada pelo provedor', null);
  end if;
end;
$$;
revoke all on function public.sc_settle_payout_transfer(uuid,text,text,text,text) from public, anon, authenticated;
grant execute on function public.sc_settle_payout_transfer(uuid,text,text,text,text) to service_role;

-- Reserva de consulta das transferências em andamento: 5 min entre consultas; depois de 24, 1 h.
create or replace function public.sc_claim_payout_checks(p_limit int default 3)
returns table(payout_id uuid, provider_reference text, amount_cents bigint)
language sql security definer set search_path = '' as $$
  with due as (
    select t.payout_id from sc_private.sc_payout_transfers t
    where t.status in ('sending','submitted','uncertain') and t.next_check_at <= now()
      and exists (select 1 from public.sc_financial_system_config c where c.id and not c.suspended and c.operating_mode = 'production')
    order by t.next_check_at limit greatest(least(coalesce(p_limit, 3), 5), 0) for update skip locked
  ), claimed as (
    update sc_private.sc_payout_transfers t set checks = t.checks + 1,
      next_check_at = now() + case when t.checks < 24 then interval '5 minutes' else interval '1 hour' end
    from due where t.payout_id = due.payout_id
    returning t.payout_id, t.provider_reference
  )
  select c.payout_id, c.provider_reference, p.net_cents from claimed c join public.sc_payouts p on p.id = c.payout_id;
$$;
revoke all on function public.sc_claim_payout_checks(int) from public, anon, authenticated;
grant execute on function public.sc_claim_payout_checks(int) to service_role;

-- Decisão manual, com justificativa: pago fora do sistema, devolvido à carteira ou liberado para reenvio.
create or replace function public.sc_admin_resolve_payout(p_payout uuid, p_outcome text, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_t sc_private.sc_payout_transfers%rowtype;
begin
  perform sc_private.sc_require_financial_staff();
  perform sc_private.sc_require_financial_system_active();
  if p_outcome is null or p_outcome not in ('paid','returned','retry') or length(trim(coalesce(p_note, ''))) < 3 then
    raise exception 'outcome and note required' using errcode = '22023';
  end if;
  perform 1 from public.sc_payouts p where p.id = p_payout and p.status = 'pending' for update;
  if not found then
    raise exception 'payout not found or not pending' using errcode = '22023';
  end if;
  select * into v_t from sc_private.sc_payout_transfers t where t.payout_id = p_payout for update;
  if v_t.status = 'sending' and v_t.requested_at > now() - interval '2 minutes' then
    raise exception 'transfer is being sent' using errcode = '55000';
  end if;
  if p_outcome = 'retry' then
    -- Reenviar só quando o provedor não confirmou ter recebido o pedido.
    if v_t.payout_id is null or v_t.status not in ('sending','uncertain') or v_t.provider_reference is not null then
      raise exception 'transfer cannot be sent again' using errcode = '55000';
    end if;
    update sc_private.sc_payout_transfers set status = 'rejected', message = left(trim(p_note), 300), updated_at = now() where payout_id = p_payout;
  elsif p_outcome = 'paid' then
    update public.sc_payouts set status = 'paid', paid_at = now() where id = p_payout;
    update sc_private.sc_payout_transfers set status = 'paid', message = left(trim(p_note), 300), updated_at = now() where payout_id = p_payout;
  else
    perform sc_private.sc_return_payout(p_payout, trim(p_note), auth.uid());
    update sc_private.sc_payout_transfers set status = 'failed', message = left(trim(p_note), 300), updated_at = now() where payout_id = p_payout;
  end if;
  perform sc_private.sc_payment_provider_log('revant_pay', 'payout_resolved:' || p_outcome,
    case when v_t.payout_id is not null then jsonb_build_object('transfer_status', v_t.status, 'provider_status', v_t.provider_status) end,
    jsonb_build_object('payout_id', p_payout, 'note', left(trim(p_note), 500)));
end;
$$;
revoke all on function public.sc_admin_resolve_payout(uuid,text,text) from public, anon;
grant execute on function public.sc_admin_resolve_payout(uuid,text,text) to authenticated;

-- Marcar como pago sem justificativa deixa de valer para repasse com transferência em andamento.
create or replace function public.sc_admin_mark_payout_paid(p_payout_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or coalesce((select auth.jwt()->>'aal'),'') <> 'aal2' or not public.sc_is_staff() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  perform 1 from public.sc_payouts where id = p_payout_id for update;
  if exists (select 1 from sc_private.sc_payout_transfers t where t.payout_id = p_payout_id and t.status in ('sending','submitted','uncertain')) then
    raise exception 'a provider transfer is in progress for this payout' using errcode = '55000';
  end if;
  update public.sc_payouts set status = 'paid', paid_at = now()
  where id = p_payout_id and status = 'pending';
  if not found then
    raise exception 'payout not found or not pending' using errcode = '22023';
  end if;
end;
$$;
revoke all on function public.sc_admin_mark_payout_paid(uuid) from public, anon;
grant execute on function public.sc_admin_mark_payout_paid(uuid) to authenticated;

-- Fila de repasses e destinos Pix para conferência da equipe (a chave aparece só aqui, com MFA).
create or replace function public.sc_admin_payout_queue()
returns table(id uuid, advertiser_id uuid, created_at timestamptz, gross_cents bigint, fee_cents bigint, net_cents bigint, status text,
              approved_at timestamptz, expected_pay_by date, destination_status text, holder_name text, pix_key_type text, pix_key text,
              transfer_status text, provider_status text, provider_reference text, message text)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform sc_private.sc_require_financial_staff();
  return query
  select p.id, p.advertiser_id, p.created_at, p.gross_cents, p.commission_cents, p.net_cents, p.status, p.approved_at, p.expected_pay_by,
         d.status, d.holder_name, d.pix_key_type, d.pix_key, t.status, t.provider_status, t.provider_reference, t.message
  from public.sc_payouts p
  left join public.sc_payout_destinations d on d.user_id = p.advertiser_id
  left join sc_private.sc_payout_transfers t on t.payout_id = p.id
  where p.status = 'pending' or p.created_at > now() - interval '30 days'
  order by (p.status = 'pending') desc, p.created_at desc limit 200;
end;
$$;
revoke all on function public.sc_admin_payout_queue() from public, anon;
grant execute on function public.sc_admin_payout_queue() to authenticated;

create or replace function public.sc_admin_payout_destinations()
returns table(user_id uuid, holder_name text, pix_key_type text, pix_key text, status text, updated_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform sc_private.sc_require_financial_staff();
  return query select d.user_id, d.holder_name, d.pix_key_type, d.pix_key, d.status, d.updated_at
    from public.sc_payout_destinations d where d.status = 'pending' order by d.updated_at limit 200;
end;
$$;
revoke all on function public.sc_admin_payout_destinations() from public, anon;
grant execute on function public.sc_admin_payout_destinations() to authenticated;

-- 3) Solicitação de saque pelo titular: em produção, só com a função de transferência ligada.
create or replace function sc_private.sc_withdrawals_open() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select c.operating_mode from public.sc_financial_system_config c where c.id), 'simulation') <> 'production'
    or exists (select 1 from public.sc_payment_provider_features f where f.provider_id = 'revant_pay' and f.feature = 'transfer' and f.enabled);
$$;
revoke all on function sc_private.sc_withdrawals_open() from public, anon, authenticated;

create or replace function public.sc_my_request_payout(p_amount_cents bigint default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_user uuid := auth.uid(); v_elig bigint; v_amt bigint; v_id uuid; v_today date := current_date;
  v_min bigint; v_bps int; v_pfee int; v_fee bigint; v_net bigint;
begin
  if v_user is null then raise exception 'not authorized' using errcode = '42501'; end if;
  if not sc_private.sc_withdrawals_open() then raise exception 'withdrawals are disabled' using errcode = '55000'; end if;
  if not exists (select 1 from public.sc_payout_destinations where user_id = v_user and status = 'verified') then
    raise exception 'verified Pix destination required' using errcode = '55000'; end if;
  if exists (select 1 from public.sc_payouts where advertiser_id = v_user and status = 'pending') then
    raise exception 'a payout request is already pending' using errcode = '55000'; end if;
  v_elig := sc_private.sc_payout_eligible_cents(v_user);
  v_amt := coalesce(p_amount_cents, v_elig);
  if v_amt is null or v_amt <= 0 then raise exception 'nothing eligible to withdraw' using errcode = '22023'; end if;
  if v_amt > v_elig then raise exception 'requested amount exceeds eligible balance' using errcode = '23514'; end if;
  select min_withdrawal_cents, fee_bps, provider_fee_cents into v_min, v_bps, v_pfee
    from public.sc_withdrawal_rules where id and active;
  if v_min is not null and v_amt < v_min then
    raise exception 'requested amount is below the minimum withdrawal' using errcode = '23514'; end if;
  v_fee := coalesce((v_amt * v_bps) / 10000, 0) + coalesce(v_pfee, 0);
  v_net := v_amt - v_fee;
  if v_net <= 0 then raise exception 'requested amount does not cover fees' using errcode = '23514'; end if;
  insert into public.sc_payouts (advertiser_id, period_start, period_end, gross_cents, commission_cents, net_cents, created_by)
  values (v_user, v_today, v_today, v_amt, v_fee, v_net, v_user)
  on conflict (advertiser_id, period_start, period_end) do nothing returning id into v_id;
  if v_id is null then
    select id into v_id from public.sc_payouts where advertiser_id = v_user and period_start = v_today and period_end = v_today and status = 'pending';
    if v_id is null then raise exception 'only one payout request per day' using errcode = '55000'; end if;
    return v_id;
  end if;
  perform sc_private.sc_wallet_apply_entry(v_user, -v_amt, 'payout', 'payout', v_id::text);
  return v_id;
end; $$;
revoke all on function public.sc_my_request_payout(bigint) from public, anon;
grant execute on function public.sc_my_request_payout(bigint) to authenticated;

create or replace function public.sc_my_withdrawal_terms()
returns table(min_cents bigint, fee_bps int, provider_name text, provider_fee_cents int, sla_business_days int, rules_active boolean,
              destination_status text, eligible_cents bigint, held_cents bigint, blocked boolean, can_request boolean, reason text)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare v_u uuid := auth.uid(); w public.sc_withdrawal_rules%rowtype; v_dest text; v_el bigint; v_held bigint; v_blk boolean; v_r text;
begin
  if v_u is null then raise exception 'not authorized' using errcode = '42501'; end if;
  select * into w from public.sc_withdrawal_rules where id;
  select d.status into v_dest from public.sc_payout_destinations d where d.user_id = v_u;
  v_el := sc_private.sc_payout_eligible_cents(v_u);
  select coalesce(sum(h.amount_cents), 0) into v_held from public.sc_payout_holds h where h.user_id = v_u and h.status = 'open';
  v_blk := exists (select 1 from public.sc_payout_holds h where h.user_id = v_u and h.status = 'open' and h.blocks_all);
  v_r := case when not sc_private.sc_withdrawals_open() then 'withdrawals_disabled' when v_dest is distinct from 'verified' then 'verified_pix_required' when v_blk then 'blocked_by_dispute'
              when exists (select 1 from public.sc_payouts p where p.advertiser_id = v_u and p.status = 'pending') then 'payout_pending'
              when v_el < coalesce(w.min_withdrawal_cents, 0) or v_el <= 0 then 'below_minimum' end;
  return query select coalesce(w.min_withdrawal_cents, 0), coalesce(w.fee_bps, 0), w.provider_name, coalesce(w.provider_fee_cents, 0),
    coalesce(w.sla_business_days, 2), coalesce(w.active, false), v_dest, v_el, v_held, v_blk, v_r is null, v_r;
end; $$;
revoke all on function public.sc_my_withdrawal_terms() from public, anon;
grant execute on function public.sc_my_withdrawal_terms() to authenticated;

-- 4) Chargeback: a disputa é feita no painel da Revant Pay (sem rota na API). Aqui fica o desfecho.
--    Ganho devolve uma vez o crédito recuperado; o pagamento volta a valer se o benefício já tinha sido entregue.
create or replace function public.sc_admin_resolve_chargeback(p_chargeback uuid, p_won boolean, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_c public.sc_chargebacks%rowtype;
  v_i public.sc_payment_intents%rowtype;
  v_bonus bigint;
begin
  perform sc_private.sc_require_financial_staff();
  perform sc_private.sc_require_financial_system_active();
  if p_won is null or length(trim(coalesce(p_note, ''))) < 3 then
    raise exception 'outcome and note required' using errcode = '22023';
  end if;
  select * into v_c from public.sc_chargebacks c where c.id = p_chargeback for update;
  if v_c.id is null or v_c.status <> 'open' then
    raise exception 'open chargeback not found' using errcode = '22023';
  end if;
  select * into v_i from public.sc_payment_intents i where i.id = v_c.payment_intent_id for update;
  update public.sc_chargebacks set status = case when p_won then 'won' else 'lost' end, resolved_at = now(), note = left(trim(p_note), 500)
    where id = v_c.id;
  if p_won then
    if v_c.clawed_back_cents > 0 then
      select -sum(l.bonus_delta_cents) into v_bonus from public.sc_wallet_ledger l
        where l.user_id = v_i.user_id and l.reference_type = 'payment_intent_chargeback' and l.reference_id like v_i.id::text || ':%';
      perform sc_private.sc_wallet_apply_entry(v_i.user_id, v_c.clawed_back_cents, 'admin_adjustment', 'chargeback_won', v_c.id::text,
        'Contestação vencida', auth.uid(), coalesce(v_bonus, 0));
    end if;
    if v_i.status = 'chargeback' and not (v_i.metadata ? 'reversed_before_settlement') then
      update public.sc_payment_intents set updated_at = now(), status = case when exists (
        select 1 from public.sc_refunds r where r.payment_intent_id = v_i.id and r.status = 'succeeded') then 'partially_refunded' else 'succeeded' end
        where id = v_i.id;
    end if;
  end if;
  perform sc_private.sc_payment_provider_log('revant_pay', 'chargeback_resolved:' || case when p_won then 'won' else 'lost' end, null,
    jsonb_build_object('chargeback_id', v_c.id, 'intent_id', v_i.id, 'note', left(trim(p_note), 500)));
end;
$$;
revoke all on function public.sc_admin_resolve_chargeback(uuid,boolean,text) from public, anon;
grant execute on function public.sc_admin_resolve_chargeback(uuid,boolean,text) to authenticated;
