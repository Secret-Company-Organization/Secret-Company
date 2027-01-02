-- Issue #66: infraestrutura para 20 perfis demonstrativos de homologação (TESTE 01..20) + 2
-- contas de assinante de teste. PREPARADA, NÃO APLICADA — aguarda autorização de Max antes de
-- inserir qualquer perfil em produção (ver docs/demo-homologation-profiles.md).
--
-- Decisão de design: nunca falsificar sc_identity_reviews/identity_verification_requests (KYC
-- real). O "selo Verificado" dos perfis demonstrativos usa uma coluna de EXIBIÇÃO própria
-- (verified_badge), nunca o fluxo real de identidade — ver docs/demo-homologation-profiles.md.
-- Pelo mesmo motivo, perfis demonstrativos nunca ficam elegíveis para hospedar Secret Live real
-- (advertiserEligible() em apps/api/server.js exige sc_identity_reviews real) — nenhuma sala
-- pública/privada real pode ser criada por eles, então nunca há risco de "transmissão simulada
-- perante visitantes reais".

alter table public.sc_public_listings
  add column if not exists is_demo boolean not null default false,
  add column if not exists verified_badge boolean not null default false;

create table if not exists public.sc_demo_accounts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null check (role in ('advertiser','subscriber')),
  label text not null,
  created_at timestamptz not null default now()
);
alter table public.sc_demo_accounts enable row level security;
revoke all on public.sc_demo_accounts from anon, authenticated;
-- Sem grant a anon/authenticated: bookkeeping interno, só via RPCs staff-only abaixo.

create or replace function public.sc_admin_demo_profiles_status()
returns table(user_id uuid, role text, label text, listing_id uuid, published boolean, verified_badge boolean, home_featured_position smallint)
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or coalesce((select auth.jwt()->>'aal'),'') <> 'aal2' or not public.sc_is_staff() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  return query
  select d.user_id, d.role, d.label, l.id, l.published, l.verified_badge, l.home_featured_position
  from public.sc_demo_accounts d
  left join public.sc_public_listings l on l.advertiser_id = d.user_id
  order by d.label;
end;
$$;
revoke all on function public.sc_admin_demo_profiles_status() from public, anon;
grant execute on function public.sc_admin_demo_profiles_status() to authenticated;

-- Ativa/desativa a VISIBILIDADE pública de todos os perfis demonstrativos de uma vez
-- (published=true/false). Reversível, não apaga nada, não afeta nenhuma listing com is_demo=false.
create or replace function public.sc_admin_set_demo_profiles_active(p_active boolean)
returns int language plpgsql security definer set search_path = '' as $$
declare v_count int;
begin
  if auth.uid() is null or coalesce((select auth.jwt()->>'aal'),'') <> 'aal2' or not public.sc_is_staff() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  update public.sc_public_listings
    set published = p_active, published_at = case when p_active then now() else published_at end
    where is_demo;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function public.sc_admin_set_demo_profiles_active(boolean) from public, anon;
grant execute on function public.sc_admin_set_demo_profiles_active(boolean) to authenticated;

-- Remove os DADOS dos perfis demonstrativos (listings e o que depende deles sem "on delete
-- cascade" próprio). Não remove as contas auth.users em si — isso exige a Admin API (fora do
-- alcance de SQL), ver docs/demo-homologation-profiles.md. Uso: limpeza parcial entre rodadas de
-- teste sem precisar recriar as contas.
create or replace function public.sc_admin_remove_demo_profiles()
returns int language plpgsql security definer set search_path = '' as $$
declare v_count int; v_listings uuid[];
begin
  if auth.uid() is null or coalesce((select auth.jwt()->>'aal'),'') <> 'aal2' or not public.sc_is_staff() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  select array_agg(id) into v_listings from public.sc_public_listings where is_demo;
  if v_listings is null then return 0; end if;
  delete from public.sc_conversation_reports where conversation_id in (select id from public.sc_conversations where listing_id = any(v_listings));
  delete from public.sc_conversations where listing_id = any(v_listings);
  delete from public.sc_public_listings where id = any(v_listings);
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function public.sc_admin_remove_demo_profiles() from public, anon;
grant execute on function public.sc_admin_remove_demo_profiles() to authenticated;
