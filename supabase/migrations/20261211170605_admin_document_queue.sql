create or replace function public.sc_admin_document_queue()
returns table(user_id uuid)
language plpgsql stable security definer set search_path = ''
as $$
begin
 if (select auth.uid()) is null or coalesce((select auth.jwt()->>'aal'),'') <> 'aal2'
    or not public.sc_is_staff() then
  raise exception 'not authorized' using errcode='42501';
 end if;
 return query
  select r.user_id from public.identity_verification_requests r
  join public.advertiser_applications a using (user_id)
  where r.status='under_review' and a.status in ('pending','approved')
  order by r.submitted_at, r.user_id limit 50;
end;
$$;

create or replace function public.sc_admin_approve_documents(
 p_user_id uuid, p_age_verified boolean, p_identity_verified boolean
)
returns void
language plpgsql security invoker set search_path = ''
as $$
begin
 if (select auth.uid()) is null or coalesce((select auth.jwt()->>'aal'),'') <> 'aal2'
    or not public.sc_is_staff() then
  raise exception 'not authorized' using errcode='42501';
 end if;
 if not exists (select 1 from public.advertiser_applications a
                where a.user_id=p_user_id and a.status in ('pending','approved')) then
  raise exception 'application missing';
 end if;
 perform public.sc_review_advertiser(p_user_id,'approved',p_age_verified,p_identity_verified);
end;
$$;

revoke all on function public.sc_admin_document_queue() from public, anon;
grant execute on function public.sc_admin_document_queue() to authenticated;
revoke all on function public.sc_admin_approve_documents(uuid, boolean, boolean) from public, anon;
grant execute on function public.sc_admin_approve_documents(uuid, boolean, boolean) to authenticated;
