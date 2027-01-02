-- Denúncias que podem ser concluídas, notas nos comentários, conversas não lidas, alertas da equipe,
-- aviso de assinatura vencida e fila de e-mails (sem envio enquanto a API não tiver provedor configurado).

-- 1. 'report_resolved' não era aceito: concluir qualquer denúncia falhava e era desfeito.
alter table public.sc_notifications drop constraint sc_notifications_kind_check;
alter table public.sc_notifications add constraint sc_notifications_kind_check check (kind in (
 'message','application_decision','media_decision','moderation_case_resolution','appeal_decision','identity_decision',
 'support_reply','live_request_new','live_request_decision','listing_status_change','contribution_received',
 'campaign_ending','subscription_expiring','subscription_expired','private_gallery_request','private_gallery_decision',
 'report_resolved'));
create index if not exists sc_notifications_unread_idx on public.sc_notifications(user_id,kind) where read_at is null;

-- 2. Nota opcional de 1 a 5, moderada junto com o comentário.
alter table public.sc_profile_comments add column if not exists rating smallint check (rating between 1 and 5);

drop function public.sc_submit_profile_comment(uuid,text);
create function public.sc_submit_profile_comment(p_advertiser_id uuid,p_body text,p_rating integer default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid;
begin
 if auth.uid() is null then raise exception 'authentication required' using errcode='42501'; end if;
 if not public.sc_is_verified_subscriber() then raise exception 'verified subscriber required' using errcode='42501'; end if;
 if auth.uid()=p_advertiser_id then raise exception 'cannot comment on own profile' using errcode='22023'; end if;
 if not exists (select 1 from public.sc_public_listings where advertiser_id=p_advertiser_id and published) then
  raise exception 'advertiser has no published listing' using errcode='22023';
 end if;
 if p_body is null or char_length(btrim(p_body)) not between 1 and 600 then
  raise exception 'comment length must be 1-600 characters' using errcode='22023';
 end if;
 if p_rating is not null and p_rating not between 1 and 5 then raise exception 'rating must be 1-5' using errcode='22023'; end if;
 begin
  insert into public.sc_profile_comments(advertiser_id,author_id,body,rating)
   values (p_advertiser_id,auth.uid(),btrim(p_body),p_rating) returning id into v_id;
 exception when unique_violation then
  raise exception 'a pending or published comment already exists for this profile' using errcode='23505';
 end;
 return v_id;
end $$;
revoke all on function public.sc_submit_profile_comment(uuid,text,integer) from public,anon;
grant execute on function public.sc_submit_profile_comment(uuid,text,integer) to authenticated,service_role;

drop function public.sc_public_profile_comments(uuid);
create function public.sc_public_profile_comments(p_listing_id uuid)
returns table(id uuid,body text,created_at timestamptz,rating smallint)
language sql stable security definer set search_path='' as $$
 select c.id,c.body,c.created_at,c.rating
 from public.sc_public_listings l join public.sc_profile_comments c on c.advertiser_id=l.advertiser_id
 where l.id=p_listing_id and l.published and c.status='approved'
 order by c.created_at desc
$$;
revoke all on function public.sc_public_profile_comments(uuid) from public;
grant execute on function public.sc_public_profile_comments(uuid) to anon,authenticated,service_role;

-- 3. Fila de comentários: só denúncias abertas, com os motivos. Decidir o comentário conclui as denúncias dele;
-- antes, um comentário denunciado e mantido voltava para a fila para sempre.
drop function public.sc_admin_comment_queue();
create function public.sc_admin_comment_queue()
returns table(id uuid,advertiser_id uuid,author_id uuid,body text,created_at timestamptz,report_count bigint,rating smallint,status text,report_reasons text[])
language sql stable security definer set search_path='' as $$
 select c.id,c.advertiser_id,c.author_id,c.body,c.created_at,count(r.id),c.rating,c.status,
  coalesce(array_agg(r.reason order by r.created_at) filter (where r.id is not null),'{}')
 from public.sc_profile_comments c
 left join public.sc_profile_comment_reports r on r.comment_id=c.id and r.status in ('open','reviewing')
 where coalesce(auth.jwt()->>'aal','')='aal2' and public.sc_is_staff() and c.status in ('pending','approved')
 group by c.id having c.status='pending' or count(r.id)>0
 order by c.created_at
$$;
revoke all on function public.sc_admin_comment_queue() from public,anon;
grant execute on function public.sc_admin_comment_queue() to authenticated,service_role;

create or replace function public.sc_admin_decide_comment(p_comment_id uuid,p_decision text)
returns void language plpgsql security definer set search_path='' as $$
declare r record;
begin
 if coalesce(auth.jwt()->>'aal','')<>'aal2' or not public.sc_is_staff() then
  raise exception 'staff aal2 required' using errcode='42501';
 end if;
 if p_decision is null or p_decision not in ('approved','rejected','removed') then
  raise exception 'invalid decision %',p_decision using errcode='22023';
 end if;
 update public.sc_profile_comments set status=p_decision,moderated_at=now(),moderated_by=auth.uid() where id=p_comment_id;
 if not found then raise exception 'comment not found' using errcode='22023'; end if;
 insert into sc_private.comment_moderation_audit(comment_id,actor_id,decision) values (p_comment_id,auth.uid(),p_decision);
 for r in update public.sc_profile_comment_reports
   set status=case when p_decision='approved' then 'dismissed' else 'resolved' end,resolved_by=auth.uid(),resolved_at=now()
   where comment_id=p_comment_id and status in ('open','reviewing') returning id,reporter_id,status
 loop
  perform sc_private.sc_notify(r.reporter_id,'report_resolved',jsonb_build_object('domain','profile_comment','report_id',r.id,'decision',r.status));
 end loop;
end $$;
revoke all on function public.sc_admin_decide_comment(uuid,text) from public,anon;

-- 4. Estatísticas: o próprio anunciante não conta, e a mesma conta conta uma vez a cada 30 minutos.
create or replace function public.sc_track_profile_view(p_listing_id uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
 if not exists (select 1 from public.sc_public_listings where id=p_listing_id and published and advertiser_id is distinct from auth.uid()) then return; end if;
 if auth.uid() is not null and exists (select 1 from public.sc_profile_interactions
   where listing_id=p_listing_id and actor_id=auth.uid() and kind='view' and created_at>now()-interval '30 minutes') then return; end if;
 insert into public.sc_profile_interactions(listing_id,actor_id,kind) values (p_listing_id,auth.uid(),'view');
end $$;
create or replace function public.sc_track_contact_click(p_listing_id uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or not public.sc_is_verified_subscriber() then return; end if;
 if not exists (select 1 from public.sc_public_listings where id=p_listing_id and published and advertiser_id<>auth.uid()) then return; end if;
 if exists (select 1 from public.sc_profile_interactions
   where listing_id=p_listing_id and actor_id=auth.uid() and kind='contact_click' and created_at>now()-interval '30 minutes') then return; end if;
 insert into public.sc_profile_interactions(listing_id,actor_id,kind) values (p_listing_id,auth.uid(),'contact_click');
end $$;
create index if not exists sc_profile_interactions_recent_idx on public.sc_profile_interactions(listing_id,actor_id,kind,created_at);

-- 5. Conversas com última atividade e não lidas. Roda com as permissões de quem chama (mesma RLS das tabelas).
create or replace function public.sc_my_conversations()
returns table(id uuid,listing_id uuid,subscriber_id uuid,advertiser_id uuid,last_message_at timestamptz,unread bigint)
language sql stable security invoker set search_path='' as $$
 select c.id,c.listing_id,c.subscriber_id,c.advertiser_id,
  (select max(m.created_at) from public.sc_conversation_messages m where m.conversation_id=c.id),
  (select count(*) from public.sc_notifications n where n.user_id=(select auth.uid()) and n.kind='message'
    and n.read_at is null and n.payload->>'conversation_id'=c.id::text)
 from public.sc_conversations c
 where (select auth.uid()) in (c.subscriber_id,c.advertiser_id)
 order by 5 desc nulls last,c.created_at desc
 limit 200
$$;
revoke all on function public.sc_my_conversations() from public,anon;
grant execute on function public.sc_my_conversations() to authenticated;

create or replace function public.sc_mark_conversation_read(p_conversation_id uuid)
returns void language sql security definer set search_path='' as $$
 update public.sc_notifications set read_at=now()
 where user_id=(select auth.uid()) and kind='message' and read_at is null and payload->>'conversation_id'=p_conversation_id::text
$$;
revoke all on function public.sc_mark_conversation_read(uuid) from public,anon;
grant execute on function public.sc_mark_conversation_read(uuid) to authenticated;

-- 6. Pendências da equipe: contagens calculadas na hora, sem dados pessoais.
create or replace function public.sc_admin_pending_alerts()
returns table(kind text,pending bigint,oldest_at timestamptz)
language plpgsql stable security definer set search_path='' as $$
begin
 if coalesce(auth.jwt()->>'aal','')<>'aal2' or not public.sc_is_staff() then
  raise exception 'staff aal2 required' using errcode='42501';
 end if;
 return query select x.k,x.n,x.o from (
  select 'applications' k,count(*) n,min(submitted_at) o from public.advertiser_applications where status='pending'
  union all select 'media',count(*),min(m.created_at) from public.advertiser_media m where review_status='pending'
  union all select 'moderation_cases',count(*),min(c.created_at) from public.sc_moderation_cases c where status in ('open','reviewing')
  union all select 'appeals',count(*),min(a.created_at) from public.sc_advertiser_appeals a where status='submitted'
  union all select 'comments',count(*),min(c.created_at) from public.sc_profile_comments c where status='pending' or (status='approved' and exists
   (select 1 from public.sc_profile_comment_reports r where r.comment_id=c.id and r.status in ('open','reviewing')))
  union all select 'conversation_reports',count(*),min(r.created_at) from public.sc_conversation_reports r where status in ('open','reviewing')
  union all select 'live_reports',count(*),min(r.created_at) from public.sc_live_reports r where status in ('pending','reviewing')
  union all select 'support',count(*),min(t.updated_at) from public.sc_subscriber_tickets t where status='awaiting_reply'
  union all select 'refunds',count(*),min(r.created_at) from public.sc_refunds r where status='pending'
  union all select 'payouts',count(*),min(p.created_at) from public.sc_payouts p where status='pending'
 ) x where x.n>0;
end $$;
revoke all on function public.sc_admin_pending_alerts() from public,anon;
grant execute on function public.sc_admin_pending_alerts() to authenticated;

-- 7. Aviso único quando a assinatura vence (o tipo existia, mas nunca era emitido).
create or replace function public.sc_dispatch_subscription_notices()
returns integer language plpgsql security definer set search_path='' as $$
declare r record; t int; n int := 0; v_days numeric; v_ins int;
begin
 for r in
  select a.user_id,'campaign_ending'::text as kind,c.ends_at as ref_at
   from public.advertiser_applications a,public.sc_launch_campaign c
   where a.status='approved' and c.enabled and now()>=c.starts_at and now()<c.ends_at and sc_private.sc_paid_tier(a.user_id) is null
  union all
  select p.user_id,'subscription_expiring',p.tier_expires_at from public.sc_advertiser_plan p
   where p.tier<>'gratuito' and p.status<>'expired' and p.tier_expires_at>now() and p.tier_expires_at<now()+interval '30 days'
  union all
  select p.user_id,'subscription_expired',p.tier_expires_at from public.sc_advertiser_plan p
   where p.tier<>'gratuito' and p.tier_expires_at<=now() and p.tier_expires_at>now()-interval '3 days'
 loop
  if r.kind='subscription_expired' then t := 0;
  else
   v_days := extract(epoch from (r.ref_at-now()))/86400.0;
   select min(x) into t from unnest(array[30,15,7,3,1]) x where v_days<=x;
  end if;
  if t is null then continue; end if;
  insert into public.sc_notice_log(user_id,kind,threshold_days,ref_at) values (r.user_id,r.kind,t,r.ref_at) on conflict do nothing;
  get diagnostics v_ins = row_count;
  if v_ins>0 then
   insert into public.sc_notifications(user_id,kind,payload) values (r.user_id,r.kind,jsonb_build_object('threshold_days',t,'ends_at',r.ref_at));
   n := n+1;
  end if;
 end loop;
 return n;
end $$;

-- 8. E-mails: a API busca avisos recentes e registra cada envio uma única vez. Sem provedor, nada é buscado.
create table if not exists sc_private.email_log(
 notification_id uuid primary key references public.sc_notifications(id) on delete cascade,
 attempts smallint not null default 1,
 claimed_at timestamptz not null default now(),
 sent_at timestamptz);
alter table sc_private.email_log enable row level security;
revoke all on sc_private.email_log from public,anon,authenticated;

create or replace function public.sc_claim_email_notices(p_limit integer default 20)
returns table(notification_id uuid,email text,kind text,ends_at timestamptz)
language plpgsql security definer set search_path='' as $$
begin
 return query
 with pending as (
  select n.id from public.sc_notifications n
  join auth.users u on u.id=n.user_id and u.email_confirmed_at is not null and u.email is not null
  left join public.sc_subscriber_preferences s on s.user_id=n.user_id
  left join sc_private.email_log l on l.notification_id=n.id
  where n.created_at>now()-interval '24 hours' and n.read_at is null
   and (l.notification_id is null or (l.sent_at is null and l.attempts<3 and l.claimed_at<now()-interval '10 minutes'))
   and (n.kind in ('subscription_expiring','subscription_expired','application_decision','identity_decision')
    or (n.kind in ('support_reply','live_request_decision','report_resolved','campaign_ending') and s.notifications_enabled is not false))
  order by n.created_at limit greatest(1,least(coalesce(p_limit,20),50))
 ), claimed as (
  insert into sc_private.email_log as e(notification_id) select p.id from pending p
  on conflict on constraint email_log_pkey do update set attempts=e.attempts+1,claimed_at=now()
   where e.sent_at is null and e.attempts<3 and e.claimed_at<now()-interval '10 minutes'
  returning e.notification_id
 )
 select n.id,u.email::text,n.kind,(n.payload->>'ends_at')::timestamptz
 from claimed c join public.sc_notifications n on n.id=c.notification_id join auth.users u on u.id=n.user_id;
end $$;
create or replace function public.sc_confirm_email_notice(p_notification_id uuid)
returns void language sql security definer set search_path='' as $$
 update sc_private.email_log set sent_at=now() where notification_id=p_notification_id and sent_at is null
$$;
revoke all on function public.sc_claim_email_notices(integer),public.sc_confirm_email_notice(uuid) from public,anon,authenticated;
grant execute on function public.sc_claim_email_notices(integer),public.sc_confirm_email_notice(uuid) to service_role;
