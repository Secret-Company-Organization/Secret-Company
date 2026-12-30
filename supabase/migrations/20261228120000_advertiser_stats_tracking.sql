-- Issue #66 (item 3): estatísticas do acompanhante. Contadores reais, nunca fabricados — ficam
-- em zero até o frontend começar a chamar sc_track_profile_view()/sc_track_contact_click() e até
-- existirem favoritos/mensagens/solicitações reais. Nenhum valor é pré-semeado aqui.

create table public.sc_profile_interactions (
  id bigint generated always as identity primary key,
  listing_id uuid not null references public.sc_public_listings(id) on delete cascade,
  actor_id uuid references auth.users(id) on delete set null,
  kind text not null check (kind in ('view','contact_click')),
  created_at timestamptz not null default now()
);
create index sc_profile_interactions_listing_idx on public.sc_profile_interactions(listing_id, kind, created_at);
alter table public.sc_profile_interactions enable row level security;
revoke all on public.sc_profile_interactions from anon, authenticated;
-- Sem grant de select/insert direto: só é escrita pelas RPCs abaixo (security definer) e só é
-- lida, agregada, por sc_advertiser_stats() — nunca expõe actor_id ao anunciante.

create table public.sc_advertiser_favorites (
  subscriber_id uuid not null references auth.users(id) on delete cascade,
  listing_id uuid not null references public.sc_public_listings(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (subscriber_id, listing_id)
);
alter table public.sc_advertiser_favorites enable row level security;
revoke all on public.sc_advertiser_favorites from anon, authenticated;
grant select on public.sc_advertiser_favorites to authenticated;
create policy favorites_owner_read on public.sc_advertiser_favorites
  for select to authenticated using (subscriber_id = (select auth.uid()));
-- insert/delete só via sc_toggle_favorite() abaixo (mantém a validação — anúncio precisa existir
-- e estar publicado para ser favoritado — num único lugar).

create or replace function public.sc_track_profile_view(p_listing_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.sc_public_listings where id = p_listing_id and published) then
    return;
  end if;
  insert into public.sc_profile_interactions(listing_id, actor_id, kind)
  values (p_listing_id, auth.uid(), 'view');
end;
$$;
revoke all on function public.sc_track_profile_view(uuid) from public;
grant execute on function public.sc_track_profile_view(uuid) to anon, authenticated;

create or replace function public.sc_track_contact_click(p_listing_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not public.sc_is_verified_subscriber() then
    return;
  end if;
  if not exists (select 1 from public.sc_public_listings where id = p_listing_id and published) then
    return;
  end if;
  insert into public.sc_profile_interactions(listing_id, actor_id, kind)
  values (p_listing_id, auth.uid(), 'contact_click');
end;
$$;
revoke all on function public.sc_track_contact_click(uuid) from public, anon;
grant execute on function public.sc_track_contact_click(uuid) to authenticated;

create or replace function public.sc_toggle_favorite(p_listing_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_user uuid := auth.uid(); v_existed boolean;
begin
  if v_user is null then raise exception 'login required' using errcode = '42501'; end if;
  select exists(select 1 from public.sc_advertiser_favorites where subscriber_id = v_user and listing_id = p_listing_id)
    into v_existed;
  if v_existed then
    delete from public.sc_advertiser_favorites where subscriber_id = v_user and listing_id = p_listing_id;
    return false;
  end if;
  if not exists (select 1 from public.sc_public_listings where id = p_listing_id and published) then
    raise exception 'listing not available' using errcode = '22023';
  end if;
  insert into public.sc_advertiser_favorites(subscriber_id, listing_id) values (v_user, p_listing_id)
    on conflict do nothing;
  return true;
end;
$$;
revoke all on function public.sc_toggle_favorite(uuid) from public, anon;
grant execute on function public.sc_toggle_favorite(uuid) to authenticated;

create or replace function public.sc_my_favorites()
returns table(listing_id uuid, stage_name text, city text, cover_storage_path text, favorited_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select l.id, l.stage_name, l.city, l.cover_storage_path, f.created_at
  from public.sc_advertiser_favorites f
  join public.sc_public_listings l on l.id = f.listing_id
  where f.subscriber_id = (select auth.uid()) and l.published
  order by f.created_at desc
$$;
revoke all on function public.sc_my_favorites() from public, anon;
grant execute on function public.sc_my_favorites() to authenticated;

create or replace function public.sc_advertiser_stats()
returns table(
  views_total bigint, views_7d bigint, views_30d bigint,
  contact_clicks_total bigint, favorites_total bigint,
  messages_total bigint, conversations_total bigint,
  live_requests_total bigint
)
language plpgsql stable security definer set search_path = '' as $$
declare v_listing uuid;
begin
  select id into v_listing from public.sc_public_listings where advertiser_id = auth.uid();
  if v_listing is null then
    raise exception 'no listing for caller' using errcode = '22023';
  end if;
  return query
  select
    (select count(*) from public.sc_profile_interactions where listing_id = v_listing and kind = 'view'),
    (select count(*) from public.sc_profile_interactions where listing_id = v_listing and kind = 'view' and created_at >= now() - interval '7 days'),
    (select count(*) from public.sc_profile_interactions where listing_id = v_listing and kind = 'view' and created_at >= now() - interval '30 days'),
    (select count(*) from public.sc_profile_interactions where listing_id = v_listing and kind = 'contact_click'),
    (select count(*) from public.sc_advertiser_favorites where listing_id = v_listing),
    (select count(*) from public.sc_conversation_messages m join public.sc_conversations c on c.id = m.conversation_id where c.advertiser_id = auth.uid()),
    (select count(*) from public.sc_conversations where advertiser_id = auth.uid()),
    (select count(*) from public.sc_live_private_requests where advertiser_id = auth.uid());
end;
$$;
revoke all on function public.sc_advertiser_stats() from public, anon;
grant execute on function public.sc_advertiser_stats() to authenticated;
