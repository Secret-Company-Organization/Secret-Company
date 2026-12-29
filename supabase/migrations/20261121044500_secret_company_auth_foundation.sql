-- RECONSTRUCTED from supabase_migrations.schema_migrations.statements (Supabase project mqtzyuusvninahljvvwf).
-- This migration was applied directly to the remote project on 2026-11-21, before supabase/migrations/
-- existed in this repository (first migration file was committed 2026-11-26). It is added here for
-- historical completeness only. DO NOT reapply: it is already live in production. See
-- docs/migrations-reconciliation-45.md for the full reconciliation report.

create table public.member_profiles (
 user_id uuid primary key references auth.users(id) on delete cascade,
 display_name text check (char_length(display_name) <= 80),
 account_type text not null default 'visitor' check (account_type in ('visitor','advertiser')),
 advertiser_status text not null default 'not_requested' check (advertiser_status in ('not_requested','pending','approved','rejected')),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 constraint advertiser_status_consistency check (account_type='advertiser' or advertiser_status='not_requested')
);
create table public.advertiser_applications (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references auth.users(id) on delete cascade,
 status text not null default 'pending' check (status in ('pending','approved','rejected')),
 submitted_at timestamptz not null default now(),
 reviewed_at timestamptz,
 unique(user_id)
);
create table public.admin_memberships (
 user_id uuid primary key references auth.users(id) on delete cascade,
 granted_at timestamptz not null default now()
);
alter table public.member_profiles enable row level security;
alter table public.advertiser_applications enable row level security;
alter table public.admin_memberships enable row level security;
revoke all on public.member_profiles,public.advertiser_applications,public.admin_memberships from anon;
grant select,update on public.member_profiles to authenticated;
grant select on public.advertiser_applications to authenticated;
create policy "read own member profile" on public.member_profiles for select to authenticated using ((select auth.uid())=user_id);
create policy "update own display name only by grant" on public.member_profiles for update to authenticated using ((select auth.uid())=user_id) with check ((select auth.uid())=user_id);
revoke update on public.member_profiles from authenticated;
grant update(display_name) on public.member_profiles to authenticated;
create policy "read own application" on public.advertiser_applications for select to authenticated using ((select auth.uid())=user_id);
create schema if not exists private;
create or replace function private.create_member_profile()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
 insert into public.member_profiles(user_id,display_name)
 values(new.id, left(coalesce(new.raw_user_meta_data->>'display_name',''),80));
 return new;
end; $$;
revoke all on function private.create_member_profile() from public,anon,authenticated;
create trigger secret_company_auth_signup after insert on auth.users
for each row execute function private.create_member_profile();
comment on table public.admin_memberships is 'Only privileged server-side operations may grant admin; no public insert policies.';
comment on table public.advertiser_applications is 'Applications are created and reviewed by trusted backend only; users can read own status.';
