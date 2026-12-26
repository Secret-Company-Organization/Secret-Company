create function public.sc_save_advertiser_revision(
 p_expected_update timestamptz, p_expected_status text,
 p_stage_name text, p_age smallint, p_city text, p_state text,
 p_neighborhood text, p_bio text, p_availability text, p_contact text
)
returns void
language plpgsql security definer set search_path=''
as $$
declare owner_id uuid := auth.uid();
begin
 if owner_id is null then raise exception 'login required' using errcode='42501'; end if;
 if coalesce(length(btrim(p_stage_name)),0) not between 2 and 70
    or coalesce(length(btrim(p_city)),0) not between 2 and 80
    or coalesce(length(btrim(p_neighborhood)),0) not between 2 and 80
    or p_state is null or p_age is null or p_age not between 18 and 120 then
  raise exception 'invalid profile details' using errcode='22023';
 end if;
 update public.advertiser_drafts
 set stage_name=btrim(p_stage_name),displayed_age=p_age,city=btrim(p_city),
     state_code=p_state,neighborhood=btrim(p_neighborhood),bio=coalesce(p_bio,''),
     availability=coalesce(p_availability,''),contact_preference=p_contact,
     updated_at=clock_timestamp(),review_status='draft'
 where user_id=owner_id and updated_at=p_expected_update and review_status=p_expected_status;
 if not found then raise exception 'Profile changed. Reload it before saving.' using errcode='40001'; end if;
end;
$$;
revoke all on function public.sc_save_advertiser_revision(timestamptz,text,text,smallint,text,text,text,text,text,text) from public,anon;
grant execute on function public.sc_save_advertiser_revision(timestamptz,text,text,smallint,text,text,text,text,text,text) to authenticated;

create or replace function public.sc_submit_advertiser_draft()
returns void language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null then raise exception 'login required' using errcode='42501'; end if;
 update public.advertiser_drafts d set review_status='submitted',updated_at=now()
 where d.user_id=auth.uid() and d.review_status='draft'
 and length(btrim(d.stage_name))>=2 and length(btrim(d.city))>=2
 and exists(select 1 from public.advertiser_applications a where a.user_id=d.user_id and a.status in ('pending','approved'));
 if not found then raise exception 'save a valid draft before submitting'; end if;
end $$;

create or replace function public.sc_auto_unpublish_ineligible()
returns trigger language plpgsql security definer set search_path='' as $$
declare eligible boolean;
begin
 case tg_table_name
  when 'advertiser_applications' then eligible := new.status='approved';
  when 'sc_identity_reviews' then eligible := new.age_verified and new.identity_verified and new.verified_at is not null;
  when 'advertiser_drafts' then
   -- The published snapshot remains approved while a new private revision is pending.
   eligible := new.review_status<>'rejected';
  else raise exception 'Unexpected eligibility source: %',tg_table_name;
 end case;
 if eligible is not true then
  update public.sc_public_listings set published=false,updated_at=now()
  where advertiser_id=new.user_id and published;
 end if;
 return new;
end $$;
