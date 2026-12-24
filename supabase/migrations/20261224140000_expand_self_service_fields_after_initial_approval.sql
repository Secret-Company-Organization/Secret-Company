-- Continuação da correção de política de 24/12 (mesma ordem de Max): depois da aprovação
-- inicial, o titular também pode editar nome artístico, cidade, bairro, disponibilidade e
-- preferência de contato sem nova revisão administrativa — mesmas validações já existentes,
-- sem tocar em dados de identidade, idade exibida ou verificação (sc_identity_reviews,
-- displayed_age e state_code continuam fora disto, exigindo revisão via
-- sc_save_advertiser_revision/sc_admin_publish_advertiser_revision, como antes). Fotos e
-- vídeos continuam exigindo aprovação obrigatória, sem mudança (advertiser_media não é
-- tocado aqui). sc_save_advertiser_revision continua existindo sem alteração, para quando o
-- titular editar idade exibida/UF junto (nesse caso a revisão volta a ser exigida, como hoje).
create function public.sc_set_advertiser_self_service_fields(
 p_stage_name text,p_city text,p_neighborhood text,p_availability text,p_contact text
)
returns void language plpgsql security definer set search_path=''
as $$
declare owner_id uuid := auth.uid();
begin
 if owner_id is null then raise exception 'authentication required' using errcode='42501'; end if;
 if coalesce(length(btrim(p_stage_name)),0) not between 2 and 70
    or coalesce(length(btrim(p_city)),0) not between 2 and 80
    or coalesce(length(btrim(p_neighborhood)),0) not between 2 and 80 then
  raise exception 'invalid profile details' using errcode='22023';
 end if;
 if not exists (select 1 from public.sc_public_listings where advertiser_id=owner_id and published) then
  raise exception 'profile not yet approved; use the initial draft/submission flow' using errcode='42501';
 end if;
 -- A checagem de tamanho de availability (<=300) já é imposta pela CHECK existente na
 -- coluna (20261126175136); não repetida aqui.
 update public.advertiser_drafts
  set stage_name=btrim(p_stage_name),city=btrim(p_city),neighborhood=btrim(p_neighborhood),
   availability=coalesce(p_availability,''),contact_preference=p_contact,updated_at=clock_timestamp()
  where user_id=owner_id;
 update public.sc_public_listings l
  set stage_name=btrim(p_stage_name),city=btrim(p_city),neighborhood=btrim(p_neighborhood),
   updated_at=clock_timestamp()
  where l.advertiser_id=owner_id and l.published
  and exists(select 1 from public.advertiser_applications a where a.user_id=owner_id and a.status='approved')
  and exists(select 1 from public.sc_identity_reviews r where r.user_id=owner_id and r.age_verified and r.identity_verified and r.verified_at is not null);
end;
$$;
revoke all on function public.sc_set_advertiser_self_service_fields(text,text,text,text,text) from public;
grant execute on function public.sc_set_advertiser_self_service_fields(text,text,text,text,text) to authenticated;
