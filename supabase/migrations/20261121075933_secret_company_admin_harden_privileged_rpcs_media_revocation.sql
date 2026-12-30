-- RECONSTRUCTED from supabase_migrations.schema_migrations.statements. Already live; do not reapply.
-- See docs/migrations-reconciliation-45.md.
revoke execute on function public.sc_review_advertiser(uuid,text,boolean,boolean) from public,anon;
revoke execute on function public.sc_review_draft(uuid,text) from public,anon;
revoke execute on function public.sc_review_media(uuid,text) from public,anon;
revoke execute on function public.sc_auto_unpublish_ineligible() from public,anon,authenticated;
grant execute on function public.sc_review_advertiser(uuid,text,boolean,boolean) to authenticated;
grant execute on function public.sc_review_draft(uuid,text) to authenticated;
grant execute on function public.sc_review_media(uuid,text) to authenticated;
create or replace function public.sc_unpublish_missing_approved_media()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare v_user uuid; v_cover text;
begin
 v_user:=coalesce(new.user_id,old.user_id);
 select storage_path into v_cover from public.advertiser_media where user_id=v_user and review_status='approved' and media_type='image' order by is_cover desc,display_order asc,created_at asc limit 1;
 if v_cover is null then
  update public.sc_public_listings set published=false,cover_storage_path=null,updated_at=now() where advertiser_id=v_user and published=true;
 else
  update public.sc_public_listings set cover_storage_path=v_cover,updated_at=now() where advertiser_id=v_user and published=true and cover_storage_path is distinct from v_cover;
 end if;
 return coalesce(new,old);
end $$;
revoke execute on function public.sc_unpublish_missing_approved_media() from public,anon,authenticated;
drop trigger if exists sc_media_recheck_on_update on public.advertiser_media;
create trigger sc_media_recheck_on_update after update of review_status,storage_path,is_cover on public.advertiser_media for each row execute function public.sc_unpublish_missing_approved_media();
drop trigger if exists sc_media_recheck_on_delete on public.advertiser_media;
create trigger sc_media_recheck_on_delete after delete on public.advertiser_media for each row execute function public.sc_unpublish_missing_approved_media();
