-- Issue #66 (ordem de Max: "revise... identifique e implemente funções ausentes"; "corrija, não
-- apenas documente"). Achado real: sc_conversation_reports, sc_profile_comment_reports e
-- sc_live_reports já permitem denúncia (RLS enabled; sc_live_reports e sc_profile_comment_reports
-- já tinham caminho de submissão — sc_report_profile_comment() e, nesta mesma rodada, a nova rota
-- POST /v1/live/reports e sc_report_live_room(); sc_conversation_reports tinha GRANT de tabela mas
-- ZERO política RLS, ou seja, a denúncia de conversa estava de fato bloqueada/quebrada), mas em
-- NENHUM dos três casos a staff tinha qualquer jeito de ler ou resolver as denúncias — nem
-- política RLS, nem RPC admin. Esta migration fecha os três.

-- 1) sc_conversation_reports: faltava status + RLS de submissão (estava quebrada) e leitura própria.
alter table public.sc_conversation_reports
  add column if not exists status text not null default 'open' check (status in ('open','reviewing','resolved','dismissed')),
  add column if not exists resolved_by uuid references auth.users(id),
  add column if not exists resolved_at timestamptz,
  add column if not exists resolution_note text;
drop policy if exists conversation_report_participant_insert on public.sc_conversation_reports;
create policy conversation_report_participant_insert on public.sc_conversation_reports
  for insert to authenticated
  with check (
    reporter_id = (select auth.uid())
    and exists (
      select 1 from public.sc_conversations c
      where c.id = sc_conversation_reports.conversation_id
        and (c.subscriber_id = (select auth.uid()) or c.advertiser_id = (select auth.uid()))
    )
  );
drop policy if exists conversation_report_owner_read on public.sc_conversation_reports;
create policy conversation_report_owner_read on public.sc_conversation_reports
  for select to authenticated using (reporter_id = (select auth.uid()));

-- 2) sc_profile_comment_reports: faltava status; e tinha GRANT ALL (select/insert/update/delete)
-- de tabela para anon E authenticated sem nenhuma política — hoje inofensivo só porque RLS nega
-- tudo por padrão sem política, mas é um grant mais largo do que o necessário (defesa em
-- profundidade: se alguém um dia criar uma política permissiva por engano, anon ganharia acesso
-- de escrita/leitura/exclusão total). Aperta para o mesmo padrão usado em todo o resto do projeto:
-- submissão só via sc_report_profile_comment() (já existe, security definer), leitura só da
-- própria denúncia.
alter table public.sc_profile_comment_reports
  add column if not exists status text not null default 'open' check (status in ('open','reviewing','resolved','dismissed')),
  add column if not exists resolved_by uuid references auth.users(id),
  add column if not exists resolved_at timestamptz,
  add column if not exists resolution_note text;
revoke all on public.sc_profile_comment_reports from anon, authenticated;
grant select on public.sc_profile_comment_reports to authenticated;
drop policy if exists profile_comment_report_owner_read on public.sc_profile_comment_reports;
create policy profile_comment_report_owner_read on public.sc_profile_comment_reports
  for select to authenticated using (reporter_id = (select auth.uid()));

-- 3) sc_live_reports: já tinha status; só faltava o rastro de resolução.
alter table public.sc_live_reports
  add column if not exists resolved_by uuid references auth.users(id),
  add column if not exists resolved_at timestamptz,
  add column if not exists resolution_note text;

-- Notificação de resolução reutiliza sc_notifications (migration 20261228100000) — adiciona o
-- novo kind ao check existente.
alter table public.sc_notifications drop constraint if exists sc_notifications_kind_check;
alter table public.sc_notifications add constraint sc_notifications_kind_check check (kind in (
  'message','application_decision','media_decision','moderation_case_resolution',
  'appeal_decision','identity_decision','support_reply','live_request_new',
  'live_request_decision','listing_status_change','report_resolved'
));

