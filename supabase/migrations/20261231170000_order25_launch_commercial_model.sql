-- Ordem 25 (#66) — modelo comercial de lançamento, backend. ADITIVA: nada é apagado e NENHUM valor
-- comercial é gravado por esta migration (preços/quotas/pacotes/taxas entram só pela função de
-- seed isolado `sc_private.sc_seed_initial_commercial_config()`, que se recusa a rodar fora do
-- ambiente local/simulação). Precedência de regras: a última instrução de Max prevalece
-- (publicação visível + bloqueio funcional por assinatura vencida; sem transmissão sem direito).
-- Tudo nasce DESLIGADO: gating de assinatura, campanha de lançamento e promo de Destaque.

-- ===================================================================================
-- 1) Configuração singleton: gating, campanha, promo Destaque
-- ===================================================================================
create table if not exists public.sc_subscription_gating (
  id boolean primary key default true check (id),
  enforce boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id)
);
insert into public.sc_subscription_gating(id) values (true) on conflict do nothing;

create table if not exists public.sc_launch_campaign (
  id boolean primary key default true check (id),
  enabled boolean not null default false,
  starts_at timestamptz,
  ends_at timestamptz,
  timezone text not null default 'America/Sao_Paulo',
  granted_tier text not null default 'premium' references public.sc_plan_tiers(tier),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id),
  check (not enabled or (starts_at is not null and ends_at is not null and ends_at > starts_at))
);
insert into public.sc_launch_campaign(id) values (true) on conflict do nothing;

create table if not exists public.sc_featured_promo (
  id boolean primary key default true check (id),
  enabled boolean not null default false,
  starts_at timestamptz,
  ends_at timestamptz,
  price_cents int not null default 5990 check (price_cents > 0),
  period_days int not null default 30 check (period_days > 0),
  capacity_per_uf int not null default 100 check (capacity_per_uf between 1 and 100),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id),
  check (not enabled or (starts_at is not null and ends_at is not null and ends_at > starts_at))
);
insert into public.sc_featured_promo(id) values (true) on conflict do nothing;

create table if not exists public.sc_featured_categories (
  level smallint primary key check (level between 1 and 10),
  slug text not null unique,
  label text not null,
  pos_from smallint not null check (pos_from between 1 and 100),
  pos_to smallint not null check (pos_to between 1 and 100),
  promo boolean not null default false,
  active boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id),
  check (pos_to >= pos_from)
);

alter table public.sc_subscription_gating enable row level security;
alter table public.sc_launch_campaign enable row level security;
alter table public.sc_featured_promo enable row level security;
alter table public.sc_featured_categories enable row level security;
revoke all on public.sc_subscription_gating, public.sc_launch_campaign, public.sc_featured_promo, public.sc_featured_categories from anon, authenticated;

-- ===================================================================================
-- 2) Elegibilidade única (contrato único: assinatura/campanha/Destaque)
-- ===================================================================================
create or replace function sc_private.sc_is_companion(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.advertiser_applications a where a.user_id = p_user)
      or exists (select 1 from public.advertiser_drafts d where d.user_id = p_user)
      or exists (select 1 from public.sc_public_listings l where l.advertiser_id = p_user);
$$;

create or replace function sc_private.sc_has_active_featured(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.sc_featured_contracts c
                 where c.advertiser_id = p_user and c.valid_from <= now() and now() < c.valid_until);
$$;

create or replace function sc_private.sc_campaign_active_for(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.sc_launch_campaign c
                 where c.enabled and now() >= c.starts_at and now() < c.ends_at)
     and exists (select 1 from public.advertiser_applications a where a.user_id = p_user and a.status = 'approved');
$$;

-- plano pago vigente (tier <> gratuito, não expirado). Sem tier_expires_at = concessão sem prazo.
create or replace function sc_private.sc_paid_tier(p_user uuid)
returns text language sql stable security definer set search_path = '' as $$
  select p.tier from public.sc_advertiser_plan p
  where p.user_id = p_user and p.tier <> 'gratuito' and p.status <> 'expired'
    and (p.tier_expires_at is null or p.tier_expires_at > now());
$$;

create or replace function sc_private.sc_gating_enforced()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select enforce from public.sc_subscription_gating where id), false);
$$;

-- fonte do direito: 'featured' | 'paid' | 'campaign' | 'unpaid' (gating ligado, sem direito) | 'legacy'
create or replace function sc_private.sc_entitlement(p_user uuid)
returns table(tier text, source text, enabled boolean)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare v_paid text; v_camp boolean; v_feat boolean; v_enf boolean;
begin
  v_paid := sc_private.sc_paid_tier(p_user);
  v_camp := sc_private.sc_campaign_active_for(p_user);
  v_feat := sc_private.sc_has_active_featured(p_user);
  v_enf  := sc_private.sc_gating_enforced();
  if v_feat then
    return query select 'destaque'::text, 'featured'::text, true;
  elsif v_paid is not null and v_camp and
        (select t1.sort_order from public.sc_plan_tiers t1 where t1.tier = 'premium') >
        (select t2.sort_order from public.sc_plan_tiers t2 where t2.tier = v_paid) then
    return query select 'premium'::text, 'campaign'::text, true;
  elsif v_paid is not null then
    return query select v_paid, 'paid'::text, true;
  elsif v_camp then
    return query select 'premium'::text, 'campaign'::text, true;
  elsif v_enf then
    return query select 'basico'::text, 'unpaid'::text, not sc_private.sc_is_companion(p_user);
  else
    return query select 'gratuito'::text, 'legacy'::text, true;
  end if;
end;
$$;

create or replace function sc_private.sc_companion_enabled(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select e.enabled from sc_private.sc_entitlement(p_user) e), true);
$$;
revoke all on function sc_private.sc_is_companion(uuid), sc_private.sc_has_active_featured(uuid),
  sc_private.sc_campaign_active_for(uuid), sc_private.sc_paid_tier(uuid), sc_private.sc_gating_enforced(),
  sc_private.sc_entitlement(uuid), sc_private.sc_companion_enabled(uuid) from public, anon;
grant execute on function sc_private.sc_companion_enabled(uuid), sc_private.sc_entitlement(uuid),
  sc_private.sc_is_companion(uuid) to authenticated, service_role;

create or replace function sc_private.sc_require_companion_panel()
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is not null and not sc_private.sc_companion_enabled(auth.uid()) then
    raise exception 'subscription_required' using errcode = '42501';
  end if;
end;
$$;
revoke all on function sc_private.sc_require_companion_panel() from public, anon;
grant execute on function sc_private.sc_require_companion_panel() to authenticated;

-- RPC única de acesso (contrato de elegibilidade para o Codex)
create or replace function public.sc_my_access_status()
returns table(
  companion boolean, gating_enforced boolean, state text, effective_tier text, entitlement_source text,
  panel_allowed boolean, can_edit boolean, can_broadcast boolean, can_use_internal_chat boolean,
  public_profile_visible boolean, regularization_required boolean,
  plan_tier text, plan_expires_at timestamptz, campaign_ends_at timestamptz
) language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare v_u uuid := auth.uid(); v_e record; v_comp boolean; v_plan record; v_ce timestamptz;
begin
  if v_u is null then raise exception 'not authorized' using errcode = '42501'; end if;
  select * into v_e from sc_private.sc_entitlement(v_u);
  v_comp := sc_private.sc_is_companion(v_u);
  select p.tier, p.tier_expires_at into v_plan from public.sc_advertiser_plan p where p.user_id = v_u;
  select c.ends_at into v_ce from public.sc_launch_campaign c where c.enabled and sc_private.sc_campaign_active_for(v_u);
  return query select v_comp, sc_private.sc_gating_enforced(),
    case when not v_comp then 'not_companion' when v_e.enabled then
      (case v_e.source when 'campaign' then 'campaign' when 'featured' then 'featured' else 'active' end)
      else 'lapsed' end,
    v_e.tier, v_e.source, v_e.enabled, v_e.enabled, v_e.enabled, v_e.enabled, true,
    (v_comp and not v_e.enabled), v_plan.tier, v_plan.tier_expires_at, v_ce;
end;
$$;
revoke all on function public.sc_my_access_status() from public, anon;
grant execute on function public.sc_my_access_status() to authenticated;

