-- Ordem 17 (#66) — encerramento das pendências técnicas financeiras apontadas pelo Codex na
-- Ordem 16 (issue #66, comentário 8154845168) e no PR #65. Só aditiva sobre as 10 migrations
-- financeiras já existentes: nenhuma tabela/coluna/função anterior é removida (duas funções
-- mudam de assinatura/retorno e precisam de DROP explícito antes do CREATE, como já era o padrão
-- desde a Ordem 14).

-- 1) sc_admin_provider_reconciliation_summary — corrige SQLSTATE 42702 ---------------------------
-- Causa raiz real (não só "falta qualificar coluna"): a função devolve table(provider text,
-- status text, ...), e Postgres cria um parâmetro OUT de plpgsql para cada coluna de retorno. A
-- versão anterior tinha "where provider = pi.provider" dentro de subconsultas correlacionadas sem
-- apelidar a tabela interna — o identificador solto "provider" ficava ambíguo entre a COLUNA da
-- tabela e a VARIÁVEL de saída "provider" da própria função (SQLSTATE 42702, plpgsql.variable_
-- conflict=error, o comportamento padrão do Postgres). Corrigido reescrevendo com joins e
-- apelidando toda coluna derivada com nomes que nunca coincidem com os parâmetros de saída
-- (provider_id/status_value), em vez de só adicionar um alias de tabela — isso elimina a classe
-- inteira do problema, não só a instância relatada, e também troca 4 subconsultas correlacionadas
-- repetidas por uma única passada com LEFT JOIN. Mesma assinatura e mesma semântica de antes
-- (refunds/chargebacks somados por provedor, repetidos em cada linha de status daquele provedor).
create or replace function public.sc_admin_provider_reconciliation_summary()
returns table(
  provider text, status text, intents_count bigint, amount_cents bigint,
  refunds_count bigint, refunded_cents bigint, chargebacks_count bigint, charged_back_cents bigint
) language plpgsql stable security definer set search_path = '' as $$
begin
  perform sc_private.sc_require_financial_staff();
  return query
  select
    intents.provider_id, intents.status_value, intents.intents_count, intents.amount_cents,
    coalesce(r.refunds_count, 0), coalesce(r.refunded_cents, 0),
    coalesce(c.chargebacks_count, 0), coalesce(c.charged_back_cents, 0)
  from (
    select pi.provider as provider_id, pi.status as status_value, count(*)::bigint as intents_count,
      sum(pi.amount_cents)::bigint as amount_cents
    from public.sc_payment_intents pi
    group by pi.provider, pi.status
  ) intents
  left join (
    select pi2.provider as provider_id, count(*)::bigint as refunds_count,
      coalesce(sum(rf.amount_cents), 0)::bigint as refunded_cents
    from public.sc_refunds rf join public.sc_payment_intents pi2 on pi2.id = rf.payment_intent_id
    group by pi2.provider
  ) r on r.provider_id = intents.provider_id
  left join (
    select pi3.provider as provider_id, count(*)::bigint as chargebacks_count,
      coalesce(sum(cb.amount_cents), 0)::bigint as charged_back_cents
    from public.sc_chargebacks cb join public.sc_payment_intents pi3 on pi3.id = cb.payment_intent_id
    group by pi3.provider
  ) c on c.provider_id = intents.provider_id
  order by intents.provider_id, intents.status_value;
end;
$$;
revoke all on function public.sc_admin_provider_reconciliation_summary() from public, anon;
grant execute on function public.sc_admin_provider_reconciliation_summary() to authenticated;

-- 2) sc_charge_private_broadcast_minute — privilégio mínimo (SQLSTATE 42501 real) -----------------
-- A função já era "revoke all from public, anon, authenticated" (Ordem 11/#66) com o comentário
-- "só para postgres/service_role", mas nenhum GRANT a service_role chegou a ser emitido — o
-- comentário descrevia uma intenção que o código nunca aplicou. Resultado real, reproduzido pelo
-- Codex: em banco limpo sem o papel "postgres" como dono implícito da sessão, chamar como
-- service_role (que é como apps/api de fato chama, com a service role key) nega com 42501 por
-- falta de privilégio de EXECUTE — não é uma checagem de negócio, é ausência de GRANT. Privilégio
-- mínimo: só service_role, nunca authenticated/anon (cliente final não deve nem poder tentar
-- chamar isto diretamente — a cobrança é sempre mediada pelo backend, igual ao padrão já usado em
-- sc_public_cover_source/sc_live_transition_request/sc_create_prontoid_session).
grant execute on function public.sc_charge_private_broadcast_minute(text,int,uuid,uuid) to service_role;

-- 3) Provedor secundário (item 3) — seleção administrativa, sem nenhum redirecionamento ----------
-- Só um registro de configuração: marcar um provedor como "secundário" não move, não recria e não
-- altera nenhuma sc_payment_intents/sc_payouts já existente (mesma garantia estrutural da Ordem
-- 15 para o provedor padrão — a coluna provider das duas tabelas continua imutável por trigger).
-- Serve só para staff saber, com antecedência, qual provedor usar manualmente (passando o id dele
-- em sc_admin_create_payment_intent) se o padrão ficar indisponível — nunca um failover automático.
alter table public.sc_payment_providers add column if not exists is_secondary boolean not null default false;
drop index if exists sc_payment_providers_one_secondary_idx;
create unique index sc_payment_providers_one_secondary_idx on public.sc_payment_providers (is_secondary) where is_secondary;

