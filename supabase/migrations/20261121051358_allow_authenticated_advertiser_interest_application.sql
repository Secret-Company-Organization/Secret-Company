-- RECONSTRUCTED from supabase_migrations.schema_migrations.statements. Already live; do not reapply.
-- See docs/migrations-reconciliation-45.md.
grant insert (user_id) on public.advertiser_applications to authenticated; create policy "submit own pending advertiser interest" on public.advertiser_applications for insert to authenticated with check ((select auth.uid()) = user_id and status = 'pending' and reviewed_at is null);
