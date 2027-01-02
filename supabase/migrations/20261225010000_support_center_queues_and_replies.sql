-- Issue #27: Central de suporte (admin support center) — backend contract.
-- Adds a validated originating-profile column, normalizes the two-state status model
-- approved by Max (awaiting_reply/answered), and adds a reply/follow-up thread plus
-- staff-only queue, counters, thread, reply and history RPCs on top of the existing
-- sc_subscriber_tickets table and loadSupport() self-service flow.
-- Does not infer the origin of legacy tickets; only newly created tickets must declare
-- a validated source_role. No existing ticket is deleted.

alter table public.sc_subscriber_tickets
  add column if not exists source_role text;

alter table public.sc_subscriber_tickets
  drop constraint if exists sc_subscriber_tickets_source_role_check;
alter table public.sc_subscriber_tickets
  add constraint sc_subscriber_tickets_source_role_check
  check (source_role is null or source_role in ('subscriber','advertiser'));

-- Normalizes the two-visible-status model required by the approved spec (#27).
-- Existing legacy rows were already, in fact, awaiting a reply. The prior check
-- constraint (open/in_progress/resolved/closed) is dropped before the update so the
-- normalization itself cannot be blocked by the enum it is replacing.
alter table public.sc_subscriber_tickets
  drop constraint if exists sc_subscriber_tickets_status_check;

update public.sc_subscriber_tickets set status = 'awaiting_reply' where status = 'open';

alter table public.sc_subscriber_tickets
  alter column status set default 'awaiting_reply';

alter table public.sc_subscriber_tickets
  add constraint sc_subscriber_tickets_status_check
  check (status in ('awaiting_reply','answered'));

create index if not exists sc_subscriber_tickets_queue_idx
  on public.sc_subscriber_tickets (source_role, status, updated_at);

drop policy if exists ticket_owner_insert on public.sc_subscriber_tickets;
create policy ticket_owner_insert on public.sc_subscriber_tickets
  for insert
  with check (
    user_id = (select auth.uid())
    and status = 'awaiting_reply'
    and source_role in ('subscriber','advertiser')
    and (
      source_role = 'subscriber'
      or exists (
        select 1 from public.advertiser_applications a
        where a.user_id = (select auth.uid())
      )
    )
  );

-- Thread of staff replies and requester follow-ups. The original request stays on
-- sc_subscriber_tickets.subject/message, unchanged, for continuity with existing data.
create table if not exists public.sc_subscriber_ticket_messages (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.sc_subscriber_tickets(id) on delete cascade,
  sender_role text not null check (sender_role in ('requester','staff')),
  sender_id uuid not null default auth.uid(),
  body text not null check (char_length(body) between 1 and 3000),
  created_at timestamptz not null default now()
);

create index if not exists sc_subscriber_ticket_messages_ticket_idx
  on public.sc_subscriber_ticket_messages (ticket_id, created_at);

alter table public.sc_subscriber_ticket_messages enable row level security;

revoke all on public.sc_subscriber_ticket_messages from anon, authenticated;
grant select, insert on public.sc_subscriber_ticket_messages to authenticated;

drop policy if exists ticket_message_owner_select on public.sc_subscriber_ticket_messages;
create policy ticket_message_owner_select on public.sc_subscriber_ticket_messages
  for select
  using (
    exists (
      select 1 from public.sc_subscriber_tickets t
      where t.id = ticket_id and t.user_id = (select auth.uid())
    )
  );

drop policy if exists ticket_message_owner_insert on public.sc_subscriber_ticket_messages;
create policy ticket_message_owner_insert on public.sc_subscriber_ticket_messages
  for insert
  with check (
    sender_role = 'requester'
    and sender_id = (select auth.uid())
    and exists (
      select 1 from public.sc_subscriber_tickets t
      where t.id = ticket_id and t.user_id = (select auth.uid())
    )
  );

-- Keeps queue membership, status and timestamps correct for both the requester's own
-- follow-ups (RLS insert above, reopens the ticket) and staff replies (RPC below,
-- removes the ticket from the pending queue).
create or replace function public.sc_touch_ticket_on_message()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
begin
  update public.sc_subscriber_tickets
    set status = case when new.sender_role = 'staff' then 'answered' else 'awaiting_reply' end,
        updated_at = now()
    where id = new.ticket_id;
  return new;
end;
$$;

drop trigger if exists sc_touch_ticket_on_message on public.sc_subscriber_ticket_messages;
create trigger sc_touch_ticket_on_message
  after insert on public.sc_subscriber_ticket_messages
  for each row execute function public.sc_touch_ticket_on_message();

-- Staff queue: one call per column (Assinantes/Acompanhantes), oldest pending first.
create or replace function public.sc_admin_support_queue(p_source_role text)
returns table(
  id uuid, subject text, message text, status text, source_role text,
  created_at timestamptz, updated_at timestamptz,
  display_name text, short_id text, thread_count bigint
)
language plpgsql
security definer
set search_path to ''
as $$
begin
  if coalesce(auth.jwt()->>'aal','') <> 'aal2' or not public.sc_is_staff() then
    raise exception 'staff aal2 required' using errcode = '42501';
  end if;
  if p_source_role not in ('subscriber','advertiser') then
    raise exception 'invalid source_role %', p_source_role using errcode = '22023';
  end if;
  return query
    select t.id, t.subject, t.message, t.status, t.source_role,
           t.created_at, t.updated_at,
           coalesce(m.display_name,'Sem nome'), substr(t.user_id::text,1,8),
           (select count(*) from public.sc_subscriber_ticket_messages tm where tm.ticket_id = t.id)
    from public.sc_subscriber_tickets t
    left join public.member_profiles m on m.user_id = t.user_id
    where t.status = 'awaiting_reply' and t.source_role = p_source_role
    order by t.updated_at asc;
end;
$$;

-- Independent pending counters for both queues.
create or replace function public.sc_admin_support_counts()
returns table(source_role text, pending_count bigint)
language plpgsql
security definer
set search_path to ''
as $$
begin
  if coalesce(auth.jwt()->>'aal','') <> 'aal2' or not public.sc_is_staff() then
    raise exception 'staff aal2 required' using errcode = '42501';
  end if;
  return query
    select sr.source_role, count(t.id)
    from (values ('subscriber'),('advertiser')) as sr(source_role)
    left join public.sc_subscriber_tickets t
      on t.source_role = sr.source_role and t.status = 'awaiting_reply'
    group by sr.source_role;
end;
$$;

-- Full thread for a single ticket: the original request plus every reply/follow-up.
create or replace function public.sc_admin_support_thread(p_ticket_id uuid)
returns table(
  id uuid, sender_role text, sender_id uuid, body text, created_at timestamptz
)
language plpgsql
security definer
set search_path to ''
as $$
begin
  if coalesce(auth.jwt()->>'aal','') <> 'aal2' or not public.sc_is_staff() then
    raise exception 'staff aal2 required' using errcode = '42501';
  end if;
  if not exists (select 1 from public.sc_subscriber_tickets st where st.id = p_ticket_id) then
    raise exception 'ticket not found' using errcode = '22023';
  end if;
  return query
    select t.id, 'requester'::text, t.user_id, t.message, t.created_at
      from public.sc_subscriber_tickets t where t.id = p_ticket_id
    union all
    select tm.id, tm.sender_role, tm.sender_id, tm.body, tm.created_at
      from public.sc_subscriber_ticket_messages tm where tm.ticket_id = p_ticket_id
    order by created_at asc;
end;
$$;

-- Staff reply; the trigger above removes the ticket from the pending queue automatically.
create or replace function public.sc_admin_support_reply(p_ticket_id uuid, p_body text)
returns void
language plpgsql
security definer
set search_path to ''
as $$
begin
  if coalesce(auth.jwt()->>'aal','') <> 'aal2' or not public.sc_is_staff() then
    raise exception 'staff aal2 required' using errcode = '42501';
  end if;
  if char_length(coalesce(p_body,'')) not between 1 and 3000 then
    raise exception 'invalid reply body' using errcode = '22023';
  end if;
  if not exists (select 1 from public.sc_subscriber_tickets st where st.id = p_ticket_id) then
    raise exception 'ticket not found' using errcode = '22023';
  end if;
  insert into public.sc_subscriber_ticket_messages (ticket_id, sender_role, sender_id, body)
  values (p_ticket_id, 'staff', auth.uid(), p_body);
end;
$$;

-- History with filters by originating profile, name, date and status.
create or replace function public.sc_admin_support_history(
  p_source_role text default null,
  p_status text default null,
  p_name text default null,
  p_since timestamptz default null,
  p_until timestamptz default null,
  p_limit int default 50,
  p_offset int default 0
)
returns table(
  id uuid, subject text, message text, status text, source_role text,
  created_at timestamptz, updated_at timestamptz,
  display_name text, short_id text, thread_count bigint
)
language plpgsql
security definer
set search_path to ''
as $$
begin
  if coalesce(auth.jwt()->>'aal','') <> 'aal2' or not public.sc_is_staff() then
    raise exception 'staff aal2 required' using errcode = '42501';
  end if;
  if p_source_role is not null and p_source_role not in ('subscriber','advertiser','unidentified') then
    raise exception 'invalid source_role %', p_source_role using errcode = '22023';
  end if;
  if p_status is not null and p_status not in ('awaiting_reply','answered') then
    raise exception 'invalid status %', p_status using errcode = '22023';
  end if;
  return query
    select t.id, t.subject, t.message, t.status, t.source_role,
           t.created_at, t.updated_at,
           coalesce(m.display_name,'Sem nome'), substr(t.user_id::text,1,8),
           (select count(*) from public.sc_subscriber_ticket_messages tm where tm.ticket_id = t.id)
    from public.sc_subscriber_tickets t
    left join public.member_profiles m on m.user_id = t.user_id
    where (p_source_role is null
           or (p_source_role = 'unidentified' and t.source_role is null)
           or t.source_role = p_source_role)
      and (p_status is null or t.status = p_status)
      and (p_name is null or m.display_name ilike '%' || p_name || '%')
      and (p_since is null or t.created_at >= p_since)
      and (p_until is null or t.created_at <= p_until)
    order by t.updated_at desc
    limit greatest(least(coalesce(p_limit,50),200),1)
    offset greatest(coalesce(p_offset,0),0);
end;
$$;

revoke all on function public.sc_admin_support_queue(text) from public, anon;
revoke all on function public.sc_admin_support_counts() from public, anon;
revoke all on function public.sc_admin_support_thread(uuid) from public, anon;
revoke all on function public.sc_admin_support_reply(uuid, text) from public, anon;
revoke all on function public.sc_admin_support_history(text, text, text, timestamptz, timestamptz, int, int) from public, anon;
grant execute on function public.sc_admin_support_queue(text) to authenticated;
grant execute on function public.sc_admin_support_counts() to authenticated;
grant execute on function public.sc_admin_support_thread(uuid) to authenticated;
grant execute on function public.sc_admin_support_reply(uuid, text) to authenticated;
grant execute on function public.sc_admin_support_history(text, text, text, timestamptz, timestamptz, int, int) to authenticated;
