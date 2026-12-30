-- Ordem 22 (#66) — encerramento comercial e preparação para implantação.
-- Aditiva; nada aplicado em produção; nenhum preço/comissão/quota/valor definido (toda tabela nova
-- nasce vazia ou inativa). Reaproveita sc_private.sc_require_staff_aal2 e o histórico comercial
-- único da Ordem 20 (sc_log_commercial_config_change).

-- ===================================================================================
-- 1) Modo operacional: isolamento entre movimentação simulada e real.
-- 'simulation' (padrão): só o provedor lifecycle='simulator' move dinheiro. 'production': só
-- provedores 'adapter_ready'. Um provedor do outro modo é recusado em TODO ponto que move
-- dinheiro (intenção, webhook, repasse, checkout simulado). A passagem para 'production' é de mão
-- única e só ocorre com o ledger livre de qualquer rastro simulado/manual.
alter table public.sc_financial_system_config
  add column if not exists operating_mode text not null default 'simulation'
  check (operating_mode in ('simulation','production'));

create or replace function sc_private.sc_require_provider_mode(p_provider text)
returns void language plpgsql stable security definer set search_path = '' as $$
declare
  v_lifecycle text;
  v_mode text;
begin
  select lifecycle into v_lifecycle from public.sc_payment_providers where id = p_provider;
  select operating_mode into v_mode from public.sc_financial_system_config where id;
  if v_lifecycle = 'simulator' and coalesce(v_mode, 'simulation') <> 'simulation' then
    raise exception 'simulator provider is disabled outside simulation mode' using errcode = '55000';
  end if;
  if v_lifecycle = 'adapter_ready' and coalesce(v_mode, 'simulation') <> 'production' then
    raise exception 'real providers require production operating mode' using errcode = '55000';
  end if;
end;
$$;
revoke all on function sc_private.sc_require_provider_mode(text) from public, anon, authenticated;

create or replace function public.sc_admin_set_operating_mode(p_mode text, p_confirm text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_old text;
begin
  perform sc_private.sc_require_staff_aal2();
  if p_mode not in ('simulation','production') then
    raise exception 'invalid operating mode' using errcode = '22023';
  end if;
  select operating_mode into v_old from public.sc_financial_system_config where id for update;
  if v_old = p_mode then return; end if;
  if p_mode = 'simulation' then
    raise exception 'production cannot return to simulation (restore a backup instead)' using errcode = '55000';
  end if;
  if p_confirm is distinct from 'ENTER_PRODUCTION' then
    raise exception 'confirmation token required' using errcode = '22023';
  end if;
  if exists (select 1 from public.sc_payment_intents where provider = 'simulator')
     or exists (select 1 from public.sc_payouts where provider = 'simulator')
     or exists (select 1 from public.sc_wallet_ledger where reference_type in ('admin_topup','admin_adjustment'))
     or exists (select 1 from public.sc_payment_intents i
                join public.sc_payment_providers p on p.id = i.provider where p.lifecycle = 'simulator') then
    raise exception 'ledger contains simulated or manual entries; production requires a clean ledger' using errcode = '55000';
  end if;
  update public.sc_financial_system_config set operating_mode = 'production', updated_at = now(), updated_by = auth.uid() where id;
  perform sc_private.sc_log_commercial_config_change('operating_mode', jsonb_build_object('mode', v_old), jsonb_build_object('mode', 'production'));
end;
$$;
revoke all on function public.sc_admin_set_operating_mode(text,text) from public, anon;
grant execute on function public.sc_admin_set_operating_mode(text,text) to authenticated;

create or replace function public.sc_admin_operating_mode()
returns text language plpgsql stable security definer set search_path = '' as $$
begin
  perform sc_private.sc_require_staff_aal2();
  return (select operating_mode from public.sc_financial_system_config where id);
end;
$$;
revoke all on function public.sc_admin_operating_mode() from public, anon;
grant execute on function public.sc_admin_operating_mode() to authenticated;

-- Relatório de segregação: o que é simulado e o que é real, lado a lado, nunca somados.
create or replace function public.sc_admin_financial_segregation_report()
returns table(origin text, metric text, item_count bigint, amount_cents bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform sc_private.sc_require_staff_aal2();
  return query
  with prov as (select id, (lifecycle = 'simulator') as sim from public.sc_payment_providers)
  select case when coalesce(p.sim, false) then 'simulated' else 'real' end, 'payment_intents_succeeded',
         count(*), coalesce(sum(i.amount_cents), 0)::bigint
    from public.sc_payment_intents i left join prov p on p.id = i.provider
    where i.status in ('succeeded','partially_refunded','refunded','chargeback') group by 1
  union all
  select case when coalesce(p.sim, false) then 'simulated' else 'real' end, 'refunds',
         count(*), coalesce(sum(r.amount_cents), 0)::bigint
    from public.sc_refunds r join public.sc_payment_intents i on i.id = r.payment_intent_id
    left join prov p on p.id = i.provider group by 1
  union all
  select case when coalesce(p.sim, false) then 'simulated' else 'real' end, 'payouts_net',
         count(*), coalesce(sum(o.net_cents), 0)::bigint
    from public.sc_payouts o left join prov p on p.id = o.provider group by 1
  order by 1, 2;
end;
$$;
revoke all on function public.sc_admin_financial_segregation_report() from public, anon;
grant execute on function public.sc_admin_financial_segregation_report() to authenticated;

-- ===================================================================================
-- 2) Períodos de Destaque configuráveis. As 5 linhas abaixo são só o catálogo estrutural
-- (semanal…semestral) e nascem INATIVAS: enquanto nenhuma estiver ativa vale o conjunto fixo
-- anterior (7/14/21/30 dias) — comportamento idêntico ao da Ordem 11. Nenhum preço aqui.
create table if not exists public.sc_featured_periods (
  slug text primary key check (slug ~ '^[a-z0-9_]{2,30}$'),
  label text not null,
  days int not null check (days between 1 and 366),
  active boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id)
);
alter table public.sc_featured_periods enable row level security;
revoke all on public.sc_featured_periods from anon, authenticated;
insert into public.sc_featured_periods (slug, label, days) values
  ('weekly','Semanal',7), ('biweekly','Quinzenal',14), ('monthly','Mensal',30),
  ('quarterly','Trimestral',90), ('semiannual','Semestral',180)