create or replace function public.sc_admin_set_secondary_payment_provider(p_provider_id text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_lifecycle text;
  v_default_id text;
begin
  perform sc_private.sc_require_financial_staff();
  if p_provider_id is null then
    update public.sc_payment_providers set is_secondary = false where is_secondary;
    perform sc_private.sc_payment_provider_log('(none)', 'clear_secondary', null, null);
    return;
  end if;
  select lifecycle into v_lifecycle from public.sc_payment_providers where id = p_provider_id;
  if v_lifecycle is null then
    raise exception 'unknown provider' using errcode = '22023';
  end if;
  if v_lifecycle <> 'adapter_ready' then
    raise exception 'secondary provider must have lifecycle adapter_ready' using errcode = '22023';
  end if;
  select id into v_default_id from public.sc_payment_providers where is_default;
  if v_default_id = p_provider_id then
    raise exception 'secondary provider must differ from the default provider' using errcode = '22023';
  end if;
  update public.sc_payment_providers set is_secondary = false where is_secondary and id <> p_provider_id;
  update public.sc_payment_providers set is_secondary = true, updated_at = now() where id = p_provider_id;
  perform sc_private.sc_payment_provider_log(p_provider_id, 'set_secondary', null, jsonb_build_object('is_secondary', true));
end;
$$;
revoke all on function public.sc_admin_set_secondary_payment_provider(text) from public, anon;
grant execute on function public.sc_admin_set_secondary_payment_provider(text) to authenticated;

-- sc_admin_payment_providers_list ganha is_secondary e methods (item 5) — muda o conjunto de
-- colunas de retorno, então precisa de DROP explícito antes do CREATE OR REPLACE (mesma regra já
-- aplicada nas Ordens 14/15 para funções com returns table que mudam de forma).
drop function if exists public.sc_admin_payment_providers_list();
create or replace function public.sc_admin_payment_providers_list()
returns table(
  id text, label text, mode text, active boolean, is_default boolean, is_secondary boolean,
  lifecycle text, capabilities jsonb, docs_url text, credential_ref text, webhook_secret_ref text,
  health_status text, health_checked_at timestamptz, health_note text,
  features jsonb, methods jsonb, updated_at timestamptz
) language plpgsql stable security definer set search_path = '' as $$
begin
  perform sc_private.sc_require_financial_staff();
  return query
  select p.id, p.label, p.mode, p.active, p.is_default, p.is_secondary, p.lifecycle, p.capabilities, p.docs_url,
    p.credential_ref, p.webhook_secret_ref, p.health_status, p.health_checked_at, p.health_note,
    coalesce((select jsonb_object_agg(f.feature, f.enabled) from public.sc_payment_provider_features f where f.provider_id = p.id), '{}'::jsonb),
    coalesce((select jsonb_object_agg(m.method, m.enabled) from public.sc_payment_provider_methods m where m.provider_id = p.id), '{}'::jsonb),
    p.updated_at
  from public.sc_payment_providers p
  order by p.is_default desc, p.is_secondary desc, p.lifecycle, p.id;
end;
$$;
revoke all on function public.sc_admin_payment_providers_list() from public, anon;
grant execute on function public.sc_admin_payment_providers_list() to authenticated;

-- 4) Checkout autenticado do assinante/titular, restrito à simulação (item 4) ---------------------
-- Qualquer usuário autenticado (não só staff) pode confirmar a própria recarga/assinatura, mas só
-- através do provedor 'simulator' — hardcoded, nunca um parâmetro vindo do chamador, então não há
-- como pedir checkout num provedor real por aqui. Igual ao caminho administrativo
-- (sc_admin_create_payment_intent + sc_process_payment_webhook_event), nunca duplica lógica: só
-- cria a intenção e aplica o mesmo processador de webhook que qualquer provedor real vai usar.
-- Preço de assinatura NUNCA vem do chamador (achado de segurança desta ordem: um checkout que
-- aceitasse amount_cents direto do cliente para purpose='subscription' permitiria comprar
-- qualquer tier por qualquer valor digitado) — é sempre lido de sc_pricing_config (Ordem 14),
-- fail-closed se tier/período não tiver preço configurado e ativo. Para wallet_topup, o valor
-- continua sendo escolha do próprio usuário (ele está recarregando a própria carteira com o
-- próprio dinheiro simulado), igual ao recarregamento real de qualquer carteira.
create or replace function public.sc_my_checkout_simulate(
  p_purpose text, p_idempotency_key text, p_amount_cents int default null,
  p_tier text default null, p_period_days int default null
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_amount int;
  v_meta jsonb;
  v_ref text;
  v_id uuid;
  v_charge_enabled boolean;
begin
  if v_user is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_idempotency_key is null or length(trim(p_idempotency_key)) = 0 then
    raise exception 'idempotency key required' using errcode = '22023';
  end if;
  select enabled into v_charge_enabled from public.sc_payment_provider_features
    where provider_id = 'simulator' and feature = 'charge';
  if coalesce(v_charge_enabled, false) is not true then
    raise exception 'simulated checkout is disabled' using errcode = '55000';
  end if;

  if p_purpose = 'wallet_topup' then
    if p_amount_cents is null or p_amount_cents <= 0 then
      raise exception 'invalid amount' using errcode = '22023';
    end if;
    v_amount := p_amount_cents;
    v_meta := '{}'::jsonb;
  elsif p_purpose = 'subscription' then
    if p_tier is null or p_period_days is null then
      raise exception 'tier and period are required for a subscription checkout' using errcode = '22023';
    end if;
    select price_cents into v_amount from public.sc_pricing_config
      where tier = p_tier and period_days = p_period_days and active;
    if v_amount is null then
      raise exception 'pricing not configured for this tier/period' using errcode = '55000';
    end if;
    v_meta := jsonb_build_object('tier', p_tier, 'period_days', p_period_days);
  else
    raise exception 'invalid purpose' using errcode = '22023';
  end if;

  select id into v_id from public.sc_payment_intents
    where user_id = v_user and purpose = p_purpose and idempotency_key = p_idempotency_key;
  if v_id is not null then
    return v_id; -- mesma chave já usada (retry do cliente): devolve a intenção existente.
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
revoke all on function public.sc_my_checkout_simulate(text,text,int,text,int) from public, anon;
grant execute on function public.sc_my_checkout_simulate(text,text,int,text,int) to authenticated;

-- 5) Métodos de pagamento (item 5) ------------------------------------------------------------
-- Tarifa/vigência de assinatura já eram configuráveis desde a Ordem 14 (sc_pricing_config/
-- sc_admin_set_pricing/sc_public_pricing) — a lacuna real era só "métodos de pagamento", que não
-- existia. Estrutura por provedor, igual ao padrão já usado para features/capabilities: staff
-- habilita, nenhum valor comercial é definido, nenhum método real é oferecido além do simulado
-- enquanto nenhum adaptador tiver 'charge' habilitado.
create table if not exists public.sc_payment_provider_methods (
  provider_id text not null references public.sc_payment_providers(id) on delete cascade,
  method text not null check (method in ('pix','boleto','card','sandbox')),
  enabled boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id),
  primary key (provider_id, method)
);
alter table public.sc_payment_provider_methods enable row level security;
revoke all on public.sc_payment_provider_methods from anon, authenticated;

