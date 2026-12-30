-- RECONSTRUCTED from supabase_migrations.schema_migrations.statements. Already live; do not reapply.
-- See docs/migrations-reconciliation-45.md.
create policy "staff read all listings" on public.sc_public_listings for select to authenticated using (public.sc_is_staff());
