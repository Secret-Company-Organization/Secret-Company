-- Implements the revised fix for issue #6 (item 4 of the 20/12/2026 audit),
-- approved by Max: profile_category gets the same protection as race_color
-- (precautionary); body_type stays as an ordinary public attribute.
--
-- Root cause (confirmed against Postgres docs): sc_public_listings had a
-- table-level GRANT SELECT to anon/authenticated from its creation, which
-- covers every column automatically, including any added later. A
-- column-level REVOKE alone cannot undo that; the table-level grant must be
-- revoked and replaced with an explicit column allow-list.
--
-- Not applied to any database by this task; migration file only.

-- 1. Revoke the table-wide SELECT and re-grant an explicit, minimal column
-- list. cover_storage_path is excluded too: it is already served only
-- through sc_public_cover_source (service_role), and the table-wide grant
-- was bypassing that control for this column.
revoke select on public.sc_public_listings from anon, authenticated;

grant select (
 id, advertiser_id, stage_name, city, bio,
 published, published_at, created_at, updated_at,
 state_code, neighborhood, displayed_age,
 home_featured_position, home_featured_until,
 body_type
) on public.sc_public_listings to anon, authenticated;

-- 2. Consent for race_color and profile_category: specific per field,
-- auditable (timestamp, not just a column comment), and revocable
-- (revoking clears the stored value too, per LGPD art. 8 par. 5 / art. 18).
create table public.sc_sensitive_attribute_consent (
 user_id uuid primary key references auth.users(id) on delete cascade,
 race_color_consented_at timestamptz,
 profile_category_consented_at timestamptz
);
alter table public.sc_sensitive_attribute_consent enable row level security;
revoke all on public.sc_sensitive_attribute_consent from anon, authenticated;
grant select on public.sc_sensitive_attribute_consent to authenticated;
create policy consent_self_read on public.sc_sensitive_attribute_consent
 for select to authenticated using (user_id = (select auth.uid()));

-- Self-service only (auth.uid() = owner); staff never set consent for
-- someone else.
create or replace function public.sc_set_sensitive_attribute_consent(p_field text, p_consent boolean)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
 if auth.uid() is null then raise exception 'login required' using errcode='42501'; end if;
 if p_field not in ('race_color','profile_category') then raise exception 'invalid field' using errcode='22023'; end if;

 insert into public.sc_sensitive_attribute_consent(user_id) values (auth.uid())
  on conflict (user_id) do nothing;

 if p_field = 'race_color' then
  update public.sc_sensitive_attribute_consent
   set race_color_consented_at = case when p_consent then now() else null end
   where user_id = auth.uid();
  if not p_consent then
   update public.sc_public_listings set race_color = null where advertiser_id = auth.uid();
  end if;
 else
  update public.sc_sensitive_attribute_consent
   set profile_category_consented_at = case when p_consent then now() else null end
   where user_id = auth.uid();
  if not p_consent then
   update public.sc_public_listings set profile_category = null where advertiser_id = auth.uid();
  end if;
 end if;
end;
$$;
revoke all on function public.sc_set_sensitive_attribute_consent(text,boolean) from public, anon;
grant execute on function public.sc_set_sensitive_attribute_consent(text,boolean) to authenticated;

-- Sets the value itself; only works once consent for that field exists.
create or replace function public.sc_set_advertiser_sensitive_attribute(p_field text, p_value text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare consented boolean;
begin
 if auth.uid() is null then raise exception 'login required' using errcode='42501'; end if;
 if p_field not in ('race_color','profile_category') then raise exception 'invalid field' using errcode='22023'; end if;

 select (case when p_field = 'race_color' then race_color_consented_at else profile_category_consented_at end) is not null
  into consented
  from public.sc_sensitive_attribute_consent
  where user_id = auth.uid();

 if not coalesce(consented, false) then
  raise exception 'consent required before setting %', p_field using errcode='42501';
 end if;

 if p_field = 'race_color' then
  update public.sc_public_listings set race_color = p_value where advertiser_id = auth.uid();
 else
  update public.sc_public_listings set profile_category = p_value where advertiser_id = auth.uid();
 end if;
end;
$$;
revoke all on function public.sc_set_advertiser_sensitive_attribute(text,text) from public, anon;
grant execute on function public.sc_set_advertiser_sensitive_attribute(text,text) to authenticated;

-- Read path replacing the direct column grant removed in step 1: returns
-- race_color/profile_category only for the fields that advertiser has
-- consented to; null otherwise. authenticated only, for now (minimizes
-- exposure of sensitive data to anonymous visitors; revisit with
-- Max/legal if the catalog needs it for anon too).
create or replace function public.sc_public_listing_sensitive_attributes(p_listing_id uuid)
returns table(race_color text, profile_category text)
language sql stable security definer set search_path = ''
as $$
 select
  case when c.race_color_consented_at is not null then l.race_color end,
  case when c.profile_category_consented_at is not null then l.profile_category end
 from public.sc_public_listings l
 left join public.sc_sensitive_attribute_consent c on c.user_id = l.advertiser_id
 where l.id = p_listing_id and l.published
$$;
revoke all on function public.sc_public_listing_sensitive_attributes(uuid) from public, anon;
grant execute on function public.sc_public_listing_sensitive_attributes(uuid) to authenticated;
