-- #52: correção pontual — sc_catalog_specialty_match (e a função legada,
-- sc_catalog_specialty_matches) deixavam consultar o catálogo por um specialty_id
-- desativado (ex.: os 4 placeholders retirados em 20261224170000: viagens, eventos,
-- day_use, jantar) ou inexistente: a query só filtrava por sc_advertiser_specialties.
-- status='approved', sem checar se o próprio specialty_id ainda está ativo em
-- sc_specialty_options. Isso reabriria busca pública por uma categoria já retirada da
-- taxonomia caso exista (ou volte a existir) alguma declaração antiga aprovada contra ela.
--
-- Correção: as duas funções agora exigem explicitamente que o id (ou, na legada, todo
-- elemento da lista) seja um specialty_id ativo em sc_specialty_options -- igual à
-- validação que sc_set_advertiser_specialty já faz para declarar -- e a própria consulta
-- de correspondência ganha um join contra sc_specialty_options (active) como segunda
-- camada, para que o resultado nunca dependa só da checagem prévia.
--
-- Não muda: as 6 especialidades aprovadas, sua ordenação (sort_order, 20261224180000), os
-- 9 itens ainda bloqueados (nenhum tocado) e a assinatura das duas funções.

create or replace function public.sc_catalog_specialty_match(p_specialty_id text)
returns table (advertiser_id uuid)
language plpgsql stable security definer set search_path = ''
as $$
begin
 if p_specialty_id is null or not exists (
  select 1 from public.sc_specialty_options where id = p_specialty_id and active
 ) then
  raise exception 'unknown or inactive specialty %', p_specialty_id using errcode = '22023';
 end if;

 return query
 select distinct s.user_id
 from public.sc_advertiser_specialties s
 join public.sc_public_listings l on l.advertiser_id = s.user_id and l.published
 join public.sc_specialty_options o on o.id = s.specialty_id and o.active
 where s.status = 'approved' and s.specialty_id = p_specialty_id;
end;
$$;
revoke all on function public.sc_catalog_specialty_match(text) from public;
grant execute on function public.sc_catalog_specialty_match(text) to anon, authenticated;

create or replace function public.sc_catalog_specialty_matches(p_specialty_ids text[])
returns table (advertiser_id uuid)
language plpgsql stable security definer set search_path = ''
as $$
begin
 if p_specialty_ids is null or array_length(p_specialty_ids, 1) is null then
  raise exception 'invalid specialty list' using errcode = '22023';
 end if;
 if exists (
  select 1 from unnest(p_specialty_ids) as x(id)
  where not exists (select 1 from public.sc_specialty_options where id = x.id and active)
 ) then
  raise exception 'unknown or inactive specialty in list' using errcode = '22023';
 end if;

 return query
 select distinct s.user_id
 from public.sc_advertiser_specialties s
 join public.sc_public_listings l on l.advertiser_id = s.user_id and l.published
 join public.sc_specialty_options o on o.id = s.specialty_id and o.active
 where s.status = 'approved' and s.specialty_id = any(p_specialty_ids);
end;
$$;
revoke all on function public.sc_catalog_specialty_matches(text[]) from public;
grant execute on function public.sc_catalog_specialty_matches(text[]) to anon, authenticated;
