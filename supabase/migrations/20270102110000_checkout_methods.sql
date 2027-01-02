-- Meios de pagamento (#66): Pix, boleto e cartão, cada um com a própria chave no painel.
-- Cartão usa a página hospedada da Revant Pay: número, CVV, parcelas, 3DS e antifraude nunca passam por aqui.
-- Não liga meio nenhum.

-- 1) Escolha do meio, decidida no banco. O meio fica travado na intenção: a mesma chave de repetição nunca
--    gera um Pix e um boleto para a mesma compra.
create or replace function public.sc_claim_checkout_method(p_intent_id uuid, p_method text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_intent public.sc_payment_intents%rowtype;
  v_current text;
begin
  select * into v_intent from public.sc_payment_intents i where i.id = p_intent_id and i.provider = 'revant_pay' for update;
  if v_intent.id is null or p_method is null or p_method not in ('pix','boleto','card') then
    raise exception 'invalid payment method' using errcode = '22023';
  end if;
  v_current := coalesce(v_intent.metadata->>'method', case when v_intent.provider_reference is not null then 'pix' end);
  if v_current <> p_method then
    raise exception 'this purchase already uses another payment method' using errcode = '22023';
  end if;
  -- Cobrança já emitida: só devolve o que existe, mesmo que o meio tenha sido desligado depois.
  if v_intent.status <> 'pending' or v_intent.provider_reference is not null or v_intent.metadata ? 'checkout_session_id' then return; end if;
  if not exists (select 1 from public.sc_public_payment_methods() m where m.provider_id = 'revant_pay' and m.method = p_method) then
    raise exception 'payment method not enabled' using errcode = '55000';
  end if;
  if v_intent.amount_cents < (case when p_method = 'pix' then 300 else 500 end) then
    raise exception 'amount below the minimum for this payment method' using errcode = '22023';
  end if;
  update public.sc_payment_intents set metadata = metadata || jsonb_build_object('method', p_method) where id = v_intent.id;
end;
$$;
revoke all on function public.sc_claim_checkout_method(uuid,text) from public, anon, authenticated;
grant execute on function public.sc_claim_checkout_method(uuid,text) to service_role;

-- O cartão depende da consulta: é ela que liga a cobrança criada na página da Revant Pay à nossa intenção.
create or replace function public.sc_public_payment_methods()
returns table(provider_id text, method text)
language sql stable security definer set search_path = '' as $$
  select m.provider_id, m.method
  from public.sc_payment_provider_methods m
  join public.sc_payment_providers p on p.id = m.provider_id
  where m.enabled and p.is_default and p.active
    and (m.method <> 'card' or exists (select 1 from public.sc_payment_provider_features f
      where f.provider_id = m.provider_id and f.feature = 'query' and f.enabled));
$$;

create or replace function public.sc_attach_checkout_session(p_intent_id uuid, p_session_id text, p_url text, p_expires_at timestamptz)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if length(coalesce(p_session_id, '')) not between 1 and 200 or p_url is null or p_expires_at is null then
    raise exception 'invalid checkout session' using errcode = '22023';
  end if;
  update public.sc_payment_intents i set updated_at = now(), metadata = i.metadata || jsonb_build_object(
      'checkout_session_id', p_session_id, 'checkout_expires_at', p_expires_at,
      'provider_charge', jsonb_build_object('checkoutUrl', p_url, 'expiresAt', p_expires_at))
    where i.id = p_intent_id and i.provider = 'revant_pay' and i.metadata->>'method' = 'card'
      and coalesce(i.metadata->>'checkout_session_id', p_session_id) = p_session_id;
  if not found then
    raise exception 'checkout session cannot be attached' using errcode = '55000';
  end if;
end;
$$;
revoke all on function public.sc_attach_checkout_session(uuid,text,text,timestamptz) from public, anon, authenticated;
grant execute on function public.sc_attach_checkout_session(uuid,text,text,timestamptz) to service_role;

-- 2) O que há para consultar: cobranças pendentes, sessões de cartão ainda sem cobrança e estornos em andamento.
create or replace function sc_private.sc_reconciliation_candidates()
returns table(intent_id uuid, provider_reference text, session_id text, refunding boolean, next_at timestamptz, created_at timestamptz, in_window boolean)
language sql stable security definer set search_path = '' as $$
  select i.id, i.provider_reference, case when i.provider_reference is null then i.metadata->>'checkout_session_id' end,
         false, r.next_attempt_at, i.created_at,
         i.created_at between now() - case when i.metadata->>'method' = 'boleto' then interval '12 days' else interval '7 days' end and now() - interval '1 minute'
  from public.sc_payment_intents i left join sc_private.sc_payment_reconciliation r on r.intent_id = i.id
  where i.provider = 'revant_pay' and i.status = 'pending' and (i.provider_reference is not null or i.metadata ? 'checkout_session_id')
  union all
  select i.id, i.provider_reference, null, true, r.next_attempt_at, i.created_at,
         q.requested_at between now() - interval '30 days' and now() - interval '30 seconds'
  from sc_private.sc_refund_requests q join public.sc_payment_intents i on i.id = q.intent_id
  left join sc_private.sc_payment_reconciliation r on r.intent_id = i.id
  where q.status <> 'rejected' and i.status = 'succeeded' and i.provider_reference is not null;
