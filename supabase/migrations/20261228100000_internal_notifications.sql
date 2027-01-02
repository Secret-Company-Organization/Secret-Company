-- Issue #66 (item 1): notificações internas. Um único mecanismo reutilizável (tabela +
-- função de inserção SECURITY DEFINER) acionado por gatilhos em cima de tabelas já existentes —
-- nenhuma tabela nova de domínio além de sc_notifications em si. Preparada, não aplicada ao
-- projeto remoto nesta rodada.

create table public.sc_notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in (
    'message','application_decision','media_decision','moderation_case_resolution',
    'appeal_decision','identity_decision','support_reply','live_request_new',
    'live_request_decision','listing_status_change'
  )),
  payload jsonb not null default '{}'::jsonb,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index sc_notifications_user_unread_idx on public.sc_notifications(user_id, created_at desc) where read_at is null;
create index sc_notifications_user_idx on public.sc_notifications(user_id, created_at desc);
alter table public.sc_notifications enable row level security;
revoke all on public.sc_notifications from anon, authenticated;
grant select on public.sc_notifications to authenticated;
grant update(read_at) on public.sc_notifications to authenticated;
create policy notifications_owner_read on public.sc_notifications
  for select to authenticated using (user_id = (select auth.uid()));
create policy notifications_owner_mark_read on public.sc_notifications
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create or replace function sc_private.sc_notify(p_user_id uuid, p_kind text, p_payload jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_user_id is null then
    return;
  end if;
  insert into public.sc_notifications(user_id, kind, payload)
  values (p_user_id, p_kind, coalesce(p_payload, '{}'::jsonb));
end;
$$;
revoke all on function sc_private.sc_notify(uuid,text,jsonb) from public, anon, authenticated;

create or replace function public.sc_my_notifications(p_limit int default 50, p_offset int default 0, p_unread_only boolean default false)
returns setof public.sc_notifications
language sql stable security invoker set search_path = '' as $$
  select * from public.sc_notifications
  where user_id = (select auth.uid())
    and (not p_unread_only or read_at is null)
  order by created_at desc
  limit greatest(least(coalesce(p_limit,50),200),1)
  offset greatest(coalesce(p_offset,0),0)
$$;
revoke all on function public.sc_my_notifications(int,int,boolean) from public, anon;
grant execute on function public.sc_my_notifications(int,int,boolean) to authenticated;

create or replace function public.sc_unread_notification_count()
returns bigint language sql stable security invoker set search_path = '' as $$
  select count(*) from public.sc_notifications where user_id = (select auth.uid()) and read_at is null
$$;
revoke all on function public.sc_unread_notification_count() from public, anon;
grant execute on function public.sc_unread_notification_count() to authenticated;

create or replace function public.sc_mark_notification_read(p_id uuid)
returns void language sql security invoker set search_path = '' as $$
  update public.sc_notifications set read_at = now()
  where id = p_id and user_id = (select auth.uid()) and read_at is null
$$;
revoke all on function public.sc_mark_notification_read(uuid) from public, anon;
grant execute on function public.sc_mark_notification_read(uuid) to authenticated;

create or replace function public.sc_mark_all_notifications_read()
returns void language sql security invoker set search_path = '' as $$
  update public.sc_notifications set read_at = now()
  where user_id = (select auth.uid()) and read_at is null
$$;
revoke all on function public.sc_mark_all_notifications_read() from public, anon;
grant execute on function public.sc_mark_all_notifications_read() to authenticated;

-- 1) Mensagens: notifica o outro participante (nunca o remetente). Um bloqueio já impede a
-- inserção da mensagem via RLS (sc_private.can_send_conversation_message, migration
-- 20261126175136) antes deste gatilho sequer rodar — "respeito aos bloqueios" já garantido.
create or replace function sc_private.sc_notify_new_message()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_other uuid;
begin
  select case when c.subscriber_id = new.sender_id then c.advertiser_id else c.subscriber_id end
    into v_other
  from public.sc_conversations c where c.id = new.conversation_id;
  perform sc_private.sc_notify(v_other, 'message', jsonb_build_object('conversation_id', new.conversation_id, 'sender_id', new.sender_id));
  return new;
end;
$$;
revoke all on function sc_private.sc_notify_new_message() from public, anon, authenticated;
drop trigger if exists sc_notify_on_message on public.sc_conversation_messages;
create trigger sc_notify_on_message after insert on public.sc_conversation_messages
for each row execute function sc_private.sc_notify_new_message();

-- 2) Moderação / alterações de status: aplicação, mídia, caso de moderação, recurso, identidade.
create or replace function sc_private.sc_notify_application_decision()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status is distinct from old.status and new.status in ('approved','rejected') then
    perform sc_private.sc_notify(new.user_id, 'application_decision', jsonb_build_object('status', new.status));
  end if;
  return new;
end;
$$;
revoke all on function sc_private.sc_notify_application_decision() from public, anon, authenticated;
drop trigger if exists sc_notify_on_application_decision on public.advertiser_applications;
create trigger sc_notify_on_application_decision after update of status on public.advertiser_applications
for each row execute function sc_private.sc_notify_application_decision();

create or replace function sc_private.sc_notify_media_decision()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.review_status is distinct from old.review_status and new.review_status in ('approved','rejected') then
    perform sc_private.sc_notify(new.user_id, 'media_decision', jsonb_build_object('media_id', new.id, 'status', new.review_status));
  end if;
  return new;
