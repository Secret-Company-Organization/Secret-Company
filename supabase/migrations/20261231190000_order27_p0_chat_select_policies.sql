-- Ordem 27 P0 (#66/#71): SELECT de chat. As políticas de SELECT de sc_conversations e
-- sc_conversation_messages foram criadas direto em produção e nunca versionadas (mesmo drift #2 de
-- 20261126170500); no replay só existiam INSERT permissivo + ALL restritivo ⇒ PostgREST e Realtime
-- devolviam 0 linhas aos participantes. Cria apenas o mínimo: participante lê o que é seu.
-- Idempotente (no-op se já existir política de mesmo nome). Mantém as restritivas da Ordem 25
-- (conta vencida do acompanhante bloqueia leitura/envio/Realtime) e o isolamento de terceiros.
create or replace function sc_private.sc_is_conversation_participant(p_conversation uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.sc_conversations c
    where c.id = p_conversation and (select auth.uid()) in (c.subscriber_id, c.advertiser_id));
$$;
revoke all on function sc_private.sc_is_conversation_participant(uuid) from public, anon;
grant execute on function sc_private.sc_is_conversation_participant(uuid) to authenticated;

do $$ begin
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='sc_conversations' and policyname='conversations_participant_select') then
    create policy conversations_participant_select on public.sc_conversations for select to authenticated
      using ((select auth.uid()) in (subscriber_id, advertiser_id));
  end if;
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='sc_conversation_messages' and policyname='messages_participant_select') then
    create policy messages_participant_select on public.sc_conversation_messages for select to authenticated
      using (sc_private.sc_is_conversation_participant(conversation_id));
  end if;
end $$;
