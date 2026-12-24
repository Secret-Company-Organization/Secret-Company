-- Correção de política pedida por Max em 24/12: a aprovação administrativa continua
-- obrigatória para a publicação inicial do perfil e para toda foto/vídeo novo (inclusive
-- substituições — já garantido por review_status='approved' em advertiser_media, sem
-- mudança nesta migration). Depois da aprovação inicial, o titular passa a poder editar
-- WhatsApp/Telegram (#44), descrição/bio e especialidades (#48) sem nova revisão
-- administrativa a cada alteração — validações, consentimento e privacidade continuam
-- exigidos; nome artístico, idade exibida, cidade, bairro, disponibilidade e o campo
-- legado contact_preference NÃO mudam aqui e continuam exigindo revisão via
-- sc_save_advertiser_revision/sc_admin_publish_advertiser_revision, como antes.

-- #44: publica direto (consentimento + validação de formato continuam obrigatórios;
-- só a revisão administrativa prévia foi removida). pending_handle e published_handle
-- passam a andar juntos.
create or replace function public.sc_set_advertiser_contact_channel(p_channel text,p_handle text)
returns void language plpgsql security definer set search_path=''
as $$
begin
 if auth.uid() is null then raise exception 'authentication required' using errcode='42501'; end if;
 if p_channel not in ('whatsapp','telegram') then
  raise exception 'invalid channel %',p_channel using errcode='22023';
 end if;
 if p_channel='whatsapp' and not public.sc_valid_whatsapp_handle(p_handle) then
  raise exception 'invalid whatsapp handle' using errcode='22023';
 end if;
 if p_channel='telegram' and not public.sc_valid_telegram_handle(p_handle) then
  raise exception 'invalid telegram handle' using errcode='22023';
 end if;
 update public.sc_advertiser_contact_channels
  set pending_handle=p_handle,published_handle=p_handle,
   published_at=now(),published_by=auth.uid(),updated_at=now()
  where user_id=auth.uid() and channel=p_channel and consented_at is not null;
 if not found then
  raise exception 'consent required before setting %',p_channel using errcode='42501';
 end if;
end;
$$;

-- As duas funções abaixo exigiam revisão administrativa prévia (gate obrigatório), que não
-- existe mais para este canal: sc_set_advertiser_contact_channel acima já publica direto.
drop function if exists public.sc_admin_contact_channel_queue();
drop function if exists public.sc_admin_publish_contact_channel(uuid,text,text);

-- Ferramenta corretiva de moderação (não é mais um gate prévio): staff pode remover um
-- contato já publicado se detectar abuso, sem apagar o consentimento/pendente do titular,
-- que pode publicar de novo com sc_set_advertiser_contact_channel.
create function public.sc_admin_revoke_contact_channel(p_user_id uuid,p_channel text)
returns void language plpgsql security definer set search_path=''
as $$
begin
 if coalesce(auth.jwt()->>'aal','')<>'aal2' or not public.sc_is_staff() then
  raise exception 'staff aal2 required' using errcode='42501';
 end if;
 update public.sc_advertiser_contact_channels
  set published_handle=null,published_at=null,published_by=null,updated_at=now()
  where user_id=p_user_id and channel=p_channel;
 if not found then raise exception 'channel not found' using errcode='22023'; end if;
end;
$$;
revoke all on function public.sc_admin_revoke_contact_channel(uuid,text) from public;
grant execute on function public.sc_admin_revoke_contact_channel(uuid,text) to authenticated;

-- #48: declarar já aprova direto (a moderação real está na taxonomia fechada de
-- sc_specialty_options, não em cada declaração individual de um valor já pré-aprovado).
-- sc_admin_decide_specialty deixa de ser um gate prévio e vira ferramenta corretiva: staff
-- ainda pode rejeitar/remover uma declaração já aprovada se necessário (sem mudança nela).
create or replace function public.sc_set_advertiser_specialty(p_specialty_id text,p_declared boolean)
returns void language plpgsql security definer set search_path=''
as $$
begin
 if auth.uid() is null then raise exception 'authentication required' using errcode='42501'; end if;
 if p_declared then
  if not exists (select 1 from public.sc_specialty_options where id=p_specialty_id and active) then
   raise exception 'unknown or inactive specialty %',p_specialty_id using errcode='22023';
  end if;
  insert into public.sc_advertiser_specialties(user_id,specialty_id,status,consented_at,decided_at,decided_by)
   values (auth.uid(),p_specialty_id,'approved',now(),now(),auth.uid())
   on conflict (user_id,specialty_id) do update
    set status='approved',consented_at=now(),decided_at=now(),decided_by=auth.uid();
 else
  delete from public.sc_advertiser_specialties where user_id=auth.uid() and specialty_id=p_specialty_id;
 end if;
end;
$$;
drop function if exists public.sc_admin_specialty_queue();

-- #45 (descrição/bio): publica direto, só se o anúncio já estiver aprovado/publicado —
-- antes da aprovação inicial, a descrição continua fazendo parte do rascunho revisado por
-- sc_save_advertiser_revision/sc_admin_publish_advertiser_revision, sem mudança.
create function public.sc_set_advertiser_bio(p_bio text)
returns void language plpgsql security definer set search_path=''
as $$
declare owner_id uuid := auth.uid(); v_bio text := coalesce(btrim(p_bio),'');
begin
 if owner_id is null then raise exception 'authentication required' using errcode='42501'; end if;
 if char_length(v_bio) > 1000 then
  raise exception 'bio must be at most 1000 characters' using errcode='22023';
 end if;
 if not exists (select 1 from public.sc_public_listings where advertiser_id=owner_id and published) then
  raise exception 'profile not yet approved; use the initial draft/submission flow' using errcode='42501';
 end if;
 update public.advertiser_drafts set bio=v_bio,updated_at=clock_timestamp() where user_id=owner_id;
 update public.sc_public_listings set bio=v_bio,updated_at=clock_timestamp()
  where advertiser_id=owner_id and published
  and exists(select 1 from public.advertiser_applications a where a.user_id=owner_id and a.status='approved')
  and exists(select 1 from public.sc_identity_reviews r where r.user_id=owner_id and r.age_verified and r.identity_verified and r.verified_at is not null);
end;
$$;
revoke all on function public.sc_set_advertiser_bio(text) from public;
grant execute on function public.sc_set_advertiser_bio(text) to authenticated;
