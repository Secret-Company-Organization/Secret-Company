-- Ordem 20 (#66), item 6 — reconciliação de drift #3, descoberto na Ordem 19 (docs/v34-pre-
-- production-homologation-and-release-checklist.md §1): sc_subscriber_favorites, sc_subscriber_
-- notifications, sc_subscriber_preferences, sc_subscriber_saved_searches e sc_subscriber_tickets
-- não têm `create table` em nenhuma migration rastreada, embora 20261220224315_least_privilege_
-- default_tables.sql já assuma sua existência para revoke/grant. Foram criadas diretamente em
-- produção antes deste repositório versionar supabase/migrations/.
--
-- Schema abaixo confirmado por introspecção somente-leitura do projeto real (mqtzyuusvninahljvvwf,
-- 2026-12-28: information_schema.columns, pg_constraint, pg_policies) — não é uma aproximação.
-- `create table if not exists` + policies guardadas por `pg_policies` tornam esta migration no-op
-- em produção (onde as 5 tabelas já existem com este schema) e completam um replay do zero.
--
-- sc_subscriber_tickets é reconstruída na forma ORIGINAL (anterior a 20261225010000_support_
-- center_queues_and_replies.sql: sem source_role, status em ('open','in_progress','resolved',
-- 'closed')) — essa migration seguinte, já existente, faz a normalização para o schema final
-- (source_role + status em ('awaiting_reply','answered')) via ALTER idempotente; reconstruir aqui
-- já no schema final quebraria esse ALTER em um replay do zero. O nome da constraint de status é
-- mantido como o default do Postgres (sc_subscriber_tickets_status_check) de propósito: é esse
-- nome exato que 20261225010000 usa em `drop constraint if exists` antes de recriá-la.

create table if not exists public.sc_subscriber_favorites (
  user_id uuid not null references auth.users(id) on delete cascade,
  listing_id uuid not null references public.sc_public_listings(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, listing_id)
);
alter table public.sc_subscriber_favorites enable row level security;

create table if not exists public.sc_subscriber_notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  body text not null,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.sc_subscriber_notifications enable row level security;

create table if not exists public.sc_subscriber_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  city text,
  notifications_enabled boolean not null default false,
  updated_at timestamptz not null default now()
);
alter table public.sc_subscriber_preferences enable row level security;

create table if not exists public.sc_subscriber_saved_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  query text not null check (char_length(query) between 1 and 120),
  created_at timestamptz not null default now()
);
alter table public.sc_subscriber_saved_searches enable row level security;

create table if not exists public.sc_subscriber_tickets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  subject text not null check (char_length(subject) between 3 and 120),
  message text not null check (char_length(message) between 10 and 3000),
  status text not null default 'open' check (status in ('open','in_progress','resolved','closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.sc_subscriber_tickets enable row level security;

do $$
begin
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='sc_subscriber_favorites' and policyname='subscriber_favorites_select') then
    create policy subscriber_favorites_select on public.sc_subscriber_favorites
      for select to authenticated using (user_id = (select auth.uid()));
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='sc_subscriber_favorites' and policyname='subscriber_favorites_insert') then
    create policy subscriber_favorites_insert on public.sc_subscriber_favorites
      for insert to authenticated with check (
        user_id = (select auth.uid())
        and exists (select 1 from public.sc_public_listings l where l.id = sc_subscriber_favorites.listing_id and l.published)
      );
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='sc_subscriber_favorites' and policyname='subscriber_favorites_delete') then
    create policy subscriber_favorites_delete on public.sc_subscriber_favorites
      for delete to authenticated using (user_id = (select auth.uid()));
  end if;
end;
$$;

do $$
begin
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='sc_subscriber_notifications' and policyname='notification_owner_select') then
    create policy notification_owner_select on public.sc_subscriber_notifications
      for select to authenticated using (user_id = (select auth.uid()));
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='sc_subscriber_notifications' and policyname='notification_owner_mark_read') then
    create policy notification_owner_mark_read on public.sc_subscriber_notifications
      for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
  end if;
end;
$$;

do $$
begin
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='sc_subscriber_preferences' and policyname='subscriber_preferences_select') then
    create policy subscriber_preferences_select on public.sc_subscriber_preferences
      for select to authenticated using (user_id = (select auth.uid()));
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='sc_subscriber_preferences' and policyname='subscriber_preferences_insert') then
    create policy subscriber_preferences_insert on public.sc_subscriber_preferences
      for insert to authenticated with check (user_id = (select auth.uid()));
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='sc_subscriber_preferences' and policyname='subscriber_preferences_update') then
    create policy subscriber_preferences_update on public.sc_subscriber_preferences
      for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
  end if;
end;
$$;

do $$
begin
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='sc_subscriber_saved_searches' and policyname='saved_search_owner_select') then
    create policy saved_search_owner_select on public.sc_subscriber_saved_searches
      for select to authenticated using (user_id = (select auth.uid()));
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='sc_subscriber_saved_searches' and policyname='saved_search_owner_insert') then
    create policy saved_search_owner_insert on public.sc_subscriber_saved_searches
      for insert to authenticated with check (user_id = (select auth.uid()));
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='sc_subscriber_saved_searches' and policyname='saved_search_owner_delete') then
    create policy saved_search_owner_delete on public.sc_subscriber_saved_searches
      for delete to authenticated using (user_id = (select auth.uid()));
  end if;
end;
$$;

do $$
begin
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='sc_subscriber_tickets' and policyname='ticket_owner_select') then
    create policy ticket_owner_select on public.sc_subscriber_tickets
      for select to authenticated using (user_id = (select auth.uid()));
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='sc_subscriber_tickets' and policyname='ticket_owner_insert') then
    create policy ticket_owner_insert on public.sc_subscriber_tickets
      for insert with check (user_id = (select auth.uid()));
  end if;
end;
$$;
