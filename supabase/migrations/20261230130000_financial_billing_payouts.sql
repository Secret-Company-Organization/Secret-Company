-- Ordem 11 (#66), Etapa 3 — cobranças e repasses, arquitetura independente de provedor de
-- pagamentos. Nenhum gateway é integrado aqui: sc_payment_providers fica vazia (nenhuma linha
-- 'active=true'), e nenhuma chamada de rede a nenhum PSP é feita por nenhuma função desta
-- migration — só o modelo de dados e as RPCs que QUALQUER provedor escolhido depois vai alimentar
-- via webhook (sc_process_payment_webhook_event), mantendo o mesmo princípio de idempotência e
-- congelamento por referência já usado na Etapa 2 (carteira) e no diagnóstico de 26/12/2026.
-- Secret algum de provedor é armazenado em tabela: chave/segredo de webhook/API vive em
-- variável de ambiente/Edge Function secret, nunca no banco.

create table public.sc_payment_providers (
  id text primary key,
  label text not null,
  mode text not null default 'sandbox' check (mode in ('sandbox','live')),
  active boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.sc_payment_providers enable row level security;
revoke all on public.sc_payment_providers from anon, authenticated;
-- Intencionalmente vazia: nenhum provedor é contratado/ativado por esta migration.

create or replace function public.sc_admin_set_payment_provider(p_id text, p_label text, p_mode text, p_active boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or coalesce((select auth.jwt()->>'aal'),'') <> 'aal2' or not public.sc_is_staff() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  insert into public.sc_payment_providers (id, label, mode, active, updated_at)
  values (p_id, p_label, p_mode, p_active, now())
  on conflict (id) do update set label = excluded.label, mode = excluded.mode, active = excluded.active, updated_at = now();
end;
$$;
revoke all on function public.sc_admin_set_payment_provider(text,text,text,boolean) from public, anon;
grant execute on function public.sc_admin_set_payment_provider(text,text,text,boolean) to authenticated;

-- Comissão da plataforma por escopo (presentes, assinaturas, minuto de transmissão privada).
-- Vazia por padrão: ausência de regra ativa = comissão 0 em todo lugar que lê isto (fail-safe
-- para "não repassar nada indevido", nunca "cobrar um valor implícito").
create table public.sc_commission_rules (
  id uuid primary key default gen_random_uuid(),
  scope text not null check (scope in ('gift','subscription','live_minute')),
  commission_bps int not null check (commission_bps >= 0 and commission_bps <= 10000),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id)
);
alter table public.sc_commission_rules enable row level security;
revoke all on public.sc_commission_rules from anon, authenticated;
grant select on public.sc_commission_rules to authenticated;
-- leitura ampla (não há dado sensível aqui) só para a RPC sc_send_gift(); escrita é staff-only.

create or replace function public.sc_admin_set_commission_rule(p_scope text, p_commission_bps int, p_active boolean default true)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if auth.uid() is null or coalesce((select auth.jwt()->>'aal'),'') <> 'aal2' or not public.sc_is_staff() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  insert into public.sc_commission_rules (scope, commission_bps, active, created_by)
  values (p_scope, p_commission_bps, p_active, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.sc_admin_set_commission_rule(text,int,boolean) from public, anon;
grant execute on function public.sc_admin_set_commission_rule(text,int,boolean) to authenticated;

-- Intenção de pagamento: um registro por tentativa de cobrança (recarga de carteira ou
-- assinatura), neutro quanto a provedor. provider_reference é o id que o PSP escolhido atribui
-- do lado dele; (provider, provider_reference) é único para nunca duplicar a mesma cobrança.
create table public.sc_payment_intents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id),
  purpose text not null check (purpose in ('wallet_topup','subscription')),
  amount_cents int not null check (amount_cents > 0),
  currency text not null default 'BRL',
  provider text references public.sc_payment_providers(id),
  provider_reference text,
  status text not null default 'pending' check (status in ('pending','succeeded','failed','refunded','chargeback')),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (provider, provider_reference)
);
create index sc_payment_intents_user_idx on public.sc_payment_intents (user_id, created_at desc);
alter table public.sc_payment_intents enable row level security;
revoke all on public.sc_payment_intents from anon, authenticated;
grant select on public.sc_payment_intents to authenticated;
create policy payment_intents_owner_read on public.sc_payment_intents
  for select to authenticated using (user_id = (select auth.uid()));

-- Idempotência de webhook: todo evento recebido do PSP é registrado aqui ANTES de qualquer
-- efeito; (provider, provider_event_id) único garante que um reenvio do mesmo evento (comum em
-- todo PSP, inclusive por retry de rede) nunca é processado duas vezes.
create table public.sc_webhook_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null,
  provider_event_id text not null,
  payload jsonb,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  unique (provider, provider_event_id)
);
alter table public.sc_webhook_events enable row level security;
revoke all on public.sc_webhook_events from anon, authenticated;

