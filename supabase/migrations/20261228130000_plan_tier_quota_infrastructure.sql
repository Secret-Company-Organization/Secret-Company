-- Issue #66 (item 4, estendida na Ordem 11 Etapa 1): planos, vigência e quotas —
-- infraestrutura técnica, configurável, sem preço/regra comercial definida.
-- sc_plan_media_quota fica VAZIA nesta migration: nenhuma linha para nenhum tier. O gatilho de
-- aplicação trata "sem linha de quota configurada" como "sem limite" (mesmo comportamento de
-- hoje), então nada muda para nenhum anunciante existente até Max inserir números reais.
-- sc_advertiser_plan também fica vazia: todo mundo é implicitamente 'gratuito' até Max (ou a
-- futura integração de cobrança da Etapa 3) atribuir um tier.
--
-- Ordem 11 Etapa 1 renomeia/estende o conjunto de dois tiers ('gratuito'/'premium') para os três
-- planos comerciais nomeados por Max — Básico, Premium, Destaque — mantendo 'gratuito' como o
-- piso implícito (sem assinatura = gratuito, nunca um erro). O tier 'destaque' aqui é só a
-- ASSINATURA (o que o anunciante paga); a POSIÇÃO de destaque em si (home_featured_position,
-- pool global de 20 vagas) continua sendo um mecanismo técnico independente, concedido por staff
-- via sc_assign_home_featured (schema vivo, não tocado aqui) — a relação entre os dois é só
-- elegibilidade de produto, nunca automática, e fica documentada no contrato financeiro para o
-- Codex, não nesta migration.

create table public.sc_plan_tiers (
  tier text primary key,
  label text not null,
  sort_order int not null unique
);
revoke all on public.sc_plan_tiers from anon, authenticated;
grant select on public.sc_plan_tiers to anon, authenticated;
insert into public.sc_plan_tiers (tier, label, sort_order) values
  ('gratuito', 'Gratuito', 0),
  ('basico',   'Básico',   1),
  ('premium',  'Premium',  2),
  ('destaque', 'Destaque', 3);

create table public.sc_advertiser_plan (
  user_id uuid primary key references auth.users(id) on delete cascade,
  tier text not null default 'gratuito' references public.sc_plan_tiers(tier),
  status text not null default 'active' check (status in ('active','canceled','expired')),
  tier_granted_at timestamptz not null default now(),
  tier_granted_by uuid references auth.users(id),
  tier_expires_at timestamptz,
  cancel_at_period_end boolean not null default false,
  canceled_at timestamptz,
  auto_renew boolean not null default true,
  updated_at timestamptz not null default now()
);
alter table public.sc_advertiser_plan enable row level security;
revoke all on public.sc_advertiser_plan from anon, authenticated;
grant select on public.sc_advertiser_plan to authenticated;
create policy plan_owner_read on public.sc_advertiser_plan
  for select to authenticated using (user_id = (select auth.uid()));
-- escrita só via sc_admin_set_advertiser_tier / sc_admin_renew_advertiser_plan /
-- sc_admin_cancel_advertiser_plan (staff-only) e sc_cancel_my_plan (self-service, só cancela).

create table public.sc_plan_media_quota (
  tier text primary key references public.sc_plan_tiers(tier),
  max_photos int not null check (max_photos >= 0),
  max_videos int not null check (max_videos >= 0),
  updated_at timestamptz not null default now()
);
alter table public.sc_plan_media_quota enable row level security;
revoke all on public.sc_plan_media_quota from anon, authenticated;
-- Intencionalmente vazia: nenhuma linha é inserida por esta migration.

create or replace function public.sc_admin_set_advertiser_tier(
  p_user_id uuid, p_tier text, p_expires_at timestamptz default null, p_auto_renew boolean default true
)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or coalesce((select auth.jwt()->>'aal'),'') <> 'aal2' or not public.sc_is_staff() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if not exists (select 1 from public.sc_plan_tiers where tier = p_tier) then
    raise exception 'invalid tier' using errcode = '22023';
  end if;
  insert into public.sc_advertiser_plan(
    user_id, tier, status, tier_granted_by, tier_expires_at, cancel_at_period_end, canceled_at, auto_renew, updated_at
  )
  values (p_user_id, p_tier, 'active', auth.uid(), p_expires_at, false, null, p_auto_renew, now())
  on conflict (user_id) do update set
    tier = excluded.tier,
    status = 'active',
    tier_granted_by = excluded.tier_granted_by,
    tier_granted_at = now(),
    tier_expires_at = excluded.tier_expires_at,
    cancel_at_period_end = false,
    canceled_at = null,
    auto_renew = excluded.auto_renew,
    updated_at = now();
