-- Continuação da política de autonomia de perfil (24/12, parte 3): libera a UF junto de
-- cidade e bairro no mesmo autosserviço (sem nova revisão administrativa), com validação de
-- formato de UF e de compatibilidade cidade/UF, e gravação atômica dos três campos de
-- localização em conjunto. Idade exibida, identidade/verificação e a aprovação obrigatória
-- de fotos/vídeos (inclusive substituições) continuam intocadas. sc_save_advertiser_revision
-- continua existindo sem alteração, para quando o titular editar idade exibida junto de
-- outros campos (nesse caso a revisão volta a ser exigida, como já era).
drop function if exists public.sc_set_advertiser_self_service_fields(text,text,text,text,text);

create function public.sc_set_advertiser_self_service_fields(
 p_stage_name text,p_city text,p_state text,p_neighborhood text,p_availability text,p_contact text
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
 -- Mesma lista de UF já usada na CHECK de advertiser_drafts/sc_public_listings
 -- (20261126195759); validada aqui também para dar um erro com mensagem clara em vez de
 -- um check_violation genérico.
 if p_state is null or p_state not in (
  'AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PR','PE',
  'PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO'
 ) then
  raise exception 'invalid state code %',p_state using errcode='22023';
 end if;
 -- Compatibilidade cidade/UF: rejeita se a mesma cidade já está registrada em outro
 -- anúncio publicado do catálogo sob uma UF diferente -- sinal concreto de incompatibilidade
 -- usando só dados já existentes no sistema (sem depender de base geográfica externa).
 if exists (
  select 1 from public.sc_public_listings l2
  where l2.published and l2.advertiser_id<>owner_id and l2.state_code is not null
  and lower(btrim(l2.city))=lower(btrim(p_city)) and l2.state_code<>p_state
 ) then
  raise exception 'city % is already associated with a different state in the catalog',p_city using errcode='22023';
 end if;
 if not exists (select 1 from public.sc_public_listings where advertiser_id=owner_id and published) then
  raise exception 'profile not yet approved; use the initial draft/submission flow' using errcode='42501';
 end if;
 -- Cidade, UF e bairro são gravados juntos, na mesma instrução, em cada tabela --
 -- nunca um sem o outro (localização salva de forma atômica).
 update public.advertiser_drafts
  set stage_name=btrim(p_stage_name),city=btrim(p_city),state_code=p_state,
   neighborhood=btrim(p_neighborhood),availability=coalesce(p_availability,''),
   contact_preference=p_contact,updated_at=clock_timestamp()
  where user_id=owner_id;
 update public.sc_public_listings l
  set stage_name=btrim(p_stage_name),city=btrim(p_city),state_code=p_state,
   neighborhood=btrim(p_neighborhood),updated_at=clock_timestamp()
  where l.advertiser_id=owner_id and l.published
  and exists(select 1 from public.advertiser_applications a where a.user_id=owner_id and a.status='approved')
  and exists(select 1 from public.sc_identity_reviews r where r.user_id=owner_id and r.age_verified and r.identity_verified and r.verified_at is not null);
end;
$$;
revoke all on function public.sc_set_advertiser_self_service_fields(text,text,text,text,text,text) from public;
grant execute on function public.sc_set_advertiser_self_service_fields(text,text,text,text,text,text) to authenticated;