$$;
revoke all on function sc_private.sc_reconciliation_candidates() from public, anon, authenticated;

drop function if exists public.sc_claim_payment_reconciliation(uuid,int);
create function public.sc_claim_payment_reconciliation(p_intent_id uuid default null, p_limit int default 1)
returns table(intent_id uuid, provider_reference text, session_id text, refunding boolean)
language plpgsql security definer set search_path = '' as $$
declare
  v_budget int;
begin
  if not exists (select 1 from public.sc_financial_system_config c where c.id and not c.suspended and c.operating_mode = 'production')
     or not exists (select 1 from public.sc_payment_provider_features f
                    where f.provider_id = 'revant_pay' and f.feature = 'query' and f.enabled) then
    return;
  end if;
  perform pg_advisory_xact_lock(hashtext('sc_payment_reconciliation'));
  select 40 - count(*) into v_budget from sc_private.sc_payment_reconciliation r
    where r.last_attempt_at > clock_timestamp() - interval '1 minute';
  return query
  with due as (
    select c.intent_id as id, c.provider_reference as ref, c.session_id as sid, c.refunding as refund,
           (select i.metadata->>'method' = 'boleto' from public.sc_payment_intents i where i.id = c.intent_id) as slow
    from sc_private.sc_reconciliation_candidates() c
    where (c.next_at is null or c.next_at <= clock_timestamp())
      and case when p_intent_id is not null then c.intent_id = p_intent_id else c.in_window end
    order by c.next_at nulls first, c.created_at
    limit greatest(least(coalesce(p_limit, 1), 5, v_budget), 0)
  ), claimed as (
    insert into sc_private.sc_payment_reconciliation as t (intent_id, attempts, last_attempt_at, next_attempt_at)
    select d.id, 1, clock_timestamp(), clock_timestamp() + interval '20 seconds' from due d
    on conflict on constraint sc_payment_reconciliation_pkey do update set
      attempts = t.attempts + 1, last_attempt_at = clock_timestamp(),
      -- boleto compensa em dias: depois de 5 consultas, uma por hora basta
      next_attempt_at = clock_timestamp() + case
        when t.attempts >= 5 and (select d.slow and not d.refund from due d where d.id = t.intent_id) then interval '1 hour'
        when t.attempts < 30 then interval '20 seconds' when t.attempts < 60 then interval '5 minutes' else interval '1 hour' end
    returning t.intent_id as id
  )
  select d.id, d.ref, d.sid, d.refund from due d join claimed c on c.id = d.id;
end;
$$;
revoke all on function public.sc_claim_payment_reconciliation(uuid,int) from public, anon, authenticated;
grant execute on function public.sc_claim_payment_reconciliation(uuid,int) to service_role;

create or replace function sc_private.sc_payment_reconciliation_due() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.sc_financial_system_config c where c.id and not c.suspended and c.operating_mode = 'production')
    and (exists (select 1 from sc_private.sc_payout_transfers t where t.status in ('sending','submitted','uncertain') and t.next_check_at <= now())
      or (exists (select 1 from public.sc_payment_provider_features f where f.provider_id = 'revant_pay' and f.feature = 'query' and f.enabled)
        and exists (select 1 from sc_private.sc_reconciliation_candidates() c where c.in_window and (c.next_at is null or c.next_at <= now()))));
