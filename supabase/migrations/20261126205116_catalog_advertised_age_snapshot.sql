alter table public.advertiser_drafts
 add column displayed_age smallint check (displayed_age between 18 and 120);
alter table public.sc_public_listings
 add column displayed_age smallint check (displayed_age between 18 and 120);
grant select(displayed_age),insert(displayed_age),update(displayed_age) on public.advertiser_drafts to authenticated;
grant select(displayed_age) on public.sc_public_listings to anon,authenticated;

create or replace function sc_private.copy_listing_location()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if new.published then
  select d.state_code,d.neighborhood,d.displayed_age
  into new.state_code,new.neighborhood,new.displayed_age
  from public.advertiser_drafts d where d.user_id=new.advertiser_id and d.review_status='approved';
 end if;
 return new;
end $$;
