-- Secret Live: cobrança automática por minuto (coletiva R$ 3, privada R$ 5), comissão vigente de sc_commission_rules.
-- O preço é congelado na sala; o espectador aceita o preço antes de entrar; cada minuto é pago adiantado, só com a
-- anfitriã e o espectador conectados (quem confere a presença é a API, no servidor de mídia). Só o backend cobra.

alter table public.sc_live_rooms
  add column if not exists billing_modality text not null default 'free'
    check (billing_modality in ('free','collective_paid','private_individual')),
  add column if not exists rate_cents_per_minute int not null default 0 check (rate_cents_per_minute >= 0);
alter table public.sc_live_rooms drop constraint if exists sc_live_rooms_billing_check;
alter table public.sc_live_rooms add constraint sc_live_rooms_billing_check check (
  (billing_modality = 'free' and rate_cents_per_minute = 0)
  or (billing_modality = 'collective_paid' and mode = 'public' and rate_cents_per_minute > 0)
  or (billing_modality = 'private_individual' and mode = 'private' and rate_cents_per_minute > 0));
alter table public.sc_live_private_requests
  add column if not exists rate_cents_per_minute int not null default 0 check (rate_cents_per_minute >= 0);

create or replace function sc_private.sc_live_rate(p_modality text)
returns int language sql stable security definer set search_path = '' as $$
  select coalesce((select m.rate_cents_per_minute from public.sc_live_modality_rates m where m.modality = p_modality and m.active), 0);
$$;
revoke all on function sc_private.sc_live_rate(text) from public, anon, authenticated;

-- Preço definido só aqui, nunca por quem chama; depois de criada, a sala não muda de preço.
create or replace function sc_private.sc_live_freeze_billing()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    if (new.billing_modality, new.rate_cents_per_minute) is distinct from (old.billing_modality, old.rate_cents_per_minute) then
      raise exception 'room price is frozen' using errcode = '55000'; end if;
    return new;
  end if;
  if new.billing_modality = 'collective_paid' then
    new.rate_cents_per_minute := sc_private.sc_live_rate('collective_paid');
    if new.rate_cents_per_minute = 0 then raise exception 'paid rooms are disabled' using errcode = '55000'; end if;
  end if;
  return new;
end; $$;
revoke all on function sc_private.sc_live_freeze_billing() from public, anon, authenticated;
drop trigger if exists sc_live_freeze_billing on public.sc_live_rooms;
create trigger sc_live_freeze_billing before insert or update of billing_modality, rate_cents_per_minute on public.sc_live_rooms
  for each row execute function sc_private.sc_live_freeze_billing();

-- Uma linha por espectador e sala. paid_until é o que impede cobrança dupla.
create table if not exists public.sc_live_billing_sessions (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.sc_live_rooms(id),
  viewer_id uuid not null references auth.users(id),
  host_id uuid not null references auth.users(id),
  rate_cents int not null check (rate_cents > 0),
  minutes_charged int not null default 0 check (minutes_charged >= 0),
  charged_cents bigint not null default 0,
  host_cents bigint not null default 0,
  paid_until timestamptz,
  ended_at timestamptz,
  end_reason text check (end_reason in ('insufficient_balance','not_allowed','room_ended')),
  created_at timestamptz not null default now(),
  unique (room_id, viewer_id));
create index if not exists sc_live_billing_sessions_viewer_idx on public.sc_live_billing_sessions (viewer_id);
create index if not exists sc_live_billing_sessions_host_idx on public.sc_live_billing_sessions (host_id);
alter table public.sc_live_billing_sessions enable row level security;
revoke all on public.sc_live_billing_sessions from public, anon, authenticated;
grant select on public.sc_live_billing_sessions to service_role;