end;
$$;
revoke all on function sc_private.sc_notify_media_decision() from public, anon, authenticated;
drop trigger if exists sc_notify_on_media_decision on public.advertiser_media;
create trigger sc_notify_on_media_decision after update of review_status on public.advertiser_media
for each row execute function sc_private.sc_notify_media_decision();

create or replace function sc_private.sc_notify_moderation_case()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status is distinct from old.status and new.status in ('resolved','dismissed') then
    perform sc_private.sc_notify(new.advertiser_id, 'moderation_case_resolution', jsonb_build_object('case_id', new.id, 'status', new.status));
  end if;
  return new;
end;
$$;
revoke all on function sc_private.sc_notify_moderation_case() from public, anon, authenticated;
drop trigger if exists sc_notify_on_moderation_case on public.sc_moderation_cases;
create trigger sc_notify_on_moderation_case after update of status on public.sc_moderation_cases
for each row execute function sc_private.sc_notify_moderation_case();

create or replace function sc_private.sc_notify_appeal_decision()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status is distinct from old.status and new.status in ('accepted','denied') then
    perform sc_private.sc_notify(new.advertiser_id, 'appeal_decision', jsonb_build_object('appeal_id', new.id, 'status', new.status));
  end if;
  return new;
end;
$$;
revoke all on function sc_private.sc_notify_appeal_decision() from public, anon, authenticated;
drop trigger if exists sc_notify_on_appeal_decision on public.sc_advertiser_appeals;
create trigger sc_notify_on_appeal_decision after update of status on public.sc_advertiser_appeals
for each row execute function sc_private.sc_notify_appeal_decision();

-- identity_verification_requests é compartilhada pelo fluxo de KYC do acompanhante e pelo de
-- idade/identidade do assinante (migrations 20261121052610 e 20261223140000) — um único gatilho
-- cobre os dois.
create or replace function sc_private.sc_notify_identity_decision()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status is distinct from old.status and new.status in ('approved','rejected') then
    perform sc_private.sc_notify(new.user_id, 'identity_decision', jsonb_build_object('status', new.status));
  end if;
  return new;
end;
$$;
revoke all on function sc_private.sc_notify_identity_decision() from public, anon, authenticated;
drop trigger if exists sc_notify_on_identity_decision on public.identity_verification_requests;
create trigger sc_notify_on_identity_decision after update of status on public.identity_verification_requests
for each row execute function sc_private.sc_notify_identity_decision();

-- 3) Suporte: só resposta de staff notifica (o próprio requerente não precisa de aviso do que ele
-- mesmo escreveu).
create or replace function sc_private.sc_notify_support_reply()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_user uuid;
begin
  if new.sender_role = 'staff' then
    select user_id into v_user from public.sc_subscriber_tickets where id = new.ticket_id;
    perform sc_private.sc_notify(v_user, 'support_reply', jsonb_build_object('ticket_id', new.ticket_id));
  end if;
  return new;
end;
$$;
revoke all on function sc_private.sc_notify_support_reply() from public, anon, authenticated;
drop trigger if exists sc_notify_on_support_reply on public.sc_subscriber_ticket_messages;
create trigger sc_notify_on_support_reply after insert on public.sc_subscriber_ticket_messages
for each row execute function sc_private.sc_notify_support_reply();

-- 4) Solicitações privadas (Secret Live): nova solicitação notifica o anunciante; decisão
-- (aceita/recusada) notifica quem pediu.
create or replace function sc_private.sc_notify_live_request_new()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'requested' then
    perform sc_private.sc_notify(new.advertiser_id, 'live_request_new', jsonb_build_object('request_id', new.id));
  end if;
  return new;
end;
$$;
revoke all on function sc_private.sc_notify_live_request_new() from public, anon, authenticated;
drop trigger if exists sc_notify_on_live_request_new on public.sc_live_private_requests;
create trigger sc_notify_on_live_request_new after insert on public.sc_live_private_requests
for each row execute function sc_private.sc_notify_live_request_new();

create or replace function sc_private.sc_notify_live_request_decision()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status is distinct from old.status and new.status in ('accepted','declined') then
    perform sc_private.sc_notify(new.viewer_id, 'live_request_decision', jsonb_build_object('request_id', new.id, 'status', new.status));
  end if;
  return new;
end;
$$;
revoke all on function sc_private.sc_notify_live_request_decision() from public, anon, authenticated;
drop trigger if exists sc_notify_on_live_request_decision on public.sc_live_private_requests;
create trigger sc_notify_on_live_request_decision after update of status on public.sc_live_private_requests
for each row execute function sc_private.sc_notify_live_request_decision();

-- 5) Alterações de status: publicação/despublicação do anúncio. Reaproveita sc_listing_audit, já
-- escrito por sc_admin_set_listing em toda troca (migration 20261121075710) — nenhuma tabela nova.
create or replace function sc_private.sc_notify_listing_status_change()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform sc_private.sc_notify(new.advertiser_id, 'listing_status_change', jsonb_build_object('action', new.action));
  return new;
end;
$$;
revoke all on function sc_private.sc_notify_listing_status_change() from public, anon, authenticated;
drop trigger if exists sc_notify_on_listing_audit on public.sc_listing_audit;
create trigger sc_notify_on_listing_audit after insert on public.sc_listing_audit
for each row execute function sc_private.sc_notify_listing_status_change();