end;
$$;
revoke all on function public.sc_admin_set_advertiser_tier(uuid,text,timestamptz,boolean) from public, anon;
grant execute on function public.sc_admin_set_advertiser_tier(uuid,text,timestamptz,boolean) to authenticated;

-- Renovação: staff informa só o prazo (dias), nunca um preço — preço/cobrança fica para a
-- integração da Etapa 3 (sc_payment_intents), que quando existir deve chamar esta mesma RPC
-- depois de confirmar o pagamento, não duplicar a lógica de vigência.
create or replace function public.sc_admin_renew_advertiser_plan(p_user_id uuid, p_period_days int)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_base timestamptz;
begin
  if auth.uid() is null or coalesce((select auth.jwt()->>'aal'),'') <> 'aal2' or not public.sc_is_staff() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_period_days is null or p_period_days <= 0 then
    raise exception 'invalid period' using errcode = '22023';
  end if;
  select greatest(now(), coalesce(tier_expires_at, now())) into v_base
    from public.sc_advertiser_plan where user_id = p_user_id;
  if not found or v_base is null then
    raise exception 'advertiser has no plan to renew' using errcode = '22023';
  end if;
  update public.sc_advertiser_plan set
    status = 'active',
    tier_expires_at = v_base + (p_period_days || ' days')::interval,
    cancel_at_period_end = false,
    canceled_at = null,
    updated_at = now()
  where user_id = p_user_id;
end;
$$;
revoke all on function public.sc_admin_renew_advertiser_plan(uuid,int) from public, anon;
grant execute on function public.sc_admin_renew_advertiser_plan(uuid,int) to authenticated;

-- Cancelamento administrativo: p_immediate=false (padrão) só marca para não renovar — o
-- anunciante mantém o tier até tier_expires_at, igual a qualquer SaaS. p_immediate=true revoga na
-- hora (ex.: estorno/chargeback confirmado), voltando a 'gratuito' de imediato.
create or replace function public.sc_admin_cancel_advertiser_plan(p_user_id uuid, p_immediate boolean default false)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or coalesce((select auth.jwt()->>'aal'),'') <> 'aal2' or not public.sc_is_staff() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_immediate then
    update public.sc_advertiser_plan set
      tier = 'gratuito',
      status = 'canceled',
      tier_expires_at = now(),
      cancel_at_period_end = false,
      canceled_at = now(),
      auto_renew = false,
      updated_at = now()
    where user_id = p_user_id;
  else
    update public.sc_advertiser_plan set
      cancel_at_period_end = true,
      canceled_at = now(),
      auto_renew = false,
      updated_at = now()
    where user_id = p_user_id;
  end if;
end;
$$;
revoke all on function public.sc_admin_cancel_advertiser_plan(uuid,boolean) from public, anon;
grant execute on function public.sc_admin_cancel_advertiser_plan(uuid,boolean) to authenticated;

-- Autocancelamento: o próprio anunciante só pode marcar "não renovar" (acesso continua até o
-- fim do período já pago); revogação imediata e estorno são decisões de staff/pagamento, não
-- self-service.
create or replace function public.sc_cancel_my_plan()
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  update public.sc_advertiser_plan set
    cancel_at_period_end = true,
    canceled_at = now(),
    auto_renew = false,
    updated_at = now()
  where user_id = auth.uid() and tier <> 'gratuito';
end;
$$;
revoke all on function public.sc_cancel_my_plan() from public, anon;
grant execute on function public.sc_cancel_my_plan() to authenticated;

create or replace function public.sc_my_plan()
returns table(
  tier text, tier_expires_at timestamptz, effective_tier text,
  status text, cancel_at_period_end boolean, canceled_at timestamptz, auto_renew boolean
)
language sql stable security definer set search_path = '' as $$
  select
    coalesce(p.tier, 'gratuito'),
    p.tier_expires_at,
    case
      when p.tier is null or p.tier = 'gratuito' then 'gratuito'
      when p.tier_expires_at is not null and p.tier_expires_at < now() then 'gratuito'
      else p.tier
    end,
    coalesce(p.status, 'active'),
    coalesce(p.cancel_at_period_end, false),
    p.canceled_at,
    coalesce(p.auto_renew, true)
  from (select auth.uid() as uid) u
  left join public.sc_advertiser_plan p on p.user_id = u.uid