create or replace function public.sc_live_host_enabled(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select sc_private.sc_companion_enabled(p_user);
$$;
revoke all on function public.sc_live_host_enabled(uuid) from public, anon, authenticated;
grant execute on function public.sc_live_host_enabled(uuid) to service_role;

-- status da campanha para o Codex (estado, prazo, dias restantes, escolha explícita)
create or replace function public.sc_my_campaign_status()
returns table(
  campaign_enabled boolean, state text, starts_at timestamptz, ends_at timestamptz, eligible boolean,
  promo_active boolean, days_remaining int, paid_tier text, effective_tier text,
  post_end_tier text, must_subscribe_to_keep_active boolean, notice_days int[]
) language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare v_u uuid := auth.uid(); c public.sc_launch_campaign%rowtype; v_elig boolean; v_act boolean; v_paid text; v_e record;
begin
  if v_u is null then raise exception 'not authorized' using errcode = '42501'; end if;
  select * into c from public.sc_launch_campaign where id;
  v_elig := exists (select 1 from public.advertiser_applications a where a.user_id = v_u and a.status = 'approved');
  v_act := sc_private.sc_campaign_active_for(v_u);
  v_paid := sc_private.sc_paid_tier(v_u);
  select * into v_e from sc_private.sc_entitlement(v_u);
  return query select c.enabled,
    case when not c.enabled then 'inactive' when now() < c.starts_at then 'upcoming'
         when now() >= c.ends_at then 'ended' else 'active' end,
    c.starts_at, c.ends_at, v_elig, v_act,
    case when v_act then greatest(ceil(extract(epoch from (c.ends_at - now())) / 86400.0)::int, 0) end,
    v_paid, v_e.tier, 'basico'::text,
    (c.enabled and now() >= c.ends_at and v_paid is null and sc_private.sc_is_companion(v_u)),
    array[30,15,7];
end;
$$;
revoke all on function public.sc_my_campaign_status() from public, anon;
grant execute on function public.sc_my_campaign_status() to authenticated;

-- ===================================================================================
-- 3) Administração (staff + AAL2, com histórico em sc_commercial_config_audit)
-- ===================================================================================
create or replace function public.sc_admin_set_subscription_gating(p_enforce boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare v_old jsonb;
begin
  perform sc_private.sc_require_staff_aal2();
  select to_jsonb(g) into v_old from public.sc_subscription_gating g;
  update public.sc_subscription_gating set enforce = coalesce(p_enforce, false), updated_at = now(), updated_by = auth.uid() where id;
  perform sc_private.sc_log_commercial_config_change('subscription_gating', v_old, (select to_jsonb(g) from public.sc_subscription_gating g));
end; $$;

create or replace function public.sc_admin_set_launch_campaign(p_enabled boolean, p_starts_at timestamptz, p_ends_at timestamptz)
returns void language plpgsql security definer set search_path = '' as $$
declare v_old jsonb;
begin
  perform sc_private.sc_require_staff_aal2();
  if p_enabled and (p_starts_at is null or p_ends_at is null or p_ends_at <= p_starts_at) then
    raise exception 'campaign needs explicit start and end (end after start)' using errcode = '22023';
  end if;
  select to_jsonb(c) into v_old from public.sc_launch_campaign c;
  update public.sc_launch_campaign set enabled = coalesce(p_enabled, false), starts_at = p_starts_at, ends_at = p_ends_at,
    updated_at = now(), updated_by = auth.uid() where id;
  perform sc_private.sc_log_commercial_config_change('launch_campaign', v_old, (select to_jsonb(c) from public.sc_launch_campaign c));
end; $$;

create or replace function public.sc_admin_set_featured_promo(
  p_enabled boolean, p_starts_at timestamptz, p_ends_at timestamptz,
  p_price_cents int default null, p_period_days int default null, p_capacity_per_uf int default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v_old jsonb;
begin
  perform sc_private.sc_require_staff_aal2();
  if p_enabled and (p_starts_at is null or p_ends_at is null or p_ends_at <= p_starts_at) then
    raise exception 'promo needs explicit start and end (end after start)' using errcode = '22023';
  end if;
  select to_jsonb(c) into v_old from public.sc_featured_promo c;
  update public.sc_featured_promo set enabled = coalesce(p_enabled, false), starts_at = p_starts_at, ends_at = p_ends_at,
    price_cents = coalesce(p_price_cents, price_cents), period_days = coalesce(p_period_days, period_days),
    capacity_per_uf = coalesce(p_capacity_per_uf, capacity_per_uf), updated_at = now(), updated_by = auth.uid() where id;
  perform sc_private.sc_log_commercial_config_change('featured_promo', v_old, (select to_jsonb(c) from public.sc_featured_promo c));
end; $$;

create or replace function public.sc_admin_set_featured_category(
  p_level smallint, p_slug text, p_label text, p_pos_from smallint, p_pos_to smallint, p_active boolean, p_promo boolean default false)
returns void language plpgsql security definer set search_path = '' as $$
declare v_old jsonb;
begin
  perform sc_private.sc_require_staff_aal2();
  select to_jsonb(c) into v_old from public.sc_featured_categories c where level = p_level;
  insert into public.sc_featured_categories(level, slug, label, pos_from, pos_to, promo, active, updated_by)
  values (p_level, p_slug, p_label, p_pos_from, p_pos_to, coalesce(p_promo, false), coalesce(p_active, true), auth.uid())
  on conflict (level) do update set slug = excluded.slug, label = excluded.label, pos_from = excluded.pos_from,
    pos_to = excluded.pos_to, promo = excluded.promo, active = excluded.active, updated_at = now(), updated_by = auth.uid();
  perform sc_private.sc_log_commercial_config_change('featured_category:' || p_level,
    v_old, (select to_jsonb(c) from public.sc_featured_categories c where level = p_level));
end; $$;

create or replace function public.sc_admin_commercial_launch_state()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform sc_private.sc_require_staff_aal2();
  return jsonb_build_object(
    'gating', (select to_jsonb(g) from public.sc_subscription_gating g),
    'campaign', (select to_jsonb(c) from public.sc_launch_campaign c),
    'promo', (select to_jsonb(p) from public.sc_featured_promo p),
    'categories', (select coalesce(jsonb_agg(to_jsonb(c) order by c.level), '[]') from public.sc_featured_categories c));
end; $$;

revoke all on function public.sc_admin_set_subscription_gating(boolean), public.sc_admin_set_launch_campaign(boolean,timestamptz,timestamptz),
  public.sc_admin_set_featured_promo(boolean,timestamptz,timestamptz,int,int,int),
  public.sc_admin_set_featured_category(smallint,text,text,smallint,smallint,boolean,boolean),
  public.sc_admin_commercial_launch_state() from public, anon;
grant execute on function public.sc_admin_set_subscription_gating(boolean), public.sc_admin_set_launch_campaign(boolean,timestamptz,timestamptz),
  public.sc_admin_set_featured_promo(boolean,timestamptz,timestamptz,int,int,int),
  public.sc_admin_set_featured_category(smallint,text,text,smallint,smallint,boolean,boolean),
  public.sc_admin_commercial_launch_state() to authenticated;

-- ===================================================================================
-- 4) Quotas (públicas + privadas), visibilidade da mídia, aplicação server-side sem apagar nada
-- ===================================================================================
alter table public.sc_plan_media_quota
  add column if not exists max_private_photos int not null default 0 check (max_private_photos >= 0),
  add column if not exists max_private_videos int not null default 0 check (max_private_videos >= 0);
alter table public.advertiser_media
  add column if not exists visibility text not null default 'public';
alter table public.advertiser_media drop constraint if exists advertiser_media_visibility_check;
alter table public.advertiser_media add constraint advertiser_media_visibility_check check (visibility in ('public','private'));

create or replace function public.sc_admin_set_private_media_quota(p_tier text, p_max_private_photos int, p_max_private_videos int)
returns void language plpgsql security definer set search_path = '' as $$
declare v_old jsonb;
begin
  perform sc_private.sc_require_staff_aal2();
  if p_max_private_photos < 0 or p_max_private_videos < 0 then raise exception 'invalid quota' using errcode = '22023'; end if;
  select to_jsonb(q) into v_old from public.sc_plan_media_quota q where tier = p_tier;
  if v_old is null then raise exception 'set the public quota for this tier first' using errcode = '55000'; end if;
  update public.sc_plan_media_quota set max_private_photos = p_max_private_photos, max_private_videos = p_max_private_videos,
    updated_at = now() where tier = p_tier;
  perform sc_private.sc_log_commercial_config_change('media_quota_private:' || p_tier, v_old,
    (select to_jsonb(q) from public.sc_plan_media_quota q where tier = p_tier));
end; $$;
revoke all on function public.sc_admin_set_private_media_quota(text,int,int) from public, anon;
grant execute on function public.sc_admin_set_private_media_quota(text,int,int) to authenticated;

-- limite efetivo (NULL = sem limite configurado: comportamento legado preservado)
create or replace function sc_private.sc_media_limit(p_user uuid, p_media_type text, p_visibility text)
returns int language sql stable security definer set search_path = '' as $$
  select case when p_visibility = 'private'
              then case when p_media_type = 'video' then q.max_private_videos else q.max_private_photos end
              else case when p_media_type = 'video' then q.max_videos else q.max_photos end end
  from sc_private.sc_entitlement(p_user) e
  join public.sc_plan_media_quota q on q.tier = e.tier;
$$;
revoke all on function sc_private.sc_media_limit(uuid,text,text) from public, anon, authenticated;

create or replace function sc_private.sc_enforce_media_quota()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_max int; v_count int;
begin
  if new.media_type = 'audio' then return new; end if;
  v_max := sc_private.sc_media_limit(new.user_id, new.media_type, new.visibility);
  if v_max is null then return new; end if;
  select count(*) into v_count from public.advertiser_media m
    where m.user_id = new.user_id and m.media_type = new.media_type and m.visibility = new.visibility
      and m.review_status in ('pending','approved') and (tg_op = 'INSERT' or m.id <> new.id);
  if v_count >= v_max then
    raise exception 'media quota exceeded for current plan' using errcode = '23514';
  end if;
  return new;
end; $$;
drop trigger if exists sc_enforce_media_quota on public.advertiser_media;
create trigger sc_enforce_media_quota before insert on public.advertiser_media
  for each row execute function sc_private.sc_enforce_media_quota();
-- trocar visibilidade para uma que não cabe também é recusado (sem apagar nada)
drop trigger if exists sc_enforce_media_quota_vis on public.advertiser_media;
create trigger sc_enforce_media_quota_vis before update of visibility on public.advertiser_media
  for each row when (old.visibility is distinct from new.visibility)
  execute function sc_private.sc_enforce_media_quota();

-- quota + uso por (tipo, visibilidade); over_limit = excedente preservado, não publicado
create or replace function public.sc_my_media_quota_v2()
returns table(media_type text, visibility text, used int, max_allowed int, over_limit int, tier text)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare v_u uuid := auth.uid(); v_tier text;
begin
  if v_u is null then raise exception 'not authorized' using errcode = '42501'; end if;
  perform sc_private.sc_require_companion_panel();
  select e.tier into v_tier from sc_private.sc_entitlement(v_u) e;
  return query
  select t.mt, t.vis,
    (select count(*)::int from public.advertiser_media m where m.user_id = v_u and m.media_type = t.mt and m.visibility = t.vis
       and m.review_status in ('pending','approved')),
    sc_private.sc_media_limit(v_u, t.mt, t.vis),
    greatest((select count(*)::int from public.advertiser_media m where m.user_id = v_u and m.media_type = t.mt and m.visibility = t.vis
       and m.review_status in ('pending','approved')) - coalesce(sc_private.sc_media_limit(v_u, t.mt, t.vis), 2147483647), 0),
    v_tier
  from (values ('image','public'),('video','public'),('image','private'),('video','private')) as t(mt, vis);
end; $$;
revoke all on function public.sc_my_media_quota_v2() from public, anon;
grant execute on function public.sc_my_media_quota_v2() to authenticated;

-- galeria pública: só visibilidade pública, e só os N primeiros dentro da quota efetiva
-- (excedente continua gravado, apenas não é servido). Assinatura/retorno inalterados.
create or replace function public.sc_public_gallery_items(p_listing_id uuid)
returns table(id uuid, media_type text, mime_type text, is_cover boolean, display_order int)
language sql stable security definer set search_path = '' as $$
  select r.id, r.media_type, r.mime_type, r.is_cover, r.display_order from (
    select m.id, m.media_type, m.mime_type, m.is_cover, m.display_order, m.created_at, l.advertiser_id,
      row_number() over (partition by m.media_type order by m.is_cover desc, m.display_order, m.created_at) rn
    from public.sc_public_listings l join public.advertiser_media m on m.user_id = l.advertiser_id
    where l.id = p_listing_id and l.published and m.review_status = 'approved'
      and m.media_type in ('image','video') and m.visibility = 'public') r
  where r.rn <= coalesce(sc_private.sc_media_limit(r.advertiser_id, r.media_type, 'public'), 2147483647)
  order by r.is_cover desc, r.display_order, r.created_at
$$;
revoke all on function public.sc_public_gallery_items(uuid) from public, anon, authenticated;
grant execute on function public.sc_public_gallery_items(uuid) to service_role;

create or replace function public.sc_public_gallery_item_source(p_listing_id uuid, p_media_id uuid)
returns table(storage_path text, mime_type text, media_type text)
language sql stable security definer set search_path = '' as $$
  select s.storage_path, s.mime_type, s.media_type from public.sc_public_gallery_items(p_listing_id) g
  join public.advertiser_media s on s.id = g.id
  where s.id = p_media_id limit 1
$$;
revoke all on function public.sc_public_gallery_item_source(uuid,uuid) from public, anon, authenticated;
grant execute on function public.sc_public_gallery_item_source(uuid,uuid) to service_role;

-- ===================================================================================
-- 5) Destaque por UF (100 posições simultâneas por UF, DF incluído; nível ≠ posição)
-- ===================================================================================
drop index if exists public.sc_public_listings_home_featured_position_key;
alter table public.sc_public_listings drop constraint if exists sc_public_listings_home_featured_position_check;
alter table public.sc_public_listings add constraint sc_public_listings_home_featured_position_check
  check (home_featured_position between 1 and 100);
