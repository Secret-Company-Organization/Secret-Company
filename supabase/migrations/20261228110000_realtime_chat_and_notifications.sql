-- Issue #66 (item 2): chat em tempo real. Habilita o Postgres Changes (Realtime) do Supabase para
-- as tabelas de conversa e para sc_notifications. Não cria tabela, política ou lógica nova — a
-- Realtime respeita a RLS já revisada nesta rodada (sc_conversation_messages: SELECT só para os
-- dois participantes; INSERT já bloqueado por sc_private.can_send_conversation_message quando há
-- bloqueio — migration 20261126175136). Custo zero: Realtime já faz parte do plano do projeto,
-- isto só adiciona tabelas à publicação supabase_realtime já existente.
alter publication supabase_realtime add table public.sc_conversations;
alter publication supabase_realtime add table public.sc_conversation_messages;
alter publication supabase_realtime add table public.sc_notifications;
