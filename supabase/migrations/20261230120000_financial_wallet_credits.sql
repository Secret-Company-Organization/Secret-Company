-- Ordem 11 (#66), Etapa 2 — carteira digital e créditos. Nenhum valor comercial fixado: taxas
-- de transmissão privada e preços de presentes ficam em tabelas de configuração vazias/desativadas
-- por padrão (fail closed), preenchidas por Max depois. Nenhum gateway de pagamento integrado
-- aqui — Etapa 3 cuida de recarga real; esta migration só garante que, quando a recarga
-- acontecer, o saldo é movimentado de forma transacional, sem saldo negativo e sem duplicidade
-- (mesmo princípio de idempotência por referência já usado no diagnóstico de 26/12/2026,
-- memory/CLAUDE_LOG.md).

create table public.sc_wallet (
  user_id uuid primary key references auth.users(id) on delete cascade,
  balance_cents bigint not null default 0 check (balance_cents >= 0),
  updated_at timestamptz not null default now()
);
alter table public.sc_wallet enable row level security;
revoke all on public.sc_wallet from anon, authenticated;
grant select on public.sc_wallet to authenticated;
create policy wallet_owner_read on public.sc_wallet
  for select to authenticated using (user_id = (select auth.uid()));
-- escrita só via sc_private.sc_wallet_apply_entry() (chamada só por RPCs internas abaixo).

-- Extrato append-only: nunca UPDATE/DELETE por ninguém (nem staff) — correção é sempre uma nova
-- linha (kind='admin_adjustment' ou 'refund'), preservando a trilha de auditoria completa.
create table public.sc_wallet_ledger (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  amount_cents bigint not null check (amount_cents <> 0),
  balance_after_cents bigint not null check (balance_after_cents >= 0),
  kind text not null check (kind in (
    'topup','private_call_charge','private_call_payout','gift_sent','gift_received',
    'refund','payout','admin_adjustment'
  )),
  reference_type text not null,
  reference_id text not null,
  note text,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id),
  unique (user_id, reference_type, reference_id)
);
create index sc_wallet_ledger_user_created_idx on public.sc_wallet_ledger (user_id, created_at desc);
alter table public.sc_wallet_ledger enable row level security;
revoke all on public.sc_wallet_ledger from anon, authenticated;
grant select on public.sc_wallet_ledger to authenticated;
create policy wallet_ledger_owner_read on public.sc_wallet_ledger
  for select to authenticated using (user_id = (select auth.uid()));
revoke insert, update, delete on public.sc_wallet_ledger from anon, authenticated;

-- Função interna, nunca exposta diretamente (sem grant a anon/authenticated): toda RPC pública
-- de crédito/débito chama só esta, que trava a linha da carteira (for update) para serializar
-- operações concorrentes, nunca deixa o saldo ficar negativo, e é idempotente por
-- (user_id, reference_type, reference_id) — uma segunda chamada com a mesma referência não
-- aplica de novo, só devolve o saldo já vigente.
create or replace function sc_private.sc_wallet_apply_entry(
  p_user_id uuid, p_amount_cents bigint, p_kind text, p_reference_type text, p_reference_id text,
  p_note text default null, p_actor uuid default null
)
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  v_balance bigint;
  v_inserted boolean;
