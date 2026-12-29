-- RECONSTRUCTED from supabase_migrations.schema_migrations.statements. Already live; do not reapply.
-- See docs/migrations-reconciliation-45.md.
drop policy if exists "identity documents owner insert" on public.sc_identity_documents;
create policy "identity documents owner insert" on public.sc_identity_documents for insert to authenticated with check(
 user_id=(select auth.uid()) and
 exists(select 1 from public.identity_verification_requests r where r.user_id=(select auth.uid()) and r.status='pending') and
 exists(select 1 from storage.objects o where o.bucket_id='secret-identity-documents' and o.name=storage_path and (storage.foldername(o.name))[1]=(select auth.uid())::text)
);
drop policy if exists "identity storage applicant upload" on storage.objects;
create policy "identity storage applicant upload" on storage.objects for insert to authenticated with check(
 bucket_id='secret-identity-documents' and (storage.foldername(name))[1]=(select auth.uid())::text and
 exists(select 1 from public.identity_verification_requests r where r.user_id=(select auth.uid()) and r.status='pending')
);