create table public.sc_refunds (
  id uuid primary key default gen_random_uuid(),
  payment_intent_id uuid not null references public.sc_payment_intents(id),
  amount_cents int not null check (amount_cents > 0),
  reason text,
  status text not null default 'pending' check (status in ('pending','succeeded','failed')),
  created_at timestamptz not null default now()
);
alter table public.sc_refunds enable row level security;
revoke all on public.sc_refunds from anon, authenticated;

create table public.sc_chargebacks (
  id uuid primary key default gen_random_uuid(),
  payment_intent_id uuid not null references public.sc_payment_intents(id),
  amount_cents int not null check (amount_cents > 0),
  status text not null default 'open' check (status in ('open','won','lost')),
  opened_at timestamptz not null default now(),
  resolved_at timestamptz,
  note text
);
alter table public.sc_chargebacks enable row level security;
revoke all on public.sc_chargebacks from anon, authenticated;

create table public.sc_payouts (
  id uuid primary key default gen_random_uuid(),
  advertiser_id uuid not null references auth.users(id),
  period_start date not null,
  period_end date not null,
  gross_cents bigint not null check (gross_cents >= 0),
  commission_cents bigint not null default 0 check (commission_cents >= 0),
  net_cents bigint not null check (net_cents >= 0),
  status text not null default 'pending' check (status in ('pending','paid','failed')),
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id),
  check (commission_cents <= gross_cents)
);
alter table public.sc_payouts enable row level security;
revoke all on public.sc_payouts from anon, authenticated;
grant select on public.sc_payouts to authenticated;
create policy payouts_owner_read on public.sc_payouts
  for select to authenticated using (advertiser_id = (select auth.uid()));

-- Fulfillment de assinatura paga internamente (chamado só pelo processador de webhook, nunca
-- pelo cliente): reaproveita a mesma mecânica de vigência da Etapa 1, sem repetir lógica.
create or replace function sc_private.sc_fulfill_subscription_intent(p_user_id uuid, p_tier text, p_period_days int)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_base timestamptz;
begin
  if not exists (select 1 from public.sc_plan_tiers where tier = p_tier) then
    raise exception 'invalid tier in subscription intent' using errcode = '22023';
  end if;
  if p_period_days is null or p_period_days <= 0 then
    raise exception 'invalid period in subscription intent' using errcode = '22023';
  end if;
  select greatest(now(), coalesce(tier_expires_at, now())) into v_base
    from public.sc_advertiser_plan where user_id = p_user_id;
  insert into public.sc_advertiser_plan (
    user_id, tier, status, tier_expires_at, cancel_at_period_end, canceled_at, auto_renew, updated_at
  )
  values (p_user_id, p_tier, 'active', coalesce(v_base, now()) + (p_period_days || ' days')::interval, false, null, true, now())
  on conflict (user_id) do update set
    tier = excluded.tier,
    status = 'active',
    tier_expires_at = excluded.tier_expires_at,
    cancel_at_period_end = false,
    canceled_at = null,
    updated_at = now();
end;
$$;
revoke all on function sc_private.sc_fulfill_subscription_intent(uuid,text,int) from public, anon, authenticated;

-- Processador de webhook: idempotente por evento, nunca chamado pelo cliente (sem grant a
-- anon/authenticated — só a Edge Function do provedor, autenticada com a service role, deve
-- chamar isto depois de validar a assinatura do webhook do lado dela).
create or replace function public.sc_process_payment_webhook_event(
  p_provider text, p_provider_event_id text, p_provider_reference text, p_new_status text, p_payload jsonb default '{}'::jsonb
)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_event_id uuid;
  v_intent public.sc_payment_intents%rowtype;
