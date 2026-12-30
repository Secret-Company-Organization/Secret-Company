-- Correção focal (achado de homologação, #45 "galeria autorizada" — ainda não aceita):
-- sc_public_gallery_items/sc_public_gallery_item_source não exigiam public.sc_is_verified_subscriber(),
-- ao contrário dos dois outros recursos criados na mesma migration 20261224110000
-- (sc_submit_profile_comment e, indiretamente, sc_public_contact_links em 20261224100000), que já
-- exigem. Eram concedidas apenas a service_role e chamadas pela edge function catalog-gallery com a
-- service-role key (nunca com o JWT de quem navega), então mesmo acrescentar a checagem sem mais
-- nada deixaria auth.uid() sempre nulo e quebraria a função para todo mundo — por isso este arquivo
-- também muda o grant de service_role para authenticated: a edge function passa a chamá-las com o
-- JWT de quem navega (ver patch em supabase/functions/catalog-gallery/index.ts), preservando
-- service_role apenas para o download de bytes do Storage, como já era.
-- Nenhuma migration/arquivo anterior tocada; apenas create or replace nas duas funções (mesma
-- assinatura) e ajuste de grant. Preparada, não aplicada ao projeto remoto nesta rodada.

create or replace function public.sc_public_gallery_items(p_listing_id uuid)
returns table(id uuid,media_type text,mime_type text,is_cover boolean,display_order int)
language sql stable security definer set search_path=''
as $$
 select m.id,m.media_type,m.mime_type,m.is_cover,m.display_order
 from public.sc_public_listings l
 join public.advertiser_media m on m.user_id=l.advertiser_id
 where l.id=p_listing_id and l.published and m.review_status='approved'
 and m.media_type in ('image','video')
 and public.sc_is_verified_subscriber()
 order by m.is_cover desc,m.display_order,m.created_at
$$;
revoke all on function public.sc_public_gallery_items(uuid) from public, anon, authenticated, service_role;
grant execute on function public.sc_public_gallery_items(uuid) to authenticated;

create or replace function public.sc_public_gallery_item_source(p_listing_id uuid,p_media_id uuid)
returns table(storage_path text,mime_type text,media_type text)
language sql stable security definer set search_path=''
as $$
 select m.storage_path,m.mime_type,m.media_type
 from public.sc_public_listings l
 join public.advertiser_media m on m.user_id=l.advertiser_id
 where l.id=p_listing_id and l.published and m.id=p_media_id
 and m.review_status='approved' and m.media_type in ('image','video')
 and public.sc_is_verified_subscriber()
 limit 1
$$;
revoke all on function public.sc_public_gallery_item_source(uuid,uuid) from public, anon, authenticated, service_role;
grant execute on function public.sc_public_gallery_item_source(uuid,uuid) to authenticated;
