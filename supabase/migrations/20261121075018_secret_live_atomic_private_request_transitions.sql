-- RECONSTRUCTED from supabase_migrations.schema_migrations.statements. Already live; do not reapply.
-- See docs/migrations-reconciliation-45.md.
create unique index if not exists sc_live_one_open_room_per_host on public.sc_live_rooms(advertiser_id) where status in ('draft','scheduled','live','paused');
create or replace function public.sc_live_transition_request(p_request_id uuid,p_actor uuid,p_action text)
returns table(request_id uuid,request_status text,room_id uuid)
language plpgsql security invoker set search_path=public as $$
declare r public.sc_live_private_requests%rowtype; new_room uuid;
begin
 if p_action not in ('accept','decline','cancel') then raise exception 'invalid action'; end if;
 select * into r from public.sc_live_private_requests where id=p_request_id for update;
 if not found or r.status <> 'requested' then raise exception 'request not available'; end if;
 if (p_action in ('accept','decline') and r.advertiser_id<>p_actor) or (p_action='cancel' and r.viewer_id<>p_actor) then raise exception 'not authorized'; end if;
 if p_action='accept' then
  if not exists(select 1 from public.sc_identity_reviews i where i.user_id=r.advertiser_id and i.age_verified and i.identity_verified and i.verified_at is not null)
  or not exists(select 1 from public.sc_identity_reviews i where i.user_id=r.viewer_id and i.age_verified and i.identity_verified and i.verified_at is not null)
  or not exists(select 1 from public.advertiser_applications a where a.user_id=r.advertiser_id and a.status='approved') then raise exception 'eligibility failed'; end if;
  insert into public.sc_live_rooms(advertiser_id,mode,status) values(r.advertiser_id,'private','scheduled') returning id into new_room;
  update public.sc_live_private_requests set status='accepted',room_id=new_room,responded_at=now() where id=r.id;
 else
  update public.sc_live_private_requests set status=case when p_action='decline' then 'declined' else 'cancelled' end,responded_at=now() where id=r.id;
 end if;
 return query select r.id,case when p_action='accept' then 'accepted' when p_action='decline' then 'declined' else 'cancelled' end,new_room;
end $$;
revoke all on function public.sc_live_transition_request(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.sc_live_transition_request(uuid,uuid,text) to service_role;
