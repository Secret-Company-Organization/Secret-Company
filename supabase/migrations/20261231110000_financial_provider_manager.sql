-- Ordem 15 (#66, rótulo do pedido de Max: "Ordem 14 — Arquitetura financeira multiprovedor").
-- Gerenciador de provedores de pagamento, desacoplado dos planos, carteira, presentes,
-- comissões e repasses (Ordens 11-14): essas RPCs continuam chamando sc_payment_providers só
-- pela coluna "provider"/"id" que já existiam, nunca pelas colunas novas abaixo. Nenhuma
-- credencial real é armazenada aqui — credential_ref/webhook_secret_ref guardam só o NOME da
-- variável de ambiente/segredo da Edge Function (ex.: 'SUSHIPAY_API_KEY'), nunca o valor.
-- Simulador continua provedor padrão (is_default). SushiPay, GGPix e Revant Pay são registrados
-- como adaptadores preparados (lifecycle 'adapter_ready'), com a funcionalidade 'charge' OFF por
-- padrão — nenhuma cobrança real é aceita por esta migration, mesmo depois de aplicada. Nitro,
-- Woovi, Efí Bank, Iugu, Asaas e Pagar.me entram como extensões planejadas (lifecycle 'planned'),
-- sem adaptador de código.

-- 1) Extensão aditiva de sc_payment_providers (Ordem 11/#66) -----------------------------------
alter table public.sc_payment_providers add column if not exists is_default boolean not null default false;
alter table public.sc_payment_providers add column if not exists lifecycle text not null default 'planned'
  check (lifecycle in ('simulator','adapter_ready','planned','disabled'));
alter table public.sc_payment_providers add column if not exists capabilities jsonb not null default '{}'::jsonb;
alter table public.sc_payment_providers add column if not exists docs_url text;
-- Só o NOME do segredo (ex.: 'SUSHIPAY_API_KEY'), nunca o valor. Formato de nome de variável de
-- ambiente é exigido pelo check abaixo para dificultar que alguém cole um valor real por engano.
alter table public.sc_payment_providers add column if not exists credential_ref text;
alter table public.sc_payment_providers add column if not exists webhook_secret_ref text;
alter table public.sc_payment_providers drop constraint if exists sc_payment_providers_credential_ref_format;
alter table public.sc_payment_providers add constraint sc_payment_providers_credential_ref_format
  check (credential_ref is null or credential_ref ~ '^[A-Z][A-Z0-9_]*$');
alter table public.sc_payment_providers drop constraint if exists sc_payment_providers_webhook_secret_ref_format;
alter table public.sc_payment_providers add constraint sc_payment_providers_webhook_secret_ref_format
  check (webhook_secret_ref is null or webhook_secret_ref ~ '^[A-Z][A-Z0-9_]*$');
alter table public.sc_payment_providers add column if not exists health_status text not null default 'unknown'
  check (health_status in ('unknown','up','degraded','down'));
alter table public.sc_payment_providers add column if not exists health_checked_at timestamptz;
alter table public.sc_payment_providers add column if not exists health_note text;
-- Só um provedor padrão por vez (item 4: "preserve o simulador como provedor padrão").
drop index if exists sc_payment_providers_one_default_idx;
create unique index sc_payment_providers_one_default_idx on public.sc_payment_providers (is_default) where is_default;

-- 2) Controles de habilitação por funcionalidade (item 5) --------------------------------------
create table if not exists public.sc_payment_provider_features (
  provider_id text not null references public.sc_payment_providers(id) on delete cascade,
  feature text not null check (feature in ('charge','query','webhook','refund','split','transfer')),
  enabled boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id),
  primary key (provider_id, feature)
);
alter table public.sc_payment_provider_features enable row level security;
revoke all on public.sc_payment_provider_features from anon, authenticated;

-- 3) Histórico de alterações (item 5: "histórico de alterações") -------------------------------
create table if not exists public.sc_payment_provider_audit_log (
  id bigint generated always as identity primary key,
  provider_id text not null,
  actor_id uuid references auth.users(id),
  action text not null,
  before jsonb,
  after jsonb,
  created_at timestamptz not null default now()
);
alter table public.sc_payment_provider_audit_log enable row level security;
revoke all on public.sc_payment_provider_audit_log from anon, authenticated;
create index if not exists sc_payment_provider_audit_log_provider_idx
  on public.sc_payment_provider_audit_log (provider_id, created_at desc);

