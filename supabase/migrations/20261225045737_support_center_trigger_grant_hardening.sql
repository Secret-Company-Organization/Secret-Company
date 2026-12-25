-- Follow-up to 20261225010000: the trigger function sc_touch_ticket_on_message
-- was left with Postgres's default PUBLIC execute grant (unlike this codebase's
-- other trigger functions), so anon/authenticated could call it directly via RPC.
-- Trigger firing is unaffected by this revoke (the trigger manager invokes it
-- regardless of role-based EXECUTE grants).
revoke all on function public.sc_touch_ticket_on_message() from public, anon, authenticated;