drop index if exists public.sc_public_listings_uf_featured_position_key;
-- UF ausente (legado) cai num balde '--' para a unicidade continuar valendo
create unique index if not exists sc_public_listings_uf_slot_key
  on public.sc_public_listings ((coalesce(state_code, '--')), home_featured_position) where home_featured_position is not null;

alter table public.sc_featured_contracts
  add column if not exists state_code text,
  add column if not exists list_cents int,
  add column if not exists price_cents int,
  add column if not exists promo boolean not null default false,
  add column if not exists intent_id uuid;
create index if not exists sc_featured_contracts_uf_idx on public.sc_featured_contracts (state_code, valid_until);

create or replace function sc_private.sc_featured_fill_state()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.state_code is null then
    select l.state_code into new.state_code from public.sc_public_listings l where l.id = new.listing_id;
  end if;
  return new;
end; $$;
drop trigger if exists sc_featured_fill_state on public.sc_featured_contracts;
create trigger sc_featured_fill_state before insert on public.sc_featured_contracts
  for each row execute function sc_private.sc_featured_fill_state();

alter table public.sc_payment_intents drop constraint if exists sc_payment_intents_purpose_check;
alter table public.sc_payment_intents add constraint sc_payment_intents_purpose_check
  check (purpose in ('wallet_topup','subscription','featured'));

create or replace function sc_private.sc_free_expired_slots(p_state text)
returns void language sql security definer set search_path = '' as $$
  update public.sc_public_listings set home_featured_position = null, home_featured_until = null
  where coalesce(state_code, '--') = p_state and home_featured_position is not null and home_featured_until <= now();
$$;

-- Atribuição legada (service_role / sc_admin_set_home_featured), agora por UF e sem sobrescrever
-- posição ativa de outro perfil. Assinatura e retorno inalterados.
create or replace function public.sc_assign_home_featured(p_listing uuid, p_position smallint, p_days integer)
returns timestamptz language plpgsql set search_path = '' as $$
declare expires timestamptz; v_configured boolean; v_state text;
begin
  select exists (select 1 from public.sc_featured_periods where active) into v_configured;
  if p_listing is null or p_position is null or p_position not between 1 and 100 or p_days is null
     or (v_configured and not exists (select 1 from public.sc_featured_periods where active and days = p_days))
     or (not v_configured and p_days not in (7, 14, 21, 30)) then
    raise exception 'Posição ou período inválido' using errcode = '22023';
  end if;
  select coalesce(l.state_code, '--') into v_state from public.sc_public_listings l where l.id = p_listing and l.published;
  if not found then raise exception 'Perfil publicado não encontrado' using errcode = 'P0002'; end if;
  perform pg_advisory_xact_lock(hashtext('featured_uf:' || v_state));
  perform sc_private.sc_free_expired_slots(v_state);
  if exists (select 1 from public.sc_public_listings o where coalesce(o.state_code, '--') = v_state
             and o.home_featured_position = p_position and o.id <> p_listing) then
    raise exception 'featured position already taken in this UF' using errcode = '23505';
  end if;
  expires := statement_timestamp() + p_days * interval '24 hours';
  update public.sc_public_listings set home_featured_position = p_position, home_featured_until = expires where id = p_listing;
  return expires;
end; $$;

create or replace function sc_private.sc_place_contract(p_contract uuid, p_position smallint default null)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare c public.sc_featured_contracts%rowtype; v_state text; cat public.sc_featured_categories%rowtype; v_pos smallint; v_until timestamptz;
begin
  select * into c from public.sc_featured_contracts where id = p_contract for update;
  if not found or c.valid_until <= now() then
    raise exception 'active featured contract not found' using errcode = 'P0002';
  end if;
  select coalesce(l.state_code, '--') into v_state from public.sc_public_listings l where l.id = c.listing_id and l.published;
  if not found then raise exception 'published listing required' using errcode = 'P0002'; end if;
  perform pg_advisory_xact_lock(hashtext('featured_uf:' || v_state));
  perform sc_private.sc_free_expired_slots(v_state);
  if p_position is not null then
    if p_position not between 1 and 100 then raise exception 'invalid position' using errcode = '22023'; end if;
    v_pos := p_position;
    if exists (select 1 from public.sc_public_listings o where coalesce(o.state_code, '--') = v_state
               and o.home_featured_position = v_pos and o.id <> c.listing_id) then
      raise exception 'featured position already taken in this UF' using errcode = '23505';
    end if;
  else
    -- mapeamento explícito nível→posição (Ordem 22) tem precedência quando configurado pela staff
    select m.home_position into v_pos from public.sc_featured_level_positions m where m.featured_level = c.featured_level and m.active;
    if v_pos is not null then
      if exists (select 1 from public.sc_public_listings o where coalesce(o.state_code, '--') = v_state
                 and o.home_featured_position = v_pos and o.id <> c.listing_id) then
        raise exception 'featured position already taken in this UF' using errcode = '23505';
      end if;
    else
    select * into cat from public.sc_featured_categories where level = c.featured_level and active;
    if not found then raise exception 'no showcase position configured for this level' using errcode = '55000'; end if;
    select s.p::smallint into v_pos from generate_series(cat.pos_from::int, cat.pos_to::int) as s(p)
      where not exists (select 1 from public.sc_public_listings o where coalesce(o.state_code, '--') = v_state
                        and o.home_featured_position = s.p and o.id <> c.listing_id)
      order by case when cat.promo then -s.p else s.p end limit 1;
    if v_pos is null then raise exception 'no featured slot available in this UF/category' using errcode = '53400'; end if;
    end if;
  end if;
  v_until := least(now() + c.period_days * interval '24 hours', c.valid_until);
  update public.sc_public_listings set home_featured_position = v_pos, home_featured_until = v_until where id = c.listing_id;
  update public.sc_featured_contracts set placed_position = v_pos, placed_at = now() where id = c.id;
  return v_until;
end; $$;
revoke all on function sc_private.sc_place_contract(uuid,smallint), sc_private.sc_free_expired_slots(text) from public, anon, authenticated;

create or replace function public.sc_admin_place_featured_contract(p_contract uuid, p_position smallint default null)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare v_until timestamptz; v_old jsonb;
begin
  perform sc_private.sc_require_staff_aal2();
  select to_jsonb(c) into v_old from public.sc_featured_contracts c where id = p_contract;
  v_until := sc_private.sc_place_contract(p_contract, p_position);
  perform sc_private.sc_log_commercial_config_change('featured_contract:' || p_contract, v_old,
    (select to_jsonb(c) from public.sc_featured_contracts c where id = p_contract));
  return v_until;
end; $$;

create or replace function public.sc_admin_featured_slots(p_state text)
returns table(slot smallint, listing_id uuid, until timestamptz, contract_id uuid, featured_level smallint, promo boolean)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  perform sc_private.sc_require_staff_aal2();
  return query
  select l.home_featured_position, l.id, l.home_featured_until, k.id, k.featured_level, coalesce(k.promo, false)
  from public.sc_public_listings l
  left join lateral (select c.* from public.sc_featured_contracts c where c.listing_id = l.id and c.valid_until > now()
                     order by c.created_at desc limit 1) k on true
  where l.state_code = upper(p_state) and l.home_featured_position is not null and l.home_featured_until > now()
  order by l.home_featured_position;
end; $$;

