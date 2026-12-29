-- RECONSTRUCTED from supabase_migrations.schema_migrations.statements. Already live; do not reapply.
-- See docs/migrations-reconciliation-45.md.
create table if not exists public.sc_moderation_cases(
 id uuid primary key default gen_random_uuid(),
 advertiser_id uuid not null references auth.users(id) on delete cascade,
 reporter_id uuid references auth.users(id) on delete set null,
 reason text not null check(length(trim(reason)) between 10 and 1000),
 status text not null default 'open' check(status in ('open','reviewing','resolved','dismissed')),
 resolution_note text,
 resolved_by uuid references auth.users(id),
 created_at timestamptz not null default now(),
 resolved_at timestamptz
);
alter table public.sc_moderation_cases enable row level security;
revoke all on public.sc_moderation_cases from public,anon,authenticated;
grant select,insert on public.sc_moderation_cases to authenticated;
create policy "reporter submit case" on public.sc_moderation_cases for insert to authenticated with check(reporter_id=(select auth.uid()) and status='open' and resolved_by is null and resolved_at is null and resolution_note is null);
create policy "staff review cases" on public.sc_moderation_cases for select to authenticated using(public.sc_is_staff());
create policy "reporter see own cases" on public.sc_moderation_cases for select to authenticated using(reporter_id=(select auth.uid()));
create or replace function public.sc_admin_resolve_case(p_case_id uuid,p_decision text,p_note text)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare v_case public.sc_moderation_cases%rowtype;
begin
 if auth.uid() is null or not public.sc_is_staff() then raise exception 'not authorized' using errcode='42501'; end if;
 if p_decision not in ('resolved','dismissed') or length(trim(coalesce(p_note,'')))<10 then raise exception 'decision and reason required'; end if;
 select * into v_case from public.sc_moderation_cases where id=p_case_id for update;
 if not found or v_case.status not in ('open','reviewing') then raise exception 'case not available'; end if;
 if p_decision='resolved' then
  update public.sc_public_listings set published=false,updated_at=now() where advertiser_id=v_case.advertiser_id and published=true;
  update public.advertiser_applications set status='rejected',reviewed_at=now() where user_id=v_case.advertiser_id;
  insert into public.sc_listing_audit(advertiser_id,actor_id,action) values(v_case.advertiser_id,auth.uid(),'unpublished');
 end if;
 update public.sc_moderation_cases set status=p_decision,resolution_note=trim(p_note),resolved_by=auth.uid(),resolved_at=now() where id=p_case_id;
 return jsonb_build_object('id',p_case_id,'status',p_decision);
end $$;
revoke all on function public.sc_admin_resolve_case(uuid,text,text) from public,anon;
grant execute on function public.sc_admin_resolve_case(uuid,text,text) to authenticated;
create or replace function public.sc_auto_unpublish_ineligible()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if tg_table_name='advertiser_applications' and new.status<>'approved' then
  update public.sc_public_listings set published=false,updated_at=now() where advertiser_id=new.user_id and published=true;
 elsif tg_table_name='sc_identity_reviews' and (not new.age_verified or not new.identity_verified or new.verified_at is null) then
  update public.sc_public_listings set published=false,updated_at=now() where advertiser_id=new.user_id and published=true;
 elsif tg_table_name='advertiser_drafts' and new.review_status<>'approved' then
  update public.sc_public_listings set published=false,updated_at=now() where advertiser_id=new.user_id and published=true;
 end if;
 return new;
end $$;
drop trigger if exists sc_unpublish_on_application_change on public.advertiser_applications;
create trigger sc_unpublish_on_application_change after update of status on public.advertiser_applications for each row execute function public.sc_auto_unpublish_ineligible();
drop trigger if exists sc_unpublish_on_identity_change on public.sc_identity_reviews;
create trigger sc_unpublish_on_identity_change after update of age_verified,identity_verified,verified_at on public.sc_identity_reviews for each row execute function public.sc_auto_unpublish_ineligible();
drop trigger if exists sc_unpublish_on_draft_change on public.advertiser_drafts;
create trigger sc_unpublish_on_draft_change after update of review_status on public.advertiser_drafts for each row execute function public.sc_auto_unpublish_ineligible();