create or replace function sc_private.sc_payment_provider_log(
  p_provider_id text, p_action text, p_before jsonb, p_after jsonb
) returns void language sql security definer set search_path = '' as $$
  insert into public.sc_payment_provider_audit_log (provider_id, actor_id, action, before, after)
  values (p_provider_id, auth.uid(), p_action, p_before, p_after);
$$;
revoke all on function sc_private.sc_payment_provider_log(text,text,jsonb,jsonb) from public, anon, authenticated;

-- Reaproveita a checagem já usada por toda RPC administrativa financeira (Ordens 11-14): staff +
-- MFA (aal2). Centralizado aqui para não repetir a mesma condição em cada função nova abaixo.
create or replace function sc_private.sc_require_financial_staff() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or coalesce((select auth.jwt()->>'aal'),'') <> 'aal2' or not public.sc_is_staff() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
end;
$$;
revoke all on function sc_private.sc_require_financial_staff() from public, anon, authenticated;

-- 4) sc_admin_set_payment_provider (Ordem 11) ganha histórico, sem mudar a assinatura -----------
create or replace function public.sc_admin_set_payment_provider(p_id text, p_label text, p_mode text, p_active boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare v_before jsonb;
begin
  perform sc_private.sc_require_financial_staff();
  select to_jsonb(p.*) into v_before from public.sc_payment_providers p where id = p_id;
  insert into public.sc_payment_providers (id, label, mode, active, updated_at)
  values (p_id, p_label, p_mode, p_active, now())
  on conflict (id) do update set label = excluded.label, mode = excluded.mode, active = excluded.active, updated_at = now();
  perform sc_private.sc_payment_provider_log(p_id, 'set_provider', v_before,
    (select to_jsonb(p.*) from public.sc_payment_providers p where id = p_id));
end;
$$;
revoke all on function public.sc_admin_set_payment_provider(text,text,text,boolean) from public, anon;
grant execute on function public.sc_admin_set_payment_provider(text,text,text,boolean) to authenticated;

-- 5) Registro/edição de descritor de provedor (catálogo do contrato universal) ------------------
create or replace function public.sc_admin_register_payment_provider(
  p_id text, p_label text, p_lifecycle text, p_capabilities jsonb default '{}'::jsonb,
  p_docs_url text default null, p_mode text default 'sandbox'
) returns void language plpgsql security definer set search_path = '' as $$
declare v_before jsonb;
begin
  perform sc_private.sc_require_financial_staff();
  if p_lifecycle not in ('simulator','adapter_ready','planned','disabled') then
    raise exception 'invalid lifecycle' using errcode = '22023';
  end if;
  select to_jsonb(p.*) into v_before from public.sc_payment_providers p where id = p_id;
  insert into public.sc_payment_providers (id, label, mode, active, lifecycle, capabilities, docs_url)
  values (p_id, p_label, p_mode, false, p_lifecycle, p_capabilities, p_docs_url)
  on conflict (id) do update set
    label = excluded.label, lifecycle = excluded.lifecycle,
    capabilities = excluded.capabilities, docs_url = excluded.docs_url, updated_at = now();
  perform sc_private.sc_payment_provider_log(p_id, 'register_provider', v_before,
    (select to_jsonb(p.*) from public.sc_payment_providers p where id = p_id));
end;
$$;
revoke all on function public.sc_admin_register_payment_provider(text,text,text,jsonb,text,text) from public, anon;
grant execute on function public.sc_admin_register_payment_provider(text,text,text,jsonb,text,text) to authenticated;

