alter table public.advertiser_drafts
  add column availability text not null default ''
  check (char_length(availability) <= 300);

grant select (availability), insert (availability), update (availability)
  on public.advertiser_drafts to authenticated;

create schema if not exists sc_private;
revoke all on schema sc_private from public;
grant usage on schema sc_private to authenticated;

-- Block rows are private to their owner, so the policy uses a scoped check
-- that can see both directions without exposing either party's block list.
create function sc_private.can_send_conversation_message(conversation uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.sc_conversations c
    where c.id = conversation
      and (select auth.uid()) in (c.subscriber_id, c.advertiser_id)
      and not exists (
        select 1
        from public.sc_conversation_blocks b
        where (b.blocker_id = c.subscriber_id and b.blocked_id = c.advertiser_id)
           or (b.blocker_id = c.advertiser_id and b.blocked_id = c.subscriber_id)
      )
  );
$$;

revoke all on function sc_private.can_send_conversation_message(uuid) from public, anon;
grant execute on function sc_private.can_send_conversation_message(uuid) to authenticated;

alter policy messages_participant_send on public.sc_conversation_messages
  to authenticated
  with check (
    sender_id = (select auth.uid())
    and sc_private.can_send_conversation_message(conversation_id)
  );

alter policy conversation_subscriber_create on public.sc_conversations
  to authenticated
  with check (
    subscriber_id = (select auth.uid())
    and exists (
      select 1
      from public.sc_public_listings l
      where l.id = sc_conversations.listing_id
        and l.advertiser_id = sc_conversations.advertiser_id
        and l.published
    )
  );
