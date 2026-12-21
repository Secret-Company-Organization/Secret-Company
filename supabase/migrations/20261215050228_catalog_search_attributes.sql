alter table public.sc_public_listings
 add column body_type text check (body_type in ('Magro','Atlético','Musculoso','Mediano','Corpulento')),
 add column race_color text check (race_color in ('Branca','Preta','Parda','Amarela','Indígena')),
 add column profile_category text check (profile_category in ('Homens','Mulheres','Pessoas trans'));

comment on column public.sc_public_listings.race_color is 'Campo opcional para informação autodeclarada cuja publicação tenha sido autorizada pelo titular.';
comment on column public.sc_public_listings.profile_category is 'Campo opcional para categoria escolhida e autorizada pelo titular.';
