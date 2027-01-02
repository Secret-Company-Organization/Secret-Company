-- RECONSTRUCTED from supabase_migrations.schema_migrations.statements. Already live; do not reapply.
-- See docs/migrations-reconciliation-45.md.
revoke execute on function public.sc_is_staff() from public,anon; grant execute on function public.sc_is_staff() to authenticated;