on conflict (slug) do nothing;

create or replace function public.sc_admin_set_featured_period(p_slug text, p_label text, p_days int, p_active boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare v_old jsonb;
begin
  perform sc_private.sc_require_staff_aal2();
  select to_jsonb(f) into v_old from public.sc_featured_periods f where slug = p_slug;
  insert into public.sc_featured_periods (slug, label, days, active, updated_by)
  values (p_slug, p_label, p_days, p_active, auth.uid())
  on conflict (slug) do update set label = excluded.label, days = excluded.days, active = excluded.active,
    updated_at = now(), updated_by = auth.uid();
  perform sc_private.sc_log_commercial_config_change('featured_period:' || p_slug, v_old,
    (select to_jsonb(f) from public.sc_featured_periods f where slug = p_slug));
end;
$$;
revoke all on function public.sc_admin_set_featured_period(text,text,int,boolean) from public, anon;
grant execute on function public.sc_admin_set_featured_period(text,text,int,boolean) to authenticated;

create or replace function public.sc_admin_list_featured_periods()
returns setof public.sc_featured_periods language plpgsql stable security definer set search_path = '' as $$
begin
  perform sc_private.sc_require_staff_aal2();
  return query select * from public.sc_featured_periods order by days;
end;
$$;
revoke all on function public.sc_admin_list_featured_periods() from public, anon;
grant execute on function public.sc_admin_list_featured_periods() to authenticated;

create or replace function public.sc_public_featured_periods()
returns table(slug text, label text, days int)
language sql stable security definer set search_path = '' as $$
  select slug, label, days from public.sc_featured_periods where active order by days;
$$;
revoke all on function public.sc_public_featured_periods() from public;
grant execute on function public.sc_public_featured_periods() to anon, authenticated;

-- sc_assign_home_featured (mesma assinatura, service_role-only): o período agora é validado contra
-- os períodos ativos; sem nenhum ativo, mantém o conjunto fixo 7/14/21/30.
create or replace function public.sc_assign_home_featured(p_listing uuid, p_position smallint, p_days integer)
returns timestamptz language plpgsql set search_path = '' as $$
declare
  expires timestamptz;
  v_configured boolean;
begin
  select exists (select 1 from public.sc_featured_periods where active) into v_configured;
  if p_listing is null or p_position is null or p_position not between 1 and 20 or p_days is null
     or (v_configured and not exists (select 1 from public.sc_featured_periods where active and days = p_days))
     or (not v_configured and p_days not in (7, 14, 21, 30)) then
    raise exception 'Posição ou período inválido' using errcode = '22023';
  end if;
  expires := statement_timestamp() + p_days * interval '24 hours';
  update public.sc_public_listings
    set home_featured_position = null, home_featured_until = null
    where home_featured_position = p_position and home_featured_until <= statement_timestamp();
  update public.sc_public_listings
    set home_featured_position = p_position, home_featured_until = expires
    where id = p_listing and published;
  if not found then
    raise exception 'Perfil publicado não encontrado' using errcode = 'P0002';
  end if;
  return expires;
end;
$$;

-- ===================================================================================
-- 3) Nível comercial contratado ≠ posição na vitrine.
-- Contrato (sc_featured_contracts) guarda o NÍVEL e o PERÍODO congelados na contratação. A
-- posição é decisão separada: mapeamento administrável nível→posição (sc_featured_level_positions,
-- vazio) ou posição explícita ao colocar. Mudar o mapeamento nunca move quem já está posicionado.
create table if not exists public.sc_featured_level_positions (
  featured_level smallint primary key check (featured_level between 1 and 10),
  home_position smallint not null check (home_position between 1 and 20),
  active boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id)
);
alter table public.sc_featured_level_positions enable row level security;
revoke all on public.sc_featured_level_positions from anon, authenticated;