$$;
revoke all on function sc_private.sc_payment_reconciliation_due() from public, anon, authenticated;

-- 3) Taxa e líquido informados pelo provedor, para o relatório contábil.
create table if not exists sc_private.sc_payment_fees (
  intent_id uuid primary key references public.sc_payment_intents(id) on delete cascade,
  fee_cents int not null check (fee_cents >= 0),
  net_cents int not null,
  recorded_at timestamptz not null default now()
);
alter table sc_private.sc_payment_fees enable row level security;
revoke all on sc_private.sc_payment_fees from public, anon, authenticated;
create or replace function public.sc_record_payment_fee(p_provider_reference text, p_fee_cents int, p_net_cents int, p_method text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_intent public.sc_payment_intents%rowtype;
begin
  select * into v_intent from public.sc_payment_intents i where i.provider = 'revant_pay' and i.provider_reference = p_provider_reference;
  if v_intent.id is null or p_fee_cents is null or p_fee_cents < 0 or p_fee_cents > v_intent.amount_cents then return; end if;
  insert into sc_private.sc_payment_fees as t (intent_id, fee_cents, net_cents)
  values (v_intent.id, p_fee_cents, coalesce(p_net_cents, v_intent.amount_cents - p_fee_cents))
  on conflict (intent_id) do update set fee_cents = excluded.fee_cents, net_cents = excluded.net_cents, recorded_at = now()
    where (t.fee_cents, t.net_cents) is distinct from (excluded.fee_cents, excluded.net_cents);
  if p_method in ('pix','boleto','card') and not v_intent.metadata ? 'method' then
    update public.sc_payment_intents set metadata = metadata || jsonb_build_object('method', p_method) where id = v_intent.id;
  end if;
end;
$$;
revoke all on function public.sc_record_payment_fee(text,int,int,text) from public, anon, authenticated;
grant execute on function public.sc_record_payment_fee(text,int,int,text) to service_role;

-- 4) Processador: mesmas validações. Novidades: tentativa recusada na página do cartão não encerra a compra,
--    data de liquidação e marca de estorno anterior ao pagamento.
create or replace function public.sc_process_payment_webhook_event(
  p_provider text, p_provider_event_id text, p_provider_reference text, p_new_status text,
  p_payload jsonb default '{}'::jsonb, p_amount_cents int default null, p_external_id text default null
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
  v_review text;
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

  -- "for update" trava a linha da intenção: uma consulta/reconciliação concorrente com o webhook
  -- (ou duas reconciliações concorrentes) para a MESMA intenção espera aqui até a primeira
  -- terminar, e só então lê o estado já atualizado — nunca aplica o mesmo efeito duas vezes nem
  -- decide com base num estado desatualizado (item 4: "concorrência entre webhook e consulta").
  select * into v_intent from public.sc_payment_intents
    where provider = p_provider and provider_reference = p_provider_reference
    for update;
  if not found and p_provider <> 'simulator' and p_external_id ~ '^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$' then
    -- A cobrança foi criada no provedor, mas a API caiu antes de gravar a referência. O external_id
    -- é o id da nossa intenção: grava a referência que faltou, só se ela ainda estiver vazia.
    if p_new_status = 'failed' and exists (select 1 from public.sc_payment_intents s where s.id = p_external_id::uuid
        and s.provider = p_provider and s.provider_reference is null and s.metadata ? 'checkout_session_id') then
      -- Cartão recusado ou vencido na página hospedada: o cliente ainda pode tentar outro cartão na mesma sessão.
      update public.sc_webhook_events set processed_at = now() where id = v_event_id;
      return;
    end if;
    update public.sc_payment_intents set provider_reference = p_provider_reference, updated_at = now()
      where id = p_external_id::uuid and provider = p_provider and provider_reference is null and status in ('pending','failed')
      returning * into v_intent;
  end if;
  if v_intent.id is null then
    update public.sc_webhook_events set processed_at = now() where id = v_event_id;
    raise exception 'unknown payment intent for webhook reference' using errcode = '22023';
  end if;

  if p_new_status = 'succeeded' then
    -- 'failed' também liquida, só para provedor real: expiração e cancelamento podem chegar antes de
    -- um Pix pago no limite do prazo. A transição para 'succeeded' continua acontecendo uma única vez.
    if v_intent.status = 'pending' or (v_intent.status = 'failed' and p_provider <> 'simulator') then
      -- Validação de moeda, valor e identificador externo ANTES de liberar qualquer benefício
      -- (itens 1/2). Nunca aplica crédito de carteira, assinatura ou Destaque se o que o provedor
      -- confirmou não bate com o que foi travado pelo backend no momento da criação da cobrança.
      if v_intent.currency <> 'BRL' then
        update public.sc_webhook_events set processed_at = now() where id = v_event_id;
        raise exception 'unsupported intent currency' using errcode = '22023';
      end if;
      if p_provider <> 'simulator' and p_amount_cents is null then
        update public.sc_webhook_events set processed_at = now() where id = v_event_id;
        raise exception 'a confirmed amount is required to settle a real payment' using errcode = '22023';
      end if;
      if p_amount_cents is not null and p_amount_cents <> v_intent.amount_cents then
        update public.sc_webhook_events set processed_at = now() where id = v_event_id;
        raise exception 'webhook amount does not match intent amount' using errcode = '22023';
      end if;
      if p_provider <> 'simulator' and p_external_id is not null and p_external_id <> v_intent.id::text then
        update public.sc_webhook_events set processed_at = now() where id = v_event_id;
        raise exception 'external_id reported by provider does not match this payment intent' using errcode = '22023';
      end if;

      update public.sc_payment_intents set status = p_new_status, updated_at = now(),
        metadata = metadata || jsonb_build_object('settled_at', now()) || case when v_intent.status = 'failed' then '{"late_settlement":true}'::jsonb else '{}'::jsonb end
        where id = v_intent.id;
      if v_intent.purpose = 'wallet_topup' then
        -- Ordem 22: pacote de créditos pode creditar mais (ou menos) que o valor pago; o crédito fica
        -- congelado na intenção (metadata.credit_cents) no momento da compra.
        v_credit_cents := coalesce((v_intent.metadata->>'credit_cents')::int, v_intent.amount_cents);
        perform sc_private.sc_wallet_apply_entry(v_intent.user_id, v_credit_cents, 'topup', 'payment_intent', v_intent.id::text);
      elsif v_intent.purpose = 'subscription' then
        perform sc_private.sc_fulfill_subscription_intent(
          v_intent.user_id, v_intent.metadata->>'tier', (v_intent.metadata->>'period_days')::int
        );
      elsif v_intent.purpose = 'featured' then
        -- Ordem 35: cria (se ainda não existir) e tenta posicionar o contrato de Destaque. Nunca
        -- desfaz a confirmação do pagamento por causa de uma vitrine cheia — ver comentário dentro
        -- da função.
        perform sc_private.sc_fulfill_featured_intent(v_intent);
        -- Pago, mas sem contrato ou sem vaga na vitrine: fica marcado para a equipe resolver.
        select case when count(*) = 0 then 'no_contract' when bool_and(placed_position is null) then 'not_placed' end
          into v_review from public.sc_featured_contracts where intent_id = v_intent.id;
        if v_review is not null then
          update public.sc_payment_intents set metadata = metadata || jsonb_build_object('fulfillment_review', v_review)
            where id = v_intent.id;
        end if;
      end if;
    end if; -- senão: evento "succeeded" atrasado/duplicado para uma intenção já resolvida — ignorado.

  elsif p_new_status = 'failed' then
    if v_intent.status = 'pending' then
      update public.sc_payment_intents set status = p_new_status, updated_at = now() where id = v_intent.id;
    end if; -- senão: "failed" atrasado chegando depois de um sucesso/estorno já aplicado — nunca reverte.

  elsif p_new_status in ('refunded','chargeback') and p_provider <> 'simulator' and v_intent.status in ('pending','failed') then
    -- O estorno chegou antes do aviso de pagamento. Nada foi liberado, então não há o que recuperar;
    -- o estado final impede que um 'charge.paid' atrasado libere um benefício já devolvido.
    if coalesce(p_amount_cents, v_intent.amount_cents) <> v_intent.amount_cents then
      raise exception 'partial reversal reported before settlement' using errcode = '22023';
    end if;
    update public.sc_payment_intents set status = p_new_status, updated_at = now(),
      metadata = metadata || '{"reversed_before_settlement":true}'::jsonb where id = v_intent.id;
    if p_new_status = 'refunded' then
      insert into public.sc_refunds (payment_intent_id, amount_cents, clawed_back_cents, status)
      values (v_intent.id, v_intent.amount_cents, 0, 'succeeded');
    else
      insert into public.sc_chargebacks (payment_intent_id, amount_cents, clawed_back_cents, status)
      values (v_intent.id, v_intent.amount_cents, 0, 'open');
    end if;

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
      -- purpose='featured': sc_featured_refund_hook (trigger já existente, Ordem 27) cuida do
      -- cancelamento/revisão do contrato automaticamente a partir deste insert — nada a fazer aqui.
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
      -- purpose='featured': mesmo trigger sc_featured_refund_hook cuida daqui também.
    end if; -- senão: chargeback não se aplica fora de succeeded/partially_refunded — ignorado.
  end if;

  update public.sc_webhook_events set processed_at = now() where id = v_event_id;
end;
$$;
revoke all on function public.sc_process_payment_webhook_event(text,text,text,text,jsonb,int,text) from public, anon, authenticated;
grant execute on function public.sc_process_payment_webhook_event(text,text,text,text,jsonb,int,text) to service_role;

-- 5) Manutenção: igual, mais o encerramento da página de cartão vencida (30 min de folga). Se o pagamento
--    aparecer depois, o processador ainda o recupera.
create or replace function sc_private.sc_payment_housekeeping() returns void
language plpgsql security definer set search_path = '' as $$
declare
  i public.sc_payment_intents%rowtype;
  v_contract uuid;
