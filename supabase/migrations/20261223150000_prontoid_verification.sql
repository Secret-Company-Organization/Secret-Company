-- Issue #28: ProntoID age-estimation (subscriber) and KYC (companion) verification pipeline.
-- File only — NOT applied to any database by this task. Sandbox only; feature is off by
-- default at the application layer (apps/api/server.js). This migration does not touch
-- sc_identity_reviews, identity_verification_requests or any existing eligibility gate:
-- verified()/advertiserEligible() in apps/api/server.js are unchanged by this delivery.
-- Wiring ProntoID results into those gates is an explicit follow-up decision, not made here
-- (ROADMAP.md P2: unreviewed features stay disabled until a specific authorization).

create table public.sc_prontoid_verifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('subscriber_age','companion_kyc')),
  status text not null default 'pending'
    check (status in ('pending','approved','rejected','inconclusive','expired')),
  -- Random value we hand the provider as client_reference (never the real user id,
  -- so ProntoID cannot correlate our internal identifiers across services).
  client_reference text not null,
  -- Random CSRF-style value echoed back in the webhook; must match before any write applies.
  state text not null,
  -- Provider's own correlation id for this attempt: verification_token for age,
  -- request_id for KYC. Set right after the create-session call returns.
  provider_token text,
  expires_at timestamptz not null,
  age_verified boolean,
  identity_verified boolean,
  liveness_passed boolean,
  face_match_passed boolean,
  authenticity_passed boolean,
  age_value smallint check (age_value is null or (age_value >= 0 and age_value <= 150)),
  -- Idempotency key for providers that hand us a distinct event id (age API: evt_...).
  -- KYC does not document a per-delivery event id; its idempotency instead relies on the
  -- status='pending' guard on the apply-webhook UPDATE (once terminal, further deliveries
  -- of the same result are no-ops).
  provider_event_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz
);

comment on table public.sc_prontoid_verifications is
  'ProntoID verification attempts (subscriber age-estimation, companion KYC). No document images, '
  'no biometric templates, no raw provider payload are stored here — only booleans, an estimated age '
  'integer and status/correlation fields. Not read by any existing eligibility gate as of this migration.';

create unique index sc_prontoid_verifications_client_reference_key
  on public.sc_prontoid_verifications (client_reference);

create unique index sc_prontoid_verifications_provider_event_id_key
  on public.sc_prontoid_verifications (provider_event_id)
  where provider_event_id is not null;

create index sc_prontoid_verifications_user_kind_idx
  on public.sc_prontoid_verifications (user_id, kind, created_at desc);

