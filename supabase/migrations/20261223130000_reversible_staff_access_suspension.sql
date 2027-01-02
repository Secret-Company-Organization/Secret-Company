-- Issue #19 per Max's directive 23/12/2026: during the initial phase, only
-- the central administrative account should remain enabled for
-- administration. This migration adds the minimal, reversible mechanism for
-- that -- it does NOT itself suspend anyone, create a new admin account,
-- role or hierarchy, or touch sc_development_access (the central admin's own
-- access). A separate, explicitly authorized data-only statement (documented
-- in memory/CLAUDE_LOG.md and issue #19, not run here) sets suspended_at for
-- the one other administrative account found; clearing it back to null is
-- the full, immediate reversal.
--
-- public.sc_staff's own grants and its "staff self lookup" RLS policy
-- (SELECT, own row only) are unchanged by adding this column: no wider read
-- is introduced. sc_is_staff() keeps its existing signature and grants
-- (CREATE OR REPLACE preserves them); only suspended rows now fail the
-- existence check, exactly as if the row were absent, while the row itself,
-- its role and created_at stay intact for history and reversibility.

alter table public.sc_staff add column suspended_at timestamptz;

create or replace function public.sc_is_staff()
returns boolean language sql stable security definer set search_path = ''
as $$
 select exists (select 1 from public.sc_staff where user_id = (select auth.uid()) and suspended_at is null)
     or (coalesce((select auth.jwt()->>'aal'), '') = 'aal2' and public.sc_is_master_developer());
$$;
