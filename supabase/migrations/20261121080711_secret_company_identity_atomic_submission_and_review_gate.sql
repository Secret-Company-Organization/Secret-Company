-- RECONSTRUCTED from supabase_migrations.schema_migrations.statements. Already live; do not reapply.
-- See docs/migrations-reconciliation-45.md.
create unique index if not exists sc_identity_one_document_per_side on public.sc_identity_documents(user_id,document_side);
create policy "identity storage owner cleanup pending" on storage.objects for delete to authenticated using(bucket_id='secret-identity-documents' and (storage.foldername(name))[1]=(select auth.uid())::text and exists(select 1 from public.identity_verification_requests r where r.user_id=(select auth.uid()) and r.status='pending'));
create policy "identity document owner cleanup pending" on public.sc_identity_documents for delete to authenticated using(user_id=(select auth.uid()) and exists(select 1 from public.identity_verification_requests r where r.user_id=(select auth.uid()) and r.status='pending'));
grant delete on public.sc_identity_documents to authenticated;
create or replace function public.sc_submit_identity_documents()
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare v_user uuid:=auth.uid();
begin
 if v_user is null then raise exception 'login required' using errcode='42501'; end if;
 perform 1 from public.identity_verification_requests where user_id=v_user and status='pending' for update;
 if not found then raise exception 'pending request required'; end if;
 if (select count(distinct d.document_side) from public.sc_identity_documents d join storage.objects o on o.bucket_id='secret-identity-documents' and o.name=d.storage_path where d.user_id=v_user)<>2 then raise exception 'front and back required'; end if;
 update public.identity_verification_requests set status='under_review',submitted_at=now() where user_id=v_user;
 return jsonb_build_object('status','under_review');
end $$;
revoke execute on function public.sc_submit_identity_documents() from public,anon;
grant execute on function public.sc_submit_identity_documents() to authenticated;
create or replace function public.sc_review_advertiser(p_user_id uuid,p_decision text,p_age_verified boolean default false,p_identity_verified boolean default false)
returns void language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or not public.sc_is_staff() then raise exception 'not authorized' using errcode='42501'; end if;
 if p_decision not in ('approved','rejected') then raise exception 'invalid decision'; end if;
 if p_decision='approved' then
  if not(p_age_verified and p_identity_verified) then raise exception 'age and identity confirmation required'; end if;
  if not exists(select 1 from public.identity_verification_requests where user_id=p_user_id and status='under_review') then raise exception 'submitted verification required'; end if;
  if not exists(select 1 from public.sc_identity_documents d join storage.objects o on o.bucket_id='secret-identity-documents' and o.name=d.storage_path where d.user_id=p_user_id and d.document_side='front')
   or not exists(select 1 from public.sc_identity_documents d join storage.objects o on o.bucket_id='secret-identity-documents' and o.name=d.storage_path where d.user_id=p_user_id and d.document_side='back')
   then raise exception 'front and back required'; end if;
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
