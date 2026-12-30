-- RECONSTRUCTED from supabase_migrations.schema_migrations.statements. Already live; do not reapply.
-- See docs/migrations-reconciliation-45.md.
create table public.advertiser_drafts (
 user_id uuid primary key references auth.users(id) on delete cascade,
 stage_name text not null default '' check (char_length(stage_name)<=70),
 city text not null default '' check (char_length(city)<=80),
 bio text not null default '' check (char_length(bio)<=1000),
 contact_preference text not null default 'platform' check(contact_preference in ('platform','whatsapp','email')),
 review_status text not null default 'draft' check(review_status in ('draft','submitted','under_review','approved','rejected')),
 updated_at timestamptz not null default now()
);
alter table public.advertiser_drafts enable row level security;
revoke all on public.advertiser_drafts from anon,authenticated;
grant select,insert on public.advertiser_drafts to authenticated;
grant update(stage_name,city,bio,contact_preference,updated_at) on public.advertiser_drafts to authenticated;
create policy "advertiser drafts own read" on public.advertiser_drafts for select to authenticated using ((select auth.uid())=user_id);
create policy "advertiser drafts own create" on public.advertiser_drafts for insert to authenticated with check ((select auth.uid())=user_id and review_status='draft' and exists(select 1 from public.advertiser_applications a where a.user_id=(select auth.uid())));
create policy "advertiser drafts own edit" on public.advertiser_drafts for update to authenticated using ((select auth.uid())=user_id and review_status='draft') with check ((select auth.uid())=user_id and review_status='draft');
comment on table public.advertiser_drafts is 'Private, unpublished advertiser draft. Status can only be changed by trusted backend. No public listing.';
