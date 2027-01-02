-- RECONSTRUCTED from supabase_migrations.schema_migrations.statements. Already live; do not reapply.
-- See docs/migrations-reconciliation-45.md.
drop policy if exists "media owner remove pending" on public.advertiser_media;create policy "media owner remove" on public.advertiser_media for delete to authenticated using ((select auth.uid())=user_id);
