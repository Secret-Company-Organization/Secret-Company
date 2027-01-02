-- Ordem 27 (#66) — fechamento V38 (oito decisões aprovadas por Max). ADITIVA; nenhum valor gravado
-- (calendário/provedor entram só pelo seed isolado ou pela staff aal2).

-- 0) Correção de regressão da Ordem 25: as funções da galeria perderam a exigência de assinante
-- verificado e o grant a `authenticated` (#45). Restaura ambos, mantendo visibilidade pública + quota.
create or replace function public.sc_public_gallery_items(p_listing_id uuid)
returns table(id uuid, media_type text, mime_type text, is_cover boolean, display_order int)
language sql stable security definer set search_path = '' as $$
  select r.id, r.media_type, r.mime_type, r.is_cover, r.display_order from (
    select m.id, m.media_type, m.mime_type, m.is_cover, m.display_order, m.created_at, l.advertiser_id,
      row_number() over (partition by m.media_type order by m.is_cover desc, m.display_order, m.created_at) rn
    from public.sc_public_listings l join public.advertiser_media m on m.user_id = l.advertiser_id
    where l.id = p_listing_id and l.published and m.review_status = 'approved'
      and m.media_type in ('image','video') and m.visibility = 'public'
      and public.sc_is_verified_subscriber()) r
  where r.rn <= coalesce(sc_private.sc_media_limit(r.advertiser_id, r.media_type, 'public'), 2147483647)
  order by r.is_cover desc, r.display_order, r.created_at
$$;
create or replace function public.sc_public_gallery_item_source(p_listing_id uuid, p_media_id uuid)
returns table(storage_path text, mime_type text, media_type text)
language sql stable security definer set search_path = '' as $$
  select s.storage_path, s.mime_type, s.media_type from public.sc_public_gallery_items(p_listing_id) g
  join public.advertiser_media s on s.id = g.id where s.id = p_media_id limit 1
$$;
revoke all on function public.sc_public_gallery_items(uuid), public.sc_public_gallery_item_source(uuid,uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.sc_public_gallery_items(uuid), public.sc_public_gallery_item_source(uuid,uuid) to authenticated;

-- enumeração: funções internas não precisam ser chamáveis por clientes
revoke execute on function sc_private.sc_entitlement(uuid), sc_private.sc_is_companion(uuid) from authenticated;

-- 7) Galeria privada: solicitação do assinante verificado → aceite do acompanhante (escopo = par), expira/revoga
alter table public.sc_notifications drop constraint if exists sc_notifications_kind_check;
alter table public.sc_notifications add constraint sc_notifications_kind_check check (kind in (
  'message','application_decision','media_decision','moderation_case_resolution','appeal_decision','identity_decision',
  'support_reply','live_request_new','live_request_decision','listing_status_change',
  'contribution_received','campaign_ending','subscription_expiring','subscription_expired',
  'private_gallery_request','private_gallery_decision'));

create table if not exists public.sc_private_gallery_requests (
  id uuid primary key default gen_random_uuid(),
  advertiser_id uuid not null references auth.users(id) on delete cascade,
  viewer_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending','accepted','declined','revoked')),
  requested_at timestamptz not null default now(),
  responded_at timestamptz,
  expires_at timestamptz,
  unique (advertiser_id, viewer_id),
  check (advertiser_id <> viewer_id));
alter table public.sc_private_gallery_requests enable row level security;
revoke all on public.sc_private_gallery_requests from anon, authenticated;

create or replace function public.sc_request_private_gallery(p_listing_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_u uuid := auth.uid(); v_adv uuid; v_id uuid;
begin
  if v_u is null then raise exception 'not authorized' using errcode = '42501'; end if;
  select l.advertiser_id into v_adv from public.sc_public_listings l where l.id = p_listing_id and l.published;
  if v_adv is null then raise exception 'listing not available' using errcode = 'P0002'; end if;
  if v_adv = v_u then raise exception 'cannot request own gallery' using errcode = '22023'; end if;
  if not public.sc_is_verified_subscriber() then raise exception 'verified subscriber required' using errcode = '42501'; end if;
  if not sc_private.sc_companion_enabled(v_adv) then raise exception 'listing not available' using errcode = 'P0002'; end if;
  insert into public.sc_private_gallery_requests(advertiser_id, viewer_id) values (v_adv, v_u)
  on conflict (advertiser_id, viewer_id) do update set
    status = case when sc_private_gallery_requests.status = 'accepted' and sc_private_gallery_requests.expires_at > now()
                  then 'accepted' else 'pending' end,
    requested_at = case when sc_private_gallery_requests.status = 'pending' then sc_private_gallery_requests.requested_at else now() end,
    responded_at = case when sc_private_gallery_requests.status = 'accepted' and sc_private_gallery_requests.expires_at > now()
                        then sc_private_gallery_requests.responded_at end,
    expires_at = case when sc_private_gallery_requests.status = 'accepted' and sc_private_gallery_requests.expires_at > now()
                      then sc_private_gallery_requests.expires_at end
  returning id into v_id;
  insert into public.sc_notifications(user_id, kind, payload)
  select v_adv, 'private_gallery_request', jsonb_build_object('request_id', v_id)
  where not exists (select 1 from public.sc_notifications n where n.user_id = v_adv and n.kind = 'private_gallery_request'
                    and n.payload->>'request_id' = v_id::text and n.read_at is null);
  return v_id;
end; $$;

create or replace function public.sc_my_private_gallery_requests()
returns table(id uuid, status text, requested_at timestamptz, responded_at timestamptz, expires_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if auth.uid() is null then raise exception 'not authorized' using errcode = '42501'; end if;
  perform sc_private.sc_require_companion_panel();
  return query select r.id, case when r.status = 'accepted' and r.expires_at <= now() then 'expired' else r.status end,
    r.requested_at, r.responded_at, r.expires_at
  from public.sc_private_gallery_requests r where r.advertiser_id = auth.uid() order by r.requested_at desc;
end; $$;

-- accept exige direito vigente; decline/revoke são sempre permitidos (privacidade)
create or replace function public.sc_respond_private_gallery(p_request uuid, p_action text, p_hours int default 72)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.sc_private_gallery_requests%rowtype;
begin
  if auth.uid() is null then raise exception 'not authorized' using errcode = '42501'; end if;
  select * into r from public.sc_private_gallery_requests where id = p_request and advertiser_id = auth.uid() for update;
  if not found then raise exception 'request not found' using errcode = 'P0002'; end if;
  if p_action = 'accept' then
    if not sc_private.sc_companion_enabled(auth.uid()) then raise exception 'subscription_required' using errcode = '42501'; end if;
    if p_hours is null or p_hours not between 1 and 720 then raise exception 'invalid duration' using errcode = '22023'; end if;
    update public.sc_private_gallery_requests set status = 'accepted', responded_at = now(), expires_at = now() + p_hours * interval '1 hour' where id = r.id;
  elsif p_action = 'decline' and r.status = 'pending' then
    update public.sc_private_gallery_requests set status = 'declined', responded_at = now(), expires_at = null where id = r.id;
  elsif p_action = 'revoke' then
    update public.sc_private_gallery_requests set status = 'revoked', responded_at = now(), expires_at = now() where id = r.id;
  else raise exception 'invalid action' using errcode = '22023'; end if;
  insert into public.sc_notifications(user_id, kind, payload)
  values (r.viewer_id, 'private_gallery_decision', jsonb_build_object('request_id', r.id, 'action', p_action));
end; $$;

create or replace function sc_private.sc_private_gallery_ok(p_advertiser uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.sc_is_verified_subscriber() and exists (
    select 1 from public.sc_private_gallery_requests r
    where r.advertiser_id = p_advertiser and r.viewer_id = auth.uid() and r.status = 'accepted' and r.expires_at > now());
$$;
revoke all on function sc_private.sc_private_gallery_ok(uuid) from public, anon, authenticated;

create or replace function public.sc_private_gallery_access(p_listing_id uuid)
returns table(status text, expires_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if auth.uid() is null then raise exception 'not authorized' using errcode = '42501'; end if;
  return query select case when r.status = 'accepted' and r.expires_at <= now() then 'expired' else r.status end, r.expires_at
  from public.sc_private_gallery_requests r join public.sc_public_listings l on l.advertiser_id = r.advertiser_id
  where l.id = p_listing_id and r.viewer_id = auth.uid();
end; $$;

create or replace function public.sc_private_gallery_items(p_listing_id uuid)
returns table(id uuid, media_type text, mime_type text, display_order int)
language sql stable security definer set search_path = '' as $$
  select x.id, x.media_type, x.mime_type, x.display_order from (
    select m.id, m.media_type, m.mime_type, m.display_order, m.created_at, l.advertiser_id,
      row_number() over (partition by m.media_type order by m.display_order, m.created_at) rn
    from public.sc_public_listings l join public.advertiser_media m on m.user_id = l.advertiser_id
    where l.id = p_listing_id and l.published and m.review_status = 'approved'
      and m.media_type in ('image','video') and m.visibility = 'private'
      and sc_private.sc_private_gallery_ok(l.advertiser_id)) x
  where x.rn <= coalesce(sc_private.sc_media_limit(x.advertiser_id, x.media_type, 'private'), 2147483647)
  order by x.display_order, x.created_at
$$;
create or replace function public.sc_private_gallery_item_source(p_listing_id uuid, p_media_id uuid)
returns table(storage_path text, mime_type text, media_type text)
language sql stable security definer set search_path = '' as $$
  select s.storage_path, s.mime_type, s.media_type from public.sc_private_gallery_items(p_listing_id) g
  join public.advertiser_media s on s.id = g.id where s.id = p_media_id limit 1
$$;
revoke all on function public.sc_request_private_gallery(uuid), public.sc_my_private_gallery_requests(),
  public.sc_respond_private_gallery(uuid,text,int), public.sc_private_gallery_access(uuid),
  public.sc_private_gallery_items(uuid), public.sc_private_gallery_item_source(uuid,uuid) from public, anon;
grant execute on function public.sc_request_private_gallery(uuid), public.sc_my_private_gallery_requests(),
  public.sc_respond_private_gallery(uuid,text,int), public.sc_private_gallery_access(uuid),
  public.sc_private_gallery_items(uuid), public.sc_private_gallery_item_source(uuid,uuid) to authenticated;

-- 4) Calendário de dias úteis auditável/configurável + provedor/custo externo do saque (sem tarifa inventada)
create table if not exists public.sc_business_holidays (
  day date primary key, name text not null, source text not null, active boolean not null default true,
  updated_at timestamptz not null default now(), updated_by uuid references auth.users(id));
alter table public.sc_business_holidays enable row level security;
revoke all on public.sc_business_holidays from anon, authenticated;

create or replace function sc_private.sc_add_business_days(p_from date, p_n int)
returns date language plpgsql stable set search_path = '' as $$
declare d date := p_from; n int := 0;
begin
  while n < p_n loop
    d := d + 1;
    if extract(isodow from d) < 6 and not exists (select 1 from public.sc_business_holidays h where h.day = d and h.active) then n := n + 1; end if;
  end loop;
  return d;
end; $$;

create or replace function public.sc_admin_set_business_holiday(p_day date, p_name text, p_source text, p_active boolean default true)
returns void language plpgsql security definer set search_path = '' as $$
declare v_old jsonb;
begin
  perform sc_private.sc_require_staff_aal2();
  select to_jsonb(h) into v_old from public.sc_business_holidays h where day = p_day;
  insert into public.sc_business_holidays(day, name, source, active, updated_by) values (p_day, p_name, p_source, coalesce(p_active, true), auth.uid())
  on conflict (day) do update set name = excluded.name, source = excluded.source, active = excluded.active, updated_at = now(), updated_by = auth.uid();
  perform sc_private.sc_log_commercial_config_change('business_holiday:' || p_day, v_old, (select to_jsonb(h) from public.sc_business_holidays h where day = p_day));
end; $$;
create or replace function public.sc_public_business_holidays(p_year int default null)
returns table(day date, name text, source text)
language sql stable security definer set search_path = '' as $$
  select h.day, h.name, h.source from public.sc_business_holidays h
  where h.active and (p_year is null or extract(year from h.day) = p_year) order by h.day;
$$;
alter table public.sc_withdrawal_rules add column if not exists provider_name text;
create or replace function public.sc_admin_set_withdrawal_provider(p_name text, p_provider_fee_cents int)
returns void language plpgsql security definer set search_path = '' as $$
declare v_old jsonb;
begin
  perform sc_private.sc_require_staff_aal2();
  if p_provider_fee_cents < 0 then raise exception 'invalid fee' using errcode = '22023'; end if;
  select to_jsonb(w) into v_old from public.sc_withdrawal_rules w where id;
  update public.sc_withdrawal_rules set provider_name = nullif(trim(p_name), ''), provider_fee_cents = p_provider_fee_cents, updated_at = now(), updated_by = auth.uid() where id;
  perform sc_private.sc_log_commercial_config_change('withdrawal_provider', v_old, (select to_jsonb(w) from public.sc_withdrawal_rules w where id));
end; $$;
drop function if exists public.sc_my_withdrawal_terms();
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
  v_r := case when v_dest is distinct from 'verified' then 'verified_pix_required' when v_blk then 'blocked_by_dispute'
              when exists (select 1 from public.sc_payouts p where p.advertiser_id = v_u and p.status = 'pending') then 'payout_pending'
              when v_el < coalesce(w.min_withdrawal_cents, 0) or v_el <= 0 then 'below_minimum' end;
  return query select coalesce(w.min_withdrawal_cents, 0), coalesce(w.fee_bps, 0), w.provider_name, coalesce(w.provider_fee_cents, 0),
    coalesce(w.sla_business_days, 2), coalesce(w.active, false), v_dest, v_el, v_held, v_blk, v_r is null, v_r;
end; $$;
revoke all on function public.sc_admin_set_business_holiday(date,text,text,boolean), public.sc_admin_set_withdrawal_provider(text,int),
  public.sc_my_withdrawal_terms() from public, anon;
grant execute on function public.sc_admin_set_business_holiday(date,text,text,boolean), public.sc_admin_set_withdrawal_provider(text,int),
  public.sc_my_withdrawal_terms() to authenticated;
grant execute on function public.sc_public_business_holidays(int) to anon, authenticated;

-- 6) Canal financeiro separado (válido também para conta vencida): só o estritamente necessário
create or replace function public.sc_my_financial_channel()
returns table(account_state text, eligible_cents bigint, held_cents bigint, blocked boolean, destination_status text,
              pending_payout boolean, min_cents bigint, sla_business_days int, receipts jsonb)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare v_u uuid := auth.uid();
begin
  if v_u is null then raise exception 'not authorized' using errcode = '42501'; end if;
  return query select
    case when not sc_private.sc_is_companion(v_u) then 'not_companion' when sc_private.sc_companion_enabled(v_u) then 'active' else 'lapsed' end,
    sc_private.sc_payout_eligible_cents(v_u),
    (select coalesce(sum(h.amount_cents), 0)::bigint from public.sc_payout_holds h where h.user_id = v_u and h.status = 'open'),
    exists (select 1 from public.sc_payout_holds h where h.user_id = v_u and h.status = 'open' and h.blocks_all),
    (select d.status from public.sc_payout_destinations d where d.user_id = v_u),
    exists (select 1 from public.sc_payouts p where p.advertiser_id = v_u and p.status = 'pending'),
    (select w.min_withdrawal_cents from public.sc_withdrawal_rules w where w.id),
    (select w.sla_business_days from public.sc_withdrawal_rules w where w.id),
    (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'gross_cents', p.gross_cents, 'fee_cents', p.commission_cents,
        'net_cents', p.net_cents, 'status', p.status, 'requested_at', p.created_at, 'expected_pay_by', p.expected_pay_by, 'paid_at', p.paid_at)
        order by p.created_at desc), '[]'::jsonb) from public.sc_payouts p where p.advertiser_id = v_u);
