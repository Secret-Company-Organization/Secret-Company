alter table public.sc_public_listings
  add column home_featured_position smallint
  check (home_featured_position between 1 and 20);

create unique index sc_public_listings_home_featured_position_key
  on public.sc_public_listings (home_featured_position)
  where home_featured_position is not null;

comment on column public.sc_public_listings.home_featured_position is
  'Posição comercial na página inicial, atribuída por operação autorizada após confirmação do destaque. NULL indica catálogo geral.';
