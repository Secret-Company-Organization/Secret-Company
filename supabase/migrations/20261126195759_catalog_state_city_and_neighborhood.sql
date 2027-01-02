alter table public.advertiser_drafts
 add column state_code text check (state_code in ('AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO')),
 add column neighborhood text check (char_length(neighborhood)<=80);
alter table public.sc_public_listings
 add column state_code text check (state_code in ('AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO')),
 add column neighborhood text check (char_length(neighborhood)<=80);
grant select(state_code,neighborhood),insert(state_code,neighborhood),update(state_code,neighborhood) on public.advertiser_drafts to authenticated;
grant select(state_code,neighborhood) on public.sc_public_listings to anon,authenticated;

update public.advertiser_drafts set state_code='SP' where lower(btrim(city)) in ('são paulo','sao paulo','são paulo - sp','sao paulo - sp');
update public.sc_public_listings set state_code='SP' where lower(btrim(city)) in ('são paulo','sao paulo','são paulo - sp','sao paulo - sp');

create function sc_private.copy_listing_location()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if new.published then
  select d.state_code,d.neighborhood into new.state_code,new.neighborhood
  from public.advertiser_drafts d where d.user_id=new.advertiser_id and d.review_status='approved';
 end if;
 return new;
end $$;
create trigger sc_copy_listing_location before insert or update of city,published_at
 on public.sc_public_listings for each row execute function sc_private.copy_listing_location();
create index sc_public_listings_location_idx on public.sc_public_listings (state_code,city,neighborhood) where published;

create function public.sc_catalog_locations(p_state text,p_city text default null)
returns table(city text,neighborhood text) language sql stable security invoker set search_path='' as $$
 select distinct l.city,case when p_city is not null then l.neighborhood end
 from public.sc_public_listings l
 where l.published and l.state_code=p_state and (p_city is null or lower(l.city)=lower(p_city))
 order by 1,2
$$;
revoke all on function public.sc_catalog_locations(text,text) from public;
grant execute on function public.sc_catalog_locations(text,text) to anon,authenticated;
