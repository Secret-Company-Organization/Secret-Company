-- Issue #66 (item 6/4): indicador público real de identidade verificada, para o selo dourado do
-- V30. Independente do ProntoID (#28) — lê exclusivamente sc_identity_reviews, a mesma fonte de
-- verdade que já alimenta verified()/advertiserEligible() em apps/api/server.js. Nunca lê/escreve
-- sc_public_listings.verified_badge (coluna puramente decorativa/demo, migration 20261230090000),
-- nem sc_prontoid_verifications (integração #28, desativada). Mesmo padrão de sc_catalog_online:
-- SECURITY DEFINER, somente leitura, só retorna listings publicados, no máximo 40 ids por chamada.
create or replace function public.sc_catalog_identity_verified(p_ids uuid[])
returns table (listing_id uuid, identity_verified boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select
    l.id,
    coalesce(ir.age_verified and ir.identity_verified and ir.verified_at is not null, false)
  from public.sc_public_listings l
  left join public.sc_identity_reviews ir on ir.user_id = l.advertiser_id
  where l.published and cardinality(p_ids) <= 40 and l.id = any(p_ids)
$$;

comment on function public.sc_catalog_identity_verified(uuid[]) is
  'Indicador público real de identidade verificada por listing (selo dourado V30). Deriva '
  'estritamente de sc_identity_reviews (mesma checagem de verified() em apps/api/server.js: '
  'age_verified AND identity_verified AND verified_at is not null) — nunca de '
  'sc_public_listings.verified_badge, que é só decorativo e exclusivo dos perfis demonstrativos '
  '(issue #66). Nunca retorna dado do documento/revisão, só o booleano.';

revoke all on function public.sc_catalog_identity_verified(uuid[]) from public;
grant execute on function public.sc_catalog_identity_verified(uuid[]) to anon, authenticated, service_role;
