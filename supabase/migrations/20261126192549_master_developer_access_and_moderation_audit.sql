create table public.sc_development_access (
 user_id uuid primary key references auth.users(id) on delete cascade
);

alter table public.sc_development_access enable row level security;
revoke all on public.sc_development_access from public, anon, authenticated;
grant select on public.sc_development_access to authenticated;
create policy sc_development_access_self on public.sc_development_access
 for select to authenticated using (user_id = (select auth.uid()));

create function public.sc_is_master_developer()
returns boolean language sql stable security invoker set search_path = ''
as $$
 select exists (select 1 from public.sc_development_access where user_id = (select auth.uid()));
$$;
revoke all on function public.sc_is_master_developer() from public, anon;
grant execute on function public.sc_is_master_developer() to authenticated;

create or replace function public.sc_is_staff()
returns boolean language sql stable security definer set search_path = ''
as $$
 select exists (select 1 from public.sc_staff where user_id = (select auth.uid()))
     or (coalesce((select auth.jwt()->>'aal'), '') = 'aal2' and public.sc_is_master_developer());
$$;

create table sc_private.developer_moderation_audit (
 id bigint generated always as identity primary key,
 happened_at timestamptz not null default statement_timestamp(),
 actor_id uuid not null,
 entity text not null,
 operation text not null,
 record_ref jsonb not null
);
alter table sc_private.developer_moderation_audit enable row level security;
revoke all on sc_private.developer_moderation_audit from public, anon, authenticated;

create function sc_private.audit_developer_moderation()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
 actor uuid := auth.uid();
 record_data jsonb;
begin
 if coalesce(auth.jwt()->>'aal','') = 'aal2' and public.sc_is_master_developer() then
  record_data := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  insert into sc_private.developer_moderation_audit(actor_id,entity,operation,record_ref)
  values (actor,tg_table_name,tg_op,jsonb_strip_nulls(jsonb_build_object(
   'id',record_data->>'id',
   'user_id',coalesce(record_data->>'user_id',record_data->>'advertiser_id'),
   'status',coalesce(record_data->>'status',record_data->>'review_status'),
   'published',record_data->'published'
  )));
 end if;
 return null;
end;
$$;
revoke all on function sc_private.audit_developer_moderation() from public, anon, authenticated;

create trigger sc_developer_audit_applications after update on public.advertiser_applications
 for each row execute function sc_private.audit_developer_moderation();
create trigger sc_developer_audit_identity after update on public.identity_verification_requests
 for each row execute function sc_private.audit_developer_moderation();
create trigger sc_developer_audit_profiles after update on public.advertiser_drafts
 for each row execute function sc_private.audit_developer_moderation();
create trigger sc_developer_audit_media after update or delete on public.advertiser_media
 for each row execute function sc_private.audit_developer_moderation();
create trigger sc_developer_audit_listings after insert or update or delete on public.sc_public_listings
 for each row execute function sc_private.audit_developer_moderation();
create trigger sc_developer_audit_reports after update on public.sc_moderation_cases
 for each row execute function sc_private.audit_developer_moderation();
create trigger sc_developer_audit_appeals after update on public.sc_advertiser_appeals
 for each row execute function sc_private.audit_developer_moderation();
