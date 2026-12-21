-- Corrective migration for issue #6, requested by the integrator on PR #8.
-- Does NOT rewrite or re-apply the historical migration
-- 20261220223010_protect_sensitive_catalog_attributes.sql -- that file's own
-- comment ("profile_category gets the same protection as race_color... body_type
-- stays as an ordinary public attribute") describes the state at the time it was
-- written and no longer reflects the full picture after this migration: see
-- memory/CLAUDE_LOG.md for the note that the historical comment is superseded.
--
-- Three problems fixed here, file only -- not applied to any database by this
-- task:
--
-- 1. sc_set_advertiser_sensitive_attribute wrote the advertiser's self-reported
--    value straight into the PUBLISHED sc_public_listings row the moment consent
--    existed, with no staff moderation step at all -- consent alone published the
--    value. race_color/profile_category now stage into a pending column on
--    sc_sensitive_attribute_consent (private, not on sc_public_listings) and only
--    reach the public listing through a new staff-only publish function, the same
--    aal2 + sc_is_staff() pattern already used elsewhere. This does not reopen the
--    anon/authenticated table-wide SELECT closed in issue #6, and does not grant
--    anon anything new.
-- 2. sc_set_advertiser_sensitive_attribute read consent with a SELECT and wrote
--    with a separate UPDATE afterwards -- a consent revocation racing between
--    those two statements could let a value be written after consent was
--    withdrawn. The check is now part of the same UPDATE's WHERE clause, so the
--    write only happens if consent is still present at the moment of that single
--    atomic statement.
-- 3. Revoking consent (sc_set_sensitive_attribute_consent with p_consent=false)
--    already cleared the published value, but not the pending (unmoderated) one --
--    a pending value could survive a revocation and still get approved later even
--    though consent had been withdrawn in between. Revocation now clears both the
--    pending and the published value in the same statement set, and the publish
--    function re-checks consent is still active before copying pending to public,
--    so consent never "substitutes" for staff review and a revoked field can never
--    be published.
--
-- Revised 21/12/2026 per a second round of integrator corrections:
-- 4. `p_field not in (...)` is false-negative on a NULL p_field in plpgsql (a NULL
--    comparison makes the whole IF condition NULL, which does not raise) -- all
--    three functions now check `p_field is null or p_field not in (...)` so a NULL
--    field is always rejected explicitly instead of silently falling through to
--    whichever branch `p_field = 'race_color'` happens to evaluate as.
-- 5. sc_admin_publish_sensitive_attribute copied whatever was in the pending
--    column at call time, with no check that it is the exact value staff actually
--    reviewed -- a self-report edited between review and publish could be
--    published unreviewed. It now takes p_expected_value and only publishes when
--    the pending column still holds exactly that value, mirroring the draft
--    version pin added to sc_admin_publish_advertiser_revision for issue #1.
-- 6. Lock ordering: the revocation path in sc_set_sensitive_attribute_consent
--    locks the sc_sensitive_attribute_consent row before the sc_public_listings
--    row (update consent, then update the listing). sc_admin_publish_sensitive_
--    attribute previously locked sc_public_listings first (via UPDATE ... FROM)
--    and sc_sensitive_attribute_consent second (the pending-value clear) -- the
--    reverse order, which can deadlock against a concurrent revocation on the
--    same advertiser. It now consumes (locks and clears) the pending value on
--    sc_sensitive_attribute_consent first, then updates sc_public_listings
--    second, matching the revocation path's order.

alter table public.sc_sensitive_attribute_consent
 add column if not exists race_color_pending_value text,
 add column if not exists profile_category_pending_value text;

create or replace function public.sc_set_advertiser_sensitive_attribute(p_field text, p_value text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
 if auth.uid() is null then raise exception 'login required' using errcode='42501'; end if;
 if p_field is null or p_field not in ('race_color','profile_category') then raise exception 'invalid field' using errcode='22023'; end if;
 if coalesce(length(btrim(p_value)),0) not between 1 and 80 then
  raise exception 'invalid value' using errcode='22023';
 end if;

 if p_field = 'race_color' then
  update public.sc_sensitive_attribute_consent
   set race_color_pending_value = btrim(p_value)
   where user_id = auth.uid() and race_color_consented_at is not null;
 else
  update public.sc_sensitive_attribute_consent
   set profile_category_pending_value = btrim(p_value)
   where user_id = auth.uid() and profile_category_consented_at is not null;
 end if;
 if not found then
  raise exception 'consent required before setting %', p_field using errcode='42501';
 end if;
end;
$$;
revoke all on function public.sc_set_advertiser_sensitive_attribute(text,text) from public, anon;
grant execute on function public.sc_set_advertiser_sensitive_attribute(text,text) to authenticated;

create or replace function public.sc_set_sensitive_attribute_consent(p_field text, p_consent boolean)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
 if auth.uid() is null then raise exception 'login required' using errcode='42501'; end if;
 if p_field is null or p_field not in ('race_color','profile_category') then raise exception 'invalid field' using errcode='22023'; end if;
 if p_consent is null then raise exception 'invalid consent value' using errcode='22023'; end if;

 insert into public.sc_sensitive_attribute_consent(user_id) values (auth.uid())
  on conflict (user_id) do nothing;

 if p_field = 'race_color' then
  update public.sc_sensitive_attribute_consent
   set race_color_consented_at = case when p_consent then now() else null end,
       race_color_pending_value = case when p_consent then race_color_pending_value else null end
   where user_id = auth.uid();
  if not p_consent then
   update public.sc_public_listings set race_color = null where advertiser_id = auth.uid();
  end if;
 else
  update public.sc_sensitive_attribute_consent
   set profile_category_consented_at = case when p_consent then now() else null end,
       profile_category_pending_value = case when p_consent then profile_category_pending_value else null end
   where user_id = auth.uid();
  if not p_consent then
   update public.sc_public_listings set profile_category = null where advertiser_id = auth.uid();
  end if;
 end if;
end;
$$;
revoke all on function public.sc_set_sensitive_attribute_consent(text,boolean) from public, anon;
grant execute on function public.sc_set_sensitive_attribute_consent(text,boolean) to authenticated;

-- Staff-only: moderates and publishes a pending sensitive attribute.
-- p_expected_value pins the exact value staff reviewed: it is only published
-- if the pending column still holds exactly that value at the moment of this
-- call (never trust a stale read from whenever the value was staged, and never
-- publish a self-report edited after it was reviewed). Locks/consumes the
-- sc_sensitive_attribute_consent row first and the sc_public_listings row
-- second -- the same order sc_set_sensitive_attribute_consent's revocation path
-- uses -- so a concurrent publish and a concurrent revocation on the same
-- advertiser cannot deadlock against each other.
create or replace function public.sc_admin_publish_sensitive_attribute(
 p_user_id uuid, p_field text, p_expected_value text
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
 v_rows int;
begin
 if coalesce((select auth.jwt()->>'aal'),'')<>'aal2' or not public.sc_is_staff() then
  raise exception 'not authorized' using errcode='42501';
 end if;
 if p_user_id is null or p_field is null or p_field not in ('race_color','profile_category')
    or p_expected_value is null then
  raise exception 'invalid input' using errcode='22023';
 end if;

 if p_field = 'race_color' then
  update public.sc_sensitive_attribute_consent
  set race_color_pending_value = null
  where user_id = p_user_id
   and race_color_consented_at is not null
   and race_color_pending_value = p_expected_value;
 else
  update public.sc_sensitive_attribute_consent
  set profile_category_pending_value = null
  where user_id = p_user_id
   and profile_category_consented_at is not null
   and profile_category_pending_value = p_expected_value;
 end if;
 get diagnostics v_rows = row_count;
 if v_rows = 0 then
  raise exception 'Pending value changed or consent revoked since review; reload and review again' using errcode='40001';
 end if;

 if p_field = 'race_color' then
  update public.sc_public_listings set race_color = p_expected_value, updated_at = clock_timestamp()
  where advertiser_id = p_user_id;
 else
  update public.sc_public_listings set profile_category = p_expected_value, updated_at = clock_timestamp()
  where advertiser_id = p_user_id;
 end if;
 get diagnostics v_rows = row_count;
 if v_rows = 0 then
  raise exception 'no published listing found for this advertiser' using errcode='P0002';
 end if;
end;
$$;
revoke all on function public.sc_admin_publish_sensitive_attribute(uuid,text,text) from public, anon;
grant execute on function public.sc_admin_publish_sensitive_attribute(uuid,text,text) to authenticated;
