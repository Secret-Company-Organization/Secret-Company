-- Ordem 26 (issue #66) — confirma e fecha uma lacuna real: a ausência de colunas whatsapp/telegram
-- não bloqueava, por si só, o contato interno (chat) com os 20 perfis demonstrativos (TESTE NN).
-- Verificado em produção antes desta migration: `sc_subscription_gating.enforce = false` hoje, e
-- `sc_private.sc_entitlement()` cai no ramo 'gratuito'/'legacy' (enabled=true) quando o gating
-- comercial geral (Ordem 25) está desligado — ou seja, contas demo (que são `sc_is_companion()=true`
-- via `sc_public_listings`, sem nenhuma exceção de `is_demo`) ficavam com chat liberado por essa via,
-- independente do estado do interruptor comercial geral. Esta migration NÃO toca
-- `sc_subscription_gating`/`chat_requires_enabled_companion` (decisão comercial da Ordem 25/31, fora
-- de escopo aqui) — adiciona um bloqueio dedicado e incondicional, específico de `is_demo`, que vale
-- sempre, independente do gating comercial estar ligado ou desligado.
-- Nenhuma conversa com anunciante demo existe hoje em produção (verificado: 0 linhas em
-- sc_conversations com advertiser_id em sc_demo_accounts) — bloqueio apenas previne criação futura,
-- sem necessidade de limpeza de dados.

create or replace function sc_private.sc_listing_is_demo(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select l.is_demo from public.sc_public_listings l where l.advertiser_id = p_user), false);
$$;
revoke all on function sc_private.sc_listing_is_demo(uuid) from public, anon;
grant execute on function sc_private.sc_listing_is_demo(uuid) to authenticated, service_role;

create or replace function sc_private.sc_conversation_advertiser_is_demo(p_conversation uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select sc_private.sc_listing_is_demo(c.advertiser_id) from public.sc_conversations c where c.id = p_conversation),
    false
  );
$$;
revoke all on function sc_private.sc_conversation_advertiser_is_demo(uuid) from public, anon;
grant execute on function sc_private.sc_conversation_advertiser_is_demo(uuid) to authenticated, service_role;

drop policy if exists chat_blocks_demo_profiles on public.sc_conversations;
create policy chat_blocks_demo_profiles on public.sc_conversations as restrictive for all to authenticated
  using (not sc_private.sc_listing_is_demo(advertiser_id))
  with check (not sc_private.sc_listing_is_demo(advertiser_id));

drop policy if exists chat_msg_blocks_demo_profiles on public.sc_conversation_messages;
create policy chat_msg_blocks_demo_profiles on public.sc_conversation_messages as restrictive for all to authenticated
  using (not sc_private.sc_conversation_advertiser_is_demo(conversation_id))
  with check (not sc_private.sc_conversation_advertiser_is_demo(conversation_id));

-- service_role (staff/admin RPCs, scripts de seed/remocao) ignora RLS normalmente e continua
-- funcionando sem alteração; a RESTRICTIVE acima só reduz o que `authenticated` (usuário real) pode
-- fazer, nunca amplia.
