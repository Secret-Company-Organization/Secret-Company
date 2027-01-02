-- Preparação para lançamento: aceite dos termos, canal público de denúncias e dados pessoais, limites e endurecimento.

-- 1. Aceite dos termos: hora do servidor, uma linha por versão. Gravado no cadastro ou pelo próprio titular.
create table if not exists public.sc_terms_acceptances(
 user_id uuid not null references auth.users(id) on delete cascade,
 version text not null check(version ~ '^\d{4}-\d{2}-\d{2}$'),
 accepted_at timestamptz not null default now(),
 primary key(user_id,version));
alter table public.sc_terms_acceptances enable row level security;
revoke all on public.sc_terms_acceptances from public,anon,authenticated;
grant select on public.sc_terms_acceptances to authenticated;
drop policy if exists "terms own read" on public.sc_terms_acceptances;
create policy "terms own read" on public.sc_terms_acceptances for select to authenticated using (user_id=(select auth.uid()));

create or replace function public.sc_accept_terms(p_version text)
returns void language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null then raise exception 'authentication required' using errcode='42501'; end if;
 if p_version is null or p_version !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'invalid version' using errcode='22023'; end if;
 insert into public.sc_terms_acceptances(user_id,version) values (auth.uid(),p_version) on conflict do nothing;
end $$;
revoke all on function public.sc_accept_terms(text) from public,anon;
grant execute on function public.sc_accept_terms(text) to authenticated;

create or replace function private.create_member_profile()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 insert into public.member_profiles(user_id,display_name)
 values(new.id, left(coalesce(new.raw_user_meta_data->>'display_name',''),80));
 if new.raw_user_meta_data->>'terms_version' ~ '^\d{4}-\d{2}-\d{2}$' then
  insert into public.sc_terms_acceptances(user_id,version) values (new.id,new.raw_user_meta_data->>'terms_version') on conflict do nothing;
 end if;
 return new;
end; $$;

-- 2. Limite por origem. Guarda só um resumo do endereço, apagado em até um dia após novos acessos.
create table if not exists sc_private.request_hits(
 bucket text not null, origin text not null, at timestamptz not null default now());
create index if not exists request_hits_lookup_idx on sc_private.request_hits(bucket,origin,at);
create index if not exists request_hits_at_idx on sc_private.request_hits(at);
alter table sc_private.request_hits enable row level security;
revoke all on sc_private.request_hits from public,anon,authenticated;

create or replace function sc_private.sc_allow_request(p_bucket text,p_limit integer,p_window interval)
returns boolean language plpgsql security definer set search_path='' as $$
declare h json := nullif(current_setting('request.headers',true),'')::json; v_origin text;
begin
 v_origin := encode(sha256(convert_to(coalesce(h->>'cf-connecting-ip',split_part(h->>'x-forwarded-for',',',1),'-')||':'||current_date,'UTF8')),'hex');
 perform pg_advisory_xact_lock(hashtextextended(p_bucket||v_origin,0));
 delete from sc_private.request_hits where at<now()-interval '1 day';
 if (select count(*) from sc_private.request_hits where bucket=p_bucket and origin=v_origin and at>now()-p_window)>=p_limit then return false; end if;
 insert into sc_private.request_hits(bucket,origin) values (p_bucket,v_origin);
 return true;
end $$;
revoke all on function sc_private.sc_allow_request(text,integer,interval) from public,anon,authenticated;

-- 3. Canal público: qualquer pessoa, com ou sem conta, denuncia ou exerce direitos sobre seus dados.
create table if not exists public.sc_public_reports(
 id uuid primary key default gen_random_uuid(),
 protocol text not null unique default upper(substr(replace(gen_random_uuid()::text,'-',''),1,12)),
 kind text not null check(kind in ('minor_safety','exploitation','non_consensual','impersonation','data_protection','copyright','other')),
 target text check(char_length(target)<=300),
 description text not null check(char_length(description) between 20 and 3000),
 contact_email text check(char_length(contact_email)<=254),
 status text not null default 'pending' check(status in ('pending','resolved','dismissed')),
 created_at timestamptz not null default now(),
 resolved_by uuid references auth.users(id) on delete set null,
 resolved_at timestamptz,
 resolution_note text);
create index if not exists sc_public_reports_pending_idx on public.sc_public_reports(created_at) where status='pending';
create index if not exists sc_public_reports_resolved_by_idx on public.sc_public_reports(resolved_by);
alter table public.sc_public_reports enable row level security;
revoke all on public.sc_public_reports from public,anon,authenticated;