create or replace function public.sc_admin_set_payment_provider_method(p_provider_id text, p_method text, p_enabled boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare v_before jsonb;
begin
  perform sc_private.sc_require_financial_staff();
  if not exists (select 1 from public.sc_payment_providers where id = p_provider_id) then
    raise exception 'unknown provider' using errcode = '22023';
  end if;
  select to_jsonb(m.*) into v_before from public.sc_payment_provider_methods m
    where provider_id = p_provider_id and method = p_method;
  insert into public.sc_payment_provider_methods (provider_id, method, enabled, updated_by)
  values (p_provider_id, p_method, p_enabled, auth.uid())
  on conflict (provider_id, method) do update set enabled = excluded.enabled, updated_at = now(), updated_by = auth.uid();
  perform sc_private.sc_payment_provider_log(p_provider_id, 'set_method:' || p_method, v_before,
    (select to_jsonb(m.*) from public.sc_payment_provider_methods m where provider_id = p_provider_id and method = p_method));
end;
$$;
revoke all on function public.sc_admin_set_payment_provider_method(text,text,boolean) from public, anon;
grant execute on function public.sc_admin_set_payment_provider_method(text,text,boolean) to authenticated;

-- Leitura pública: só os métodos habilitados do provedor padrão atual (o que o checkout realmente
-- usa) — nunca expõe provedores suspensos/planejados nem referência de credencial.
create or replace function public.sc_public_payment_methods()
returns table(provider_id text, method text)
language sql stable security definer set search_path = '' as $$
  select m.provider_id, m.method
  from public.sc_payment_provider_methods m
  join public.sc_payment_providers p on p.id = m.provider_id
  where m.enabled and p.is_default and p.active;
$$;
revoke all on function public.sc_public_payment_methods() from public;
grant execute on function public.sc_public_payment_methods() to anon, authenticated;

insert into public.sc_payment_provider_methods (provider_id, method, enabled)
values ('simulator', 'sandbox', true)
on conflict (provider_id, method) do update set enabled = true;

-- 6) Solicitação de repasse pelo acompanhante (item 6) -------------------------------------------
-- sc_admin_create_payout (Ordens 11-15) continua sendo a criação administrativa, com gross/
-- commission arbitrados por staff. O que faltava: o PRÓPRIO anunciante pedir o repasse do que já
-- é dele, sabendo quanto tem disponível/pendente/elegível. "Elegível" é calculado só a partir do
-- que o anunciante de fato GANHOU na plataforma (gift_received + private_call_payout, Ordens
-- 11-13) menos o que já foi debitado em repasses (kind='payout') — nunca do saldo bruto da
-- carteira. Isso é também a garantia de isolamento do item 9: uma recarga (topup, real OU
-- simulada) nunca entra nessa conta, então dinheiro simulado de uma recarga de homologação jamais
-- vira repasse elegível — só ganhos de presente/minuto, que não têm vínculo com nenhum provedor.
create or replace function sc_private.sc_payout_eligible_cents(p_user_id uuid)
returns bigint language sql stable security definer set search_path = '' as $$
  select greatest(coalesce(sum(l.amount_cents), 0), 0)
  from public.sc_wallet_ledger l
  where l.user_id = p_user_id and l.kind in ('gift_received', 'private_call_payout', 'payout');