create or replace function public.sc_public_home_featured(p_state_code text default null)
returns table(listing_id uuid, state_code text, home_featured_position smallint, category_level smallint, promo boolean)
language sql stable security definer set search_path = '' as $$
  select l.id, l.state_code, l.home_featured_position, k.featured_level, coalesce(k.promo, false)
  from public.sc_public_listings l
  left join lateral (select c.featured_level, c.promo from public.sc_featured_contracts c
                     where c.listing_id = l.id and c.valid_until > now() order by c.created_at desc limit 1) k on true
  where l.published and l.home_featured_position is not null and l.home_featured_until > now()
    and (p_state_code is null or l.state_code = upper(p_state_code))
  order by l.state_code, l.home_featured_position;
$$;

-- cotação/compra server-side (UF e cidade vêm do perfil validado, nunca do cliente)
create or replace function sc_private.sc_featured_quote(p_user uuid, p_level smallint, p_period_days int, p_promo boolean)
returns table(level smallint, period_days int, promo boolean, state_code text, list_cents int, final_cents int,
              currency text, slots_free int, available boolean, reason text)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare l record; cat public.sc_featured_categories%rowtype; pr public.sc_featured_promo%rowtype;
  v_price int; v_cur text := 'BRL'; v_free int; v_reason text; v_lvl smallint := p_level; v_used int;
begin
  select x.id, x.state_code, x.city into l from public.sc_public_listings x where x.advertiser_id = p_user and x.published;
  if l.id is null or l.state_code is null then
    return query select p_level, p_period_days, p_promo, l.state_code, null::int, null::int, v_cur, 0, false,
      case when l.id is null then 'published_listing_required' else 'state_required' end; return;
  end if;
  if coalesce(p_promo, false) then
    select * into pr from public.sc_featured_promo where id;
    select * into cat from public.sc_featured_categories where promo and active order by level limit 1;
    if not pr.enabled or now() < pr.starts_at or now() >= pr.ends_at or cat.level is null then v_reason := 'promo_unavailable';
    elsif p_period_days is distinct from pr.period_days then v_reason := 'invalid_period'; end if;
    v_lvl := cat.level; v_price := pr.price_cents;
    if v_reason is null then
      select count(*) into v_used from public.sc_featured_contracts c
        where c.promo and c.state_code = l.state_code and c.valid_until > now();
      if v_used >= pr.capacity_per_uf then v_reason := 'promo_capacity_full'; end if;
    end if;
  else
    select * into cat from public.sc_featured_categories where level = p_level and active and not promo;
    if cat.level is null then v_reason := 'category_unavailable';
    elsif not exists (select 1 from public.sc_featured_periods fp where fp.active and fp.days = p_period_days) then v_reason := 'invalid_period';
    else
      select r.price_cents, r.currency into v_price, v_cur from public.sc_resolve_price('destaque', p_period_days, p_level, l.state_code, l.city) r;
      if v_price is null then v_reason := 'price_not_configured'; end if;
    end if;
  end if;
  if v_reason is null and sc_private.sc_has_active_featured(p_user) then v_reason := 'already_has_active_contract'; end if;
  if cat.level is not null then
    select (cat.pos_to - cat.pos_from + 1) - count(*)::int into v_free from public.sc_public_listings o
      where o.state_code = l.state_code and o.home_featured_position between cat.pos_from and cat.pos_to
        and o.home_featured_until > now() and o.id <> l.id;
  else v_free := 0; end if;
  if v_reason is null and v_free <= 0 then v_reason := 'no_slot_available'; end if;
  return query select v_lvl, p_period_days, coalesce(p_promo, false), l.state_code, v_price, v_price, v_cur,
    greatest(coalesce(v_free, 0), 0), v_reason is null, v_reason;
end; $$;
revoke all on function sc_private.sc_featured_quote(uuid,smallint,int,boolean) from public, anon, authenticated;

create or replace function public.sc_my_featured_quote(p_level smallint, p_period_days int, p_promo boolean default false)
returns table(level smallint, period_days int, promo boolean, state_code text, list_cents int, final_cents int,
              currency text, slots_free int, available boolean, reason text)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if auth.uid() is null then raise exception 'not authorized' using errcode = '42501'; end if;
  return query select * from sc_private.sc_featured_quote(auth.uid(), p_level, p_period_days, coalesce(p_promo, false));
end; $$;

create or replace function public.sc_my_featured_checkout_simulate(
  p_level smallint, p_period_days int, p_idempotency_key text, p_promo boolean default false)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_u uuid := auth.uid(); q record; v_req jsonb; v_ex public.sc_payment_intents%rowtype; v_id uuid; v_ref text;
  v_ok boolean; v_cid uuid; v_listing uuid; v_slug text;
begin
  if v_u is null then raise exception 'not authorized' using errcode = '42501'; end if;
  if p_idempotency_key is null or length(trim(p_idempotency_key)) = 0 then
    raise exception 'idempotency key required' using errcode = '22023'; end if;
  perform sc_private.sc_require_provider_mode('simulator');
  select enabled into v_ok from public.sc_payment_provider_features where provider_id = 'simulator' and feature = 'charge';
  if coalesce(v_ok, false) is not true then raise exception 'simulated checkout is disabled' using errcode = '55000'; end if;
  perform pg_advisory_xact_lock(hashtext('featured_buy:' || v_u::text));
  v_req := jsonb_build_object('level', p_level, 'period_days', p_period_days, 'promo', coalesce(p_promo, false));
  select * into v_ex from public.sc_payment_intents where user_id = v_u and purpose = 'featured' and idempotency_key = p_idempotency_key;
  if found then
    if v_ex.metadata->'request' is distinct from v_req then
      raise exception 'idempotency key reused with different parameters' using errcode = '22023'; end if;
    return v_ex.id;
  end if;
  select * into q from sc_private.sc_featured_quote(v_u, p_level, p_period_days, coalesce(p_promo, false));
  if not q.available then raise exception 'featured not available: %', q.reason using errcode = '55000'; end if;
  v_ref := gen_random_uuid()::text;
  insert into public.sc_payment_intents (user_id, purpose, amount_cents, provider, provider_reference, metadata, idempotency_key)
  values (v_u, 'featured', q.final_cents, 'simulator', v_ref,
    jsonb_build_object('request', v_req, 'level', q.level, 'period_days', q.period_days, 'promo', q.promo,
                       'state_code', q.state_code, 'list_cents', q.list_cents, 'currency', q.currency), p_idempotency_key)
  returning id into v_id;
  perform public.sc_process_payment_webhook_event('simulator', gen_random_uuid()::text, v_ref, 'succeeded',
    jsonb_build_object('simulated', true, 'self_checkout', true), null);
  select l.id into v_listing from public.sc_public_listings l where l.advertiser_id = v_u;
  select slug into v_slug from public.sc_featured_periods where days = p_period_days and active order by days limit 1;
  insert into public.sc_featured_contracts (listing_id, advertiser_id, featured_level, period_slug, period_days, valid_until,
    note, created_by, state_code, list_cents, price_cents, promo, intent_id)
  values (v_listing, v_u, q.level, case when q.promo then 'promo' else coalesce(v_slug, 'custom') end, q.period_days,
    now() + q.period_days * interval '24 hours', 'self checkout (simulated)', v_u, q.state_code, q.list_cents, q.final_cents, q.promo, v_id)
  returning id into v_cid;
  perform sc_private.sc_place_contract(v_cid, null);
  return v_id;
end; $$;
revoke all on function public.sc_my_featured_quote(smallint,int,boolean), public.sc_my_featured_checkout_simulate(smallint,int,text,boolean),
  public.sc_admin_place_featured_contract(uuid,smallint), public.sc_admin_featured_slots(text) from public, anon;
grant execute on function public.sc_my_featured_quote(smallint,int,boolean), public.sc_my_featured_checkout_simulate(smallint,int,text,boolean),
  public.sc_admin_place_featured_contract(uuid,smallint), public.sc_admin_featured_slots(text) to authenticated;
grant execute on function public.sc_public_home_featured(text) to anon, authenticated;

-- ===================================================================================
-- 6) Carteira: saldo pago × bônus (bônus consumível, nunca sacável/transferível/reembolsável)
-- ===================================================================================
alter table public.sc_wallet add column if not exists bonus_balance_cents bigint not null default 0;
alter table public.sc_wallet drop constraint if exists sc_wallet_bonus_check;
alter table public.sc_wallet add constraint sc_wallet_bonus_check check (bonus_balance_cents >= 0 and bonus_balance_cents <= balance_cents);
alter table public.sc_wallet_ledger add column if not exists bonus_delta_cents bigint not null default 0;
alter table public.sc_wallet_ledger drop constraint if exists sc_wallet_ledger_kind_check;
alter table public.sc_wallet_ledger add constraint sc_wallet_ledger_kind_check check (kind in (
  'topup','private_call_charge','private_call_payout','gift_sent','gift_received','refund','payout','admin_adjustment',
  'contribution_sent','contribution_received'));
alter table public.sc_notifications drop constraint if exists sc_notifications_kind_check;
alter table public.sc_notifications add constraint sc_notifications_kind_check check (kind in (
  'message','application_decision','media_decision','moderation_case_resolution','appeal_decision','identity_decision',
  'support_reply','live_request_new','live_request_decision','listing_status_change',
  'contribution_received','campaign_ending','subscription_expiring','subscription_expired'));

