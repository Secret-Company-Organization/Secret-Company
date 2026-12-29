-- RECONSTRUCTED from supabase_migrations.schema_migrations.statements. Already live; do not reapply.
-- See docs/migrations-reconciliation-45.md.
create table if not exists public.sc_public_listings (
 id uuid primary key default gen_random_uuid(),
 advertiser_id uuid not null unique references auth.users(id) on delete cascade,
 stage_name text not null check (char_length(stage_name) between 2 and 70),
 city text not null check (char_length(city) between 2 and 80),
 bio text not null default '' check (char_length(bio)<=1000),
 cover_storage_path text,
 published boolean not null default false,
 published_at timestamptz,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 constraint publication_requires_date check (not published or published_at is not null)
);
alter table public.sc_public_listings enable row level security;
revoke all on public.sc_public_listings from anon, authenticated;
grant select on public.sc_public_listings to anon, authenticated;
create policy "public read only published listings" on public.sc_public_listings for select to anon,authenticated using (published = true);
comment on table public.sc_public_listings is 'Curated public snapshots. Only trusted backend can insert/update after independently confirming 18+, identity, profile and media moderation. Never auto-publish from drafts.';