-- 6) Habilitação por funcionalidade --------------------------------------------------------------
create or replace function public.sc_admin_set_payment_provider_feature(p_provider_id text, p_feature text, p_enabled boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare v_before jsonb;
begin
  perform sc_private.sc_require_financial_staff();
  if not exists (select 1 from public.sc_payment_providers where id = p_provider_id) then
    raise exception 'unknown provider' using errcode = '22023';
  end if;
  select to_jsonb(f.*) into v_before from public.sc_payment_provider_features f
    where provider_id = p_provider_id and feature = p_feature;
  insert into public.sc_payment_provider_features (provider_id, feature, enabled, updated_by)
  values (p_provider_id, p_feature, p_enabled, auth.uid())
  on conflict (provider_id, feature) do update set enabled = excluded.enabled, updated_at = now(), updated_by = auth.uid();
  perform sc_private.sc_payment_provider_log(p_provider_id, 'set_feature:' || p_feature, v_before,
    (select to_jsonb(f.*) from public.sc_payment_provider_features f where provider_id = p_provider_id and feature = p_feature));
end;
$$;
revoke all on function public.sc_admin_set_payment_provider_feature(text,text,boolean) from public, anon;
grant execute on function public.sc_admin_set_payment_provider_feature(text,text,boolean) to authenticated;

-- 7) Provedor padrão (item 4: nunca migra transações existentes — só direciona NOVAS intenções) --
create or replace function public.sc_admin_set_default_payment_provider(p_provider_id text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_lifecycle text;
begin
  perform sc_private.sc_require_financial_staff();
  select lifecycle into v_lifecycle from public.sc_payment_providers where id = p_provider_id;
  if v_lifecycle is null then
    raise exception 'unknown provider' using errcode = '22023';
  end if;
  if v_lifecycle not in ('simulator','adapter_ready') then
    raise exception 'provider lifecycle does not allow being default' using errcode = '22023';
  end if;
  update public.sc_payment_providers set is_default = false where is_default and id <> p_provider_id;
  update public.sc_payment_providers set is_default = true, updated_at = now() where id = p_provider_id;
  perform sc_private.sc_payment_provider_log(p_provider_id, 'set_default', null, jsonb_build_object('is_default', true));
end;
$$;
revoke all on function public.sc_admin_set_default_payment_provider(text) from public, anon;
grant execute on function public.sc_admin_set_default_payment_provider(text) to authenticated;

-- 8) Isolamento de credenciais: só o NOME do segredo é gravado (item 6) -------------------------
create or replace function public.sc_admin_set_payment_provider_credential_ref(
  p_provider_id text, p_credential_ref text, p_webhook_secret_ref text default null
) returns void language plpgsql security definer set search_path = '' as $$
declare v_before jsonb;
begin
  perform sc_private.sc_require_financial_staff();
  if not exists (select 1 from public.sc_payment_providers where id = p_provider_id) then
    raise exception 'unknown provider' using errcode = '22023';
  end if;
  select to_jsonb(p.*) into v_before from public.sc_payment_providers p where id = p_provider_id;
  update public.sc_payment_providers set
    credential_ref = p_credential_ref, webhook_secret_ref = coalesce(p_webhook_secret_ref, webhook_secret_ref),
    updated_at = now()
  where id = p_provider_id;
  -- O log registra só o NOME da referência (ex.: 'SUSHIPAY_API_KEY'), igual ao que foi gravado —
  -- nunca um valor de segredo, porque a própria função nunca recebe nem armazena um.
  perform sc_private.sc_payment_provider_log(p_provider_id, 'set_credential_ref', v_before,
    (select to_jsonb(p.*) from public.sc_payment_providers p where id = p_provider_id));
end;
$$;
revoke all on function public.sc_admin_set_payment_provider_credential_ref(text,text,text) from public, anon;
grant execute on function public.sc_admin_set_payment_provider_credential_ref(text,text,text) to authenticated;

-- 9) Indicadores de disponibilidade (item 5) -----------------------------------------------------
create or replace function public.sc_admin_report_payment_provider_health(p_provider_id text, p_status text, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform sc_private.sc_require_financial_staff();
  if p_status not in ('unknown','up','degraded','down') then
    raise exception 'invalid health status' using errcode = '22023';
  end if;
  if not exists (select 1 from public.sc_payment_providers where id = p_provider_id) then
    raise exception 'unknown provider' using errcode = '22023';
  end if;
  update public.sc_payment_providers set health_status = p_status, health_checked_at = now(), health_note = p_note, updated_at = now()
  where id = p_provider_id;
  perform sc_private.sc_payment_provider_log(p_provider_id, 'report_health', null, jsonb_build_object('status', p_status, 'note', p_note));
end;
$$;
revoke all on function public.sc_admin_report_payment_provider_health(text,text,text) from public, anon;
grant execute on function public.sc_admin_report_payment_provider_health(text,text,text) to authenticated;

-- 10) Leitura administrativa (catálogo + funcionalidades + saúde) para o painel do Codex --------
create or replace function public.sc_admin_payment_providers_list()
returns table(
  id text, label text, mode text, active boolean, is_default boolean, lifecycle text,
  capabilities jsonb, docs_url text, credential_ref text, webhook_secret_ref text,
  health_status text, health_checked_at timestamptz, health_note text,
  features jsonb, updated_at timestamptz
) language plpgsql stable security definer set search_path = '' as $$
begin
  perform sc_private.sc_require_financial_staff();
  return query
  select p.id, p.label, p.mode, p.active, p.is_default, p.lifecycle, p.capabilities, p.docs_url,
    p.credential_ref, p.webhook_secret_ref, p.health_status, p.health_checked_at, p.health_note,
    coalesce((select jsonb_object_agg(f.feature, f.enabled) from public.sc_payment_provider_features f where f.provider_id = p.id), '{}'::jsonb),
    p.updated_at
  from public.sc_payment_providers p
  order by p.is_default desc, p.lifecycle, p.id;