-- --- Filas e resolução, staff-only: exige aal2 (segundo fator) + sc_is_staff(), igual a TODO
-- outro sc_admin_* do projeto (ex.: sc_admin_document_queue, sc_admin_decide_comment,
-- sc_review_media) -------------------------------------------------------------------------

create or replace function public.sc_admin_conversation_reports_queue(p_status text default 'open')
returns setof public.sc_conversation_reports
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or coalesce((select auth.jwt()->>'aal'),'') <> 'aal2' or not public.sc_is_staff() then raise exception 'not authorized' using errcode = '42501'; end if;
  return query select * from public.sc_conversation_reports where status = p_status order by created_at;
end;
$$;
revoke all on function public.sc_admin_conversation_reports_queue(text) from public, anon;
grant execute on function public.sc_admin_conversation_reports_queue(text) to authenticated;

create or replace function public.sc_admin_conversation_report_messages(p_report_id uuid, p_limit int default 50)
returns setof public.sc_conversation_messages
language plpgsql stable security definer set search_path = '' as $$
declare v_conversation uuid;
begin
  if auth.uid() is null or coalesce((select auth.jwt()->>'aal'),'') <> 'aal2' or not public.sc_is_staff() then raise exception 'not authorized' using errcode = '42501'; end if;
  select conversation_id into v_conversation from public.sc_conversation_reports where id = p_report_id;
  if v_conversation is null then raise exception 'report not found' using errcode = '22023'; end if;
  return query select * from public.sc_conversation_messages
    where conversation_id = v_conversation
    order by created_at desc
    limit greatest(least(coalesce(p_limit,50),200),1);
end;
$$;
revoke all on function public.sc_admin_conversation_report_messages(uuid,int) from public, anon;
grant execute on function public.sc_admin_conversation_report_messages(uuid,int) to authenticated;