create or replace function public.sc_submit_public_report(p_kind text,p_description text,p_target text default null,p_email text default null)
returns text language plpgsql security definer set search_path='' as $$
declare v_protocol text; v_email text := nullif(lower(btrim(p_email)),'');
begin
 if p_kind is null or p_kind not in ('minor_safety','exploitation','non_consensual','impersonation','data_protection','copyright','other') then
  raise exception 'invalid kind' using errcode='22023'; end if;
 if char_length(btrim(coalesce(p_description,''))) not between 20 and 3000 or char_length(coalesce(p_target,''))>300 then
  raise exception 'invalid text length' using errcode='22023'; end if;
 if v_email is not null and (char_length(v_email)>254 or v_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$') then
  raise exception 'invalid email' using errcode='22023'; end if;
 -- Pedido sobre dados pessoais precisa de resposta.
 if p_kind='data_protection' and v_email is null then raise exception 'email required' using errcode='22023'; end if;
 if not sc_private.sc_allow_request('public_report',5,interval '1 hour') then
  raise exception 'too many requests' using errcode='54000'; end if;
 insert into public.sc_public_reports(kind,target,description,contact_email)
 values (p_kind,nullif(btrim(p_target),''),btrim(p_description),v_email) returning protocol into v_protocol;
 return v_protocol;
end $$;
revoke all on function public.sc_submit_public_report(text,text,text,text) from public;
grant execute on function public.sc_submit_public_report(text,text,text,text) to anon,authenticated;

create or replace function public.sc_admin_public_reports_queue()
returns table(id uuid,protocol text,kind text,target text,reason text,contact_email text,created_at timestamptz)
language plpgsql stable security definer set search_path='' as $$
begin
 if coalesce(auth.jwt()->>'aal','')<>'aal2' or not public.sc_is_staff() then raise exception 'staff aal2 required' using errcode='42501'; end if;
 return query select r.id,r.protocol,r.kind,r.target,r.description,r.contact_email,r.created_at from public.sc_public_reports r
  where r.status='pending'
  order by case r.kind when 'minor_safety' then 0 when 'exploitation' then 1 when 'non_consensual' then 2 else 3 end,r.created_at limit 200;
end $$;
revoke all on function public.sc_admin_public_reports_queue() from public,anon;
grant execute on function public.sc_admin_public_reports_queue() to authenticated;

create or replace function public.sc_admin_resolve_public_report(p_report_id uuid,p_decision text,p_note text)
returns void language plpgsql security definer set search_path='' as $$
begin
 if coalesce(auth.jwt()->>'aal','')<>'aal2' or not public.sc_is_staff() then raise exception 'staff aal2 required' using errcode='42501'; end if;
 if p_decision is null or p_decision not in ('resolved','dismissed') or char_length(btrim(coalesce(p_note,''))) not between 10 and 1000 then
  raise exception 'invalid decision' using errcode='22023'; end if;
 update public.sc_public_reports set status=p_decision,resolved_by=auth.uid(),resolved_at=now(),resolution_note=btrim(p_note)
  where id=p_report_id and status='pending';
 if not found then raise exception 'report not found or already resolved' using errcode='22023'; end if;
end $$;
revoke all on function public.sc_admin_resolve_public_report(uuid,text,text) from public,anon;
grant execute on function public.sc_admin_resolve_public_report(uuid,text,text) to authenticated;

-- 4. Alertas da equipe incluem o canal público.
create or replace function public.sc_admin_pending_alerts()
returns table(kind text,pending bigint,oldest_at timestamptz)
language plpgsql stable security definer set search_path='' as $$
begin
 if coalesce(auth.jwt()->>'aal','')<>'aal2' or not public.sc_is_staff() then
  raise exception 'staff aal2 required' using errcode='42501';
 end if;
 return query select x.k,x.n,x.o from (
  select 'public_reports' k,count(*) n,min(r.created_at) o from public.sc_public_reports r where status='pending'
  union all select 'applications',count(*),min(submitted_at) from public.advertiser_applications where status='pending'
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

-- 5. Visualização anônima: uma por perfil e origem a cada 30 minutos, como já valia para quem está conectado.
create or replace function public.sc_track_profile_view(p_listing_id uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
 if not exists (select 1 from public.sc_public_listings where id=p_listing_id and published and advertiser_id is distinct from auth.uid()) then return; end if;
 if auth.uid() is null then
  if not sc_private.sc_allow_request('view:'||p_listing_id,1,interval '30 minutes') then return; end if;
 elsif exists (select 1 from public.sc_profile_interactions
   where listing_id=p_listing_id and actor_id=auth.uid() and kind='view' and created_at>now()-interval '30 minutes') then return; end if;
 insert into public.sc_profile_interactions(listing_id,actor_id,kind) values (p_listing_id,auth.uid(),'view');
end $$;

-- 6. Funções que já exigiam sessão deixam de ser chamáveis sem ela.
do $$
declare f regprocedure;
begin
 for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.proname in ('sc_admin_decide_specialty','sc_admin_revoke_contact_channel','sc_admin_prontoid_status',
   'sc_my_prontoid_status','sc_report_profile_comment','sc_set_advertiser_bio','sc_set_advertiser_contact_channel',
   'sc_set_advertiser_contact_consent','sc_set_advertiser_self_service_fields','sc_set_advertiser_specialty')
 loop
  execute format('revoke all on function %s from public,anon',f);
  execute format('grant execute on function %s to authenticated',f);
 end loop;
end $$;
alter function sc_private.sc_provider_column_immutable() set search_path='';

-- 7. Políticas repetidas: saem as criadas à mão em produção; ficam as versionadas, com a mesma regra.
drop policy if exists messages_participant_read on public.sc_conversation_messages;
drop policy if exists reports_create_participant on public.sc_conversation_reports;
drop policy if exists reports_read_own on public.sc_conversation_reports;
drop policy if exists conversation_participants_read on public.sc_conversations;
alter policy "prontoid self read" on public.sc_prontoid_verifications using (user_id=(select auth.uid()));

-- 8. Índices das chaves usadas em consultas e exclusões de conta.
create index if not exists sc_conversations_advertiser_idx on public.sc_conversations(advertiser_id);
create index if not exists sc_conversations_listing_idx on public.sc_conversations(listing_id);
create index if not exists sc_conversation_messages_sender_idx on public.sc_conversation_messages(sender_id);
create index if not exists sc_conversation_blocks_blocked_idx on public.sc_conversation_blocks(blocked_id);
create index if not exists sc_conversation_reports_conversation_idx on public.sc_conversation_reports(conversation_id);
create index if not exists sc_conversation_reports_reporter_idx on public.sc_conversation_reports(reporter_id);
create index if not exists sc_profile_interactions_actor_idx on public.sc_profile_interactions(actor_id);
create index if not exists sc_profile_comments_author_idx on public.sc_profile_comments(author_id);
create index if not exists sc_profile_comment_reports_reporter_idx on public.sc_profile_comment_reports(reporter_id);
create index if not exists sc_subscriber_favorites_listing_idx on public.sc_subscriber_favorites(listing_id);
create index if not exists sc_advertiser_favorites_listing_idx on public.sc_advertiser_favorites(listing_id);
create index if not exists sc_private_gallery_requests_viewer_idx on public.sc_private_gallery_requests(viewer_id);
create index if not exists sc_live_participants_user_idx on public.sc_live_participants(user_id);
create index if not exists sc_live_private_requests_viewer_idx on public.sc_live_private_requests(viewer_id);
create index if not exists sc_live_private_requests_room_idx on public.sc_live_private_requests(room_id);
create index if not exists sc_live_reports_room_idx on public.sc_live_reports(room_id);
create index if not exists sc_live_reports_reporter_idx on public.sc_live_reports(reporter_id);
create index if not exists sc_live_audit_events_room_idx on public.sc_live_audit_events(room_id);
create index if not exists sc_moderation_cases_advertiser_idx on public.sc_moderation_cases(advertiser_id);
create index if not exists sc_moderation_cases_reporter_idx on public.sc_moderation_cases(reporter_id);
create index if not exists sc_listing_audit_advertiser_idx on public.sc_listing_audit(advertiser_id);
create index if not exists sc_refunds_intent_idx on public.sc_refunds(payment_intent_id);
create index if not exists sc_chargebacks_intent_idx on public.sc_chargebacks(payment_intent_id);
create index if not exists sc_cash_contributions_recipient_idx on public.sc_cash_contributions(recipient_id);
create index if not exists sc_gift_events_sender_idx on public.sc_gift_events(sender_id);
create index if not exists sc_gift_events_recipient_idx on public.sc_gift_events(recipient_id);
create index if not exists sc_featured_contracts_advertiser_idx on public.sc_featured_contracts(advertiser_id);
create index if not exists sc_featured_refund_reviews_contract_idx on public.sc_featured_refund_reviews(contract_id);