$$;
revoke all on function sc_private.sc_payout_eligible_cents(uuid) from public, anon, authenticated;

create or replace function public.sc_my_payout_overview()
returns table(available_cents bigint, pending_cents bigint, eligible_cents bigint, has_pending_request boolean)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_available bigint;
  v_pending bigint;
  v_eligible bigint;
  v_has_pending boolean;
begin
  if v_user is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  select coalesce(w.balance_cents, 0) into v_available from public.sc_wallet w where w.user_id = v_user;
  select coalesce(sum(po.net_cents), 0) into v_pending from public.sc_payouts po
    where po.advertiser_id = v_user and po.status = 'pending';
  v_eligible := sc_private.sc_payout_eligible_cents(v_user);
  v_has_pending := exists(select 1 from public.sc_payouts po where po.advertiser_id = v_user and po.status = 'pending');
  return query select coalesce(v_available, 0), coalesce(v_pending, 0), v_eligible, v_has_pending;
end;
$$;
revoke all on function public.sc_my_payout_overview() from public, anon;
grant execute on function public.sc_my_payout_overview() to authenticated;

-- Proteção contra duplicidade: dupla barreira — (a) checagem explícita de pedido pendente, com
-- mensagem clara; (b) mesmo assim, o índice único (advertiser_id, period_start, period_end) já
-- existente (Ordem 12) continua como última linha de defesa se dois pedidos colidirem no mesmo
-- dia por concorrência, devolvendo o repasse já existente em vez de duplicar o débito — mesmo
-- princípio de idempotência já usado em sc_admin_create_payout.
create or replace function public.sc_my_request_payout(p_amount_cents bigint default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_eligible bigint;
  v_amount bigint;
  v_id uuid;
  v_today date := current_date;
begin
  if v_user is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if exists (select 1 from public.sc_payouts where advertiser_id = v_user and status = 'pending') then
    raise exception 'a payout request is already pending' using errcode = '55000';
  end if;
  v_eligible := sc_private.sc_payout_eligible_cents(v_user);
  v_amount := coalesce(p_amount_cents, v_eligible);
  if v_amount is null or v_amount <= 0 then
    raise exception 'nothing eligible to withdraw' using errcode = '22023';
  end if;
  if v_amount > v_eligible then
    raise exception 'requested amount exceeds eligible balance' using errcode = '23514';
  end if;

  insert into public.sc_payouts (advertiser_id, period_start, period_end, gross_cents, commission_cents, net_cents, created_by)
  values (v_user, v_today, v_today, v_amount, 0, v_amount, v_user)
  on conflict (advertiser_id, period_start, period_end) do nothing
  returning id into v_id;

  if v_id is null then
    select id into v_id from public.sc_payouts
      where advertiser_id = v_user and period_start = v_today and period_end = v_today;
    return v_id;
  end if;

  perform sc_private.sc_wallet_apply_entry(v_user, -v_amount, 'payout', 'payout', v_id::text);
  return v_id;
end;
$$;
revoke all on function public.sc_my_request_payout(bigint) from public, anon;
grant execute on function public.sc_my_request_payout(bigint) to authenticated;

-- 7) Tarifa por minuto e comissão das transmissões privadas (item 7) ------------------------------
-- Hoje só staff conseguia ler sc_live_billing_config/sc_commission_rules (ambas revoke all from
-- anon,authenticated). Nem o pagador (sabendo quanto vai custar) nem o anfitrião (sabendo quanto
-- vai receber líquido) tinham como consultar. Mesma configuração global de hoje — nenhuma
-- diferenciação por anunciante é inventada aqui (seria uma decisão comercial nova, fora do escopo
-- desta ordem); "individual" é a transmissão de CADA anunciante consultando o próprio corte, não
-- uma tarifa diferente por pessoa.
create or replace function public.sc_my_live_minute_rate()
returns table(rate_cents_per_minute int, active boolean, commission_bps int)
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  return query
  select b.rate_cents_per_minute, b.active,
    (select coalesce(r.commission_bps, 0) from public.sc_commission_rules r
      where r.scope = 'live_minute' and r.active order by r.created_at desc limit 1)
  from public.sc_live_billing_config b where b.id;