create or replace function public.sc_admin_set_featured_level_position(p_level smallint, p_position smallint, p_active boolean default true)
returns void language plpgsql security definer set search_path = '' as $$
declare v_old jsonb;
begin
  perform sc_private.sc_require_staff_aal2();
  select to_jsonb(m) into v_old from public.sc_featured_level_positions m where featured_level = p_level;
  insert into public.sc_featured_level_positions (featured_level, home_position, active, updated_by)
  values (p_level, p_position, p_active, auth.uid())
  on conflict (featured_level) do update set home_position = excluded.home_position, active = excluded.active,
    updated_at = now(), updated_by = auth.uid();
  perform sc_private.sc_log_commercial_config_change('featured_level_position:' || p_level, v_old,
    (select to_jsonb(m) from public.sc_featured_level_positions m where featured_level = p_level));
end;
$$;
revoke all on function public.sc_admin_set_featured_level_position(smallint,smallint,boolean) from public, anon;
grant execute on function public.sc_admin_set_featured_level_position(smallint,smallint,boolean) to authenticated;

create or replace function public.sc_admin_list_featured_level_positions()
returns setof public.sc_featured_level_positions language plpgsql stable security definer set search_path = '' as $$
begin
  perform sc_private.sc_require_staff_aal2();
  return query select * from public.sc_featured_level_positions order by featured_level;
end;
$$;
revoke all on function public.sc_admin_list_featured_level_positions() from public, anon;
grant execute on function public.sc_admin_list_featured_level_positions() to authenticated;

create table if not exists public.sc_featured_contracts (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null references public.sc_public_listings(id),
  advertiser_id uuid not null references auth.users(id),
  featured_level smallint not null check (featured_level between 1 and 10),
  period_slug text not null,
  period_days int not null check (period_days > 0),
  valid_from timestamptz not null default now(),
  valid_until timestamptz not null,
  note text,
  placed_position smallint,
  placed_at timestamptz,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  check (valid_until > valid_from)
);
alter table public.sc_featured_contracts enable row level security;
revoke all on public.sc_featured_contracts from anon, authenticated;
create index if not exists sc_featured_contracts_listing_idx on public.sc_featured_contracts (listing_id, valid_until desc);