drop function if exists sc_private.sc_wallet_apply_entry(uuid,bigint,text,text,text,text,uuid);
create or replace function sc_private.sc_wallet_apply_entry(
  p_user_id uuid, p_amount_cents bigint, p_kind text, p_reference_type text, p_reference_id text,
  p_note text default null, p_actor uuid default null, p_bonus_delta bigint default null
) returns bigint language plpgsql security definer set search_path = '' as $$
declare v_balance bigint; v_bonus bigint; v_bd bigint; v_inserted boolean := true; v_intent public.sc_payment_intents%rowtype;
begin
  perform sc_private.sc_require_financial_system_active();
  if p_amount_cents = 0 then raise exception 'amount must be nonzero' using errcode = '22023'; end if;
  insert into public.sc_wallet(user_id) values (p_user_id) on conflict (user_id) do nothing;
  select balance_cents, bonus_balance_cents into v_balance, v_bonus from public.sc_wallet where user_id = p_user_id for update;
  if p_bonus_delta is not null then
    v_bd := p_bonus_delta;
  elsif p_kind = 'topup' and p_reference_type = 'payment_intent' then
    -- bônus de pacote: crédito acima do valor pago (metadata.credit_cents congelado na compra)
    begin
      select * into v_intent from public.sc_payment_intents where id = p_reference_id::uuid;
    exception when others then v_intent := null; end;
    v_bd := case when v_intent.id is not null and v_intent.metadata ? 'credit_cents'
                 then greatest((v_intent.metadata->>'credit_cents')::bigint - v_intent.amount_cents, 0) else 0 end;
    v_bd := least(v_bd, p_amount_cents);
  elsif p_amount_cents < 0 and p_kind in ('private_call_charge','gift_sent','contribution_sent') then
    v_bd := -least(v_bonus, -p_amount_cents);   -- consumo usa o bônus primeiro
  else
    v_bd := 0;
  end if;
  v_balance := v_balance + p_amount_cents;
  if v_balance < 0 then raise exception 'insufficient balance' using errcode = '23514'; end if;
  if v_bonus + v_bd < 0 or v_bonus + v_bd > v_balance then raise exception 'bonus accounting violation' using errcode = '23514'; end if;
  begin
    insert into public.sc_wallet_ledger(user_id, amount_cents, balance_after_cents, kind, reference_type, reference_id, note, created_by, bonus_delta_cents)
    values (p_user_id, p_amount_cents, v_balance, p_kind, p_reference_type, p_reference_id, p_note, p_actor, v_bd);
  exception when unique_violation then v_inserted := false; end;
  if not v_inserted then
    select balance_cents into v_balance from public.sc_wallet where user_id = p_user_id; return v_balance;
  end if;
  update public.sc_wallet set balance_cents = v_balance, bonus_balance_cents = v_bonus + v_bd, updated_at = now() where user_id = p_user_id;
  return v_balance;
end; $$;
revoke all on function sc_private.sc_wallet_apply_entry(uuid,bigint,text,text,text,text,uuid,bigint) from public, anon, authenticated;

-- estorno/chargeback: anula o bônus não consumido (proporcional ao estorno) e recupera a parcela
-- paga até o saldo pago existente; o consumido nunca gera saldo negativo.
create or replace function sc_private.sc_wallet_claw_back(
  p_user_id uuid, p_requested_cents int, p_kind text, p_reference_type text, p_reference_id text
) returns bigint language plpgsql security definer set search_path = '' as $$
declare v_bal bigint; v_bonus bigint; v_in public.sc_payment_intents%rowtype; v_credit bigint; v_btotal bigint := 0;
  v_breq bigint; v_preq bigint; v_cb bigint; v_cp bigint;
begin
  insert into public.sc_wallet(user_id) values (p_user_id) on conflict (user_id) do nothing;
  select balance_cents, bonus_balance_cents into v_bal, v_bonus from public.sc_wallet where user_id = p_user_id for update;
  begin
    select * into v_in from public.sc_payment_intents where id = split_part(p_reference_id, ':', 1)::uuid;
    if v_in.id is not null and v_in.metadata ? 'credit_cents' then
      v_credit := (v_in.metadata->>'credit_cents')::bigint;
      v_btotal := greatest(v_credit - v_in.amount_cents, 0);
      if v_credit > 0 then v_breq := (p_requested_cents::bigint * v_btotal) / v_credit; end if;
    end if;
  exception when others then v_breq := null; end;
  v_breq := coalesce(v_breq, 0);
  v_preq := p_requested_cents - v_breq;
  v_cb := least(v_bonus, v_breq);
  v_cp := least(v_bal - v_bonus, v_preq);
  if v_cb + v_cp > 0 then
    perform sc_private.sc_wallet_apply_entry(p_user_id, -(v_cb + v_cp), p_kind, p_reference_type, p_reference_id, null, null, -v_cb);
  end if;
  return v_cb + v_cp;
end; $$;
revoke all on function sc_private.sc_wallet_claw_back(uuid,int,text,text,text) from public, anon, authenticated;

create or replace function public.sc_wallet_breakdown()
returns table(total_cents bigint, paid_cents bigint, bonus_cents bigint, withdrawable_cents bigint)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare v_u uuid := auth.uid();
begin
  if v_u is null then raise exception 'not authorized' using errcode = '42501'; end if;
  return query select coalesce(w.balance_cents, 0), coalesce(w.balance_cents - w.bonus_balance_cents, 0),
    coalesce(w.bonus_balance_cents, 0), sc_private.sc_payout_eligible_cents(v_u)
  from (select 1) x left join public.sc_wallet w on w.user_id = v_u;
end; $$;
revoke all on function public.sc_wallet_breakdown() from public, anon;
grant execute on function public.sc_wallet_breakdown() to authenticated;

create or replace function public.sc_admin_bonus_liability()
returns table(bonus_outstanding_cents bigint, bonus_issued_cents bigint, bonus_consumed_cents bigint, bonus_annulled_cents bigint)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  perform sc_private.sc_require_staff_aal2();
  return query select (select coalesce(sum(bonus_balance_cents), 0)::bigint from public.sc_wallet),
    (select coalesce(sum(bonus_delta_cents), 0)::bigint from public.sc_wallet_ledger where bonus_delta_cents > 0),
    (select coalesce(-sum(bonus_delta_cents), 0)::bigint from public.sc_wallet_ledger where bonus_delta_cents < 0 and kind in ('private_call_charge','gift_sent','contribution_sent')),
    (select coalesce(-sum(bonus_delta_cents), 0)::bigint from public.sc_wallet_ledger where bonus_delta_cents < 0 and kind = 'refund');
end; $$;
revoke all on function public.sc_admin_bonus_liability() from public, anon;
grant execute on function public.sc_admin_bonus_liability() to authenticated;

-- ===================================================================================
-- 7) Comissão, contribuições em dinheiro, tarifas ao vivo
-- ===================================================================================
alter table public.sc_commission_rules drop constraint if exists sc_commission_rules_scope_check;
alter table public.sc_commission_rules add constraint sc_commission_rules_scope_check
  check (scope in ('gift','subscription','live_minute','contribution'));

create or replace function sc_private.sc_commission_split(p_amount int, p_scope text)
returns table(platform_cents int, companion_cents int)
language sql stable security definer set search_path = '' as $$
  with r as (select coalesce((select commission_bps from public.sc_commission_rules
                              where scope = p_scope and active order by created_at desc limit 1), 0) bps)
  select (p_amount * r.bps / 10000)::int, p_amount - (p_amount * r.bps / 10000)::int from r;
$$;
revoke all on function sc_private.sc_commission_split(int,text) from public, anon, authenticated;

create or replace function public.sc_admin_preview_commission(p_scope text, p_amount_cents int)
returns table(platform_cents int, companion_cents int)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  perform sc_private.sc_require_staff_aal2();
  return query select * from sc_private.sc_commission_split(p_amount_cents, p_scope);
end; $$;
revoke all on function public.sc_admin_preview_commission(text,int) from public, anon;
grant execute on function public.sc_admin_preview_commission(text,int) to authenticated;

create table if not exists public.sc_contribution_options (
  amount_cents int primary key check (amount_cents > 0), active boolean not null default true,
  updated_at timestamptz not null default now());
create table if not exists public.sc_cash_contributions (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.sc_live_rooms(id),
  sender_id uuid not null references auth.users(id),
  recipient_id uuid not null references auth.users(id),
  amount_cents int not null check (amount_cents > 0),
  platform_fee_cents int not null check (platform_fee_cents >= 0),
  net_cents int not null check (net_cents >= 0),
  idempotency_key text not null,
  created_at timestamptz not null default now(),
  unique (sender_id, idempotency_key));
create index if not exists sc_cash_contributions_room_idx on public.sc_cash_contributions (room_id);
alter table public.sc_contribution_options enable row level security;
alter table public.sc_cash_contributions enable row level security;
revoke all on public.sc_contribution_options, public.sc_cash_contributions from anon, authenticated;