end;
$$;
revoke all on function public.sc_my_live_minute_rate() from public, anon;
grant execute on function public.sc_my_live_minute_rate() to authenticated;

-- 8) clawed_back_cents nos relatórios de estornos/chargebacks (item 8) ---------------------------
-- A coluna já existe em sc_refunds/sc_chargebacks desde a Ordem 12 e já era usada por
-- sc_admin_financial_reconciliation, mas sc_admin_refunds_and_chargebacks (Ordem 13) não a
-- expunha — quem olhasse só essa lista via painel não enxergava quanto de cada estorno/chargeback
-- foi de fato recuperado da carteira do usuário. Muda o conjunto de colunas de retorno: DROP
-- explícito antes do CREATE OR REPLACE.
drop function if exists public.sc_admin_refunds_and_chargebacks(timestamptz);
create or replace function public.sc_admin_refunds_and_chargebacks(p_since timestamptz default now() - interval '90 days')
returns table(
  kind text, id uuid, payment_intent_id uuid, user_id uuid, amount_cents int, status text,
  occurred_at timestamptz, clawed_back_cents int
)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform sc_private.sc_require_financial_staff();
  return query
  select 'refund'::text as kind, r.id, r.payment_intent_id, i.user_id, r.amount_cents, r.status, r.created_at as occurred_at, r.clawed_back_cents
  from public.sc_refunds r join public.sc_payment_intents i on i.id = r.payment_intent_id
  where r.created_at >= p_since
  union all
  select 'chargeback'::text, c.id, c.payment_intent_id, i.user_id, c.amount_cents, c.status, c.opened_at, c.clawed_back_cents
  from public.sc_chargebacks c join public.sc_payment_intents i on i.id = c.payment_intent_id
  where c.opened_at >= p_since
  order by occurred_at desc;
