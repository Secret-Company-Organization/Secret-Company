-- Issue #66 (item 4): planos e quotas — infraestrutura técnica, configurável, sem preço/regra
-- comercial definida. sc_plan_media_quota fica VAZIA nesta migration: nenhuma linha para
-- 'gratuito' nem 'premium'. O gatilho de aplicação trata "sem linha de quota configurada" como
-- "sem limite" (mesmo comportamento de hoje), então nada muda para nenhum anunciante existente
-- até Max inserir números reais. sc_advertiser_plan também fica vazia: todo mundo é
-- implicitamente 'gratuito' até Max atribuir um tier manualmente.
--
-- Ordem 14 (#66), correção de causa raiz (issue #66, comentário 8138010259, Codex): este arquivo
-- foi reescrito na Ordem 11 sob o MESMO nome/timestamp de uma migration que já estava aplicada em
-- produção (confirmado por introspecção direta do schema vivo: colunas, constraints e assinaturas
-- de função abaixo são idênticas ao que já está em produção), quebrando a reprodutibilidade do
-- histórico — um ambiente criado a partir da produção real + o arquivo reescrito tentava recriar
-- sc_advertiser_plan já existente (42P07). Restaurado ao conteúdo original, byte a byte igual ao
-- que já está aplicado. A evolução para o sistema de quatro tiers (básico/premium/destaque) e
-- vigência de assinatura, necessária para o backend financeiro (Ordens 11-13), passa a viver em
-- 20261228130100_plan_tier_expansion_for_financial_backend.sql, como ALTER incremental sobre este
-- schema, nunca como reescrita de uma migration já aplicada.

create table public.sc_advertiser_plan (
  user_id uuid primary key references auth.users(id) on delete cascade,
  tier text not null default 'gratuito' check (tier in ('gratuito','premium')),
  tier_granted_at timestamptz not null default now(),
  tier_granted_by uuid references auth.users(id),
  tier_expires_at timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.sc_advertiser_plan enable row level security;
revoke all on public.sc_advertiser_plan from anon, authenticated;
grant select on public.sc_advertiser_plan to authenticated;
create policy plan_owner_read on public.sc_advertiser_plan
  for select to authenticated using (user_id = (select auth.uid()));
-- escrita só via sc_admin_set_advertiser_tier() abaixo (staff-only).

create table public.sc_plan_media_quota (
  tier text primary key check (tier in ('gratuito','premium')),
  max_photos int not null check (max_photos >= 0),
  max_videos int not null check (max_videos >= 0),
  updated_at timestamptz not null default now()
);
alter table public.sc_plan_media_quota enable row level security;
revoke all on public.sc_plan_media_quota from anon, authenticated;
-- Intencionalmente vazia: nenhuma linha para 'gratuito'/'premium' é inserida por esta migration.

create or replace function public.sc_admin_set_advertiser_tier(p_user_id uuid, p_tier text, p_expires_at timestamptz default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or coalesce((select auth.jwt()->>'aal'),'') <> 'aal2' or not public.sc_is_staff() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_tier not in ('gratuito','premium') then
    raise exception 'invalid tier' using errcode = '22023';
  end if;
  insert into public.sc_advertiser_plan(user_id, tier, tier_granted_by, tier_expires_at, updated_at)
  values (p_user_id, p_tier, auth.uid(), p_expires_at, now())
  on conflict (user_id) do update set
    tier = excluded.tier,
    tier_granted_by = excluded.tier_granted_by,
    tier_granted_at = now(),
    tier_expires_at = excluded.tier_expires_at,
    updated_at = now();
end;
$$;
revoke all on function public.sc_admin_set_advertiser_tier(uuid,text,timestamptz) from public, anon;
grant execute on function public.sc_admin_set_advertiser_tier(uuid,text,timestamptz) to authenticated;

create or replace function public.sc_my_plan()
returns table(tier text, tier_expires_at timestamptz, effective_tier text)
language sql stable security definer set search_path = '' as $$
  select
    coalesce(p.tier, 'gratuito'),
    p.tier_expires_at,
    case
      when p.tier is null or p.tier = 'gratuito' then 'gratuito'
      when p.tier_expires_at is not null and p.tier_expires_at < now() then 'gratuito'
      else p.tier
    end
  from (select auth.uid() as uid) u
  left join public.sc_advertiser_plan p on p.user_id = u.uid
$$;
revoke all on function public.sc_my_plan() from public, anon;
grant execute on function public.sc_my_plan() to authenticated;

-- Expiração é avaliada em tempo real na própria checagem (tier_expires_at < now()), então não é
-- preciso nenhum job periódico para "rebaixar" um plano vencido.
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