begin
  -- Ordem 12 (#66) — interruptor de emergência (20261230110000): todo movimento de carteira
  -- passa por aqui, então checar uma vez neste ponto único basta para suspender recarga,
  -- presente, cobrança por minuto, repasse e estorno ao mesmo tempo.
  perform sc_private.sc_require_financial_system_active();

  if p_amount_cents = 0 then
    raise exception 'amount must be nonzero' using errcode = '22023';
  end if;

  insert into public.sc_wallet(user_id) values (p_user_id) on conflict (user_id) do nothing;
  perform 1 from public.sc_wallet where user_id = p_user_id for update;

  select balance_cents into v_balance from public.sc_wallet where user_id = p_user_id;
  v_balance := v_balance + p_amount_cents;
  if v_balance < 0 then
    raise exception 'insufficient balance' using errcode = '23514';
  end if;

  v_inserted := true;
  begin
    insert into public.sc_wallet_ledger(
      user_id, amount_cents, balance_after_cents, kind, reference_type, reference_id, note, created_by
    )
    values (p_user_id, p_amount_cents, v_balance, p_kind, p_reference_type, p_reference_id, p_note, p_actor);
  exception when unique_violation then
    v_inserted := false;
  end;

  if not v_inserted then
    select balance_cents into v_balance from public.sc_wallet where user_id = p_user_id;
    return v_balance;
  end if;

  update public.sc_wallet set balance_cents = v_balance, updated_at = now() where user_id = p_user_id;
  return v_balance;
end;
$$;
revoke all on function sc_private.sc_wallet_apply_entry(uuid,bigint,text,text,text,text,uuid) from public, anon, authenticated;

-- Ordem 12 (#66), auditoria de concorrência — achado real: sc_send_gift e
-- sc_charge_private_broadcast_minute debitam uma carteira e creditam outra chamando
-- sc_wallet_apply_entry duas vezes em sequência; cada chamada trava só a própria linha "for
-- update" até o fim da transação. Duas transações concorrentes em sentido oposto (A manda
-- presente pra B ao mesmo tempo que B manda pra A, ou duas cobranças de minuto trocando
-- pagador/anfitrião) travam a primeira carteira cada uma e ficam esperando a segunda —
-- deadlock clássico, confirmado em ambiente isolado nesta auditoria (ver memory/CLAUDE_LOG.md).
-- O Postgres detecta e aborta uma das duas transações (erro ao usuário, não corrupção de dado),
-- mas a operação falha para quem perde a corrida. Correção: travar as duas carteiras no início,
-- sempre na mesma ordem global (por uuid), antes de qualquer débito/crédito — assim as duas
-- transações concorrentes disputam a MESMA primeira trava em vez de travas em ordem invertida,
-- e uma delas só espera a outra terminar, nunca deadlock.
create or replace function sc_private.sc_wallet_lock_pair(p_user_a uuid, p_user_b uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_first uuid;
  v_second uuid;
begin
  insert into public.sc_wallet(user_id) values (p_user_a) on conflict (user_id) do nothing;
  insert into public.sc_wallet(user_id) values (p_user_b) on conflict (user_id) do nothing;
  if p_user_a < p_user_b then
    v_first := p_user_a; v_second := p_user_b;
  else
    v_first := p_user_b; v_second := p_user_a;
  end if;
  perform 1 from public.sc_wallet where user_id = v_first for update;
  perform 1 from public.sc_wallet where user_id = v_second for update;
end;
$$;
revoke all on function sc_private.sc_wallet_lock_pair(uuid,uuid) from public, anon, authenticated;

create or replace function public.sc_wallet_balance()
returns bigint language sql stable security definer set search_path = '' as $$
  select coalesce((select balance_cents from public.sc_wallet where user_id = auth.uid()), 0);
$$;
revoke all on function public.sc_wallet_balance() from public, anon;
grant execute on function public.sc_wallet_balance() to authenticated;

create or replace function public.sc_wallet_statement(p_limit int default 50, p_before_id bigint default null)
returns setof public.sc_wallet_ledger
language sql stable security definer set search_path = '' as $$
  select * from public.sc_wallet_ledger
  where user_id = auth.uid()
    and (p_before_id is null or id < p_before_id)
  order by id desc
  limit least(greatest(coalesce(p_limit, 50), 1), 200);
$$;
revoke all on function public.sc_wallet_statement(int,bigint) from public, anon;
grant execute on function public.sc_wallet_statement(int,bigint) to authenticated;

-- Recarga só por staff (homologação/simulação, ou lançada pela integração real da Etapa 3 depois
-- que ela existir e confirmar o pagamento) — cliente nunca chama isto diretamente.
create or replace function public.sc_admin_wallet_topup(
  p_user_id uuid, p_amount_cents bigint, p_reference_id text, p_note text default null
)
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid;
begin
  if auth.uid() is null or coalesce((select auth.jwt()->>'aal'),'') <> 'aal2' or not public.sc_is_staff() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_amount_cents is null or p_amount_cents <= 0 then
    raise exception 'topup amount must be positive' using errcode = '22023';
  end if;
  v_actor := auth.uid();
  return sc_private.sc_wallet_apply_entry(p_user_id, p_amount_cents, 'topup', 'admin_topup', p_reference_id, p_note, v_actor);
end;
$$;
revoke all on function public.sc_admin_wallet_topup(uuid,bigint,text,text) from public, anon;
grant execute on function public.sc_admin_wallet_topup(uuid,bigint,text,text) to authenticated;

create or replace function public.sc_admin_wallet_adjust(
  p_user_id uuid, p_amount_cents bigint, p_reference_id text, p_note text default null
)
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid;
begin
  if auth.uid() is null or coalesce((select auth.jwt()->>'aal'),'') <> 'aal2' or not public.sc_is_staff() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_amount_cents is null or p_amount_cents = 0 then
    raise exception 'adjustment amount must be nonzero' using errcode = '22023';
  end if;
  v_actor := auth.uid();
  return sc_private.sc_wallet_apply_entry(p_user_id, p_amount_cents, 'admin_adjustment', 'admin_adjustment', p_reference_id, p_note, v_actor);
end;
$$;
revoke all on function public.sc_admin_wallet_adjust(uuid,bigint,text,text) from public, anon;
grant execute on function public.sc_admin_wallet_adjust(uuid,bigint,text,text) to authenticated;

-- Créditos para transmissões privadas (Secret Live) ------------------------------------------
-- Tarifa nunca é argumento do chamador (mesmo princípio de docs/pricing-access-contract.md):
-- fica numa tabela singleton só staff, desativada por padrão. Enquanto active=false, a RPC de
-- cobrança recusa (fail closed) em vez de cobrar um valor implícito.
create table public.sc_live_billing_config (
  id boolean primary key default true check (id),
  rate_cents_per_minute int check (rate_cents_per_minute is null or rate_cents_per_minute > 0),
  active boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id)
);
alter table public.sc_live_billing_config enable row level security;
revoke all on public.sc_live_billing_config from anon, authenticated;
insert into public.sc_live_billing_config (id, rate_cents_per_minute, active) values (true, null, false);

create or replace function public.sc_admin_set_live_billing(p_rate_cents_per_minute int, p_active boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or coalesce((select auth.jwt()->>'aal'),'') <> 'aal2' or not public.sc_is_staff() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  update public.sc_live_billing_config set
    rate_cents_per_minute = p_rate_cents_per_minute,
    active = p_active,
    updated_at = now(),
    updated_by = auth.uid()
  where id;
end;
$$;
revoke all on function public.sc_admin_set_live_billing(int,boolean) from public, anon;
grant execute on function public.sc_admin_set_live_billing(int,boolean) to authenticated;

-- Cobrança por minuto: chamada só pelo backend (apps/api), nunca pelo cliente diretamente — por
-- isso não há grant para authenticated/anon, só para postgres/service_role (padrão already used
-- for server-mediated writes in this project). Idempotente por room_id+minuto: um retry de rede
-- do backend nunca cobra o mesmo minuto duas vezes.
-- Ordem 13 (#66) — achado real da validação de integração: sc_commission_rules já declarava o
-- escopo 'live_minute' (Etapa 3 da Ordem 11) mas nenhum código o consultava — configurar uma
-- comissão para transmissão privada não tinha nenhum efeito. Corrigido abaixo, no mesmo padrão
-- já usado em sc_send_gift (comissão lida de sc_commission_rules, sem regra ativa = 0%, decisão
-- comercial continua pendente de Max). Sem tabela de evento própria para o minuto (diferente de
-- sc_gift_events): a comissão retida fica implícita na diferença entre o débito do pagador e o
-- crédito do anfitrião no próprio extrato, e sc_admin_commission_summary (Etapa 4) agora
-- reconstrói esse valor a partir do extrato em vez de duplicar o dado.
create or replace function public.sc_charge_private_broadcast_minute(
  p_room_id text, p_minute_index int, p_payer_id uuid, p_host_id uuid
)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_rate int;
  v_ref text;
  v_fee_bps int := 0;
  v_net int;
begin
  if p_payer_id = p_host_id then
    raise exception 'payer and host must differ' using errcode = '22023';
  end if;
  perform sc_private.sc_wallet_lock_pair(p_payer_id, p_host_id);
  select rate_cents_per_minute into v_rate from public.sc_live_billing_config where id and active;
  if v_rate is null or v_rate <= 0 then
    raise exception 'private broadcast billing not configured' using errcode = '55000';
  end if;
  select coalesce(commission_bps, 0) into v_fee_bps
    from public.sc_commission_rules where scope = 'live_minute' and active
    order by created_at desc limit 1;
  v_net := v_rate - (v_rate * coalesce(v_fee_bps, 0)) / 10000;
  v_ref := p_room_id || ':' || p_minute_index::text;
  perform sc_private.sc_wallet_apply_entry(p_payer_id, -v_rate, 'private_call_charge', 'live_minute', v_ref);
  perform sc_private.sc_wallet_apply_entry(p_host_id, v_net, 'private_call_payout', 'live_minute', v_ref);
end;
$$;
revoke all on function public.sc_charge_private_broadcast_minute(text,int,uuid,uuid) from public, anon, authenticated;

-- Presentes virtuais ---------------------------------------------------------------------------
create table public.sc_virtual_gifts (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  price_cents int not null check (price_cents > 0),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.sc_virtual_gifts enable row level security;
revoke all on public.sc_virtual_gifts from anon, authenticated;
-- Intencionalmente vazia: nenhum presente/preço é definido por esta migration.

create or replace function public.sc_public_gifts()
returns table(slug text, name text, price_cents int)
language sql stable security definer set search_path = '' as $$
  select slug, name, price_cents from public.sc_virtual_gifts where active order by price_cents;
$$;
revoke all on function public.sc_public_gifts() from public;
grant execute on function public.sc_public_gifts() to anon, authenticated;

create or replace function public.sc_admin_set_gift(p_slug text, p_name text, p_price_cents int, p_active boolean default true)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or coalesce((select auth.jwt()->>'aal'),'') <> 'aal2' or not public.sc_is_staff() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  insert into public.sc_virtual_gifts (slug, name, price_cents, active, updated_at)
  values (p_slug, p_name, p_price_cents, p_active, now())
  on conflict (slug) do update set
    name = excluded.name, price_cents = excluded.price_cents, active = excluded.active, updated_at = now();
end;
$$;
revoke all on function public.sc_admin_set_gift(text,text,int,boolean) from public, anon;
grant execute on function public.sc_admin_set_gift(text,text,int,boolean) to authenticated;

-- Comissão da plataforma sobre presentes é lida de sc_commission_rules (Etapa 3, abaixo nesta
-- mesma ordem de trabalho); enquanto não houver regra configurada, comissão = 0 (repassa 100% ao
-- destinatário) — decisão comercial pendente de Max, documentada no contrato financeiro.
create table public.sc_gift_events (
  id uuid primary key default gen_random_uuid(),
  gift_id uuid not null references public.sc_virtual_gifts(id),
  sender_id uuid not null references auth.users(id),
  recipient_id uuid not null references auth.users(id),
  price_cents int not null,
  platform_fee_cents int not null default 0,
  idempotency_key text not null unique,
  created_at timestamptz not null default now()
);
alter table public.sc_gift_events enable row level security;
revoke all on public.sc_gift_events from anon, authenticated;
grant select on public.sc_gift_events to authenticated;
create policy gift_events_participant_read on public.sc_gift_events
  for select to authenticated using (sender_id = (select auth.uid()) or recipient_id = (select auth.uid()));

create or replace function public.sc_send_gift(p_recipient_id uuid, p_gift_slug text, p_idempotency_key text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_sender uuid := auth.uid();
  v_gift public.sc_virtual_gifts%rowtype;
  v_fee_bps int := 0;
  v_fee int;
  v_net int;
  v_event_id uuid;
begin
  if v_sender is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if v_sender = p_recipient_id then
    raise exception 'cannot send a gift to yourself' using errcode = '22023';
  end if;
  select * into v_gift from public.sc_virtual_gifts where slug = p_gift_slug and active;
  if not found then
    raise exception 'gift not available' using errcode = '22023';
  end if;

  perform sc_private.sc_wallet_lock_pair(v_sender, p_recipient_id);

  select coalesce(commission_bps, 0) into v_fee_bps
    from public.sc_commission_rules where scope = 'gift' and active
    order by created_at desc limit 1;
  v_fee := (v_gift.price_cents * coalesce(v_fee_bps, 0)) / 10000;
  v_net := v_gift.price_cents - v_fee;

  insert into public.sc_gift_events (gift_id, sender_id, recipient_id, price_cents, platform_fee_cents, idempotency_key)
  values (v_gift.id, v_sender, p_recipient_id, v_gift.price_cents, v_fee, p_idempotency_key)
  on conflict (idempotency_key) do nothing
  returning id into v_event_id;

  if v_event_id is null then
    -- Chamada duplicada (mesma idempotency_key já processada): não cobra nem credita de novo.
    return;
  end if;

  perform sc_private.sc_wallet_apply_entry(v_sender, -v_gift.price_cents, 'gift_sent', 'gift', p_idempotency_key);
  perform sc_private.sc_wallet_apply_entry(p_recipient_id, v_net, 'gift_received', 'gift', p_idempotency_key);
end;
$$;
revoke all on function public.sc_send_gift(uuid,text,text) from public, anon;
grant execute on function public.sc_send_gift(uuid,text,text) to authenticated;