begin
  if not pg_try_advisory_xact_lock(hashtext('sc_payment_housekeeping')) then return; end if;
  if exists (select 1 from public.sc_financial_system_config c where c.id and c.suspended) then return; end if;

  -- Checkout interrompido antes de existir cobrança. Se um Pix dessa intenção aparecer depois, o
  -- processador ainda a recupera pelo external_id.
  update public.sc_payment_intents set status = 'failed', updated_at = now(), metadata = metadata || '{"abandoned":true}'::jsonb
    where provider = 'revant_pay' and status = 'pending' and provider_reference is null
      and (created_at < now() - interval '24 hours' or (metadata->>'checkout_expires_at')::timestamptz < now() - interval '30 minutes');

  for i in
    select p.* from public.sc_payment_intents p
    where p.provider = 'revant_pay' and p.purpose = 'featured' and p.status = 'succeeded' and p.metadata ? 'fulfillment_review'
      -- sem perfil publicado não há o que tentar: fica só no alerta e não ocupa a fila dos demais
      and exists (select 1 from public.sc_public_listings l where l.advertiser_id = p.user_id and l.published)
    order by p.created_at limit 200 for update skip locked
  loop
    begin
      perform sc_private.sc_fulfill_featured_intent(i); -- não faz nada se o contrato já existe
      select k.id into v_contract from public.sc_featured_contracts k
        join public.sc_public_listings l on l.id = k.listing_id
        where k.intent_id = i.id and k.placed_position is null and k.valid_until > now()
          and (l.home_featured_position is null or l.home_featured_until <= now());
      if v_contract is not null then
        perform sc_private.sc_place_contract(v_contract, null);
      end if;
    exception when others then null; -- sem vaga ou perfil ainda: o alerta continua aberto
    end;
    if exists (select 1 from public.sc_featured_contracts k where k.intent_id = i.id
               and (k.placed_position is not null or k.valid_until <= now())) then
      update public.sc_payment_intents set metadata = metadata - 'fulfillment_review', updated_at = now() where id = i.id;
    elsif exists (select 1 from public.sc_featured_contracts k where k.intent_id = i.id) then
      update public.sc_payment_intents set metadata = jsonb_set(metadata, '{fulfillment_review}', '"not_placed"') where id = i.id;
    end if;
  end loop;
end;
$$;
revoke all on function sc_private.sc_payment_housekeeping() from public, anon, authenticated;
