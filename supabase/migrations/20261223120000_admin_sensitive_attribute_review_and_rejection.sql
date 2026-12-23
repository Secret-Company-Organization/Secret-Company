-- Complementary migration for issue #6, per PR #16 (Codex's staff review UI,
-- commit 99920f3) and Max's order on 23/12/2026. Does NOT touch any already
-- applied function or table definition -- adds two new, narrowly-scoped
-- staff-only functions only.
--
-- PR #16 found that the staff review UI cannot read a third party's pending
-- sensitive attribute: `consent_self_read` (20261220223010) only lets the
-- row's own owner read it, so a direct table read from staff returns nothing
-- for anyone else's row -- by design, not a bug. The fix is not to loosen the
-- table's own RLS/grants (that would be a broad read for every staff member
-- over every row, which this task explicitly forbids) but to add a SECURITY
-- DEFINER function that returns, for one named advertiser only, exactly the
-- columns a reviewer needs to decide -- the same narrow, single-row-scoped
-- pattern sc_admin_publish_sensitive_attribute itself already uses.
--
-- PR #16 also found no backend contract for rejecting a pending value (only
-- publishing existed). Rejection must never touch sc_public_listings --
-- any previously published value from an earlier, separate approval stays
-- untouched -- and, like publish, must pin the exact value staff reviewed
-- (p_expected_value) so a self-report edited between review and rejection
-- cannot silently invalidate the decision.
--
-- Corrected 23/12/2026 per Max: the project keeps a single administrative
-- profile, with no admin hierarchy or extra administrative restriction
-- beyond what was approved. The self-review guard first added here is
-- removed from both functions -- it was not part of the approved
-- requirements. MFA/AAL2, the staff-only gate, consent and the existing
-- data protections are all unchanged; only that extra check is gone. This
-- does not change sc_admin_publish_sensitive_attribute (already applied,
-- out of scope), which never had such a guard either.

-- Staff-only, read-only: the exact pending-review fields for one advertiser.
-- Grants no new table-level access -- sc_sensitive_attribute_consent's own
-- GRANT/RLS are unchanged by this migration; this function reads under its
-- own SECURITY DEFINER privilege and returns only these five columns for
-- the one p_user_id asked for, never a table-wide read.
create or replace function public.sc_admin_pending_sensitive_attributes(p_user_id uuid)
returns table(
 user_id uuid,
 race_color_pending_value text,
 profile_category_pending_value text,
 race_color_consented_at timestamptz,
 profile_category_consented_at timestamptz
)
language plpgsql stable security definer set search_path = ''
as $$
begin
 if coalesce((select auth.jwt()->>'aal'),'')<>'aal2' or not public.sc_is_staff() then
  raise exception 'not authorized' using errcode='42501';
 end if;
 if p_user_id is null then raise exception 'invalid input' using errcode='22023'; end if;

 return query
 select c.user_id, c.race_color_pending_value, c.profile_category_pending_value,
        c.race_color_consented_at, c.profile_category_consented_at
 from public.sc_sensitive_attribute_consent c
 where c.user_id = p_user_id;
end;
$$;
revoke all on function public.sc_admin_pending_sensitive_attributes(uuid) from public, anon;
grant execute on function public.sc_admin_pending_sensitive_attributes(uuid) to authenticated;

-- Staff-only: rejects a pending sensitive attribute. Mirrors sc_admin_
-- publish_sensitive_attribute's optimistic lock (p_expected_value) and
-- preconditions exactly, but only ever clears the pending column -- it never
-- writes to sc_public_listings, so a previously published value stays
-- untouched and rejection can never publish anything.
create or replace function public.sc_admin_reject_sensitive_attribute(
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
end;
$$;
revoke all on function public.sc_admin_reject_sensitive_attribute(uuid,text,text) from public, anon;
grant execute on function public.sc_admin_reject_sensitive_attribute(uuid,text,text) to authenticated;
