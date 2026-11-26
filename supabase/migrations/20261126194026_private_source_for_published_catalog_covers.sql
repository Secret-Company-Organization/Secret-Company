create function public.sc_public_cover_source(p_listing_id uuid)
returns table(storage_path text,mime_type text)
language sql stable security definer set search_path=''
as $$
 select m.storage_path,m.mime_type
 from public.sc_public_listings l
 join public.advertiser_media m on m.user_id=l.advertiser_id and m.storage_path=l.cover_storage_path
 where l.id=p_listing_id and l.published and m.review_status='approved' and m.is_cover
 and m.mime_type in ('image/jpeg','image/png','image/webp')
 limit 1
$$;
revoke all on function public.sc_public_cover_source(uuid) from public, anon, authenticated;
grant execute on function public.sc_public_cover_source(uuid) to service_role;
