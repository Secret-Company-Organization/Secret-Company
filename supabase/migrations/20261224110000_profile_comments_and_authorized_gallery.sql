-- #45: comentários de assinantes verificados (moderados, com denúncia) + galeria autorizada
-- (fotos e vídeos aprovados), reaproveitando o padrão de proxy de bytes do catalog-cover.

create table public.sc_profile_comments(
 id uuid primary key default gen_random_uuid(),
 advertiser_id uuid not null references auth.users(id) on delete cascade,
 author_id uuid not null references auth.users(id) on delete cascade,
 body text not null check (char_length(btrim(body)) between 1 and 600),
 status text not null default 'pending' check (status in ('pending','approved','rejected','removed')),
 created_at timestamptz not null default now(),
 moderated_at timestamptz,
 moderated_by uuid references auth.users(id),
 check (author_id<>advertiser_id)
);
-- Impede múltiplos comentários simultâneos do mesmo assinante no mesmo perfil (antispam/duplicação).
create unique index sc_profile_comments_one_active
 on public.sc_profile_comments(advertiser_id,author_id)
 where status in ('pending','approved');
alter table public.sc_profile_comments enable row level security;
-- Nenhuma policy: toda leitura/escrita passa pelas funções abaixo (security definer).

create table public.sc_profile_comment_reports(
 id uuid primary key default gen_random_uuid(),
 comment_id uuid not null references public.sc_profile_comments(id) on delete cascade,
 reporter_id uuid not null references auth.users(id) on delete cascade,
 reason text not null check (char_length(btrim(reason)) between 1 and 300),
 created_at timestamptz not null default now(),
 unique (comment_id,reporter_id)
);
alter table public.sc_profile_comment_reports enable row level security;

create table sc_private.comment_moderation_audit(
 id bigint generated always as identity primary key,
 comment_id uuid not null,
 actor_id uuid not null,
 decision text not null,
 happened_at timestamptz not null default now()
);

-- Submissão: só assinante verificado, não sobre o próprio perfil, perfil publicado.
create function public.sc_submit_profile_comment(p_advertiser_id uuid,p_body text)
returns uuid language plpgsql security definer set search_path=''
as $$
declare v_id uuid;
begin
 if auth.uid() is null then raise exception 'authentication required' using errcode='42501'; end if;
 if not public.sc_is_verified_subscriber() then
  raise exception 'verified subscriber required' using errcode='42501';
 end if;
 if auth.uid()=p_advertiser_id then
  raise exception 'cannot comment on own profile' using errcode='22023';
 end if;
 if not exists (select 1 from public.sc_public_listings where advertiser_id=p_advertiser_id and published) then
  raise exception 'advertiser has no published listing' using errcode='22023';
 end if;
 if char_length(btrim(p_body)) not between 1 and 600 then
  raise exception 'comment length must be 1-600 characters' using errcode='22023';
 end if;
 begin
  insert into public.sc_profile_comments(advertiser_id,author_id,body)
   values (p_advertiser_id,auth.uid(),btrim(p_body)) returning id into v_id;
 exception when unique_violation then
  raise exception 'a pending or published comment already exists for this profile' using errcode='23505';
 end;
 return v_id;
end;
$$;
revoke all on function public.sc_submit_profile_comment(uuid,text) from public;
grant execute on function public.sc_submit_profile_comment(uuid,text) to authenticated;

create function public.sc_report_profile_comment(p_comment_id uuid,p_reason text)
returns void language plpgsql security definer set search_path=''
as $$
begin
 if auth.uid() is null then raise exception 'authentication required' using errcode='42501'; end if;
 if char_length(btrim(p_reason)) not between 1 and 300 then
  raise exception 'reason length must be 1-300 characters' using errcode='22023';
 end if;
 if not exists (select 1 from public.sc_profile_comments where id=p_comment_id and status='approved') then
  raise exception 'comment not found or not currently visible' using errcode='22023';
 end if;
 begin
  insert into public.sc_profile_comment_reports(comment_id,reporter_id,reason)
   values (p_comment_id,auth.uid(),btrim(p_reason));
 exception when unique_violation then
  raise exception 'already reported by this user' using errcode='23505';
 end;
end;
$$;
revoke all on function public.sc_report_profile_comment(uuid,text) from public;
grant execute on function public.sc_report_profile_comment(uuid,text) to authenticated;

