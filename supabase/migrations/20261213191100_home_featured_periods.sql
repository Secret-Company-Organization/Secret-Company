alter table public.sc_public_listings add column home_featured_until timestamptz;

create function public.sc_assign_home_featured(p_listing uuid, p_position smallint, p_days integer)
returns timestamptz
language plpgsql
set search_path = ''
as $$
declare
  expires timestamptz;
begin
  if p_listing is null or p_position is null or p_position not between 1 and 20
     or p_days is null or p_days not in (7, 14, 21, 30) then
    raise exception 'Posição ou período inválido' using errcode = '22023';
  end if;
  expires := statement_timestamp() + p_days * interval '24 hours';
  update public.sc_public_listings
    set home_featured_position = null, home_featured_until = null
    where home_featured_position = p_position
      and home_featured_until <= statement_timestamp();
  update public.sc_public_listings
    set home_featured_position = p_position, home_featured_until = expires
    where id = p_listing and published;
  if not found then
    raise exception 'Perfil publicado não encontrado' using errcode = 'P0002';
  end if;
  return expires;
end;
$$;

revoke all on function public.sc_assign_home_featured(uuid, smallint, integer) from public, anon, authenticated;
grant execute on function public.sc_assign_home_featured(uuid, smallint, integer) to service_role;