end;
$$;
revoke all on function public.sc_admin_refunds_and_chargebacks(timestamptz) from public, anon;
grant execute on function public.sc_admin_refunds_and_chargebacks(timestamptz) to authenticated;

-- 9) Capacidade de transferência do simulador (item 9) --------------------------------------------
-- Achado do Codex: capabilities.transfer do simulador ficou 'false' e a feature 'transfer' nunca
-- foi habilitada (Ordem 15 só habilitou charge/query/webhook/refund) — sc_admin_create_payout(...,
-- p_provider:='simulator') sempre recusava com 55000, então a homologação de repasse "de ponta a
-- ponta" via provedor nunca pôde ser exercitada, só testada com fixture direta no banco (sem
-- passar pela checagem real de disponibilidade). Corrigido habilitando a funcionalidade e
-- declarando a capacidade; sc_admin_simulate_transfer dá o mesmo atalho de um passo só que já
-- existe para pagamento (sc_admin_simulate_payment) e repasse.
--
-- Isolamento simulado×real (item 9, continuação): a garantia central já é estrutural, não
-- documental — (a) sc_admin_financial_overview/sc_admin_commission_summary excluem provider=
-- 'simulator' por padrão (Ordem 15); (b) nenhum adaptador real aceita chamada de rede, sempre
-- bloqueado (Ordem 15); (c) a partir desta ordem, o saldo ELEGÍVEL para repasse (item 6, acima) é
-- calculado só a partir de ganhos de presente/minuto — nunca de recarga (real ou simulada) — então
-- dinheiro injetado via simulador não pode virar repasse disfarçado de ganho real. Limitação
-- residual, documentada e não escondida: o saldo bruto da carteira (sc_wallet.balance_cents,
-- "disponível" em sc_my_payout_overview) continua sendo um único número fungível por usuário — não
-- rastreia a origem de cada centavo — então uma recarga simulada ainda pode ser GASTA em
-- presente/minuto, e o destinatário então recebe um ganho "real" aos olhos do sistema. Mitigação
-- operacional (sem mudança de schema adicional, dentro do escopo desta ordem): staff deve manter
-- sc_payment_provider_features.simulator.charge habilitada só durante homologação controlada e
-- desligá-la (sc_admin_set_payment_provider_feature('simulator','charge',false)) antes de liberar
-- qualquer cobrança comercial real — o mesmo interruptor fail-closed já usado em todo o resto do
-- sistema, documentado em detalhe no contrato atualizado para o Codex.
update public.sc_payment_providers set capabilities = capabilities || jsonb_build_object('transfer', true)
where id = 'simulator';
insert into public.sc_payment_provider_features (provider_id, feature, enabled)
values ('simulator', 'transfer', true)
on conflict (provider_id, feature) do update set enabled = true;

create or replace function public.sc_admin_simulate_transfer(
  p_advertiser_id uuid, p_amount_cents bigint, p_mark_paid boolean default true
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_provider text;
begin
  perform sc_private.sc_require_financial_staff();
  if p_amount_cents is null or p_amount_cents <= 0 then
    raise exception 'invalid simulated transfer amount' using errcode = '22023';
  end if;
  v_id := public.sc_admin_create_payout(p_advertiser_id, current_date, current_date, p_amount_cents, 0, 'simulator');
  -- Isolamento (item 9): sc_admin_create_payout devolve um repasse já existente para o mesmo
  -- anunciante+dia em vez de criar um segundo (Ordem 12). Se esse repasse já existente não for do
  -- simulador, nunca o marca como pago por aqui — senão uma chamada de SIMULAÇÃO poderia confirmar
  -- o pagamento de um repasse REAL criado por outro caminho administrativo no mesmo dia.
  select provider into v_provider from public.sc_payouts where id = v_id;
  if v_provider is distinct from 'simulator' then
    raise exception 'an existing non-simulated payout already covers this advertiser/day' using errcode = '22023';
  end if;
  if p_mark_paid then
    perform public.sc_admin_mark_payout_paid(v_id);
  end if;
  return v_id;
end;
$$;
revoke all on function public.sc_admin_simulate_transfer(uuid,bigint,boolean) from public, anon;
grant execute on function public.sc_admin_simulate_transfer(uuid,bigint,boolean) to authenticated;
