create or replace function public.sc_auto_unpublish_ineligible()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  eligible boolean;
begin
  case tg_table_name
    when 'advertiser_applications' then
      eligible := new.status = 'approved';
    when 'sc_identity_reviews' then
      eligible := new.age_verified and new.identity_verified and new.verified_at is not null;
    when 'advertiser_drafts' then
      eligible := new.review_status = 'approved';
    else
      raise exception 'Unexpected eligibility source: %', tg_table_name;
  end case;

  if eligible is not true then
    update public.sc_public_listings
    set published = false, updated_at = now()
    where advertiser_id = new.user_id and published;
  end if;
  return new;
end;
$$;