end; $$;
revoke all on function public.sc_my_financial_channel() from public, anon;
grant execute on function public.sc_my_financial_channel() to authenticated;

-- 8) Estorno do Destaque: integral cancela contrato e libera o slot (atômico/idempotente); parcial → conciliação
alter table public.sc_featured_contracts add column if not exists cancelled_at timestamptz, add column if not exists cancel_reason text;
create table if not exists public.sc_featured_refund_reviews (
  id uuid primary key default gen_random_uuid(),
  contract_id uuid not null references public.sc_featured_contracts(id),
  intent_id uuid not null,
  source text not null check (source in ('refund','chargeback')),
  source_id uuid not null,
  amount_cents int not null,
  cumulative_cents int not null,
  status text not null default 'open' check (status in ('open','cancelled','dismissed')),
  note text, created_at timestamptz not null default now(), resolved_at timestamptz, resolved_by uuid references auth.users(id),
  unique (source, source_id));
alter table public.sc_featured_refund_reviews enable row level security;
revoke all on public.sc_featured_refund_reviews from anon, authenticated;

create or replace function sc_private.sc_cancel_featured_contract(p_contract uuid, p_reason text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare c public.sc_featured_contracts%rowtype;
begin
  select * into c from public.sc_featured_contracts where id = p_contract for update;
  if not found or c.cancelled_at is not null then return false; end if;
  update public.sc_featured_contracts set cancelled_at = now(), cancel_reason = p_reason, valid_until = greatest(least(valid_until, now()), valid_from + interval '1 millisecond') where id = c.id;
  -- libera só o slot deste contrato (nunca outro perfil/contrato)
  update public.sc_public_listings set home_featured_position = null, home_featured_until = null
    where id = c.listing_id and home_featured_position is not distinct from c.placed_position;
  return true;
end; $$;
revoke all on function sc_private.sc_cancel_featured_contract(uuid,text) from public, anon, authenticated;

create or replace function sc_private.sc_featured_refund_hook()
returns trigger language plpgsql security definer set search_path = '' as $$
declare i public.sc_payment_intents%rowtype; c public.sc_featured_contracts%rowtype; v_cum bigint; v_src text := tg_argv[0];
begin
  select * into i from public.sc_payment_intents where id = new.payment_intent_id;
  if i.purpose is distinct from 'featured' then return new; end if;
  select * into c from public.sc_featured_contracts where intent_id = i.id for update;
  if not found then return new; end if;
  select coalesce((select sum(r.amount_cents) from public.sc_refunds r where r.payment_intent_id = i.id and r.status = 'succeeded'), 0)
       + coalesce((select sum(b.amount_cents) from public.sc_chargebacks b where b.payment_intent_id = i.id), 0) into v_cum;
  if v_cum >= i.amount_cents then
    perform sc_private.sc_cancel_featured_contract(c.id, v_src || '_full');
    update public.sc_featured_refund_reviews set status = 'cancelled', resolved_at = now(), note = 'cancelado automaticamente (estorno integral acumulado)'
      where contract_id = c.id and status = 'open';
  else
    insert into public.sc_featured_refund_reviews(contract_id, intent_id, source, source_id, amount_cents, cumulative_cents)
    values (c.id, i.id, v_src, new.id, new.amount_cents, v_cum) on conflict (source, source_id) do nothing;
  end if;
  return new;
end; $$;
drop trigger if exists sc_featured_refund_hook on public.sc_refunds;
create trigger sc_featured_refund_hook after insert on public.sc_refunds for each row execute function sc_private.sc_featured_refund_hook('refund');
drop trigger if exists sc_featured_chargeback_hook on public.sc_chargebacks;
create trigger sc_featured_chargeback_hook after insert on public.sc_chargebacks for each row execute function sc_private.sc_featured_refund_hook('chargeback');

create or replace function public.sc_admin_featured_refund_reviews(p_status text default 'open')
returns table(id uuid, contract_id uuid, intent_id uuid, source text, amount_cents int, cumulative_cents int, status text, note text, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  perform sc_private.sc_require_staff_aal2();
  return query select r.id, r.contract_id, r.intent_id, r.source, r.amount_cents, r.cumulative_cents, r.status, r.note, r.created_at
  from public.sc_featured_refund_reviews r where p_status is null or r.status = p_status order by r.created_at;
end; $$;
create or replace function public.sc_admin_resolve_featured_refund_review(p_review uuid, p_cancel boolean, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.sc_featured_refund_reviews%rowtype;
begin
  perform sc_private.sc_require_staff_aal2();
  select * into r from public.sc_featured_refund_reviews where id = p_review for update;
  if not found or r.status <> 'open' then raise exception 'open review not found' using errcode = 'P0002'; end if;
  if p_cancel then perform sc_private.sc_cancel_featured_contract(r.contract_id, 'admin_reconciliation'); end if;
  update public.sc_featured_refund_reviews set status = case when p_cancel then 'cancelled' else 'dismissed' end,
    note = p_note, resolved_at = now(), resolved_by = auth.uid() where id = r.id;
  perform sc_private.sc_log_commercial_config_change('featured_refund_review:' || r.id, to_jsonb(r), (select to_jsonb(x) from public.sc_featured_refund_reviews x where x.id = r.id));
end; $$;
revoke all on function public.sc_admin_featured_refund_reviews(text), public.sc_admin_resolve_featured_refund_review(uuid,boolean,text) from public, anon;
grant execute on function public.sc_admin_featured_refund_reviews(text), public.sc_admin_resolve_featured_refund_review(uuid,boolean,text) to authenticated;

-- Calendário nacional de referência (2026–2028) — SEED ISOLADO, mesma guarda do seed da Ordem 25.
-- Fixos: 01/01, 21/04, 01/05, 07/09, 12/10, 02/11, 15/11, 20/11 (Lei 14.759/2023), 25/12; móvel: Sexta-feira Santa.
-- Fonte oficial vigente (ex.: portaria anual do governo federal) deve ser conferida e ajustada pela staff antes de produção.
create or replace function sc_private.sc_seed_business_holidays()
returns int language plpgsql security definer set search_path = '' as $$
declare y int; m record; n int := 0; good_friday date;
begin
  if coalesce(current_setting('sc.allow_commercial_seed', true), '') <> 'on' then
    raise exception 'seed refused: set sc.allow_commercial_seed=on (isolated environments only)' using errcode = '55000'; end if;
  for y in 2026..2028 loop
    for m in select * from (values ('01-01','Confraternização Universal'),('04-21','Tiradentes'),('05-01','Dia do Trabalho'),
        ('09-07','Independência'),('10-12','Nossa Senhora Aparecida'),('11-02','Finados'),('11-15','Proclamação da República'),
        ('11-20','Dia da Consciência Negra'),('12-25','Natal')) v(d,n) loop
      insert into public.sc_business_holidays(day, name, source) values ((y || '-' || m.d)::date, m.n, 'feriado nacional (seed de referência; conferir fonte oficial)')
      on conflict (day) do nothing; n := n + 1;
    end loop;
    good_friday := case y when 2026 then date '2026-04-03' when 2027 then date '2027-03-26' else date '2028-04-14' end;
    insert into public.sc_business_holidays(day, name, source) values (good_friday, 'Sexta-feira Santa', 'feriado nacional (seed de referência; conferir fonte oficial)')
    on conflict (day) do nothing;
  end loop;
  return n;
end; $$;
revoke all on function sc_private.sc_seed_business_holidays() from public, anon, authenticated;