-- Correction (integrator review on #28/PR #30): the pre-check in sc_create_prontoid_session()
-- alone is not atomic — two concurrent calls for the same (user_id, kind) can both pass the
-- "no pending row" check before either inserts, producing two pending rows. This partial unique
-- index is the actual concurrency guard: the predicate (status = 'pending') is a constant
-- expression, not time-based, so it is a valid immutable index predicate. The second of two
-- concurrent INSERTs now fails with unique_violation, caught below and turned into the same
-- "session already pending" error the pre-check already raises in the common (non-racing) case.
create unique index sc_prontoid_verifications_one_pending_per_kind
  on public.sc_prontoid_verifications (user_id, kind)
  where status = 'pending';

alter table public.sc_prontoid_verifications enable row level security;

-- Self-read only. No insert/update/delete policy exists for authenticated/anon: every write
-- goes through sc_create_prontoid_session() (security definer, bypasses RLS as table owner)
-- or through apps/api's service-role client (which bypasses RLS entirely) after verifying the
-- provider's webhook signature server-side. Anon has no access at all.
create policy "prontoid self read"
  on public.sc_prontoid_verifications
  for select
  to authenticated
  using (user_id = auth.uid());

revoke all on public.sc_prontoid_verifications from anon, authenticated;
grant select on public.sc_prontoid_verifications to authenticated;

-- Creates (or returns the still-pending) verification attempt for the caller. Fails closed on
-- duplicate attempts: an unexpired pending row is reused by apps/api re-reading the error detail
-- rather than silently issuing a second provider session; an already-approved kind refuses a new
-- attempt outright (age/identity results are treated as permanent in this delivery).
create or replace function public.sc_create_prontoid_session(p_kind text)
returns table (id uuid, client_reference text, state text, expires_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing public.sc_prontoid_verifications;
  v_client_reference text;
  v_state text;
  v_expires_at timestamptz := now() + interval '20 minutes';
  v_id uuid;
begin
  if auth.uid() is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_kind not in ('subscriber_age','companion_kyc') then
    raise exception 'invalid kind' using errcode = '22023';
  end if;

  select * into v_existing
  from public.sc_prontoid_verifications
  where user_id = auth.uid() and kind = p_kind and status = 'pending'
  order by created_at desc
  limit 1
  for update;

  if found then
    if v_existing.expires_at > now() then
      raise exception 'session already pending' using errcode = '55000';
    end if;
    update public.sc_prontoid_verifications
      set status = 'expired', updated_at = now()
      where sc_prontoid_verifications.id = v_existing.id;
  end if;

  if exists (
    select 1 from public.sc_prontoid_verifications
    where user_id = auth.uid() and kind = p_kind and status = 'approved'
  ) then
    raise exception 'already verified' using errcode = '55000';
  end if;

  v_client_reference := replace(gen_random_uuid()::text, '-', '');
  v_state := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');

  begin
    insert into public.sc_prontoid_verifications (user_id, kind, status, client_reference, state, expires_at)
    values (auth.uid(), p_kind, 'pending', v_client_reference, v_state, v_expires_at)
    returning sc_prontoid_verifications.id into v_id;
  exception when unique_violation then
    -- Lost the race against a concurrent call for the same (user_id, kind): the partial unique
    -- index sc_prontoid_verifications_one_pending_per_kind is what actually prevents a duplicate
    -- pending row here (the pre-check above is only a fast path, not a correctness guarantee).
    raise exception 'session already pending' using errcode = '55000';
  end;

  return query
    select v_id, v_client_reference, v_state, v_expires_at;
end;
$$;

revoke all on function public.sc_create_prontoid_session(text) from public;
grant execute on function public.sc_create_prontoid_session(text) to authenticated;

-- Own-user status read, latest attempt per kind. Never returns provider_token, state or
-- client_reference (correlation secrets stay server-side).
create or replace function public.sc_my_prontoid_status()
returns table (
  kind text,
  status text,
  age_verified boolean,
  identity_verified boolean,
  liveness_passed boolean,
  face_match_passed boolean,
  expires_at timestamptz,
  completed_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  return query
    select distinct on (v.kind)
      v.kind, v.status, v.age_verified, v.identity_verified, v.liveness_passed, v.face_match_passed,
      v.expires_at, v.completed_at
    from public.sc_prontoid_verifications v
    where v.user_id = auth.uid()
    order by v.kind, v.created_at desc;
end;
$$;

revoke all on function public.sc_my_prontoid_status() from public;
grant execute on function public.sc_my_prontoid_status() to authenticated;

-- Read-only admin status for a specific user, staff+AAL2 only (same guard pattern as every
-- other sc_admin_* function in this project). Never returns provider_token, state or
-- client_reference. "Differentiated by role": only staff (AAL2) can call this at all; there is
-- a single administrative profile in this project (see #6/#19 decisions), so no further
-- per-role field differentiation is implemented — flagged here in case Max wants more.
create or replace function public.sc_admin_prontoid_status(p_user_id uuid)
returns table (
  kind text,
  status text,
  age_verified boolean,
  identity_verified boolean,
  liveness_passed boolean,
  face_match_passed boolean,
  expires_at timestamptz,
  completed_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.jwt()->>'aal','aal1') <> 'aal2' then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if not public.sc_is_staff() then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  return query
    select distinct on (v.kind)
      v.kind, v.status, v.age_verified, v.identity_verified, v.liveness_passed, v.face_match_passed,
      v.expires_at, v.completed_at
    from public.sc_prontoid_verifications v
    where v.user_id = p_user_id
    order by v.kind, v.created_at desc;
end;
$$;

revoke all on function public.sc_admin_prontoid_status(uuid) from public;
grant execute on function public.sc_admin_prontoid_status(uuid) to authenticated;
