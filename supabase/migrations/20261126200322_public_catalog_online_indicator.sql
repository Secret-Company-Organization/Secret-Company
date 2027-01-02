create table sc_private.advertiser_presence (
 user_id uuid primary key references auth.users(id) on delete cascade,
 last_seen_at timestamptz not null
);
alter table sc_private.advertiser_presence enable row level security;
revoke all on sc_private.advertiser_presence from public, anon, authenticated;

create function public.sc_touch_advertiser_presence()
returns void language sql security definer set search_path='' as $$
 insert into sc_private.advertiser_presence(user_id,last_seen_at)
 select a.user_id,now() from public.advertiser_applications a
 where a.user_id=(select auth.uid()) and a.status in ('pending','approved')
 on conflict(user_id) do update set last_seen_at=excluded.last_seen_at
 where advertiser_presence.last_seen_at < now()-interval '25 seconds'
$$;
revoke all on function public.sc_touch_advertiser_presence() from public, anon;
grant execute on function public.sc_touch_advertiser_presence() to authenticated;

create function public.sc_catalog_online(p_ids uuid[])
returns table(listing_id uuid,is_online boolean)
language sql stable security definer set search_path='' as $$
 select l.id,coalesce(p.last_seen_at >= now()-interval '2 minutes',false)
 from public.sc_public_listings l
 left join sc_private.advertiser_presence p on p.user_id=l.advertiser_id
 where l.published and cardinality(p_ids)<=40 and l.id=any(p_ids)
$$;
revoke all on function public.sc_catalog_online(uuid[]) from public;
grant execute on function public.sc_catalog_online(uuid[]) to anon,authenticated;
