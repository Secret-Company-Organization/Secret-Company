-- RECONSTRUCTED from supabase_migrations.schema_migrations.statements. Already live; do not reapply.
-- See docs/migrations-reconciliation-45.md.
create table if not exists public.sc_listing_audit (
 id bigint generated always as identity primary key,
 advertiser_id uuid not null references auth.users(id),
 actor_id uuid not null references auth.users(id),
 action text not null check(action in ('published','unpublished')),
 created_at timestamptz not null default now()
);
alter table public.sc_listing_audit enable row level security;
revoke all on public.sc_listing_audit from anon,authenticated;
create or replace function public.sc_admin_set_listing(p_user_id uuid,p_publish boolean)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare v_draft public.advertiser_drafts%rowtype; v_cover text; v_listing uuid; v_actor uuid:=auth.uid();
begin
 if v_actor is null or not public.sc_is_staff() then raise exception 'not authorized' using errcode='42501'; end if;
 if p_user_id is null or p_publish is null then raise exception 'invalid input'; end if;
 if p_publish then
  if not exists(select 1 from public.advertiser_applications where user_id=p_user_id and status='approved')
   or not exists(select 1 from public.sc_identity_reviews where user_id=p_user_id and age_verified=true and identity_verified=true and verified_at is not null)
   then raise exception 'advertiser identity or application not approved'; end if;
  select * into v_draft from public.advertiser_drafts where user_id=p_user_id and review_status='approved';
  if not found or length(trim(v_draft.stage_name))<2 or length(trim(v_draft.city))<2 then raise exception 'approved profile required'; end if;
  select storage_path into v_cover from public.advertiser_media where user_id=p_user_id and review_status='approved' and media_type='image' order by is_cover desc,display_order asc,created_at asc limit 1;
  if v_cover is null then raise exception 'at least one approved photograph required'; end if;
  insert into public.sc_public_listings(advertiser_id,stage_name,city,bio,cover_storage_path,published,published_at)
  values(p_user_id,trim(v_draft.stage_name),trim(v_draft.city),v_draft.bio,v_cover,true,now())
  on conflict(advertiser_id) do update set stage_name=excluded.stage_name,city=excluded.city,bio=excluded.bio,cover_storage_path=excluded.cover_storage_path,published=true,published_at=now(),updated_at=now()
  returning id into v_listing;
 else
  update public.sc_public_listings set published=false,updated_at=now() where advertiser_id=p_user_id returning id into v_listing;
  if v_listing is null then raise exception 'listing not found'; end if;
 end if;
 insert into public.sc_listing_audit(advertiser_id,actor_id,action) values(p_user_id,v_actor,case when p_publish then 'published' else 'unpublished' end);
 return jsonb_build_object('id',v_listing,'published',p_publish);
end $$;
revoke all on function public.sc_admin_set_listing(uuid,boolean) from public,anon;
grant execute on function public.sc_admin_set_listing(uuid,boolean) to authenticated;