create or replace function public.sc_admin_grant_featured_contract(p_listing uuid, p_level smallint, p_period_slug text, p_note text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_adv uuid;
  v_days int;
  v_id uuid;
begin
  perform sc_private.sc_require_staff_aal2();
  select advertiser_id into v_adv from public.sc_public_listings where id = p_listing and published;
  if v_adv is null then
    raise exception 'published listing not found' using errcode = 'P0002';
  end if;
  select days into v_days from public.sc_featured_periods where slug = p_period_slug and active;
  if v_days is null then
    raise exception 'featured period not configured or inactive' using errcode = '55000';
  end if;
  insert into public.sc_featured_contracts (listing_id, advertiser_id, featured_level, period_slug, period_days, valid_until, note, created_by)
  values (p_listing, v_adv, p_level, p_period_slug, v_days, now() + v_days * interval '24 hours', p_note, auth.uid())
  returning id into v_id;
  perform sc_private.sc_log_commercial_config_change('featured_contract:' || v_id, null,
    (select to_jsonb(c) from public.sc_featured_contracts c where id = v_id));
  return v_id;
end;
$$;
revoke all on function public.sc_admin_grant_featured_contract(uuid,smallint,text,text) from public, anon;
grant execute on function public.sc_admin_grant_featured_contract(uuid,smallint,text,text) to authenticated;

-- Coloca o contrato na vitrine: posição explícita OU a mapeada para o nível contratado. Fail
-- closed: sem posição e sem mapeamento ativo, não coloca nada.
create or replace function public.sc_admin_place_featured_contract(p_contract uuid, p_position smallint default null)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare
  v_c public.sc_featured_contracts%rowtype;
  v_pos smallint;
  v_until timestamptz;
begin
  perform sc_private.sc_require_staff_aal2();
  select * into v_c from public.sc_featured_contracts where id = p_contract for update;
  if not found or v_c.valid_until <= now() then
    raise exception 'active featured contract not found' using errcode = 'P0002';
  end if;
  v_pos := coalesce(p_position, (select home_position from public.sc_featured_level_positions
                                  where featured_level = v_c.featured_level and active));
  if v_pos is null then
    raise exception 'no showcase position configured for this level' using errcode = '55000';
  end if;
  v_until := public.sc_assign_home_featured(v_c.listing_id, v_pos, v_c.period_days);
  v_until := least(v_until, v_c.valid_until);
  update public.sc_public_listings set home_featured_until = v_until where id = v_c.listing_id;
  update public.sc_featured_contracts set placed_position = v_pos, placed_at = now() where id = v_c.id;
  perform sc_private.sc_log_commercial_config_change('featured_contract:' || v_c.id, to_jsonb(v_c),
    (select to_jsonb(c) from public.sc_featured_contracts c where id = v_c.id));
  return v_until;
end;
$$;
revoke all on function public.sc_admin_place_featured_contract(uuid,smallint) from public, anon;
grant execute on function public.sc_admin_place_featured_contract(uuid,smallint) to authenticated;

create or replace function public.sc_admin_list_featured_contracts(p_listing uuid default null)
returns setof public.sc_featured_contracts language plpgsql stable security definer set search_path = '' as $$
begin
  perform sc_private.sc_require_staff_aal2();
  return query select * from public.sc_featured_contracts where p_listing is null or listing_id = p_listing order by created_at desc;
end;
$$;
revoke all on function public.sc_admin_list_featured_contracts(uuid) from public, anon;
grant execute on function public.sc_admin_list_featured_contracts(uuid) to authenticated;

create or replace function public.sc_my_featured_contracts()
returns table(id uuid, featured_level smallint, period_slug text, valid_from timestamptz, valid_until timestamptz, placed_position smallint)
language sql stable security definer set search_path = '' as $$
  select c.id, c.featured_level, c.period_slug, c.valid_from, c.valid_until, c.placed_position
  from public.sc_featured_contracts c where c.advertiser_id = auth.uid() order by c.created_at desc;
$$;
revoke all on function public.sc_my_featured_contracts() from public, anon;
grant execute on function public.sc_my_featured_contracts() to authenticated;

-- ===================================================================================
-- 4) Checkout simulado com preço calculado pelo servidor (desconto + pacote de créditos).
-- Nada vem do cliente além de QUAL item (tier+período ou pacote) e o código de desconto: preço de
-- tabela (sc_resolve_price, com vigência), desconto (sc_discount_rules, com vigência) e crédito
-- do pacote são resolvidos aqui. Cidade vem do próprio anúncio do usuário (nunca do cliente).
-- Achado corrigido: a versão da Ordem 18 lia sc_pricing_config sem vigência/nível/estado e podia
-- devolver uma linha antiga do histórico; agora usa sc_resolve_price.
create or replace function sc_private.sc_checkout_price(
  p_user uuid, p_purpose text, p_tier text, p_period_days int, p_package_slug text, p_discount_code text
) returns table(list_cents int, discount_cents int, final_cents int, credit_cents int, currency text, discount_id uuid)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_list int; v_cur text := 'BRL'; v_credit int; v_scope text;
  v_city text; v_rule record; v_disc int := 0; v_did uuid;