end;
$$;
revoke all on function public.sc_admin_payment_providers_list() from public, anon;
grant execute on function public.sc_admin_payment_providers_list() to authenticated;

create or replace function public.sc_admin_payment_provider_audit_log(p_provider_id text default null, p_limit int default 50)
returns table(id bigint, provider_id text, actor_id uuid, action text, before jsonb, after jsonb, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform sc_private.sc_require_financial_staff();
  return query
  select l.id, l.provider_id, l.actor_id, l.action, l.before, l.after, l.created_at
  from public.sc_payment_provider_audit_log l
  where p_provider_id is null or l.provider_id = p_provider_id
  order by l.created_at desc
  limit greatest(least(coalesce(p_limit, 50), 200), 1);
end;
$$;
revoke all on function public.sc_admin_payment_provider_audit_log(text,int) from public, anon;
grant execute on function public.sc_admin_payment_provider_audit_log(text,int) to authenticated;

-- 11) Idempotência de criação (item 6: "pagamentos duplicados") + preservação do provedor --------
alter table public.sc_payment_intents add column if not exists idempotency_key text;
drop index if exists sc_payment_intents_idem_idx;
create unique index sc_payment_intents_idem_idx on public.sc_payment_intents (user_id, purpose, idempotency_key) where idempotency_key is not null;

alter table public.sc_payouts add column if not exists provider text references public.sc_payment_providers(id);

-- Trigger de imutabilidade: uma vez gravado, o provedor de uma intenção/repasse nunca muda por
-- nenhum caminho de código — elimina por construção qualquer "redirecionamento automático de
-- cobrança/repasse com resultado incerto" (item 6), já que não existe UPDATE possível nessa coluna.
create or replace function sc_private.sc_provider_column_immutable() returns trigger
language plpgsql as $$
begin
  if new.provider is distinct from old.provider then
    raise exception 'provider is immutable after creation' using errcode = '22023';
  end if;
  return new;
end;
$$;
drop trigger if exists sc_payment_intents_provider_immutable on public.sc_payment_intents;
create trigger sc_payment_intents_provider_immutable before update on public.sc_payment_intents
  for each row execute function sc_private.sc_provider_column_immutable();
drop trigger if exists sc_payouts_provider_immutable on public.sc_payouts;
create trigger sc_payouts_provider_immutable before update on public.sc_payouts
  for each row execute function sc_private.sc_provider_column_immutable();

-- sc_admin_create_payment_intent (Ordem 11) precisa de um 7º parâmetro (idempotency key) e passa
-- a exigir que o provedor esteja disponível (lifecycle simulator/adapter_ready, saúde != 'down' e
-- funcionalidade 'charge' habilitada) — bloqueio real de "operação em provedor indisponível"
-- (item 9), não só documental. Assinatura muda de 6 para 7 argumentos: é um novo overload para o
-- Postgres, então o antigo precisa ser removido explicitamente (mesma regra já aplicada na
-- Ordem 14 para sc_admin_set_advertiser_tier/sc_my_plan) — senão as duas versões coexistem e toda
-- chamada com 6 argumentos (inclusive as do simulador, Ordem 13) fica ambígua.
drop function if exists public.sc_admin_create_payment_intent(uuid,text,int,text,text,jsonb);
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
revoke all on function public.sc_admin_create_payment_intent(uuid,text,int,text,text,jsonb,text) from public, anon;
grant execute on function public.sc_admin_create_payment_intent(uuid,text,int,text,text,jsonb,text) to authenticated;