begin
  if p_new_status not in ('succeeded','failed','refunded','chargeback') then
    raise exception 'invalid webhook status' using errcode = '22023';
  end if;

  insert into public.sc_webhook_events (provider, provider_event_id, payload)
  values (p_provider, p_provider_event_id, p_payload)
  on conflict (provider, provider_event_id) do nothing
  returning id into v_event_id;

  if v_event_id is null then
    return; -- evento já processado antes: idempotente, não repete nenhum efeito.
  end if;

  select * into v_intent from public.sc_payment_intents
    where provider = p_provider and provider_reference = p_provider_reference
    for update;
  if not found then
    update public.sc_webhook_events set processed_at = now() where id = v_event_id;
    raise exception 'unknown payment intent for webhook reference' using errcode = '22023';
  end if;

  update public.sc_payment_intents set status = p_new_status, updated_at = now() where id = v_intent.id;

  if p_new_status = 'succeeded' then
    if v_intent.purpose = 'wallet_topup' then
      perform sc_private.sc_wallet_apply_entry(v_intent.user_id, v_intent.amount_cents, 'topup', 'payment_intent', v_intent.id::text);
    elsif v_intent.purpose = 'subscription' then
      perform sc_private.sc_fulfill_subscription_intent(
        v_intent.user_id, v_intent.metadata->>'tier', (v_intent.metadata->>'period_days')::int
      );
    end if;
  elsif p_new_status = 'refunded' then
    insert into public.sc_refunds (payment_intent_id, amount_cents, status)
    values (v_intent.id, v_intent.amount_cents, 'succeeded');
    if v_intent.purpose = 'wallet_topup' then
      perform sc_private.sc_wallet_apply_entry(v_intent.user_id, -v_intent.amount_cents, 'refund', 'payment_intent_refund', v_intent.id::text);
    end if;
  elsif p_new_status = 'chargeback' then
    insert into public.sc_chargebacks (payment_intent_id, amount_cents, status)
    values (v_intent.id, v_intent.amount_cents, 'open');
    if v_intent.purpose = 'wallet_topup' then
      perform sc_private.sc_wallet_apply_entry(v_intent.user_id, -v_intent.amount_cents, 'refund', 'payment_intent_chargeback', v_intent.id::text);
    end if;
  end if;

  update public.sc_webhook_events set processed_at = now() where id = v_event_id;
end;
$$;
revoke all on function public.sc_process_payment_webhook_event(text,text,text,text,jsonb) from public, anon, authenticated;

-- Criação de intenção só por staff, para homologação/simulação enquanto nenhum provedor real
-- está contratado (Etapa 5: "utilizar exclusivamente valores e transações simulados"). Quando um
-- provedor real for escolhido, a Edge Function dele passa a criar a intenção direto (chamando o
-- PSP e gravando a referência), e esta RPC continua útil só para testes em ambiente isolado.
create or replace function public.sc_admin_create_payment_intent(
  p_user_id uuid, p_purpose text, p_amount_cents int, p_provider text, p_provider_reference text, p_metadata jsonb default '{}'::jsonb
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if auth.uid() is null or coalesce((select auth.jwt()->>'aal'),'') <> 'aal2' or not public.sc_is_staff() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_purpose not in ('wallet_topup','subscription') then
    raise exception 'invalid purpose' using errcode = '22023';
  end if;
  insert into public.sc_payment_intents (user_id, purpose, amount_cents, provider, provider_reference, metadata)
  values (p_user_id, p_purpose, p_amount_cents, p_provider, p_provider_reference, p_metadata)
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.sc_admin_create_payment_intent(uuid,text,int,text,text,jsonb) from public, anon;
grant execute on function public.sc_admin_create_payment_intent(uuid,text,int,text,text,jsonb) to authenticated;

create or replace function public.sc_admin_create_payout(
  p_advertiser_id uuid, p_period_start date, p_period_end date, p_gross_cents bigint, p_commission_cents bigint default 0
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if auth.uid() is null or coalesce((select auth.jwt()->>'aal'),'') <> 'aal2' or not public.sc_is_staff() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_gross_cents < 0 or p_commission_cents < 0 or p_commission_cents > p_gross_cents then
    raise exception 'invalid payout amounts' using errcode = '22023';
  end if;
  insert into public.sc_payouts (advertiser_id, period_start, period_end, gross_cents, commission_cents, net_cents, created_by)
  values (p_advertiser_id, p_period_start, p_period_end, p_gross_cents, p_commission_cents, p_gross_cents - p_commission_cents, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.sc_admin_create_payout(uuid,date,date,bigint,bigint) from public, anon;
grant execute on function public.sc_admin_create_payout(uuid,date,date,bigint,bigint) to authenticated;

create or replace function public.sc_admin_mark_payout_paid(p_payout_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or coalesce((select auth.jwt()->>'aal'),'') <> 'aal2' or not public.sc_is_staff() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  update public.sc_payouts set status = 'paid', paid_at = now()
  where id = p_payout_id and status = 'pending';
  if not found then
    raise exception 'payout not found or not pending' using errcode = '22023';
  end if;
end;
$$;
revoke all on function public.sc_admin_mark_payout_paid(uuid) from public, anon;
grant execute on function public.sc_admin_mark_payout_paid(uuid) to authenticated;
