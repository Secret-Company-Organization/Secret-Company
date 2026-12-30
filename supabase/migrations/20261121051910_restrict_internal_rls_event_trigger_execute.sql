-- RECONSTRUCTED from supabase_migrations.schema_migrations.statements. Already live; do not reapply.
-- See docs/migrations-reconciliation-45.md.
revoke execute on function public.rls_auto_enable() from public, anon, authenticated;