-- 12) sc_admin_create_payout ganha provedor opcional (repasse "real" via adaptador, quando
-- algum dia for autorizado) com a MESMA checagem de disponibilidade. Omitido (null) preserva
-- exatamente o comportamento manual/offline de hoje.
drop function if exists public.sc_admin_create_payout(uuid,date,date,bigint,bigint);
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
revoke all on function public.sc_admin_create_payout(uuid,date,date,bigint,bigint,text) from public, anon;
grant execute on function public.sc_admin_create_payout(uuid,date,date,bigint,bigint,text) to authenticated;

-- 13) Correção real encontrada ao desenhar o teste de "eventos atrasados" (item 9) --------------
-- Achado: sc_process_payment_webhook_event (Ordem 11/12) só é idempotente por EVENTO
-- (provider, provider_event_id). Um provedor real tipicamente manda MAIS de um evento para a
-- mesma cobrança (ex.: GGPix "PIX_IN" + reenvio, SushiPay sale.paid reentregue com novo
-- timestamp) — dois eventos DIFERENTES, mesma provider_reference, ambos "succeeded", creditavam a
-- carteira DUAS VEZES; um "failed" atrasado chegando depois de um "succeeded" já aplicado também
-- revertia incorretamente o status para 'failed'. Corrigido: cada transição agora exige que a
-- intenção esteja no estado de origem esperado; fora disso, o evento é reconhecido (idempotente,
-- processed_at gravado) mas não aplica nenhum efeito — nunca "redireciona" um resultado já
-- resolvido (item 6). Mesma assinatura, sem overload novo.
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
begin
  perform sc_private.sc_require_financial_system_active();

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
        perform sc_private.sc_wallet_apply_entry(v_intent.user_id, v_intent.amount_cents, 'topup', 'payment_intent', v_intent.id::text);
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
        v_claw := sc_private.sc_wallet_claw_back(
          v_intent.user_id, v_refund_amt, 'refund', 'payment_intent_refund', v_intent.id::text || ':' || v_event_id::text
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
        v_claw := sc_private.sc_wallet_claw_back(
          v_intent.user_id, v_refund_amt, 'refund', 'payment_intent_chargeback', v_intent.id::text || ':' || v_event_id::text
        );
      end if;
      insert into public.sc_chargebacks (payment_intent_id, amount_cents, clawed_back_cents, status)
      values (v_intent.id, v_refund_amt, v_claw, 'open');
    end if; -- senão: chargeback não se aplica fora de succeeded/partially_refunded — ignorado.
  end if;

  update public.sc_webhook_events set processed_at = now() where id = v_event_id;
end;
$$;
revoke all on function public.sc_process_payment_webhook_event(text,text,text,text,jsonb,int) from public, anon, authenticated;

-- 14) Conciliação por provedor (item 6: "conciliação"), complementando sc_admin_financial_reconciliation
create or replace function public.sc_admin_provider_reconciliation_summary()
returns table(
  provider text, status text, intents_count bigint, amount_cents bigint,
  refunds_count bigint, refunded_cents bigint, chargebacks_count bigint, charged_back_cents bigint
) language plpgsql stable security definer set search_path = '' as $$
begin
  perform sc_private.sc_require_financial_staff();
  return query
  select pi.provider, pi.status, count(*)::bigint, sum(pi.amount_cents)::bigint,
    (select count(*) from public.sc_refunds r where r.payment_intent_id in (select id from public.sc_payment_intents where provider = pi.provider))::bigint,
    (select coalesce(sum(r.amount_cents),0) from public.sc_refunds r where r.payment_intent_id in (select id from public.sc_payment_intents where provider = pi.provider))::bigint,
    (select count(*) from public.sc_chargebacks c where c.payment_intent_id in (select id from public.sc_payment_intents where provider = pi.provider))::bigint,
    (select coalesce(sum(c.amount_cents),0) from public.sc_chargebacks c where c.payment_intent_id in (select id from public.sc_payment_intents where provider = pi.provider))::bigint
  from public.sc_payment_intents pi
  group by pi.provider, pi.status
  order by pi.provider, pi.status;
end;
$$;
revoke all on function public.sc_admin_provider_reconciliation_summary() from public, anon;
grant execute on function public.sc_admin_provider_reconciliation_summary() to authenticated;