begin
  if p_discount_code is not null and not exists (
    select 1 from public.sc_discount_rules where code = p_discount_code and active
      and now() >= valid_from and (valid_until is null or now() < valid_until)) then
    raise exception 'invalid discount code' using errcode = '22023';
  end if;
  if p_purpose = 'subscription' then
    if p_tier is null or p_period_days is null then
      raise exception 'tier and period are required for a subscription checkout' using errcode = '22023';
    end if;
    select l.city into v_city from public.sc_public_listings l where l.advertiser_id = p_user;
    select r.price_cents, r.currency into v_list, v_cur from public.sc_resolve_price(p_tier, p_period_days, 0::smallint, null, v_city) r;
    if v_list is null then
      raise exception 'pricing not configured for this tier/period' using errcode = '55000';
    end if;
    v_scope := 'subscription';
  elsif p_purpose = 'wallet_topup' and p_package_slug is not null then
    select cp.price_cents, cp.credit_cents, cp.currency into v_list, v_credit, v_cur
      from public.sc_credit_packages cp where cp.slug = p_package_slug and cp.active;
    if v_list is null then
      raise exception 'credit package not available' using errcode = '55000';
    end if;
    v_scope := 'credit_package';
  else
    raise exception 'invalid checkout item' using errcode = '22023';
  end if;

  select d.id, d.percent_bps, d.fixed_cents into v_rule from public.sc_public_discount(v_scope, p_discount_code, p_tier) d;
  if v_rule.id is not null then
    v_did := v_rule.id;
    v_disc := coalesce((v_list::bigint * coalesce(v_rule.percent_bps, 0) / 10000)::int, 0)
              + coalesce(v_rule.fixed_cents, 0);
    v_disc := least(v_disc, v_list);
  end if;
  if v_list - v_disc <= 0 then
    raise exception 'zero-value checkout is not supported' using errcode = '22023';
  end if;
  return query select v_list, v_disc, v_list - v_disc, v_credit, v_cur, v_did;
end;
$$;
revoke all on function sc_private.sc_checkout_price(uuid,text,text,int,text,text) from public, anon, authenticated;

create or replace function public.sc_my_checkout_quote(
  p_purpose text, p_tier text default null, p_period_days int default null,
  p_package_slug text default null, p_discount_code text default null
) returns table(list_cents int, discount_cents int, final_cents int, credit_cents int, currency text, discount_id uuid)
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  return query select * from sc_private.sc_checkout_price(auth.uid(), p_purpose, p_tier, p_period_days, p_package_slug, p_discount_code);
end;
$$;
revoke all on function public.sc_my_checkout_quote(text,text,int,text,text) from public, anon;
grant execute on function public.sc_my_checkout_quote(text,text,int,text,text) to authenticated;

