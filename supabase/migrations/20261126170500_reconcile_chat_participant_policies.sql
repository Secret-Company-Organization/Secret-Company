-- Ordem 20 (#66), item 6 — reconciliação de drift #2 (docs/v34-pre-production-homologation-and-
-- release-checklist.md §1, já documentado também em 20261126170000_reconstitute_chat_core_
-- tables.sql e docs/v30-integration-contract.md §9): a migration 20261126175136_companion_panel_
-- availability_and_conversation_access.sql faz `alter policy` em messages_participant_send
-- (sc_conversation_messages) e conversation_subscriber_create (sc_conversations), mas o `create
-- policy` original de nenhuma das duas existe em nenhuma migration rastreada — foram criadas
-- diretamente em produção antes de este repositório versionar supabase/migrations/.
--
-- Esta migration cria as duas políticas com uma definição mínima e segura (`with check (false)`,
-- nega tudo) só quando ainda não existem. Em produção, onde ambas já existem com a definição real,
-- os blocos abaixo são no-op. Num replay do zero, a migration seguinte na ordem cronológica
-- (20261126175136) já faz `alter policy` logo em seguida, substituindo o `with check (false)`
-- pela regra real — não há nenhuma janela em que a política fique mais permissiva que o real.
do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'sc_conversation_messages'
      and policyname = 'messages_participant_send'
  ) then
    create policy messages_participant_send on public.sc_conversation_messages
      for insert to authenticated with check (false);
  end if;
end;
$$;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'sc_conversations'
      and policyname = 'conversation_subscriber_create'
  ) then
    create policy conversation_subscriber_create on public.sc_conversations
      for insert to authenticated with check (false);
  end if;
end;
$$;