$$;
revoke all on function public.sc_my_plan() from public, anon;
grant execute on function public.sc_my_plan() to authenticated;

-- Expiração é avaliada em tempo real na própria checagem (tier_expires_at < now()), então não é
-- preciso nenhum job periódico para "rebaixar" um plano vencido. "Assinaturas vencidas" (Etapa 4)
-- é uma consulta de leitura (tier_expires_at < now() and status != 'canceled'), não um estado
-- próprio gravado por cron.
create or replace function sc_private.sc_enforce_media_quota()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_tier text;
  v_quota public.sc_plan_media_quota%rowtype;
  v_count int;
  v_max int;
begin
  select case
    when p.tier is null then 'gratuito'
    when p.tier_expires_at is not null and p.tier_expires_at < now() then 'gratuito'
    else p.tier
  end into v_tier
  from (select new.user_id as uid) u
  left join public.sc_advertiser_plan p on p.user_id = u.uid;

  select * into v_quota from public.sc_plan_media_quota where tier = v_tier;
  if not found then
    -- Nenhuma quota configurada para este tier ainda: preserva o comportamento atual, permite.
    return new;
  end if;

  v_max := case when new.media_type = 'video' then v_quota.max_videos else v_quota.max_photos end;
  select count(*) into v_count
    from public.advertiser_media
    where user_id = new.user_id and media_type = new.media_type and review_status in ('pending','approved');

  if v_count >= v_max then
    raise exception 'media quota exceeded for current plan' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function sc_private.sc_enforce_media_quota() from public, anon, authenticated;
drop trigger if exists sc_enforce_media_quota on public.advertiser_media;
create trigger sc_enforce_media_quota before insert on public.advertiser_media
for each row execute function sc_private.sc_enforce_media_quota();

-- Preço configurável por tier/período (docs/pricing-access-contract.md, agora com 'basico'
-- incluído via sc_plan_tiers em vez de CHECK duplicado). price_cents fica NULL em toda linha —
-- nenhum valor comercial é definido por esta migration; NULL/active=false ⇒ não pode ser
-- comprado (fail closed, nunca tratado como grátis). Congelado por snapshot no momento da
-- compra/concessão: a RPC de compra (Etapa 3, ainda não escrita) nunca relê isto depois de
-- conceder, só no instante da concessão.
create table public.sc_pricing_config (
  tier text not null references public.sc_plan_tiers(tier),
  period_days int not null check (period_days > 0),
  price_cents int check (price_cents is null or price_cents >= 0),
  currency text not null default 'BRL',
  active boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id),
  primary key (tier, period_days)
);
alter table public.sc_pricing_config enable row level security;
revoke all on public.sc_pricing_config from anon, authenticated;
-- Intencionalmente vazia: nenhuma linha é inserida por esta migration.

create or replace function public.sc_public_pricing()
returns table(tier text, period_days int, price_cents int, currency text)
language sql stable security definer set search_path = '' as $$
  select tier, period_days, price_cents, currency
  from public.sc_pricing_config
  where active and price_cents is not null
  order by tier, period_days;
$$;
revoke all on function public.sc_public_pricing() from public;
grant execute on function public.sc_public_pricing() to anon, authenticated;

create or replace function public.sc_admin_set_pricing(
  p_tier text, p_period_days int, p_price_cents int, p_active boolean default true, p_currency text default 'BRL'
)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or coalesce((select auth.jwt()->>'aal'),'') <> 'aal2' or not public.sc_is_staff() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if not exists (select 1 from public.sc_plan_tiers where tier = p_tier) then
    raise exception 'invalid tier' using errcode = '22023';
  end if;
  insert into public.sc_pricing_config (tier, period_days, price_cents, currency, active, updated_by, updated_at)
  values (p_tier, p_period_days, p_price_cents, p_currency, p_active, auth.uid(), now())
  on conflict (tier, period_days) do update set
    price_cents = excluded.price_cents,
    currency = excluded.currency,
    active = excluded.active,
    updated_by = excluded.updated_by,
    updated_at = now();
end;
$$;
revoke all on function public.sc_admin_set_pricing(text,int,int,boolean,text) from public, anon;
grant execute on function public.sc_admin_set_pricing(text,int,int,boolean,text) to authenticated;