create or replace function public.sc_admin_set_contribution_option(p_amount_cents int, p_active boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform sc_private.sc_require_staff_aal2();
  insert into public.sc_contribution_options(amount_cents, active) values (p_amount_cents, coalesce(p_active, true))
  on conflict (amount_cents) do update set active = excluded.active, updated_at = now();
  perform sc_private.sc_log_commercial_config_change('contribution_option:' || p_amount_cents, null,
    jsonb_build_object('amount_cents', p_amount_cents, 'active', p_active));
end; $$;
create or replace function public.sc_public_contribution_options()
returns table(amount_cents int) language sql stable security definer set search_path = '' as $$
  select o.amount_cents from public.sc_contribution_options o where o.active order by o.amount_cents;
$$;
revoke all on function public.sc_admin_set_contribution_option(int,boolean) from public, anon;
grant execute on function public.sc_admin_set_contribution_option(int,boolean) to authenticated;
grant execute on function public.sc_public_contribution_options() to anon, authenticated;

create or replace function public.sc_send_contribution(p_room_id uuid, p_amount_cents int, p_idempotency_key text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_u uuid := auth.uid(); v_room public.sc_live_rooms%rowtype; v_id uuid; v_ex public.sc_cash_contributions%rowtype; s record;
begin
  if v_u is null then raise exception 'not authorized' using errcode = '42501'; end if;
  if p_idempotency_key is null or length(trim(p_idempotency_key)) = 0 then
    raise exception 'idempotency key required' using errcode = '22023'; end if;
  select * into v_ex from public.sc_cash_contributions where sender_id = v_u and idempotency_key = p_idempotency_key;
  if found then
    if v_ex.room_id <> p_room_id or v_ex.amount_cents <> p_amount_cents then
      raise exception 'idempotency key reused with different parameters' using errcode = '22023'; end if;
    return v_ex.id;
  end if;
  if not exists (select 1 from public.sc_contribution_options where amount_cents = p_amount_cents and active) then
    raise exception 'invalid contribution amount' using errcode = '22023'; end if;
  if not public.sc_is_verified_subscriber() then raise exception 'verified subscriber required' using errcode = '42501'; end if;
  select * into v_room from public.sc_live_rooms where id = p_room_id;
  if not found or v_room.status <> 'live' then raise exception 'room is not live' using errcode = '55000'; end if;
  if v_room.advertiser_id = v_u then raise exception 'cannot contribute to yourself' using errcode = '22023'; end if;
  if not sc_private.sc_companion_enabled(v_room.advertiser_id) then raise exception 'host not enabled' using errcode = '55000'; end if;
  perform sc_private.sc_wallet_lock_pair(v_u, v_room.advertiser_id);
  select * into s from sc_private.sc_commission_split(p_amount_cents, 'contribution');
  insert into public.sc_cash_contributions(room_id, sender_id, recipient_id, amount_cents, platform_fee_cents, net_cents, idempotency_key)
  values (p_room_id, v_u, v_room.advertiser_id, p_amount_cents, s.platform_cents, s.companion_cents, p_idempotency_key)
  returning id into v_id;
  perform sc_private.sc_wallet_apply_entry(v_u, -p_amount_cents, 'contribution_sent', 'contribution', v_id::text);
  perform sc_private.sc_wallet_apply_entry(v_room.advertiser_id, s.companion_cents, 'contribution_received', 'contribution', v_id::text);
  insert into public.sc_notifications(user_id, kind, payload)
  values (v_room.advertiser_id, 'contribution_received', jsonb_build_object('room_id', p_room_id, 'contribution_id', v_id, 'net_cents', s.companion_cents));
  return v_id;
end; $$;

create or replace function public.sc_my_contribution_receipts(p_limit int default 50)
returns table(id uuid, room_id uuid, amount_cents int, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if auth.uid() is null then raise exception 'not authorized' using errcode = '42501'; end if;
  return query select c.id, c.room_id, c.amount_cents, c.created_at from public.sc_cash_contributions c
    where c.sender_id = auth.uid() order by c.created_at desc limit least(greatest(coalesce(p_limit, 50), 1), 200);
end; $$;

create or replace function public.sc_room_contribution_summary(p_room_id uuid)
returns table(contributions bigint, gross_cents bigint, net_cents bigint)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if auth.uid() is null then raise exception 'not authorized' using errcode = '42501'; end if;
  if not (exists (select 1 from public.sc_live_rooms r where r.id = p_room_id and r.advertiser_id = auth.uid())
          or (coalesce(auth.jwt()->>'aal','') = 'aal2' and public.sc_is_staff())) then
    raise exception 'not authorized' using errcode = '42501'; end if;
  return query select count(*), coalesce(sum(c.amount_cents), 0)::bigint, coalesce(sum(c.net_cents), 0)::bigint
    from public.sc_cash_contributions c where c.room_id = p_room_id;
end; $$;
revoke all on function public.sc_send_contribution(uuid,int,text), public.sc_my_contribution_receipts(int),
  public.sc_room_contribution_summary(uuid) from public, anon;
grant execute on function public.sc_send_contribution(uuid,int,text), public.sc_my_contribution_receipts(int),
  public.sc_room_contribution_summary(uuid) to authenticated;

create table if not exists public.sc_live_modality_rates (
  modality text primary key check (modality in ('public_room','collective_paid','private_individual')),
  rate_cents_per_minute int not null default 0 check (rate_cents_per_minute >= 0),
  active boolean not null default false,
  updated_at timestamptz not null default now(), updated_by uuid references auth.users(id));
alter table public.sc_live_modality_rates enable row level security;
revoke all on public.sc_live_modality_rates from anon, authenticated;
create or replace function public.sc_admin_set_live_modality_rate(p_modality text, p_rate_cents int, p_active boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare v_old jsonb;
begin
  perform sc_private.sc_require_staff_aal2();
  select to_jsonb(m) into v_old from public.sc_live_modality_rates m where modality = p_modality;
  insert into public.sc_live_modality_rates(modality, rate_cents_per_minute, active, updated_by)
  values (p_modality, p_rate_cents, coalesce(p_active, false), auth.uid())
  on conflict (modality) do update set rate_cents_per_minute = excluded.rate_cents_per_minute,
    active = excluded.active, updated_at = now(), updated_by = auth.uid();
  perform sc_private.sc_log_commercial_config_change('live_modality:' || p_modality, v_old,
    (select to_jsonb(m) from public.sc_live_modality_rates m where modality = p_modality));
end; $$;
create or replace function public.sc_public_live_modality_rates()
returns table(modality text, rate_cents_per_minute int, active boolean)
language sql stable security definer set search_path = '' as $$
  select m.modality, m.rate_cents_per_minute, m.active from public.sc_live_modality_rates m order by m.modality;
$$;
revoke all on function public.sc_admin_set_live_modality_rate(text,int,boolean) from public, anon;
grant execute on function public.sc_admin_set_live_modality_rate(text,int,boolean) to authenticated;
grant execute on function public.sc_public_live_modality_rates() to anon, authenticated;

-- cobrança por minuto: nunca cobra de anfitriã sem direito (após o fim, nenhuma cobrança)
create or replace function public.sc_charge_private_broadcast_minute(p_room_id text, p_minute_index integer, p_payer_id uuid, p_host_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_rate int; v_ref text; s record;
begin
  if p_payer_id = p_host_id then raise exception 'payer and host must differ' using errcode = '22023'; end if;
  if not sc_private.sc_companion_enabled(p_host_id) then
    raise exception 'host not enabled' using errcode = '55000'; end if;
  perform sc_private.sc_wallet_lock_pair(p_payer_id, p_host_id);
  select rate_cents_per_minute into v_rate from public.sc_live_billing_config where id and active;
  if v_rate is null or v_rate <= 0 then
    raise exception 'private broadcast billing not configured' using errcode = '55000'; end if;
  select * into s from sc_private.sc_commission_split(v_rate, 'live_minute');
  v_ref := p_room_id || ':' || p_minute_index::text;
  perform sc_private.sc_wallet_apply_entry(p_payer_id, -v_rate, 'private_call_charge', 'live_minute', v_ref);
  perform sc_private.sc_wallet_apply_entry(p_host_id, s.companion_cents, 'private_call_payout', 'live_minute', v_ref);
end; $$;

-- ===================================================================================
-- 8) Saque: destino Pix verificado, reserva de segurança, prazo, taxa de provedor parametrizável
-- ===================================================================================
alter table public.sc_withdrawal_rules
  add column if not exists provider_fee_cents int not null default 0 check (provider_fee_cents >= 0),
  add column if not exists sla_business_days int not null default 2 check (sla_business_days >= 0);
alter table public.sc_payouts add column if not exists approved_at timestamptz, add column if not exists expected_pay_by date;

create table if not exists public.sc_payout_destinations (
  user_id uuid primary key references auth.users(id) on delete cascade,
  pix_key_type text not null check (pix_key_type in ('cpf','cnpj','email','phone','random')),
  pix_key text not null check (char_length(pix_key) between 3 and 140),
  holder_name text not null check (char_length(holder_name) between 2 and 140),
  status text not null default 'pending' check (status in ('pending','verified','rejected')),
  verified_at timestamptz, verified_by uuid references auth.users(id), updated_at timestamptz not null default now());
create table if not exists public.sc_payout_holds (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id),
  amount_cents int not null default 0 check (amount_cents >= 0),
  reason text not null,
  blocks_all boolean not null default false,
  status text not null default 'open' check (status in ('open','released')),
  created_by uuid references auth.users(id), created_at timestamptz not null default now(),
  released_by uuid references auth.users(id), released_at timestamptz);
create index if not exists sc_payout_holds_user_idx on public.sc_payout_holds (user_id, status);
alter table public.sc_payout_destinations enable row level security;
alter table public.sc_payout_holds enable row level security;
revoke all on public.sc_payout_destinations, public.sc_payout_holds from anon, authenticated;

create or replace function sc_private.sc_add_business_days(p_from date, p_n int)
returns date language plpgsql immutable set search_path = '' as $$
declare d date := p_from; n int := 0;
begin
  while n < p_n loop
    d := d + 1;
    if extract(isodow from d) < 6 then n := n + 1; end if;
  end loop;
  return d;
end; $$;

-- elegível = ganhos (presentes, minutos, contribuições) líquidos de saques − reservas abertas; bônus nunca entra
create or replace function sc_private.sc_payout_eligible_cents(p_user_id uuid)
returns bigint language sql stable security definer set search_path = '' as $$
  select case when exists (select 1 from public.sc_payout_holds h where h.user_id = p_user_id and h.status = 'open' and h.blocks_all)
    then 0 else greatest(
      coalesce((select sum(l.amount_cents) from public.sc_wallet_ledger l where l.user_id = p_user_id
        and l.kind in ('gift_received','private_call_payout','contribution_received','payout')), 0)
      - coalesce((select sum(h.amount_cents) from public.sc_payout_holds h where h.user_id = p_user_id and h.status = 'open'), 0), 0) end;
$$;

create or replace function public.sc_my_set_payout_destination(p_pix_key_type text, p_pix_key text, p_holder_name text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'not authorized' using errcode = '42501'; end if;
  if not sc_private.sc_is_companion(auth.uid()) then raise exception 'companion required' using errcode = '42501'; end if;
  insert into public.sc_payout_destinations(user_id, pix_key_type, pix_key, holder_name)
  values (auth.uid(), p_pix_key_type, trim(p_pix_key), trim(p_holder_name))
  on conflict (user_id) do update set pix_key_type = excluded.pix_key_type, pix_key = excluded.pix_key,
    holder_name = excluded.holder_name, status = 'pending', verified_at = null, verified_by = null, updated_at = now();
end; $$;

create or replace function public.sc_admin_verify_payout_destination(p_user_id uuid, p_approve boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform sc_private.sc_require_staff_aal2();
  update public.sc_payout_destinations set status = case when p_approve then 'verified' else 'rejected' end,
    verified_at = case when p_approve then now() end, verified_by = auth.uid(), updated_at = now() where user_id = p_user_id;
  if not found then raise exception 'destination not found' using errcode = 'P0002'; end if;
  perform sc_private.sc_log_commercial_config_change('payout_destination:' || p_user_id, null, jsonb_build_object('approved', p_approve));
end; $$;

create or replace function public.sc_admin_hold_payout(p_user_id uuid, p_amount_cents int, p_reason text, p_blocks_all boolean default false)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  perform sc_private.sc_require_staff_aal2();
  insert into public.sc_payout_holds(user_id, amount_cents, reason, blocks_all, created_by)
  values (p_user_id, coalesce(p_amount_cents, 0), p_reason, coalesce(p_blocks_all, false), auth.uid()) returning id into v_id;
  perform sc_private.sc_log_commercial_config_change('payout_hold:' || v_id, null,
    jsonb_build_object('user_id', p_user_id, 'amount_cents', p_amount_cents, 'blocks_all', p_blocks_all, 'reason', p_reason));
  return v_id;
end; $$;
create or replace function public.sc_admin_release_payout_hold(p_hold uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform sc_private.sc_require_staff_aal2();
  update public.sc_payout_holds set status = 'released', released_by = auth.uid(), released_at = now() where id = p_hold and status = 'open';
  if not found then raise exception 'open hold not found' using errcode = 'P0002'; end if;
end; $$;
create or replace function public.sc_admin_approve_payout(p_payout uuid)
returns date language plpgsql security definer set search_path = '' as $$
declare v_d date; v_sla int;
begin
  perform sc_private.sc_require_staff_aal2();
  select coalesce((select sla_business_days from public.sc_withdrawal_rules where id), 2) into v_sla;
  v_d := sc_private.sc_add_business_days(current_date, v_sla);
  update public.sc_payouts set approved_at = now(), expected_pay_by = v_d where id = p_payout and status = 'pending' and approved_at is null;
  if not found then raise exception 'payout not found, not pending or already approved' using errcode = '22023'; end if;
  return v_d;
end; $$;
create or replace function public.sc_admin_set_withdrawal_terms(
  p_min_cents bigint, p_fee_bps int, p_provider_fee_cents int, p_sla_business_days int, p_active boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare v_old jsonb;
begin
  perform sc_private.sc_require_staff_aal2();
  select to_jsonb(w) into v_old from public.sc_withdrawal_rules w where id;
  update public.sc_withdrawal_rules set min_withdrawal_cents = coalesce(p_min_cents, 0), fee_bps = coalesce(p_fee_bps, 0),
    provider_fee_cents = coalesce(p_provider_fee_cents, 0), sla_business_days = coalesce(p_sla_business_days, 2),
    active = coalesce(p_active, false), updated_at = now(), updated_by = auth.uid() where id;
  perform sc_private.sc_log_commercial_config_change('withdrawal_rules', v_old, (select to_jsonb(w) from public.sc_withdrawal_rules w where id));
end; $$;

-- saque (assinatura inalterada). NÃO é bloqueado por assinatura vencida: é a via de saída de
-- valores legitimamente adquiridos (exceção operacional a validar com Max).
create or replace function public.sc_my_request_payout(p_amount_cents bigint default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_user uuid := auth.uid(); v_elig bigint; v_amt bigint; v_id uuid; v_today date := current_date;
  v_min bigint; v_bps int; v_pfee int; v_fee bigint; v_net bigint;
begin
  if v_user is null then raise exception 'not authorized' using errcode = '42501'; end if;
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
    select id into v_id from public.sc_payouts where advertiser_id = v_user and period_start = v_today and period_end = v_today;
    return v_id;
  end if;
  perform sc_private.sc_wallet_apply_entry(v_user, -v_amt, 'payout', 'payout', v_id::text);
  return v_id;
end; $$;

create or replace function public.sc_my_withdrawal_terms()
returns table(min_cents bigint, fee_bps int, provider_fee_cents int, sla_business_days int, rules_active boolean,
              destination_status text, eligible_cents bigint, held_cents bigint, blocked boolean, can_request boolean, reason text)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare v_u uuid := auth.uid(); w public.sc_withdrawal_rules%rowtype; v_dest text; v_el bigint; v_held bigint; v_blk boolean; v_r text;
begin
  if v_u is null then raise exception 'not authorized' using errcode = '42501'; end if;
  select * into w from public.sc_withdrawal_rules where id;
  select status into v_dest from public.sc_payout_destinations where user_id = v_u;
  v_el := sc_private.sc_payout_eligible_cents(v_u);
  select coalesce(sum(amount_cents), 0) into v_held from public.sc_payout_holds where user_id = v_u and status = 'open';
  v_blk := exists (select 1 from public.sc_payout_holds where user_id = v_u and status = 'open' and blocks_all);
  v_r := case when v_dest is distinct from 'verified' then 'verified_pix_required' when v_blk then 'blocked_by_dispute'
              when exists (select 1 from public.sc_payouts where advertiser_id = v_u and status = 'pending') then 'payout_pending'
              when v_el < coalesce(w.min_withdrawal_cents, 0) or v_el <= 0 then 'below_minimum' end;
  return query select coalesce(w.min_withdrawal_cents, 0), coalesce(w.fee_bps, 0), coalesce(w.provider_fee_cents, 0),
    coalesce(w.sla_business_days, 2), coalesce(w.active, false), v_dest, v_el, v_held, v_blk, v_r is null, v_r;
end; $$;
revoke all on function public.sc_my_set_payout_destination(text,text,text), public.sc_admin_verify_payout_destination(uuid,boolean),
  public.sc_admin_hold_payout(uuid,int,text,boolean), public.sc_admin_release_payout_hold(uuid), public.sc_admin_approve_payout(uuid),
  public.sc_admin_set_withdrawal_terms(bigint,int,int,int,boolean), public.sc_my_withdrawal_terms() from public, anon;
grant execute on function public.sc_my_set_payout_destination(text,text,text), public.sc_admin_verify_payout_destination(uuid,boolean),
  public.sc_admin_hold_payout(uuid,int,text,boolean), public.sc_admin_release_payout_hold(uuid), public.sc_admin_approve_payout(uuid),
  public.sc_admin_set_withdrawal_terms(bigint,int,int,int,boolean), public.sc_my_withdrawal_terms() to authenticated;

-- ===================================================================================
-- 9) Assinatura vencida: perfil público permanece; bloqueio funcional server-side
-- ===================================================================================
-- (a) edição: drafts, mídia, especialidades, canais de contato (revogar consentimento e apagar continuam permitidos)
create or replace function sc_private.sc_guard_companion_edit()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); v_owner uuid;
begin
  if v_uid is null then return coalesce(new, old); end if;
  if tg_op = 'DELETE' then return old; end if;
  v_owner := (to_jsonb(new)->>tg_argv[0])::uuid;
  if tg_table_name = 'sc_advertiser_contact_channels' then
    if (to_jsonb(new)->>'consented_at') is null then return new; end if;  -- revogar consentimento é sempre permitido
  end if;
  if v_owner = v_uid and not sc_private.sc_companion_enabled(v_uid) then
    raise exception 'subscription_required' using errcode = '42501';
  end if;
  return new;
end; $$;
drop trigger if exists sc_guard_edit_drafts on public.advertiser_drafts;
create trigger sc_guard_edit_drafts before insert or update on public.advertiser_drafts
  for each row execute function sc_private.sc_guard_companion_edit('user_id');
drop trigger if exists sc_guard_edit_media on public.advertiser_media;
create trigger sc_guard_edit_media before insert or update on public.advertiser_media
  for each row execute function sc_private.sc_guard_companion_edit('user_id');
drop trigger if exists sc_guard_edit_specialties on public.sc_advertiser_specialties;
create trigger sc_guard_edit_specialties before insert or update on public.sc_advertiser_specialties
  for each row execute function sc_private.sc_guard_companion_edit('user_id');
drop trigger if exists sc_guard_edit_channels on public.sc_advertiser_contact_channels;
create trigger sc_guard_edit_channels before insert or update on public.sc_advertiser_contact_channels
  for each row execute function sc_private.sc_guard_companion_edit('user_id');

-- (b) painel/histórico (leitura): envolve as RPCs do painel com a guarda, sem mudar assinatura/retorno
do $$
declare n text; v_res text; v_impl text;
begin
  foreach n in array array['sc_advertiser_stats','sc_my_media_quota_status','sc_my_media_quota',
                           'sc_my_contact_channels','sc_my_advertiser_specialties','sc_my_featured_contracts'] loop
    v_impl := n || '_panel_impl';
    if exists (select 1 from pg_proc where proname = n and pronamespace = 'public'::regnamespace and pronargs = 0)
       and not exists (select 1 from pg_proc where proname = v_impl and pronamespace = 'sc_private'::regnamespace) then
      select pg_get_function_result(oid) into v_res from pg_proc where proname = n and pronamespace = 'public'::regnamespace and pronargs = 0;
      execute format('alter function public.%I() set schema sc_private', n);
      execute format('alter function sc_private.%I() rename to %I', n, v_impl);
      execute format('revoke all on function sc_private.%I() from public, anon, authenticated', v_impl);
      execute format('create function public.%I() returns %s language plpgsql security definer set search_path = '''' as $f$
        begin perform sc_private.sc_require_companion_panel(); return query select * from sc_private.%I(); end $f$', n, v_res, v_impl);
      execute format('revoke all on function public.%I() from public, anon', n);
      execute format('grant execute on function public.%I() to authenticated', n);
    end if;
  end loop;
end $$;

-- (c) chat interno (RLS, vale também para Realtime): RESTRICTIVE nas duas tabelas
create or replace function sc_private.sc_conversation_host_enabled(p_conversation uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select sc_private.sc_companion_enabled(c.advertiser_id) from public.sc_conversations c where c.id = p_conversation), true);
$$;
revoke all on function sc_private.sc_conversation_host_enabled(uuid) from public, anon;
grant execute on function sc_private.sc_conversation_host_enabled(uuid) to authenticated;
drop policy if exists chat_requires_enabled_companion on public.sc_conversations;
create policy chat_requires_enabled_companion on public.sc_conversations as restrictive for all to authenticated
  using (sc_private.sc_companion_enabled(advertiser_id)) with check (sc_private.sc_companion_enabled(advertiser_id));
drop policy if exists chat_msg_requires_enabled_companion on public.sc_conversation_messages;
create policy chat_msg_requires_enabled_companion on public.sc_conversation_messages as restrictive for all to authenticated
  using (sc_private.sc_conversation_host_enabled(conversation_id)) with check (sc_private.sc_conversation_host_enabled(conversation_id));

-- (d) transmissão: nenhum modo sem direito (criação, início, retomada) + varredura de expiração em sessão ativa
create or replace function sc_private.sc_guard_live_host()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status in ('draft','scheduled','live')
     and (tg_op = 'INSERT' or old.status is distinct from new.status)
     and not sc_private.sc_companion_enabled(new.advertiser_id) then
    raise exception 'subscription_required' using errcode = '42501';
  end if;
  return new;
end; $$;
drop trigger if exists sc_guard_live_host on public.sc_live_rooms;
create trigger sc_guard_live_host before insert or update of status on public.sc_live_rooms
  for each row execute function sc_private.sc_guard_live_host();

create or replace function public.sc_live_lapsed_active_rooms()
returns table(id uuid, advertiser_id uuid, status text, provider_room_name text)
language sql stable security definer set search_path = '' as $$
  select r.id, r.advertiser_id, r.status, r.provider_room_name from public.sc_live_rooms r
  where r.status in ('draft','scheduled','live','paused') and not sc_private.sc_companion_enabled(r.advertiser_id);
$$;
revoke all on function public.sc_live_lapsed_active_rooms() from public, anon, authenticated;
grant execute on function public.sc_live_lapsed_active_rooms() to service_role;

-- (e) canais mínimos de regularização: retirada voluntária do anúncio (sempre permitida)
create or replace function public.sc_my_withdraw_ad()
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'not authorized' using errcode = '42501'; end if;
  update public.sc_public_listings set published = false where advertiser_id = auth.uid() and published;
  insert into public.sc_listing_audit(advertiser_id, actor_id, action) values (auth.uid(), auth.uid(), 'unpublished');
end; $$;
revoke all on function public.sc_my_withdraw_ad() from public, anon;
grant execute on function public.sc_my_withdraw_ad() to authenticated;

-- ===================================================================================
-- 10) Avisos (30/15/7 dias) — idempotente, não depende de abrir painel
-- ===================================================================================
create table if not exists public.sc_notice_log (
  user_id uuid not null, kind text not null, threshold_days int not null, ref_at timestamptz not null,
  sent_at timestamptz not null default now(), primary key (user_id, kind, threshold_days, ref_at));
alter table public.sc_notice_log enable row level security;
revoke all on public.sc_notice_log from anon, authenticated;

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
    select min(x) into t from unnest(array[30,15,7]) x where v_days <= x;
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

-- ===================================================================================
-- 11) Parametrização inicial (Ordem 25) — SOMENTE ambiente isolado/simulação, idempotente.
-- Esta migration não a executa. Rodar via scripts/ops/seed-commercial-config-isolated.sh.
-- Recusa-se fora do modo 'simulation', sem a GUC explícita ou com intenção de provedor real.
-- ===================================================================================
create or replace function sc_private.sc_seed_price(p_tier text, p_period int, p_level smallint, p_cents int)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.sc_pricing_config c where c.tier = p_tier and c.period_days = p_period
             and c.featured_level = p_level and c.state_code = '*' and c.city = '*'
             and c.valid_until is null and c.price_cents = p_cents and c.active) then return; end if;
  update public.sc_pricing_config set valid_until = now()
    where tier = p_tier and period_days = p_period and featured_level = p_level and state_code = '*' and city = '*' and valid_until is null;
  insert into public.sc_pricing_config(id, tier, period_days, price_cents, currency, active, featured_level, state_code, city, valid_from)
  values (gen_random_uuid(), p_tier, p_period, p_cents, 'BRL', true, p_level, '*', '*', now());
end; $$;
revoke all on function sc_private.sc_seed_price(text,int,smallint,int) from public, anon, authenticated;

create or replace function sc_private.sc_seed_initial_commercial_config()
returns text language plpgsql security definer set search_path = '' as $$
declare lv record; per record; pk record; v_cents int;
begin
  if coalesce(current_setting('sc.allow_commercial_seed', true), '') <> 'on' then
    raise exception 'seed refused: set sc.allow_commercial_seed=on (isolated environments only)' using errcode = '55000'; end if;
  if (select operating_mode from public.sc_financial_system_config where id) <> 'simulation'
     or exists (select 1 from public.sc_payment_intents where provider <> 'simulator') then
    raise exception 'seed refused: environment is not an isolated simulation' using errcode = '55000'; end if;

  -- assinaturas (centavos)
  for pk in select * from (values ('basico',30,1990),('basico',90,5373),('basico',180,10149),('basico',365,17910),
      ('premium',30,30000),('premium',90,81000),('premium',180,153000),('premium',365,270000)) v(t,d,c) loop
    perform sc_private.sc_seed_price(pk.t, pk.d, 0::smallint, pk.c);
  end loop;
  -- Destaque: nível 1 Bronze … 5 Diamante Negro; períodos diária/7/14/30/90/180/anual(365)
  for lv in select * from (values
      (1,'bronze','Bronze',81,100,array[100,400,800,1250,3375,6375,11250]),
      (2,'ouro','Ouro',61,80,array[120,480,960,1500,4050,7650,13500]),
      (3,'platina','Platina',41,60,array[160,640,1280,2000,5400,10200,18000]),
      (4,'diamante','Diamante',21,40,array[200,800,1600,2500,6750,12750,22500]),
      (5,'diamante-negro','Diamante Negro',1,20,array[240,960,1920,3000,8100,15300,27000])) v(l,s,n,a,b,p) loop
    insert into public.sc_featured_categories(level, slug, label, pos_from, pos_to, promo, active)
    values (lv.l::smallint, lv.s, lv.n, lv.a::smallint, lv.b::smallint, false, true)
    on conflict (level) do update set slug = excluded.slug, label = excluded.label, pos_from = excluded.pos_from,
      pos_to = excluded.pos_to, promo = false, active = true, updated_at = now();
    for per in select * from (values (1,1),(2,7),(3,14),(4,30),(5,90),(6,180),(7,365)) v(i,d) loop
      perform sc_private.sc_seed_price('destaque', per.d, lv.l::smallint, lv.p[per.i] * 100);
    end loop;
  end loop;
  insert into public.sc_featured_categories(level, slug, label, pos_from, pos_to, promo, active)
  values (6, 'promocional', 'Destaque promocional', 1, 100, true, true)
  on conflict (level) do update set pos_from = 1, pos_to = 100, promo = true, active = true, updated_at = now();
  for per in select * from (values ('daily','Diária',1),('weekly','Semanal',7),('biweekly','Quinzenal',14),('monthly','Mensal',30),
      ('quarterly','Trimestral',90),('semiannual','Semestral',180),('annual','Anual',365)) v(s,l,d) loop
    insert into public.sc_featured_periods(slug, label, days, active) values (per.s, per.l, per.d, true)
    on conflict (slug) do update set label = excluded.label, days = excluded.days, active = true, updated_at = now();
  end loop;

  -- quotas (fotos públicas, vídeos públicos, fotos privadas, vídeos privadas)
  insert into public.sc_plan_media_quota(tier, max_photos, max_videos, max_private_photos, max_private_videos) values
    ('basico', 5, 1, 0, 0), ('premium', 20, 5, 20, 5), ('destaque', 40, 10, 40, 10)
  on conflict (tier) do update set max_photos = excluded.max_photos, max_videos = excluded.max_videos,
    max_private_photos = excluded.max_private_photos, max_private_videos = excluded.max_private_videos, updated_at = now();

  -- carteira: 1 crédito = R$ 1; bônus de 10% a partir de R$ 500
  for pk in select * from (values (25,2500,2500),(50,5000,5000),(100,10000,10000),(200,20000,20000),(500,50000,55000),(1000,100000,110000)) v(r,p,c) loop
    insert into public.sc_credit_packages(slug, label, credit_cents, price_cents, currency, active)
    values ('recarga-' || pk.r, 'Recarga R$ ' || pk.r, pk.c, pk.p, 'BRL', true)
    on conflict (slug) do update set label = excluded.label, credit_cents = excluded.credit_cents,
      price_cents = excluded.price_cents, active = true, updated_at = now();
  end loop;
  insert into public.sc_contribution_options(amount_cents, active)
    select x, true from unnest(array[500,1000,2000,5000,10000]) x on conflict (amount_cents) do update set active = true;

  -- comissão 20/80 (modalidades pagas e contribuições)
  for pk in select * from (values ('live_minute'),('contribution')) v(s) loop
    if coalesce((select commission_bps from public.sc_commission_rules where scope = pk.s and active order by created_at desc limit 1), -1) <> 2000 then
      insert into public.sc_commission_rules(scope, commission_bps, active) values (pk.s, 2000, true);
    end if;
  end loop;
  -- tarifas ao vivo (coletiva paga permanece DESLIGADA: não ativar novas modalidades)
  insert into public.sc_live_modality_rates(modality, rate_cents_per_minute, active) values
    ('public_room', 0, true), ('collective_paid', 300, false), ('private_individual', 500, true)
  on conflict (modality) do update set rate_cents_per_minute = excluded.rate_cents_per_minute, active = excluded.active, updated_at = now();
  update public.sc_live_billing_config set rate_cents_per_minute = 500, active = true, updated_at = now() where id;
  -- saque: mínimo R$ 150, sem taxa da plataforma, 2 dias úteis após aprovação
  update public.sc_withdrawal_rules set min_withdrawal_cents = 15000, fee_bps = 0, provider_fee_cents = 0,
    sla_business_days = 2, active = true, updated_at = now() where id;
  return 'ok';
end; $$;
revoke all on function sc_private.sc_seed_initial_commercial_config() from public, anon, authenticated;