-- Leitura pública: só aprovados, sem identificar o autor (identidade de exibição sem dados pessoais).
create function public.sc_public_profile_comments(p_listing_id uuid)
returns table(id uuid,body text,created_at timestamptz)
language sql stable security definer set search_path=''
as $$
 select c.id,c.body,c.created_at
 from public.sc_public_listings l
 join public.sc_profile_comments c on c.advertiser_id=l.advertiser_id
 where l.id=p_listing_id and l.published and c.status='approved'
 order by c.created_at desc
$$;
revoke all on function public.sc_public_profile_comments(uuid) from public;
grant execute on function public.sc_public_profile_comments(uuid) to anon,authenticated;

create function public.sc_admin_comment_queue()
returns table(id uuid,advertiser_id uuid,author_id uuid,body text,created_at timestamptz,report_count bigint)
language sql stable security definer set search_path=''
as $$
 select c.id,c.advertiser_id,c.author_id,c.body,c.created_at,
  (select count(*) from public.sc_profile_comment_reports r where r.comment_id=c.id)
 from public.sc_profile_comments c
 where coalesce(auth.jwt()->>'aal','')='aal2' and public.sc_is_staff()
 and (c.status='pending' or (c.status='approved' and exists(
  select 1 from public.sc_profile_comment_reports r where r.comment_id=c.id)))
 order by c.created_at asc
$$;
revoke all on function public.sc_admin_comment_queue() from public;
grant execute on function public.sc_admin_comment_queue() to authenticated;

create function public.sc_admin_decide_comment(p_comment_id uuid,p_decision text)
returns void language plpgsql security definer set search_path=''
as $$
begin
 if coalesce(auth.jwt()->>'aal','')<>'aal2' or not public.sc_is_staff() then
  raise exception 'staff aal2 required' using errcode='42501';
 end if;
 if p_decision not in ('approved','rejected','removed') then
  raise exception 'invalid decision %',p_decision using errcode='22023';
 end if;
 update public.sc_profile_comments
  set status=p_decision,moderated_at=now(),moderated_by=auth.uid()
  where id=p_comment_id;
 if not found then raise exception 'comment not found' using errcode='22023'; end if;
 insert into sc_private.comment_moderation_audit(comment_id,actor_id,decision)
  values (p_comment_id,auth.uid(),p_decision);
end;
$$;
revoke all on function public.sc_admin_decide_comment(uuid,text) from public;
grant execute on function public.sc_admin_decide_comment(uuid,text) to authenticated;

-- Galeria pública: lista mídia aprovada (foto/vídeo) de um perfil publicado. Nunca expõe storage_path
-- ao cliente final — somente service_role lê este caminho (igual sc_public_cover_source), consumido
-- pela edge function catalog-gallery, que faz o streaming de bytes.
create function public.sc_public_gallery_items(p_listing_id uuid)
returns table(id uuid,media_type text,mime_type text,is_cover boolean,display_order int)
language sql stable security definer set search_path=''
as $$
 select m.id,m.media_type,m.mime_type,m.is_cover,m.display_order
 from public.sc_public_listings l
 join public.advertiser_media m on m.user_id=l.advertiser_id
 where l.id=p_listing_id and l.published and m.review_status='approved'
 and m.media_type in ('image','video')
 order by m.is_cover desc,m.display_order,m.created_at
$$;
revoke all on function public.sc_public_gallery_items(uuid) from public, anon, authenticated;
grant execute on function public.sc_public_gallery_items(uuid) to service_role;

-- Fonte de bytes de um item específico (o próprio catalog-gallery valida id/tamanho antes de servir).
create function public.sc_public_gallery_item_source(p_listing_id uuid,p_media_id uuid)
returns table(storage_path text,mime_type text,media_type text)
language sql stable security definer set search_path=''
as $$
 select m.storage_path,m.mime_type,m.media_type
 from public.sc_public_listings l
 join public.advertiser_media m on m.user_id=l.advertiser_id
 where l.id=p_listing_id and l.published and m.id=p_media_id
 and m.review_status='approved' and m.media_type in ('image','video')
 limit 1
$$;
revoke all on function public.sc_public_gallery_item_source(uuid,uuid) from public, anon, authenticated;
grant execute on function public.sc_public_gallery_item_source(uuid,uuid) to service_role;
