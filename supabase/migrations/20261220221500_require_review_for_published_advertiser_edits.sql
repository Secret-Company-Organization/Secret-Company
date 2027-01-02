-- Fixes finding #3 from the 20/12/2026 audit (issue #1): sc_save_advertiser_revision
-- (20261128140155) silently kept review_status='approved' and republished edited
-- text (stage name, displayed age, city, bio, etc.) straight to the public catalog
-- whenever the advertiser already had a published listing, with no staff review and
-- no audit trail of the new content. This migration removes that self-approval path
-- and adds an explicit staff action to publish a reviewed revision, mirroring the
-- aal2 + sc_is_staff() pattern already used by sc_admin_approve_documents and
-- sc_review_media. Not applied to any database by this task; file only.
--
-- Revised 20/12/2026 per the integrator's requested corrections on PR #8:
-- (1) a rejected revision must be able to return to 'draft' so it can be corrected
-- and resubmitted via the existing sc_submit_advertiser_draft() path -- the first
-- version of this fix only special-cased 'approved' and left 'rejected' stuck
-- forever; (2) the staff publish step must pin the exact draft version it reviewed
-- (optimistic concurrency) so a revision edited after review is never published
-- unreviewed, and must fail the whole operation atomically -- never leave
-- review_status='approved' with no matching public listing actually updated.
--
-- Revised again 21/12/2026: the approval step only accepted review_status=
-- 'submitted', but a draft can also sit in 'under_review' (sc_review_draft
-- already treats submitted/under_review as the same pending-decision state) --
-- a revision a staff member had already marked under_review could never be
-- approved/published through this function. Now accepts either.

create or replace function public.sc_save_advertiser_revision(
 p_expected_update timestamptz, p_expected_status text,
 p_stage_name text, p_age smallint, p_city text, p_state text,
 p_neighborhood text, p_bio text, p_availability text, p_contact text
)
returns void
language plpgsql security definer set search_path=''
as $$
declare
 owner_id uuid := auth.uid();
begin
 if owner_id is null then raise exception 'login required' using errcode='42501'; end if;
 if coalesce(length(btrim(p_stage_name)),0) not between 2 and 70
    or coalesce(length(btrim(p_city)),0) not between 2 and 80
    or coalesce(length(btrim(p_neighborhood)),0) not between 2 and 80
    or p_state is null or p_age is null or p_age not between 18 and 120 then
  raise exception 'invalid profile details' using errcode='22023';
 end if;

 -- An edit to a profile that was already approved must go back through staff
 -- review before it reaches the public listing; it no longer self-approves.
 -- A rejected revision returns to 'draft' so it can be corrected and resubmitted
 -- through the existing submit flow. A draft that is still submitted/under_review
 -- keeps its own status (no reset, no shortcut) so in-flight review is undisturbed.
 update public.advertiser_drafts d
 set stage_name=btrim(p_stage_name),displayed_age=p_age,city=btrim(p_city),
     state_code=p_state,neighborhood=btrim(p_neighborhood),bio=coalesce(p_bio,''),
     availability=coalesce(p_availability,''),contact_preference=p_contact,
     updated_at=clock_timestamp(),
     review_status=case
      when d.review_status in ('submitted','under_review') then d.review_status
      when d.review_status='approved' then 'submitted'
      else 'draft'
     end
 where d.user_id=owner_id and d.updated_at=p_expected_update and d.review_status=p_expected_status;
 if not found then raise exception 'Profile changed. Reload it before saving.' using errcode='40001'; end if;
end;
$$;

-- Staff-only: publishes a reviewed draft revision to the already-published public
-- listing. p_expected_draft_updated pins the exact draft version that was reviewed:
-- if the advertiser edited the draft again after review (updated_at no longer
-- matches), the approval step fails and nothing is published, instead of silently
-- publishing content staff never actually reviewed. The approval and the public
-- listing update happen in the same transaction: if the eligible published listing
-- cannot be found and updated, the whole call fails and review_status is rolled
-- back to its previous value, rather than being left 'approved' with stale public
-- content.
create or replace function public.sc_admin_publish_advertiser_revision(
 p_user_id uuid, p_expected_draft_updated timestamptz
)
returns void
language plpgsql security definer set search_path=''
as $$
declare
 v_rows int;
begin
 if coalesce((select auth.jwt()->>'aal'),'')<>'aal2' or not public.sc_is_staff() then
  raise exception 'not authorized' using errcode='42501';
 end if;
 if p_user_id is null or p_expected_draft_updated is null then
  raise exception 'invalid input' using errcode='22023';
 end if;

 update public.advertiser_drafts
 set review_status='approved'
 where user_id=p_user_id and review_status in ('submitted','under_review') and updated_at=p_expected_draft_updated;
 if not found then
  raise exception 'Revision changed since review. Reload and review again.' using errcode='40001';
 end if;

 update public.sc_public_listings l
 set stage_name=d.stage_name,displayed_age=d.displayed_age,city=d.city,
     state_code=d.state_code,neighborhood=d.neighborhood,bio=d.bio,
     updated_at=clock_timestamp()
 from public.advertiser_drafts d
 where d.user_id=p_user_id and l.advertiser_id=p_user_id and l.published
  and d.updated_at=p_expected_draft_updated
  and exists(select 1 from public.advertiser_applications a where a.user_id=p_user_id and a.status='approved')
  and exists(select 1 from public.sc_identity_reviews r where r.user_id=p_user_id and r.age_verified and r.identity_verified and r.verified_at is not null);
 get diagnostics v_rows = row_count;
 if v_rows = 0 then
  raise exception 'No eligible published listing to update; aborting revision approval' using errcode='P0002';
 end if;
end;
$$;
revoke all on function public.sc_admin_publish_advertiser_revision(uuid, timestamptz) from public, anon;
grant execute on function public.sc_admin_publish_advertiser_revision(uuid, timestamptz) to authenticated;
