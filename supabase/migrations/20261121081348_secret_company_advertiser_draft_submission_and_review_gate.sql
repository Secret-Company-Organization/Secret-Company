-- RECONSTRUCTED from supabase_migrations.schema_migrations.statements. Already live; do not reapply.
-- See docs/migrations-reconciliation-45.md.
create or replace function public.sc_submit_advertiser_draft()
returns void language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null then raise exception 'login required' using errcode='42501'; end if;
 update public.advertiser_drafts d set review_status='submitted',updated_at=now()
 where d.user_id=auth.uid() and d.review_status='draft'
 and length(trim(d.stage_name))>=2 and length(trim(d.city))>=2
 and exists(select 1 from public.advertiser_applications a where a.user_id=auth.uid() and a.status='pending');
 if not found then raise exception 'save a valid draft before submitting'; end if;
end $$;
revoke execute on function public.sc_submit_advertiser_draft() from public,anon;
grant execute on function public.sc_submit_advertiser_draft() to authenticated;
create or replace function public.sc_review_draft(p_user_id uuid,p_decision text)
returns void language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or not public.sc_is_staff() then raise exception 'not authorized' using errcode='42501'; end if;
 if p_decision not in ('approved','rejected') then raise exception 'invalid decision'; end if;
 if p_decision='approved' and not exists(select 1 from public.advertiser_applications a join public.sc_identity_reviews v on v.user_id=a.user_id where a.user_id=p_user_id and a.status='approved' and v.age_verified and v.identity_verified and v.verified_at is not null) then raise exception 'verification and approval required'; end if;
 update public.advertiser_drafts set review_status=p_decision where user_id=p_user_id and review_status in ('submitted','under_review');
 if not found then raise exception 'submitted draft missing'; end if;
end $$;
revoke execute on function public.sc_review_draft(uuid,text) from public,anon;
grant execute on function public.sc_review_draft(uuid,text) to authenticated;