create or replace function public.sc_admin_resolve_conversation_report(p_report_id uuid, p_decision text, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v_reporter uuid;
begin
  if auth.uid() is null or coalesce((select auth.jwt()->>'aal'),'') <> 'aal2' or not public.sc_is_staff() then raise exception 'not authorized' using errcode = '42501'; end if;
  if p_decision not in ('resolved','dismissed') then raise exception 'invalid decision' using errcode = '22023'; end if;
  update public.sc_conversation_reports
    set status = p_decision, resolved_by = auth.uid(), resolved_at = now(), resolution_note = p_note
    where id = p_report_id and status in ('open','reviewing')
    returning reporter_id into v_reporter;
  if v_reporter is null then raise exception 'report not found or already resolved' using errcode = '22023'; end if;
  perform sc_private.sc_notify(v_reporter, 'report_resolved', jsonb_build_object('domain','conversation','report_id',p_report_id,'decision',p_decision));
end;
$$;
revoke all on function public.sc_admin_resolve_conversation_report(uuid,text,text) from public, anon;
grant execute on function public.sc_admin_resolve_conversation_report(uuid,text,text) to authenticated;

create or replace function public.sc_admin_profile_comment_reports_queue(p_status text default 'open')
returns setof public.sc_profile_comment_reports
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or coalesce((select auth.jwt()->>'aal'),'') <> 'aal2' or not public.sc_is_staff() then raise exception 'not authorized' using errcode = '42501'; end if;
  return query select * from public.sc_profile_comment_reports where status = p_status order by created_at;
end;
$$;
revoke all on function public.sc_admin_profile_comment_reports_queue(text) from public, anon;
grant execute on function public.sc_admin_profile_comment_reports_queue(text) to authenticated;

create or replace function public.sc_admin_resolve_profile_comment_report(p_report_id uuid, p_decision text, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v_reporter uuid;
begin
  if auth.uid() is null or coalesce((select auth.jwt()->>'aal'),'') <> 'aal2' or not public.sc_is_staff() then raise exception 'not authorized' using errcode = '42501'; end if;
  if p_decision not in ('resolved','dismissed') then raise exception 'invalid decision' using errcode = '22023'; end if;
  update public.sc_profile_comment_reports
    set status = p_decision, resolved_by = auth.uid(), resolved_at = now(), resolution_note = p_note
    where id = p_report_id and status in ('open','reviewing')
    returning reporter_id into v_reporter;
  if v_reporter is null then raise exception 'report not found or already resolved' using errcode = '22023'; end if;
  perform sc_private.sc_notify(v_reporter, 'report_resolved', jsonb_build_object('domain','profile_comment','report_id',p_report_id,'decision',p_decision));
end;
$$;
revoke all on function public.sc_admin_resolve_profile_comment_report(uuid,text,text) from public, anon;
grant execute on function public.sc_admin_resolve_profile_comment_report(uuid,text,text) to authenticated;

create or replace function public.sc_admin_live_reports_queue(p_status text default 'pending')
returns setof public.sc_live_reports
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or coalesce((select auth.jwt()->>'aal'),'') <> 'aal2' or not public.sc_is_staff() then raise exception 'not authorized' using errcode = '42501'; end if;
  return query select * from public.sc_live_reports where status = p_status order by created_at;
end;
$$;
revoke all on function public.sc_admin_live_reports_queue(text) from public, anon;
grant execute on function public.sc_admin_live_reports_queue(text) to authenticated;

create or replace function public.sc_admin_resolve_live_report(p_report_id uuid, p_decision text, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v_reporter uuid;
begin
  if auth.uid() is null or coalesce((select auth.jwt()->>'aal'),'') <> 'aal2' or not public.sc_is_staff() then raise exception 'not authorized' using errcode = '42501'; end if;
  if p_decision not in ('resolved','dismissed') then raise exception 'invalid decision' using errcode = '22023'; end if;
  update public.sc_live_reports
    set status = p_decision, resolved_by = auth.uid(), resolved_at = now(), resolution_note = p_note
    where id = p_report_id and status in ('pending','reviewing')
    returning reporter_id into v_reporter;
  if v_reporter is null then raise exception 'report not found or already resolved' using errcode = '22023'; end if;
  perform sc_private.sc_notify(v_reporter, 'report_resolved', jsonb_build_object('domain','live_room','report_id',p_report_id,'decision',p_decision));
end;
$$;
revoke all on function public.sc_admin_resolve_live_report(uuid,text,text) from public, anon;
grant execute on function public.sc_admin_resolve_live_report(uuid,text,text) to authenticated;

-- --- Visibilidade de auditoria para staff (achado menor: trilhas já gravadas, nunca lidas) -----

create or replace function public.sc_admin_listing_audit(p_user_id uuid default null, p_limit int default 100)
returns setof public.sc_listing_audit
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or coalesce((select auth.jwt()->>'aal'),'') <> 'aal2' or not public.sc_is_staff() then raise exception 'not authorized' using errcode = '42501'; end if;
  return query select * from public.sc_listing_audit
    where p_user_id is null or advertiser_id = p_user_id
    order by created_at desc
    limit greatest(least(coalesce(p_limit,100),500),1);
end;
$$;
revoke all on function public.sc_admin_listing_audit(uuid,int) from public, anon;
grant execute on function public.sc_admin_listing_audit(uuid,int) to authenticated;

create or replace function public.sc_admin_live_audit_events(p_room_id uuid default null, p_limit int default 100)
returns setof public.sc_live_audit_events
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or coalesce((select auth.jwt()->>'aal'),'') <> 'aal2' or not public.sc_is_staff() then raise exception 'not authorized' using errcode = '42501'; end if;
  return query select * from public.sc_live_audit_events
    where p_room_id is null or room_id = p_room_id
    order by occurred_at desc
    limit greatest(least(coalesce(p_limit,100),500),1);
end;
$$;
revoke all on function public.sc_admin_live_audit_events(uuid,int) from public, anon;
grant execute on function public.sc_admin_live_audit_events(uuid,int) to authenticated;