-- Uma passagem da cobrança para um espectador conectado. Repetir, atrasar ou chamar em paralelo não cobra duas vezes:
-- a linha da sessão é travada e nada é cobrado enquanto paid_until não vence.
-- Atraso de até 15 s mantém o minuto contínuo; acima disso (API parada, queda) o intervalo não é cobrado.
create or replace function public.sc_live_bill_viewer(p_room uuid, p_viewer uuid)
returns table(status text, paid_until timestamptz, minutes_charged int)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare r public.sc_live_rooms%rowtype; s public.sc_live_billing_sessions%rowtype; v_split record; v_reason text; v_now timestamptz; v_ref text;
begin
  select * into r from public.sc_live_rooms x where x.id = p_room for share;
  v_now := clock_timestamp();
  if not found or r.status <> 'live' or r.media_expires_at is null or r.media_expires_at <= v_now then
    return query select 'closed', null::timestamptz, 0; return; end if;
  if r.rate_cents_per_minute = 0 then return query select 'free', null::timestamptz, 0; return; end if;

  if p_viewer = r.advertiser_id
     or not exists (select 1 from public.sc_identity_reviews i where i.user_id = p_viewer and i.age_verified and i.identity_verified and i.verified_at is not null)
     or not exists (select 1 from public.sc_identity_reviews i where i.user_id = r.advertiser_id and i.age_verified and i.identity_verified and i.verified_at is not null)
     or not sc_private.sc_companion_enabled(r.advertiser_id)
     or (r.mode = 'private' and not exists (select 1 from public.sc_live_private_requests q
          where q.room_id = r.id and q.viewer_id = p_viewer and q.status = 'accepted')) then
    update public.sc_live_billing_sessions x set ended_at = v_now, end_reason = 'not_allowed'
      where x.room_id = r.id and x.viewer_id = p_viewer and x.ended_at is null;
    return query select 'not_allowed', null::timestamptz, 0; return;
  end if;
  if (select c.suspended from public.sc_financial_system_config c where c.id) then
    return query select 'suspended', null::timestamptz, 0; return; end if;

  insert into public.sc_live_billing_sessions(room_id, viewer_id, host_id, rate_cents)
    values (r.id, p_viewer, r.advertiser_id, r.rate_cents_per_minute) on conflict (room_id, viewer_id) do nothing;
  select * into s from public.sc_live_billing_sessions x where x.room_id = r.id and x.viewer_id = p_viewer for update;
  v_now := clock_timestamp();
  if s.paid_until > v_now then
    return query select 'paid', s.paid_until, s.minutes_charged; return; end if;

  perform sc_private.sc_wallet_lock_pair(p_viewer, r.advertiser_id);
  if (select w.balance_cents from public.sc_wallet w where w.user_id = p_viewer) < s.rate_cents then
    update public.sc_live_billing_sessions x set ended_at = v_now, end_reason = 'insufficient_balance' where x.id = s.id;
    return query select 'insufficient_balance', s.paid_until, s.minutes_charged; return;
  end if;
  select * into v_split from sc_private.sc_commission_split(s.rate_cents, 'live_minute');
  -- Referência única por espectador e minuto, igual nos dois lados: é ela que liga débito, repasse e comissão.
  v_ref := s.id::text || ':' || (s.minutes_charged + 1);
  perform sc_private.sc_wallet_apply_entry(p_viewer, -s.rate_cents, 'private_call_charge', 'live_minute', v_ref);
  if v_split.companion_cents > 0 then
    perform sc_private.sc_wallet_apply_entry(r.advertiser_id, v_split.companion_cents, 'private_call_payout', 'live_minute', v_ref);
  end if;
  return query update public.sc_live_billing_sessions x set
      minutes_charged = x.minutes_charged + 1, charged_cents = x.charged_cents + s.rate_cents,
      host_cents = x.host_cents + v_split.companion_cents, ended_at = null, end_reason = null,
      paid_until = case when x.paid_until > v_now - interval '15 seconds' then x.paid_until else v_now end + interval '1 minute'
    where x.id = s.id returning 'charged'::text, x.paid_until, x.minutes_charged;