-- 15) Catálogo inicial (item 1-4): simulador padrão + adaptadores preparados + extensões planejadas
update public.sc_payment_providers set is_default = false where is_default and id <> 'simulator';
insert into public.sc_payment_providers (id, label, mode, active, lifecycle, is_default, capabilities, docs_url)
values ('simulator', 'Simulador de pagamentos (padrão)', 'sandbox', true, 'simulator', true,
  jsonb_build_object('auth','interno','charge',true,'query',true,'webhook',true,'refund',true,'split',false,'transfer',false,'sandbox',true,'confirmed',true), null)
on conflict (id) do update set lifecycle = 'simulator', is_default = true, capabilities = excluded.capabilities, active = true, mode = 'sandbox';
insert into public.sc_payment_provider_features (provider_id, feature, enabled)
select 'simulator', f, true from unnest(array['charge','query','webhook','refund']) as f
on conflict (provider_id, feature) do update set enabled = true;

insert into public.sc_payment_providers (id, label, mode, active, lifecycle, capabilities, docs_url) values
('sushipay', 'SushiPay', 'sandbox', false, 'adapter_ready',
  jsonb_build_object(
    'auth','Bearer API key com escopo por operação',
    'charge', true, 'charge_detail', 'POST /api/v1/pix/charges (confirmado)',
    'query', true, 'query_detail', 'GET /api/v1/pix/charges/{id} (confirmado)',
    'webhook', true, 'webhook_detail', 'X-SushiPay-Timestamp + X-SushiPay-Signature-V2, HMAC-SHA256(timestamp.rawBody) (confirmado)',
    'refund', 'nao_comprovado', 'split', 'nao_comprovado',
    'transfer', true, 'transfer_detail', 'POST /api/v1/withdrawals (confirmado)',
    'sandbox', 'nao_comprovado', 'rate_limit', '60 req/min padrão (confirmado)',
    'unverified', jsonb_build_array('refund','split','sandbox')
  ), 'https://docs.sushipay.com.br/docs'),
('ggpix', 'GGPix', 'sandbox', false, 'adapter_ready',
  jsonb_build_object(
    'auth','X-API-Key + allowlist de IP para rotas que movem dinheiro',
    'charge', true, 'charge_detail', 'POST /api/v1/pix/in (confirmado)',
    'query', true, 'query_detail', 'GET /api/v1/transactions/:id (confirmado)',
    'webhook', true, 'webhook_detail', 'X-Webhook-Signature t=..,v1=.. HMAC-SHA256(timestamp.rawBody), assinatura opcional (confirmado)',
    'refund', 'nao_comprovado_detalhe', 'refund_detail', 'POST /api/v1/transactions/:id/verify-refund, só PIX_OUT/COPIAECOLA, janela 10 dias (resumo, nao oficial verbatim)',
    'split', 'nao_comprovado_detalhe', 'split_detail', 'array split no POST pix/in, percentageSplit 1-85% (resumo, nao oficial verbatim)',
    'transfer', true, 'transfer_detail', 'POST /api/v1/pix/out, /api/v1/ted, /api/v1/boleto/out (confirmado)',
    'sandbox', 'nao_encontrado', 'rate_limit', '600 req/min por IP (confirmado)',
    'unverified', jsonb_build_array('refund_detail','split_detail','sandbox')
  ), 'https://ggpixapi.com/docs'),
('revant_pay', 'Revant Pay', 'sandbox', false, 'adapter_ready',
  jsonb_build_object(
    'auth','desconhecido', 'charge','desconhecido', 'query','desconhecido', 'webhook','desconhecido',
    'refund','desconhecido', 'split','desconhecido', 'transfer','desconhecido', 'sandbox','desconhecido',
    'note', 'Nenhuma documentação pública de API localizada em 28/12/2026 (revantpay.com.br e revantpay.com são só páginas institucionais)',
    'unverified', jsonb_build_array('auth','charge','query','webhook','refund','split','transfer','sandbox')
  ), 'https://revantpay.com.br'),
('nitro', 'Nitro Pagamentos', 'sandbox', false, 'planned',
  jsonb_build_object('charge', true, 'webhook', true, 'split', 'presente na resposta, configuracao nao comprovada',
    'refund', 'nao_comprovado', 'transfer', 'nao_comprovado', 'sandbox', 'nao_encontrado',
    'unverified', jsonb_build_array('auth','refund','split','transfer','sandbox')
  ), 'https://doc.nitropagamentoshub.com/'),
