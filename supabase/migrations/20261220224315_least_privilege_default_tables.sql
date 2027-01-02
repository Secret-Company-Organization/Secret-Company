-- Implementa a correcao estrutural da Issue #7 (11 tabelas com o GRANT padrao
-- excessivo do Supabase: DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE
-- para anon e authenticated, herdado de pg_default_acl na criacao da tabela).
--
-- Confirmado por auditoria (issues #6/#7): nenhuma politica de RLS existente
-- para `authenticated` cobre um verbo fora do conjunto minimo abaixo; nenhuma
-- funcao SECURITY DEFINER executa como anon/authenticated; service_role tem
-- GRANTs proprios e nao e afetado. `anon` fica sem nenhum privilegio nas 11
-- tabelas (hoje ja bloqueado pela RLS, mas exposto "por acidente" no GRANT).
--
-- Nao ha granularidade por coluna necessaria aqui (diferente da Issue #6):
-- sao concessoes de tabela inteira, entao REVOKE ALL seguido de GRANT do
-- minimo resolve corretamente, sem o problema de GRANT residual por coluna.

-- Prioridade 1: identidade e staff
revoke all on public.sc_identity_reviews from anon, authenticated;
grant select on public.sc_identity_reviews to authenticated;

revoke all on public.sc_staff from anon, authenticated;
grant select on public.sc_staff to authenticated;

-- Prioridade 2: conversas e moderacao
revoke all on public.sc_conversation_blocks from anon, authenticated;
grant insert, select, delete on public.sc_conversation_blocks to authenticated;

revoke all on public.sc_conversation_messages from anon, authenticated;
grant insert, select on public.sc_conversation_messages to authenticated;

revoke all on public.sc_conversation_reports from anon, authenticated;
grant insert, select on public.sc_conversation_reports to authenticated;

revoke all on public.sc_conversations from anon, authenticated;
grant insert, select on public.sc_conversations to authenticated;

-- Prioridade 3: dados de assinante (subscriber)
revoke all on public.sc_subscriber_favorites from anon, authenticated;
grant insert, select, delete on public.sc_subscriber_favorites to authenticated;

revoke all on public.sc_subscriber_notifications from anon, authenticated;
grant select, update on public.sc_subscriber_notifications to authenticated;

revoke all on public.sc_subscriber_preferences from anon, authenticated;
grant insert, select, update on public.sc_subscriber_preferences to authenticated;

revoke all on public.sc_subscriber_saved_searches from anon, authenticated;
grant insert, select, delete on public.sc_subscriber_saved_searches to authenticated;

revoke all on public.sc_subscriber_tickets from anon, authenticated;
grant insert, select on public.sc_subscriber_tickets to authenticated;
