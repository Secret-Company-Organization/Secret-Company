-- RECONSTITUÍDA a partir do schema ao vivo (information_schema.columns + pg_constraint +
-- pg_indexes + information_schema.role_table_grants, capturados em 2026-12-29). Já estão em
-- produção desde pelo menos 2026-11-26 (a primeira migration já commitada no repositório,
-- 20261126175136_companion_panel_availability_and_conversation_access.sql, já altera políticas
-- destas 4 tabelas) — mas o `CREATE TABLE` original não existe em nenhum arquivo local nem no
-- ledger remoto de 60 versões (diferente das 22 migrations recuperadas em
-- docs/migrations-reconciliation-45.md, aqui não havia `statements` recuperável: a reconstrução é
-- a partir do estado ao vivo, não de um ledger). Usa `if not exists`/`do $$ ... $$` em tudo para
-- ser gentil e nunca reaplicar nada em produção, onde estas tabelas já existem e já têm dados
-- reais. Ver `docs/v30-integration-contract.md` seção 9 (gap de reprodutibilidade) e
-- `memory/CLAUDE_LOG.md` para o histórico da descoberta.
-- Nota sobre o timestamp do nome do arquivo: a data/hora exata de criação original é desconhecida
-- (não está em nenhum ledger). Posicionado no mesmo dia, antes de 20261126175136 (que já depende
-- destas tabelas via `alter policy`) — só a ORDEM relativa importa para um replay completo em
-- ambiente novo; não é uma alegação de hora exata.

create table if not exists public.sc_conversations (
  id uuid primary key default gen_random_uuid(),
  subscriber_id uuid not null references auth.users(id) on delete cascade,
  advertiser_id uuid not null references auth.users(id) on delete cascade,
  listing_id uuid not null references public.sc_public_listings(id),
  created_at timestamptz not null default now(),
  constraint sc_conversations_check check (subscriber_id <> advertiser_id),
  constraint sc_conversations_subscriber_id_listing_id_key unique (subscriber_id, listing_id)
);

create table if not exists public.sc_conversation_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.sc_conversations(id) on delete cascade,
  sender_id uuid not null references auth.users(id) on delete cascade,
  body text not null check (char_length(body) >= 1 and char_length(body) <= 2000),
  created_at timestamptz not null default now()
);
create index if not exists sc_messages_conversation_idx on public.sc_conversation_messages(conversation_id, created_at);

create table if not exists public.sc_conversation_blocks (
  blocker_id uuid not null references auth.users(id) on delete cascade,
  blocked_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  constraint sc_conversation_blocks_check check (blocker_id <> blocked_id)
);

create table if not exists public.sc_conversation_reports (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.sc_conversations(id),
  reporter_id uuid not null references auth.users(id),
  reason text not null check (char_length(reason) >= 10 and char_length(reason) <= 1000),
  created_at timestamptz not null default now()
);

alter table public.sc_conversations enable row level security;
alter table public.sc_conversation_messages enable row level security;
alter table public.sc_conversation_blocks enable row level security;
alter table public.sc_conversation_reports enable row level security;

-- Grants replicados exatamente como já estão em produção hoje (confirmado via
-- information_schema.role_table_grants) — esta migration não altera nenhum acesso.
do $$ begin
  if not exists (select 1 from information_schema.role_table_grants where table_schema='public' and table_name='sc_conversations' and grantee='authenticated' and privilege_type='SELECT') then
    grant select, insert on public.sc_conversations to authenticated;
  end if;
  if not exists (select 1 from information_schema.role_table_grants where table_schema='public' and table_name='sc_conversation_messages' and grantee='authenticated' and privilege_type='SELECT') then
    grant select, insert on public.sc_conversation_messages to authenticated;
  end if;
  if not exists (select 1 from information_schema.role_table_grants where table_schema='public' and table_name='sc_conversation_blocks' and grantee='authenticated' and privilege_type='SELECT') then
    grant select, insert, delete on public.sc_conversation_blocks to authenticated;
  end if;
  if not exists (select 1 from information_schema.role_table_grants where table_schema='public' and table_name='sc_conversation_reports' and grantee='authenticated' and privilege_type='SELECT') then
    grant select, insert on public.sc_conversation_reports to authenticated;
  end if;
end $$;