('woovi', 'Woovi (OpenPix)', 'sandbox', false, 'planned',
  jsonb_build_object('webhook', true, 'webhook_detail', 'X-Webhook-Signature (algoritmo nao comprovado)',
    'charge', 'nao_comprovado', 'query', 'nao_comprovado', 'split', 'nao_comprovado', 'transfer', 'nao_comprovado',
    'sandbox', true, 'sandbox_detail', 'api.woovi-sandbox.com (confirmado como existente)',
    'unverified', jsonb_build_array('auth','charge','query','split','transfer')
  ), 'https://developers.woovi.com/api'),
('efi_bank', 'Efí Bank (Gerencianet)', 'sandbox', false, 'planned',
  jsonb_build_object('charge', true, 'charge_detail', 'cobrancas Pix cob/cobv, padrao Bacen Pix v2',
    'auth', 'mTLS + OAuth/escopo (detalhe nao comprovado)', 'webhook', 'requer mTLS + escopo webhook.write',
    'refund', 'nao_comprovado', 'split', 'nao_encontrado', 'transfer', 'envio Pix documentado, requer webhook do pagador',
    'sandbox', 'hosts de homologacao citados por terceiros, nao confirmados oficialmente',
    'unverified', jsonb_build_array('refund','split','sandbox','webhook_detail')
  ), 'https://dev.efipay.com.br'),
('iugu', 'Iugu', 'sandbox', false, 'planned',
  jsonb_build_object('charge', true, 'charge_detail', 'faturas/invoices', 'webhook', true,
    'auth', 'API key (esquema exato nao comprovado)', 'split', 'sub-contas de marketplace, documentado como recurso',
    'transfer', 'baseado em sub-contas, detalhe nao comprovado', 'sandbox', 'chave de teste separada (SDK de comunidade, nao oficial)',
    'unverified', jsonb_build_array('auth','split','transfer','sandbox')
  ), 'https://dev.iugu.com/docs'),
('asaas', 'Asaas', 'sandbox', false, 'planned',
  jsonb_build_object('charge', true, 'query', true, 'webhook', true,
    'webhook_detail', 'PAYMENT_SPLIT_DONE e PAYMENT_SPLIT_DIVERGENCE_BLOCK (confirmado)',
    'split', true, 'split_detail', 'walletId por sub-conta, liquidacao automatica no recebimento (confirmado)',
    'transfer', true, 'transfer_detail', 'subcontas/BaaS, limite de 20 subcontas/dia em sandbox e 10 titulares distintos em avaliacao (confirmado)',
    'sandbox', true, 'sandbox_detail', 'ambiente e credenciais separados da producao (confirmado)',
    'auth', 'header de API key (nome exato nao comprovado nesta pesquisa)',
    'unverified', jsonb_build_array('auth')
  ), 'https://docs.asaas.com'),
('pagarme', 'Pagar.me', 'sandbox', false, 'planned',
  jsonb_build_object('charge', true, 'charge_detail', 'Orders API v5', 'auth', 'HTTP Basic, secret key como usuario (confirmado)',
    'split', true, 'split_detail', 'multiplos recipients, recipient_id + amount, recurso restrito a clientes PSP (confirmado)',
    'transfer', true, 'transfer_detail', 'Recipients API e Transfers API existem (confirmado)',
    'webhook', 'eventos assinados (order.paid, charge.refunded), esquema de assinatura nao comprovado',
    'sandbox', 'SDK de comunidade alega mesma URL com chaves diferentes, nao confirmado oficialmente',
    'unverified', jsonb_build_array('webhook','sandbox')
  ), 'https://docs.pagar.me')
on conflict (id) do update set capabilities = excluded.capabilities, docs_url = excluded.docs_url, lifecycle = excluded.lifecycle;

-- Funcionalidade 'charge' explicitamente OFF para os três adaptadores preparados — nenhuma
-- cobrança real é aceita mesmo depois desta migration aplicada (bloqueio técnico, item 4/"não
-- ativar cobrança real"), até autorização comercial expressa de Max via
-- sc_admin_set_payment_provider_feature.
insert into public.sc_payment_provider_features (provider_id, feature, enabled)
select p.id, f, false
from (values ('sushipay'),('ggpix'),('revant_pay')) as p(id)
cross join unnest(array['charge','query','webhook','refund','split','transfer']) as f
on conflict (provider_id, feature) do nothing;
