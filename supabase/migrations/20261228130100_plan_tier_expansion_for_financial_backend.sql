-- Ordem 14 (#66) — causa raiz do conflito reportado pelo Codex (issue #66, comentário
-- 8138010259): corrige o que a Ordem 11 deveria ter feito desde o início: evoluir o schema de
-- planos já aplicado em produção (dois tiers, 20261228130000) via ALTER incremental, nunca
-- reescrevendo a migration já aplicada. Todas as alterações abaixo são aditivas e preservam
-- integralmente qualquer linha já existente em sc_advertiser_plan/sc_plan_media_quota: nenhum
-- DROP TABLE, nenhum DELETE, defaults cobrem o passado (status='active',
-- cancel_at_period_end=false, canceled_at=null, auto_renew=true para toda linha já gravada).
-- Script é idempotente (IF NOT EXISTS / ON CONFLICT DO NOTHING / DROP IF EXISTS) e pode ser
-- reaplicado sem erro. Rollback: ver docs/v30-financial-integration-contract.md §5/§11
-- (procedimento específico desta migration documentado ali).

-- 1) sc_plan_tiers: catálogo de tiers, populado ANTES de qualquer FK apontar para ele. Os dois
-- valores já em uso em produção ('gratuito','premium') entram com os mesmos sort_order relativos
-- de sempre; 'basico' e 'destaque' são os dois tiers novos (Ordem 11 Etapa 1).
create table if not exists public.sc_plan_tiers (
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
  ('destaque', 'Destaque', 3)
on conflict (tier) do nothing;

-- 2) sc_advertiser_plan: troca o CHECK fixo ('gratuito','premium') por FK para sc_plan_tiers
-- (permite 'basico'/'destaque' sem alterar o tipo da coluna) e adiciona as colunas de vigência de
-- assinatura necessárias para cobrança/cancelamento/renovação (Etapas 3-4 do backend financeiro).
-- Toda linha já existente (hoje: nenhuma, confirmado por introspecção direta do schema de
-- produção) recebe os defaults abaixo automaticamente.
alter table public.sc_advertiser_plan drop constraint if exists sc_advertiser_plan_tier_check;
alter table public.sc_advertiser_plan
  add column if not exists status text not null default 'active';
alter table public.sc_advertiser_plan drop constraint if exists sc_advertiser_plan_status_check;
alter table public.sc_advertiser_plan
  add constraint sc_advertiser_plan_status_check check (status in ('active','canceled','expired'));
alter table public.sc_advertiser_plan
  add column if not exists cancel_at_period_end boolean not null default false;
alter table public.sc_advertiser_plan
  add column if not exists canceled_at timestamptz;
alter table public.sc_advertiser_plan
  add column if not exists auto_renew boolean not null default true;
alter table public.sc_advertiser_plan drop constraint if exists sc_advertiser_plan_tier_fkey;
alter table public.sc_advertiser_plan
  add constraint sc_advertiser_plan_tier_fkey foreign key (tier) references public.sc_plan_tiers(tier);

-- 3) sc_plan_media_quota: mesma troca de CHECK fixo por FK, sem adicionar coluna nenhuma (seu
-- schema já era suficiente).
alter table public.sc_plan_media_quota drop constraint if exists sc_plan_media_quota_tier_check;
alter table public.sc_plan_media_quota drop constraint if exists sc_plan_media_quota_tier_fkey;
alter table public.sc_plan_media_quota
  add constraint sc_plan_media_quota_tier_fkey foreign key (tier) references public.sc_plan_tiers(tier);

-- 4) sc_admin_set_advertiser_tier ganha p_auto_renew (novo parâmetro ao final, com default, então
-- não quebra nenhum chamador existente com 2 ou 3 argumentos posicionais) e passa a também gravar
-- status/cancel_at_period_end/canceled_at. É uma assinatura nova (uuid,text,timestamptz,boolean)
-- — a versão antiga (uuid,text,timestamptz) é removida explicitamente para não deixar duas RPCs
-- com o mesmo nome fazendo coisas diferentes.
drop function if exists public.sc_admin_set_advertiser_tier(uuid,text,timestamptz);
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

-- 5) Renovação: staff informa só o prazo (dias), nunca um preço — preço/cobrança é decisão da
-- integração de pagamento (sc_payment_intents/sc_process_payment_webhook_event), que quando
-- confirmar o pagamento chama esta mesma mecânica de vigência (via sc_fulfill_subscription_intent),
-- nunca duplica a lógica.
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

-- 6) Cancelamento administrativo: p_immediate=false (padrão) só marca para não renovar — o
-- anunciante mantém o tier até tier_expires_at. p_immediate=true revoga na hora (ex.:
-- estorno/chargeback confirmado), voltando a 'gratuito' de imediato.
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

-- 7) Autocancelamento: o próprio anunciante só pode marcar "não renovar" (acesso continua até o
-- fim do período já pago); revogação imediata e estorno são decisões de staff/pagamento.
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

-- 8) sc_my_plan passa de 3 para 7 colunas (adiciona status/cancel_at_period_end/canceled_at/
-- auto_renew). Mudar o retorno de uma função exige DROP explícito antes do CREATE (Postgres
-- recusa CREATE OR REPLACE quando o conjunto de colunas de retorno muda).
drop function if exists public.sc_my_plan();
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

-- 9) Preço configurável por tier/período (docs/pricing-access-contract.md). price_cents fica
-- NULL em toda linha — nenhum valor comercial é definido por esta migration; NULL/active=false ⇒
-- não pode ser comprado (fail closed, nunca tratado como grátis). Congelado por snapshot no
-- momento da compra/concessão: a RPC de compra nunca relê isto depois de conceder, só no instante
-- da concessão.
create table if not exists public.sc_pricing_config (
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
