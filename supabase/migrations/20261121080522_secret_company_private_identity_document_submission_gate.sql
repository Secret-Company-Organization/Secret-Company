-- RECONSTRUCTED from supabase_migrations.schema_migrations.statements. Already live; do not reapply.
-- See docs/migrations-reconciliation-45.md.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('secret-identity-documents','secret-identity-documents',false,5242880,array['image/jpeg','image/png','image/webp'])
on conflict(id) do update set public=false,file_size_limit=5242880,allowed_mime_types=excluded.allowed_mime_types;
create table if not exists public.sc_identity_documents(
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references auth.users(id) on delete cascade,
 document_side text not null check(document_side in ('front','back')),
 storage_path text not null unique,
 created_at timestamptz not null default now(),
 check(storage_path like (user_id::text || '/%'))
);
create index if not exists sc_identity_docs_user on public.sc_identity_documents(user_id,created_at desc);
alter table public.sc_identity_documents enable row level security;
revoke all on public.sc_identity_documents from public,anon,authenticated;
grant select,insert on public.sc_identity_documents to authenticated;
create policy "identity documents owner insert" on public.sc_identity_documents for insert to authenticated with check(user_id=(select auth.uid()) and exists(select 1 from public.identity_verification_requests r where r.user_id=(select auth.uid()) and r.status in ('pending','rejected')));
create policy "identity documents owner read metadata" on public.sc_identity_documents for select to authenticated using(user_id=(select auth.uid()));
create policy "identity documents staff read metadata" on public.sc_identity_documents for select to authenticated using(public.sc_is_staff());
create policy "identity storage applicant upload" on storage.objects for insert to authenticated with check(bucket_id='secret-identity-documents' and (storage.foldername(name))[1]=(select auth.uid())::text and exists(select 1 from public.identity_verification_requests r where r.user_id=(select auth.uid()) and r.status in ('pending','rejected')));
create policy "identity storage applicant read" on storage.objects for select to authenticated using(bucket_id='secret-identity-documents' and (storage.foldername(name))[1]=(select auth.uid())::text);
create policy "identity storage staff read" on storage.objects for select to authenticated using(bucket_id='secret-identity-documents' and public.sc_is_staff());
create or replace function public.sc_review_advertiser(p_user_id uuid,p_decision text,p_age_verified boolean default false,p_identity_verified boolean default false)
returns void language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or not public.sc_is_staff() then raise exception 'not authorized' using errcode='42501'; end if;
 if p_decision not in ('approved','rejected') then raise exception 'invalid decision'; end if;
 if p_decision='approved' then
  if not(p_age_verified and p_identity_verified) then raise exception 'age and identity confirmation required'; end if;
  if not exists(select 1 from public.identity_verification_requests where user_id=p_user_id and status in ('pending','under_review')) then raise exception 'verification request missing'; end if;
  if not exists(select 1 from public.sc_identity_documents d join storage.objects o on o.bucket_id='secret-identity-documents' and o.name=d.storage_path where d.user_id=p_user_id and d.document_side='front')
   or not exists(select 1 from public.sc_identity_documents d join storage.objects o on o.bucket_id='secret-identity-documents' and o.name=d.storage_path where d.user_id=p_user_id and d.document_side='back')
   then raise exception 'front and back documents required'; end if;
 end if;
 insert into public.sc_identity_reviews(user_id,age_verified,identity_verified,verified_at,verified_by)
 values(p_user_id,p_age_verified,p_identity_verified,case when p_decision='approved' then now() else null end,auth.uid())
 on conflict(user_id) do update set age_verified=excluded.age_verified,identity_verified=excluded.identity_verified,verified_at=excluded.verified_at,verified_by=excluded.verified_by,updated_at=now();
 update public.advertiser_applications set status=p_decision,reviewed_at=now() where user_id=p_user_id;
 if not found then raise exception 'application missing'; end if;
 update public.identity_verification_requests set status=case when p_decision='approved' then 'approved' else 'rejected' end,reviewed_at=now() where user_id=p_user_id;
end $$;
revoke execute on function public.sc_review_advertiser(uuid,text,boolean,boolean) from public,anon;
grant execute on function public.sc_review_advertiser(uuid,text,boolean,boolean) to authenticated;
