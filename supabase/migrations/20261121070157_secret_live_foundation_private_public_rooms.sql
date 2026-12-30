-- RECONSTRUCTED from supabase_migrations.schema_migrations.statements. Already live; do not reapply.
-- See docs/migrations-reconciliation-45.md.
create table public.sc_live_rooms (
 id uuid primary key default gen_random_uuid(),
 advertiser_id uuid not null references auth.users(id),
 mode text not null check(mode in ('public','private')),
 status text not null default 'draft' check(status in ('draft','scheduled','live','paused','ended','blocked')),
 provider_room_name text unique,
 started_at timestamptz, ended_at timestamptz,
 created_at timestamptz not null default now(),
 check (ended_at is null or started_at is not null)
);
create unique index sc_live_one_active_room_per_advertiser on public.sc_live_rooms(advertiser_id) where status in ('scheduled','live','paused');
create table public.sc_live_private_requests (
 id uuid primary key default gen_random_uuid(),
 advertiser_id uuid not null references auth.users(id),
 viewer_id uuid not null references auth.users(id),
 room_id uuid references public.sc_live_rooms(id),
 status text not null default 'requested' check(status in ('requested','accepted','declined','cancelled','completed','expired')),
 requested_minutes integer not null check(requested_minutes between 5 and 240),
 created_at timestamptz not null default now(), responded_at timestamptz,
 check(advertiser_id <> viewer_id)
);
create unique index sc_live_one_open_private_request on public.sc_live_private_requests(advertiser_id) where status='accepted';
create table public.sc_live_participants (
 room_id uuid not null references public.sc_live_rooms(id) on delete cascade,
 user_id uuid not null references auth.users(id),
 role text not null check(role in ('host','viewer')),
 joined_at timestamptz not null default now(),
 left_at timestamptz,
 primary key(room_id,user_id)
);
create table public.sc_live_reports (
 id uuid primary key default gen_random_uuid(),
 room_id uuid not null references public.sc_live_rooms(id),
 reporter_id uuid not null references auth.users(id),
 reason text not null check(char_length(reason) between 5 and 500),
 status text not null default 'pending' check(status in ('pending','reviewing','resolved','dismissed')),
 created_at timestamptz not null default now()
);
create table public.sc_live_audit_events (
 id bigint generated always as identity primary key,
 room_id uuid references public.sc_live_rooms(id),
 actor_id uuid references auth.users(id),
 event_type text not null,
 occurred_at timestamptz not null default now(),
 details jsonb not null default '{}'::jsonb
);
alter table public.sc_live_rooms enable row level security;
alter table public.sc_live_private_requests enable row level security;
alter table public.sc_live_participants enable row level security;
alter table public.sc_live_reports enable row level security;
alter table public.sc_live_audit_events enable row level security;
revoke all on public.sc_live_rooms,public.sc_live_private_requests,public.sc_live_participants,public.sc_live_reports,public.sc_live_audit_events from anon,authenticated;
grant select on public.sc_live_rooms,public.sc_live_private_requests,public.sc_live_participants to authenticated;
create policy "host sees own rooms" on public.sc_live_rooms for select to authenticated using(advertiser_id=(select auth.uid()));
create policy "participants see own participation" on public.sc_live_participants for select to authenticated using(user_id=(select auth.uid()));
create policy "request participants read" on public.sc_live_private_requests for select to authenticated using(advertiser_id=(select auth.uid()) or viewer_id=(select auth.uid()));
comment on table public.sc_live_rooms is 'Secret Live foundation: server-managed only, no public room listing or media tokens until verification and API deployment.';
