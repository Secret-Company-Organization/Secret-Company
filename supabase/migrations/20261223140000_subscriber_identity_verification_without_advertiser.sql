-- Issue #23: an authenticated subscriber cannot request identity/age
-- verification without becoming an advertiser applicant. Two root causes,
-- both fixed here, without touching the advertiser flow
-- (sc_review_advertiser, sc_admin_approve_documents, sc_admin_document_queue
-- stay byte-for-byte unchanged):
--
-- 1) public.identity_verification_requests has no INSERT grant to
--    `authenticated` at all today -- its own "verification owner submit"
--    RLS policy is unreachable for every account, advertiser applicants
--    included. This is a pre-existing gap, not something this migration
--    changes for the advertiser path: an advertiser applicant gets the same
--    INSERT their flow already assumed, now actually usable.
-- 2) that policy's WITH CHECK additionally required an existing
--    advertiser_applications row, which a subscriber who never applied as
--    advertiser cannot have. Removing that clause lets any authenticated
--    user request their own verification -- still exactly one row per
--    user_id (existing unique(user_id) constraint, untouched), still
--    status='pending' only, still their own row only.
--
-- Staff-only review of a standalone (non-advertiser-linked) request gets its
-- own queue and decision function, mirroring sc_admin_document_queue /
-- sc_review_advertiser's own checks (staff + aal2, front+back documents
-- present before approval, both age and identity explicitly confirmed by
-- staff before approval) but explicitly refusing any user who currently has
-- a pending/approved advertiser_applications row -- that case keeps going
-- through the existing advertiser-only functions, untouched. Approving or
-- rejecting here never creates, approves or publishes an advertiser
-- application, and never enables any restricted feature; it only records
-- the same sc_identity_reviews fact the advertiser path already records,
-- and only after an actual staff documentary review decision.
--
-- Resubmission after rejection: no function previously existed to move a
-- rejected request back to 'pending' (the unique(user_id) constraint rules
-- out a second INSERT as the way to retry). sc_resubmit_identity_verification()
-- does that, for the request's own owner only, only from 'rejected', so a
-- rejected applicant can submit new documents instead of being stuck.

grant insert on public.identity_verification_requests to authenticated;

drop policy if exists "verification owner submit" on public.identity_verification_requests;
create policy "verification owner submit" on public.identity_verification_requests
  for insert to authenticated
  with check (
    (select auth.uid()) = user_id
    and status = 'pending'
  );

create or replace function public.sc_resubmit_identity_verification()
returns jsonb
language plpgsql
security definer
set search_path = 'public', 'pg_temp'
as $function$
declare v_user uuid := auth.uid();
begin
  if v_user is null then raise exception 'login required' using errcode='42501'; end if;
  update public.identity_verification_requests
    set status = 'pending', submitted_at = now(), reviewed_at = null
    where user_id = v_user and status = 'rejected';
  if not found then raise exception 'rejected request required'; end if;
  return jsonb_build_object('status', 'pending');
end
$function$;

revoke all on function public.sc_resubmit_identity_verification() from public, anon;
grant execute on function public.sc_resubmit_identity_verification() to authenticated;

create or replace function public.sc_admin_identity_verification_queue()
returns table(user_id uuid)
language plpgsql
stable security definer
set search_path to ''
as $function$
begin
  if (select auth.uid()) is null or coalesce((select auth.jwt()->>'aal'), '') <> 'aal2'
     or not public.sc_is_staff() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  return query
    select r.user_id from public.identity_verification_requests r
    where r.status = 'under_review'
      and not exists (
        select 1 from public.advertiser_applications a
        where a.user_id = r.user_id and a.status in ('pending', 'approved')
      )
    order by r.submitted_at, r.user_id limit 50;
end;
$function$;

revoke all on function public.sc_admin_identity_verification_queue() from public, anon;
grant execute on function public.sc_admin_identity_verification_queue() to authenticated;

create or replace function public.sc_admin_decide_identity_verification(
  p_user_id uuid,
  p_decision text,
  p_age_verified boolean default false,
  p_identity_verified boolean default false
)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if (select auth.uid()) is null or coalesce((select auth.jwt()->>'aal'), '') <> 'aal2'
     or not public.sc_is_staff() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_decision not in ('approved', 'rejected') then
    raise exception 'invalid decision';
  end if;
  if exists (
    select 1 from public.advertiser_applications a
    where a.user_id = p_user_id and a.status in ('pending', 'approved')
  ) then
    raise exception 'advertiser review required' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.identity_verification_requests
    where user_id = p_user_id and status = 'under_review'
  ) then
    raise exception 'submitted verification required';
  end if;
  if p_decision = 'approved' then
    if not (p_age_verified and p_identity_verified) then
      raise exception 'age and identity confirmation required';
    end if;
    if not exists (select 1 from public.sc_identity_documents d join storage.objects o on o.bucket_id = 'secret-identity-documents' and o.name = d.storage_path where d.user_id = p_user_id and d.document_side = 'front')
       or not exists (select 1 from public.sc_identity_documents d join storage.objects o on o.bucket_id = 'secret-identity-documents' and o.name = d.storage_path where d.user_id = p_user_id and d.document_side = 'back')
    then
      raise exception 'front and back required';
    end if;
  end if;
  insert into public.sc_identity_reviews(user_id, age_verified, identity_verified, verified_at, verified_by)
  values (p_user_id, p_age_verified, p_identity_verified, case when p_decision = 'approved' then now() else null end, (select auth.uid()))
  on conflict (user_id) do update set
    age_verified = excluded.age_verified,
    identity_verified = excluded.identity_verified,
    verified_at = excluded.verified_at,
    verified_by = excluded.verified_by,
    updated_at = now();
  update public.identity_verification_requests
    set status = case when p_decision = 'approved' then 'approved' else 'rejected' end,
        reviewed_at = now()
    where user_id = p_user_id;
end;
$function$;

revoke all on function public.sc_admin_decide_identity_verification(uuid, text, boolean, boolean) from public, anon;
grant execute on function public.sc_admin_decide_identity_verification(uuid, text, boolean, boolean) to authenticated;