drop function if exists public.sc_my_checkout_simulate(text,text,int,text,int);
create or replace function public.sc_my_checkout_simulate(
  p_purpose text, p_idempotency_key text, p_amount_cents int default null,
  p_tier text default null, p_period_days int default null,
  p_package_slug text default null, p_discount_code text default null
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_amount int; v_meta jsonb; v_ref text; v_id uuid; v_charge_enabled boolean;
  v_q record; v_req jsonb; v_existing public.sc_payment_intents%rowtype;
begin
  if v_user is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_idempotency_key is null or length(trim(p_idempotency_key)) = 0 then
    raise exception 'idempotency key required' using errcode = '22023';
  end if;
  perform sc_private.sc_require_provider_mode('simulator');
  select enabled into v_charge_enabled from public.sc_payment_provider_features
    where provider_id = 'simulator' and feature = 'charge';
  if coalesce(v_charge_enabled, false) is not true then
    raise exception 'simulated checkout is disabled' using errcode = '55000';
  end if;

  v_req := jsonb_build_object('tier', p_tier, 'period_days', p_period_days, 'package', p_package_slug,
                              'code', p_discount_code, 'amount', case when p_package_slug is null and p_purpose = 'wallet_topup' then p_amount_cents end);
  -- Idempotência: mesma chave = mesma compra. Retry devolve a intenção existente (mesmo que o
  -- preço tenha mudado entre as tentativas); mesma chave com OUTROS parâmetros é recusada.
  select * into v_existing from public.sc_payment_intents
    where user_id = v_user and purpose = p_purpose and idempotency_key = p_idempotency_key;
  if found then
    if coalesce(v_existing.metadata->'request', v_req) is distinct from v_req then
      raise exception 'idempotency key reused with different parameters' using errcode = '22023';
    end if;
    return v_existing.id;
  end if;

  if p_purpose = 'wallet_topup' and p_package_slug is null then
    if p_amount_cents is null or p_amount_cents <= 0 then
      raise exception 'invalid amount' using errcode = '22023';
    end if;
    v_amount := p_amount_cents;
    v_meta := jsonb_build_object('request', v_req);
  else
    select * into v_q from sc_private.sc_checkout_price(v_user, p_purpose, p_tier, p_period_days, p_package_slug, p_discount_code);
    v_amount := v_q.final_cents;
    v_meta := jsonb_build_object('request', v_req, 'list_cents', v_q.list_cents, 'discount_cents', v_q.discount_cents,
                                 'discount_id', v_q.discount_id, 'currency', v_q.currency);
    if p_purpose = 'subscription' then
      v_meta := v_meta || jsonb_build_object('tier', p_tier, 'period_days', p_period_days);
    else
      v_meta := v_meta || jsonb_build_object('package_slug', p_package_slug, 'credit_cents', v_q.credit_cents);
    end if;
  end if;

  v_ref := gen_random_uuid()::text;
  insert into public.sc_payment_intents (user_id, purpose, amount_cents, provider, provider_reference, metadata, idempotency_key)
  values (v_user, p_purpose, v_amount, 'simulator', v_ref, v_meta, p_idempotency_key)
  returning id into v_id;

  perform public.sc_process_payment_webhook_event(
    'simulator', gen_random_uuid()::text, v_ref, 'succeeded',
    jsonb_build_object('simulated', true, 'self_checkout', true), null
  );
  return v_id;
end;
$$;
revoke all on function public.sc_my_checkout_simulate(text,text,int,text,int,text,text) from public, anon;
grant execute on function public.sc_my_checkout_simulate(text,text,int,text,int,text,text) to authenticated;

-- 4b) Pacote de créditos pode creditar mais do que foi pago (bônus): o estorno proporcional
-- recupera créditos, não reais, então clawed_back_cents (em créditos) pode exceder o valor
-- estornado em dinheiro. A restrição antiga (clawed_back_cents <= amount_cents) assumia 1 crédito
-- = 1 centavo pago; troca-se por clawed_back_cents >= 0 (o teto real é o saldo, já garantido por
-- sc_wallet_claw_back, que nunca recupera mais do que existe na carteira).
do $$
declare r record;
begin
  for r in select conrelid::regclass as t, conname from pg_constraint
           where conrelid in ('public.sc_refunds'::regclass, 'public.sc_chargebacks'::regclass)
             and contype = 'c' and pg_get_constraintdef(oid) like '%clawed_back_cents <= amount_cents%'
  loop
    execute format('alter table %s drop constraint %I', r.t, r.conname);
    execute format('alter table %s add constraint %I check (clawed_back_cents >= 0)', r.t, r.conname);
  end loop;
end $$;

-- ===================================================================================
-- ===================================================================================
-- 5) Funções financeiras existentes, agora com a guarda de modo operacional (isolamento
-- simulado × real). Corpo idêntico ao da Ordem 15 exceto: guarda de modo (todas) e, no webhook,
-- crédito/estorno proporcional de pacote de créditos (metadata.credit_cents).

