alter table public.advertiser_media
 drop constraint advertiser_media_media_type_check,
 drop constraint advertiser_media_mime_type_check,
 add constraint advertiser_media_kind_matches_mime check (
  (media_type='image' and mime_type in ('image/jpeg','image/png','image/webp'))
  or (media_type='video' and mime_type in ('video/mp4','video/webm'))
  or (media_type='audio' and mime_type in ('audio/mpeg','audio/mp4','audio/wav'))
 ),
 add constraint advertiser_media_cover_must_be_image check (not is_cover or media_type='image');

update storage.buckets
set allowed_mime_types=array['image/jpeg','image/png','image/webp','video/mp4','video/webm','audio/mpeg','audio/mp4','audio/wav']
where id='advertiser-gallery-private';

alter policy "staff view private advertiser photos" on storage.objects to authenticated
using (bucket_id='advertiser-gallery-private' and (select auth.jwt()->>'aal')='aal2' and (select public.sc_is_staff()));

create or replace function public.sc_review_media(p_id uuid,p_decision text)
returns void language plpgsql security definer set search_path=''
as $$
begin
 if coalesce(auth.jwt()->>'aal','')<>'aal2' or not public.sc_is_staff() then
  raise exception 'not authorized' using errcode='42501';
 end if;
 if p_decision is null or p_decision not in ('approved','rejected') then raise exception 'invalid decision'; end if;
 update public.advertiser_media set review_status=p_decision where id=p_id;
 if not found then raise exception 'media missing'; end if;
end $$;
revoke all on function public.sc_review_media(uuid,text) from public,anon;
grant execute on function public.sc_review_media(uuid,text) to authenticated;
