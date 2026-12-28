-- Ordem 11 (#66), Etapa 4 — gestão financeira administrativa. RPCs de leitura (expostas via
-- PostgREST, igual a toda outra RPC do projeto) para o painel administrativo do Codex integrar.
-- Todas staff+aal2 (mesmo padrão de sc_admin_set_advertiser_tier e das demais RPCs
-- administrativas já em produção) — nenhuma tabela nova de auditoria própria: a trilha de
-- movimentações já existe em sc_wallet_ledger/sc_payment_intents/sc_payouts (created_by,
-- reference_type/id, timestamps), então "auditoria das movimentações" aqui é uma RPC de leitura
-- sobre esses dados, não uma cópia deles.

-- Ordem 12 (#66) — duas colunas novas no final: "Saldos, créditos e valores a repassar"
-- (pedido explícito da Etapa 4) não estava totalmente coberto: o overview original não mostrava
-- nem o passivo total da plataforma com os usuários (soma de todo saldo em carteira) nem quanto
-- os anunciantes já acumularam em ganhos (presente/minuto) e ainda não foi repassado.
-- wallet_total_liability_cents = soma de sc_wallet.balance_cents de todo mundo (o que a
-- plataforma "deve" devolver/gastar em nome de cada usuário). advertiser_payable_unpaid_cents =
-- ganhos de anunciante (gift_received + private_call_payout) ainda não debitados por um repasse
-- (kind='payout') — é o valor que ainda falta repassar, calculado direto do extrato, sem
-- depender de nenhuma tabela paralela.
create or replace function public.sc_admin_financial_overview(p_since timestamptz default now() - interval '30 days')
returns table(
  revenue_cents bigint,
  refunds_cents bigint,
  chargebacks_cents bigint,
  gross_commission_cents bigint,
  payouts_paid_cents bigint,
  payouts_pending_cents bigint,
  active_subscriptions bigint,
  expired_subscriptions bigint,
  pending_payments bigint,
  wallet_total_liability_cents bigint,
  advertiser_payable_unpaid_cents bigint
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or coalesce((select auth.jwt()->>'aal'),'') <> 'aal2' or not public.sc_is_staff() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  return query
  select
    coalesce((select sum(amount_cents) from public.sc_payment_intents where status = 'succeeded' and created_at >= p_since), 0)::bigint,
    -- amount_cents = valor efetivamente estornado pelo PSP (realidade externa, sempre o valor
    -- de referência de "quanto saiu"); a diferença para clawed_back_cents (quanto foi possível
    -- recuperar da carteira do usuário) é prejuízo de crédito já consumido, reportado à parte em
    -- sc_admin_financial_reconciliation (não aqui, para não misturar as duas métricas).
    coalesce((select sum(amount_cents) from public.sc_refunds where created_at >= p_since), 0)::bigint,
    coalesce((select sum(amount_cents) from public.sc_chargebacks where opened_at >= p_since), 0)::bigint,
    (coalesce((select sum(platform_fee_cents) from public.sc_gift_events where created_at >= p_since), 0)
      + coalesce((select sum(commission_cents) from public.sc_payouts where created_at >= p_since), 0))::bigint,
    coalesce((select sum(net_cents) from public.sc_payouts where status = 'paid' and paid_at >= p_since), 0)::bigint,
    coalesce((select sum(net_cents) from public.sc_payouts where status = 'pending'), 0)::bigint,
    (select count(*) from public.sc_advertiser_plan where tier <> 'gratuito' and status = 'active' and (tier_expires_at is null or tier_expires_at > now())),
    (select count(*) from public.sc_advertiser_plan where tier <> 'gratuito' and tier_expires_at is not null and tier_expires_at < now()),
    (select count(*) from public.sc_payment_intents where status = 'pending'),
    coalesce((select sum(balance_cents) from public.sc_wallet), 0)::bigint,
    (coalesce((select sum(amount_cents) from public.sc_wallet_ledger where kind in ('gift_received','private_call_payout')), 0)
      + coalesce((select sum(amount_cents) from public.sc_wallet_ledger where kind = 'payout'), 0))::bigint;
end;
$$;
revoke all on function public.sc_admin_financial_overview(timestamptz) from public, anon;
grant execute on function public.sc_admin_financial_overview(timestamptz) to authenticated;

create or replace function public.sc_admin_subscriptions_list(p_expired boolean default false)
returns table(
  user_id uuid, tier text, status text, tier_granted_at timestamptz, tier_expires_at timestamptz,
  cancel_at_period_end boolean, auto_renew boolean
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or coalesce((select auth.jwt()->>'aal'),'') <> 'aal2' or not public.sc_is_staff() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  return query
  select p.user_id, p.tier, p.status, p.tier_granted_at, p.tier_expires_at, p.cancel_at_period_end, p.auto_renew
  from public.sc_advertiser_plan p
  where p.tier <> 'gratuito'
    and (
      (p_expired and p.tier_expires_at is not null and p.tier_expires_at < now())
      or (not p_expired and (p.tier_expires_at is null or p.tier_expires_at >= now()))
    )
  order by p.tier_expires_at nulls last;
end;
$$;
revoke all on function public.sc_admin_subscriptions_list(boolean) from public, anon;
grant execute on function public.sc_admin_subscriptions_list(boolean) to authenticated;

create or replace function public.sc_admin_pending_payments()
returns setof public.sc_payment_intents
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or coalesce((select auth.jwt()->>'aal'),'') <> 'aal2' or not public.sc_is_staff() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  return query select * from public.sc_payment_intents where status = 'pending' order by created_at desc;
end;
$$;
revoke all on function public.sc_admin_pending_payments() from public, anon;
grant execute on function public.sc_admin_pending_payments() to authenticated;

create or replace function public.sc_admin_payouts_list(p_status text default null)
returns setof public.sc_payouts
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or coalesce((select auth.jwt()->>'aal'),'') <> 'aal2' or not public.sc_is_staff() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  return query select * from public.sc_payouts
    where p_status is null or status = p_status
    order by created_at desc;
end;
$$;
revoke all on function public.sc_admin_payouts_list(text) from public, anon;
grant execute on function public.sc_admin_payouts_list(text) to authenticated;

create or replace function public.sc_admin_refunds_and_chargebacks(p_since timestamptz default now() - interval '90 days')
returns table(
  kind text, id uuid, payment_intent_id uuid, user_id uuid, amount_cents int, status text, occurred_at timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or coalesce((select auth.jwt()->>'aal'),'') <> 'aal2' or not public.sc_is_staff() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  return query
  select 'refund'::text as kind, r.id, r.payment_intent_id, i.user_id, r.amount_cents, r.status, r.created_at as occurred_at
  from public.sc_refunds r join public.sc_payment_intents i on i.id = r.payment_intent_id
  where r.created_at >= p_since
  union all
  select 'chargeback'::text, c.id, c.payment_intent_id, i.user_id, c.amount_cents, c.status, c.opened_at
  from public.sc_chargebacks c join public.sc_payment_intents i on i.id = c.payment_intent_id
  where c.opened_at >= p_since
  order by occurred_at desc;
end;
$$;
revoke all on function public.sc_admin_refunds_and_chargebacks(timestamptz) from public, anon;
grant execute on function public.sc_admin_refunds_and_chargebacks(timestamptz) to authenticated;

-- Ordem 13 (#66) — acrescenta o escopo 'live_minute' (achado da validação de integração: a
-- comissão de transmissão privada agora é aplicada — ver 20261230120000 — mas não existe uma
-- tabela de evento própria como sc_gift_events; o valor retido é reconstruído direto do extrato
-- (débito do pagador menos crédito do anfitrião, por minuto), sem duplicar dado.
create or replace function public.sc_admin_commission_summary(p_since timestamptz default now() - interval '30 days')
returns table(scope text, commission_cents bigint, count bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or coalesce((select auth.jwt()->>'aal'),'') <> 'aal2' or not public.sc_is_staff() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  return query
  select 'gift', coalesce(sum(g.platform_fee_cents), 0)::bigint, count(*)
  from public.sc_gift_events g where g.created_at >= p_since
  union all
  select 'payout', coalesce(sum(o.commission_cents), 0)::bigint, count(*)
  from public.sc_payouts o where o.created_at >= p_since
  union all
  select 'live_minute', coalesce(sum(charge.gross_cents - payout.net_cents), 0)::bigint, count(*)
  from (
    select reference_id, -amount_cents as gross_cents from public.sc_wallet_ledger
    where kind = 'private_call_charge' and created_at >= p_since
  ) charge
  join (
    select reference_id, amount_cents as net_cents from public.sc_wallet_ledger
    where kind = 'private_call_payout'
  ) payout on payout.reference_id = charge.reference_id;
end;
$$;
revoke all on function public.sc_admin_commission_summary(timestamptz) from public, anon;
grant execute on function public.sc_admin_commission_summary(timestamptz) to authenticated;

-- Extrato de qualquer usuário, para suporte/auditoria (o self-service sc_wallet_statement já
-- existente na Etapa 2 só lê o próprio).
create or replace function public.sc_admin_wallet_statement(p_user_id uuid, p_limit int default 100)
returns setof public.sc_wallet_ledger
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or coalesce((select auth.jwt()->>'aal'),'') <> 'aal2' or not public.sc_is_staff() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  return query select * from public.sc_wallet_ledger
    where user_id = p_user_id
    order by id desc
    limit least(greatest(coalesce(p_limit, 100), 1), 500);
end;
$$;
revoke all on function public.sc_admin_wallet_statement(uuid,int) from public, anon;
grant execute on function public.sc_admin_wallet_statement(uuid,int) to authenticated;

-- Auditoria das movimentações: reaproveita as próprias tabelas (created_by/reference já
-- gravados no momento de cada operação staff-only) em vez de duplicar em uma tabela paralela.
create or replace function public.sc_admin_financial_audit_log(p_since timestamptz default now() - interval '7 days', p_limit int default 200)
returns table(
  occurred_at timestamptz, actor uuid, action text, user_id uuid, amount_cents bigint, reference_type text, reference_id text
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or coalesce((select auth.jwt()->>'aal'),'') <> 'aal2' or not public.sc_is_staff() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  return query
  select l.created_at, l.created_by, l.kind, l.user_id, l.amount_cents, l.reference_type, l.reference_id
  from public.sc_wallet_ledger l
  where l.created_at >= p_since and l.kind in ('topup','admin_adjustment','refund')
  order by l.created_at desc
  limit least(greatest(coalesce(p_limit, 200), 1), 1000);
end;
$$;
revoke all on function public.sc_admin_financial_audit_log(timestamptz,int) from public, anon;
grant execute on function public.sc_admin_financial_audit_log(timestamptz,int) to authenticated;

-- Ordem 12 (#66), Etapa 3 — "implementar mecanismos de conciliação e identificação de
-- divergências", não coberto na Ordem 11. Cada linha é uma checagem que, numa operação
-- saudável, nunca deveria aparecer: a RPC não é um relatório de totais, é um detector de
-- inconsistência. Reaproveita só as tabelas já existentes (nenhuma tabela nova), seguindo o
-- mesmo princípio de sc_admin_financial_audit_log acima.
create or replace function public.sc_admin_financial_reconciliation()
returns table(check_type text, detail text, reference_id text, amount_cents bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or coalesce((select auth.jwt()->>'aal'),'') <> 'aal2' or not public.sc_is_staff() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  return query
  -- saldo da carteira deveria sempre bater exatamente com a soma do próprio extrato do usuário;
  -- qualquer diferença aqui indica um bug (ex.: uma gravação direta na tabela sc_wallet que não
  -- passou por sc_wallet_apply_entry), nunca é esperado em uso normal.
  select 'wallet_ledger_mismatch'::text, 'saldo da carteira difere da soma do extrato'::text, w.user_id::text,
         (w.balance_cents - coalesce(l.sum_amount, 0))::bigint
  from public.sc_wallet w
  left join (select wl.user_id, sum(wl.amount_cents) as sum_amount from public.sc_wallet_ledger wl group by wl.user_id) l
    on l.user_id = w.user_id
  where w.balance_cents <> coalesce(l.sum_amount, 0)
  union all
  -- toda recarga de carteira com status 'succeeded' deveria ter um lançamento 'topup'
  -- correspondente no extrato; se não tiver, o webhook confirmou o pagamento mas o crédito não
  -- chegou na carteira do usuário (cobrança sem entrega).
  select 'topup_without_ledger_entry'::text,
         'pagamento succeeded sem lançamento correspondente no extrato da carteira'::text,
         pi.id::text, pi.amount_cents::bigint
  from public.sc_payment_intents pi
  where pi.purpose = 'wallet_topup' and pi.status = 'succeeded'
    and not exists (
      select 1 from public.sc_wallet_ledger l
      where l.user_id = pi.user_id and l.reference_type = 'payment_intent' and l.reference_id = pi.id::text
    )
  union all
  -- todo repasse deveria ter o débito correspondente no extrato do anunciante (desde a
  -- correção desta auditoria em sc_admin_create_payout); se não tiver, indica um repasse
  -- registrado sem o correspondente débito de carteira (possível dado anterior à correção, ou
  -- manipulação direta da tabela).
  select 'payout_without_wallet_debit'::text,
         'repasse sem débito correspondente no extrato da carteira do anunciante'::text,
         p.id::text, p.net_cents::bigint
  from public.sc_payouts p
  where not exists (
    select 1 from public.sc_wallet_ledger l
    where l.user_id = p.advertiser_id and l.kind = 'payout' and l.reference_type = 'payout' and l.reference_id = p.id::text
  )
  union all
  -- estornos/chargebacks que não puderam ser totalmente recuperados da carteira do usuário
  -- (crédito já consumido antes do estorno chegar) — prejuízo real que precisa de decisão
  -- administrativa (ex.: cobrança externa do usuário, write-off), nunca deve passar despercebido.
  select 'refund_shortfall'::text,
         'estorno não totalmente recuperável: usuário já havia consumido parte do crédito'::text,
         r.id::text, (r.amount_cents - r.clawed_back_cents)::bigint
  from public.sc_refunds r
  where r.clawed_back_cents < r.amount_cents
  union all
  select 'chargeback_shortfall'::text,
         'chargeback não totalmente recuperável: usuário já havia consumido parte do crédito'::text,
         c.id::text, (c.amount_cents - c.clawed_back_cents)::bigint
  from public.sc_chargebacks c
  where c.clawed_back_cents < c.amount_cents;
end;
$$;
revoke all on function public.sc_admin_financial_reconciliation() from public, anon;
grant execute on function public.sc_admin_financial_reconciliation() to authenticated;