create or replace function public.sc_admin_create_payment_intent(
  p_user_id uuid, p_purpose text, p_amount_cents int, p_provider text, p_provider_reference text,
  p_metadata jsonb default '{}'::jsonb, p_idempotency_key text default null
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_lifecycle text;
  v_health text;
  v_charge_enabled boolean;
begin
  perform sc_private.sc_require_financial_staff();
  if p_purpose not in ('wallet_topup','subscription') then
    raise exception 'invalid purpose' using errcode = '22023';
  end if;

  select lifecycle, health_status into v_lifecycle, v_health from public.sc_payment_providers where id = p_provider;
  if v_lifecycle is null then
    raise exception 'unknown payment provider' using errcode = '22023';
  end if;
  if v_lifecycle not in ('simulator','adapter_ready') then
    raise exception 'payment provider not available for charges' using errcode = '55000';
  end if;
  if v_health = 'down' then
    raise exception 'payment provider reported unavailable' using errcode = '55000';
  end if;
  perform sc_private.sc_require_provider_mode(p_provider);
  select enabled into v_charge_enabled from public.sc_payment_provider_features
    where provider_id = p_provider and feature = 'charge';
  if coalesce(v_charge_enabled, false) is not true then
    raise exception 'charge feature not enabled for this provider' using errcode = '55000';
  end if;

  if p_idempotency_key is not null then
    select id into v_id from public.sc_payment_intents
      where user_id = p_user_id and purpose = p_purpose and idempotency_key = p_idempotency_key;
    if v_id is not null then
      return v_id; -- mesma chave já usada: devolve a intenção existente, nunca cria uma segunda.
    end if;
  end if;

  insert into public.sc_payment_intents (user_id, purpose, amount_cents, provider, provider_reference, metadata, idempotency_key)
  values (p_user_id, p_purpose, p_amount_cents, p_provider, p_provider_reference, p_metadata, p_idempotency_key)
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.sc_admin_create_payout(
  p_advertiser_id uuid, p_period_start date, p_period_end date, p_gross_cents bigint, p_commission_cents bigint default 0,
  p_provider text default null
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_net bigint;
  v_lifecycle text;
  v_transfer_enabled boolean;
begin
  perform sc_private.sc_require_financial_staff();
  if p_gross_cents < 0 or p_commission_cents < 0 or p_commission_cents > p_gross_cents then
    raise exception 'invalid payout amounts' using errcode = '22023';
  end if;
  if p_provider is not null then
    select lifecycle into v_lifecycle from public.sc_payment_providers where id = p_provider;
    if v_lifecycle is null or v_lifecycle not in ('simulator','adapter_ready') then
      raise exception 'payout provider not available' using errcode = '55000';
    end if;
    perform sc_private.sc_require_provider_mode(p_provider);
    select enabled into v_transfer_enabled from public.sc_payment_provider_features
      where provider_id = p_provider and feature = 'transfer';
    if coalesce(v_transfer_enabled, false) is not true then
      raise exception 'transfer feature not enabled for this provider' using errcode = '55000';
    end if;
  end if;
  v_net := p_gross_cents - p_commission_cents;

  insert into public.sc_payouts (advertiser_id, period_start, period_end, gross_cents, commission_cents, net_cents, created_by, provider)
  values (p_advertiser_id, p_period_start, p_period_end, p_gross_cents, p_commission_cents, v_net, auth.uid(), p_provider)
  on conflict (advertiser_id, period_start, period_end) do nothing
  returning id into v_id;

  if v_id is null then
    select id into v_id from public.sc_payouts
      where advertiser_id = p_advertiser_id and period_start = p_period_start and period_end = p_period_end;
    return v_id;
  end if;

  if v_net > 0 then
    perform sc_private.sc_wallet_apply_entry(p_advertiser_id, -v_net, 'payout', 'payout', v_id::text);
  end if;
  return v_id;
end;
$$;

create or replace function public.sc_process_payment_webhook_event(
  p_provider text, p_provider_event_id text, p_provider_reference text, p_new_status text,
  p_payload jsonb default '{}'::jsonb, p_amount_cents int default null
)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_event_id uuid;
  v_intent public.sc_payment_intents%rowtype;
  v_already_refunded bigint;
  v_refund_amt int;
  v_claw bigint;
  v_credit_cents int;
  v_credit_refund int;
begin
  perform sc_private.sc_require_financial_system_active();
  perform sc_private.sc_require_provider_mode(p_provider);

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

  if p_new_status = 'succeeded' then
    if v_intent.status = 'pending' then
      update public.sc_payment_intents set status = p_new_status, updated_at = now() where id = v_intent.id;
      if v_intent.purpose = 'wallet_topup' then
        -- Ordem 22: pacote de créditos pode creditar mais (ou menos) que o valor pago; o crédito fica
        -- congelado na intenção (metadata.credit_cents) no momento da compra.
        v_credit_cents := coalesce((v_intent.metadata->>'credit_cents')::int, v_intent.amount_cents);
        perform sc_private.sc_wallet_apply_entry(v_intent.user_id, v_credit_cents, 'topup', 'payment_intent', v_intent.id::text);
      elsif v_intent.purpose = 'subscription' then
        perform sc_private.sc_fulfill_subscription_intent(
          v_intent.user_id, v_intent.metadata->>'tier', (v_intent.metadata->>'period_days')::int
        );
      end if;
    end if; -- senão: evento "succeeded" atrasado/duplicado para uma intenção já resolvida — ignorado.

  elsif p_new_status = 'failed' then
    if v_intent.status = 'pending' then
      update public.sc_payment_intents set status = p_new_status, updated_at = now() where id = v_intent.id;
    end if; -- senão: "failed" atrasado chegando depois de um sucesso/estorno já aplicado — nunca reverte.

  elsif p_new_status = 'refunded' then
    if v_intent.status in ('succeeded','partially_refunded') then
      select coalesce(sum(amount_cents), 0) into v_already_refunded
        from public.sc_refunds where payment_intent_id = v_intent.id and status = 'succeeded';
      v_refund_amt := coalesce(p_amount_cents, v_intent.amount_cents - v_already_refunded);
      if v_refund_amt <= 0 or v_already_refunded + v_refund_amt > v_intent.amount_cents then
        raise exception 'invalid or already-fully-refunded amount' using errcode = '22023';
      end if;

      update public.sc_payment_intents set
        status = case when v_already_refunded + v_refund_amt = v_intent.amount_cents then 'refunded' else 'partially_refunded' end,
        updated_at = now()
      where id = v_intent.id;

      v_claw := 0;
      if v_intent.purpose = 'wallet_topup' then
        v_credit_refund := case when v_intent.metadata ? 'credit_cents'
          then ((v_intent.metadata->>'credit_cents')::bigint * v_refund_amt / v_intent.amount_cents)::int else v_refund_amt end;
        v_claw := sc_private.sc_wallet_claw_back(
          v_intent.user_id, v_credit_refund, 'refund', 'payment_intent_refund', v_intent.id::text || ':' || v_event_id::text
        );
      end if;
      insert into public.sc_refunds (payment_intent_id, amount_cents, clawed_back_cents, status)
      values (v_intent.id, v_refund_amt, v_claw, 'succeeded');
    end if; -- senão: estorno não se aplica a uma intenção que nunca teve sucesso (ou já teve chargeback) — ignorado.

  elsif p_new_status = 'chargeback' then
    if v_intent.status in ('succeeded','partially_refunded') then
      v_refund_amt := coalesce(p_amount_cents, v_intent.amount_cents);
      if v_refund_amt <= 0 or v_refund_amt > v_intent.amount_cents then
        raise exception 'invalid chargeback amount' using errcode = '22023';
      end if;

      update public.sc_payment_intents set status = p_new_status, updated_at = now() where id = v_intent.id;

      v_claw := 0;
      if v_intent.purpose = 'wallet_topup' then
        v_credit_refund := case when v_intent.metadata ? 'credit_cents'
          then ((v_intent.metadata->>'credit_cents')::bigint * v_refund_amt / v_intent.amount_cents)::int else v_refund_amt end;
        v_claw := sc_private.sc_wallet_claw_back(
          v_intent.user_id, v_credit_refund, 'refund', 'payment_intent_chargeback', v_intent.id::text || ':' || v_event_id::text
        );
      end if;
      insert into public.sc_chargebacks (payment_intent_id, amount_cents, clawed_back_cents, status)
      values (v_intent.id, v_refund_amt, v_claw, 'open');
    end if; -- senão: chargeback não se aplica fora de succeeded/partially_refunded — ignorado.
  end if;

  update public.sc_webhook_events set processed_at = now() where id = v_event_id;
end;
$$;
