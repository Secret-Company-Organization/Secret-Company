-- Issue #66 (ordem: "finalize toda a infraestrutura configurável que não dependa de decisões
-- comerciais"). Falta só uma peça técnica de UX: o próprio anunciante poder ver quanto já usou da
-- cota (ou "sem limite" enquanto Max não configurar nada) — sem isso o frontend não tem como
-- mostrar "3/10 fotos usadas" nem avisar antes do upload falhar. Nenhum número de cota é definido
-- aqui; `sc_plan_media_quota` segue vazia.
create or replace function public.sc_my_media_quota_status()
returns table(media_type text, used int, max_allowed int, tier text)
language plpgsql stable security definer set search_path = '' as $$
declare v_tier text;
begin
  if auth.uid() is null then raise exception 'login required' using errcode = '42501'; end if;
  select case
    when p.tier is null then 'gratuito'
    when p.tier_expires_at is not null and p.tier_expires_at < now() then 'gratuito'
    else p.tier
  end into v_tier
  from (select auth.uid() as uid) u
  left join public.sc_advertiser_plan p on p.user_id = u.uid;

  return query
  select
    mt.media_type,
    (select count(*)::int from public.advertiser_media m
      where m.user_id = auth.uid() and m.media_type = mt.media_type and m.review_status in ('pending','approved')),
    case mt.media_type when 'video' then q.max_videos else q.max_photos end,
    v_tier
  from (values ('image'),('video')) as mt(media_type)
  left join public.sc_plan_media_quota q on q.tier = v_tier;
end;
$$;
revoke all on function public.sc_my_media_quota_status() from public, anon;
grant execute on function public.sc_my_media_quota_status() to authenticated;
