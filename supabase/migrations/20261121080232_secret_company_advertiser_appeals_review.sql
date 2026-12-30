-- RECONSTRUCTED from supabase_migrations.schema_migrations.statements. Already live; do not reapply.
-- See docs/migrations-reconciliation-45.md.
create table if not exists public.sc_advertiser_appeals(
 id uuid primary key default gen_random_uuid(),
 advertiser_id uuid not null references auth.users(id) on delete cascade,
 reason text not null check(length(trim(reason)) between 20 and 2000),
 status text not null default 'submitted' check(status in ('submitted','accepted','denied')),
 decision_note text,
 decided_by uuid references auth.users(id),
 created_at timestamptz not null default now(),
 decided_at timestamptz
);
create unique index if not exists sc_one_open_appeal_per_advertiser on public.sc_advertiser_appeals(advertiser_id) where status='submitted';
alter table public.sc_advertiser_appeals enable row level security;
revoke all on public.sc_advertiser_appeals from public,anon,authenticated;
grant select,insert on public.sc_advertiser_appeals to authenticated;
create policy "advertiser submits appeal" on public.sc_advertiser_appeals for insert to authenticated with check(advertiser_id=(select auth.uid()) and status='submitted' and decision_note is null and decided_by is null and decided_at is null and exists(select 1 from public.advertiser_applications a where a.user_id=advertiser_id and a.status='rejected'));
create policy "advertiser sees own appeals" on public.sc_advertiser_appeals for select to authenticated using(advertiser_id=(select auth.uid()));
create policy "staff sees appeals" on public.sc_advertiser_appeals for select to authenticated using(public.sc_is_staff());
create or replace function public.sc_admin_decide_appeal(p_appeal_id uuid,p_decision text,p_note text)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare v_appeal public.sc_advertiser_appeals%rowtype;
begin
 if auth.uid() is null or not public.sc_is_staff() then raise exception 'not authorized' using errcode='42501'; end if;
 if p_decision not in ('accepted','denied') or length(trim(coalesce(p_note,'')))<10 then raise exception 'decision and explanation required'; end if;
 select * into v_appeal from public.sc_advertiser_appeals where id=p_appeal_id for update;
 if not found or v_appeal.status<>'submitted' then raise exception 'appeal unavailable'; end if;
 update public.sc_advertiser_appeals set status=p_decision,decision_note=trim(p_note),decided_by=auth.uid(),decided_at=now() where id=p_appeal_id;
 -- Accepted appeals authorize a NEW review, never automatic reinstatement or publication.
 return jsonb_build_object('id',p_appeal_id,'status',p_decision,'automaticReinstatement',false);
end $$;
revoke execute on function public.sc_admin_decide_appeal(uuid,text,text) from public,anon;
grant execute on function public.sc_admin_decide_appeal(uuid,text,text) to authenticated;