end; $$;
revoke all on function public.sc_live_bill_viewer(uuid,uuid) from public, anon, authenticated;
grant execute on function public.sc_live_bill_viewer(uuid,uuid) to service_role;

-- Sala encerrada por qualquer caminho fecha as sessões abertas.
create or replace function sc_private.sc_live_close_billing()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.sc_live_billing_sessions set ended_at = now(), end_reason = 'room_ended' where room_id = new.id and ended_at is null;
  return null;
end; $$;
revoke all on function sc_private.sc_live_close_billing() from public, anon, authenticated;
drop trigger if exists sc_live_close_billing on public.sc_live_rooms;
create trigger sc_live_close_billing after update of status on public.sc_live_rooms
  for each row when (new.status in ('ended','blocked','paused') and old.status is distinct from new.status)
  execute function sc_private.sc_live_close_billing();

-- O espectador acompanha só o próprio consumo.
create or replace function public.sc_my_live_billing(p_room_id uuid)
returns table(rate_cents int, minutes_charged int, charged_cents bigint, balance_cents bigint, end_reason text)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if auth.uid() is null then raise exception 'not authorized' using errcode = '42501'; end if;
  return query select s.rate_cents, s.minutes_charged, s.charged_cents,
      coalesce((select w.balance_cents from public.sc_wallet w where w.user_id = auth.uid()), 0), s.end_reason
    from public.sc_live_billing_sessions s where s.room_id = p_room_id and s.viewer_id = auth.uid();
end; $$;
revoke all on function public.sc_my_live_billing(uuid) from public, anon;
grant execute on function public.sc_my_live_billing(uuid) to authenticated;

-- Sala privada: vale o preço que o espectador aceitou no pedido. Sem aceite do preço vigente, não há sala.
create or replace function public.sc_live_transition_request(p_request_id uuid,p_actor uuid,p_action text)
returns table(request_id uuid,request_status text,room_id uuid)
language plpgsql security invoker set search_path=public as $$
declare r public.sc_live_private_requests%rowtype; new_room uuid;
begin
 if p_action not in ('accept','decline','cancel') then raise exception 'invalid action'; end if;
 select * into r from public.sc_live_private_requests where id=p_request_id for update;
 if not found or r.status <> 'requested' then raise exception 'request not available'; end if;
 if (p_action in ('accept','decline') and r.advertiser_id<>p_actor) or (p_action='cancel' and r.viewer_id<>p_actor) then raise exception 'not authorized'; end if;
 if p_action='accept' then
  if not exists(select 1 from public.sc_identity_reviews i where i.user_id=r.advertiser_id and i.age_verified and i.identity_verified and i.verified_at is not null)
  or not exists(select 1 from public.sc_identity_reviews i where i.user_id=r.viewer_id and i.age_verified and i.identity_verified and i.verified_at is not null)
  or not exists(select 1 from public.advertiser_applications a where a.user_id=r.advertiser_id and a.status='approved') then raise exception 'eligibility failed'; end if;
  if r.rate_cents_per_minute=0 and exists(select 1 from public.sc_live_modality_rates m where m.modality='private_individual' and m.active and m.rate_cents_per_minute>0) then
   raise exception 'request not available: price not accepted'; end if;
  insert into public.sc_live_rooms(advertiser_id,mode,status,billing_modality,rate_cents_per_minute)
   values(r.advertiser_id,'private','scheduled',case when r.rate_cents_per_minute>0 then 'private_individual' else 'free' end,r.rate_cents_per_minute) returning id into new_room;
  update public.sc_live_private_requests set status='accepted',room_id=new_room,responded_at=now() where id=r.id;
 else
  update public.sc_live_private_requests set status=case when p_action='decline' then 'declined' else 'cancelled' end,responded_at=now() where id=r.id;
 end if;
 return query select r.id,case when p_action='accept' then 'accepted' when p_action='decline' then 'declined' else 'cancelled' end,new_room;
end $$;
revoke all on function public.sc_live_transition_request(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.sc_live_transition_request(uuid,uuid,text) to service_role;
