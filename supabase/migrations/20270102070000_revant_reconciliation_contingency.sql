-- Conciliação Revant Pay (#66): consulta de contingência e recuperação de pagamentos.
-- Não liga nenhuma feature: enquanto sc_payment_provider_features.query estiver false, a reserva abaixo
-- não devolve nada e nenhuma consulta sai. Saque, transferência e estorno não são tocados.

-- 1) Controle por cobrança. Fica em sc_private: nem cliente nem PostgREST enxergam.
create table if not exists sc_private.sc_payment_reconciliation (
  intent_id uuid primary key references public.sc_payment_intents(id) on delete cascade,
  attempts int not null default 0,
  last_attempt_at timestamptz not null default now(),
  next_attempt_at timestamptz not null default now()
);
alter table sc_private.sc_payment_reconciliation enable row level security;
revoke all on sc_private.sc_payment_reconciliation from public, anon, authenticated;
create index if not exists sc_payment_intents_reconcile_idx on public.sc_payment_intents (created_at)
  where status = 'pending' and provider_reference is not null;

-- 2) Reserva atômica do direito de consultar. Quem recebe a linha pode fazer UMA chamada ao provedor.
--    - Por cobrança: 20 s entre consultas (maior que o timeout HTTP de 8 s da consulta, então duas consultas
--      da mesma cobrança nunca se sobrepõem); depois de 30 tentativas, 5 min; depois de 60, 1 h.
--    - No total: 40 por minuto, para preservar o limite de 100/min da chave para criar cobranças.
--    - p_intent_id nulo: varre pendências de 1 min a 7 dias, as mais atrasadas primeiro.
--    O bloqueio consultivo serializa só esta transação curta e vale para várias réplicas da API.
create or replace function public.sc_claim_payment_reconciliation(p_intent_id uuid default null, p_limit int default 1)
returns table(intent_id uuid, provider_reference text)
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
    select i.id, i.provider_reference as ref
    from public.sc_payment_intents i
    left join sc_private.sc_payment_reconciliation r on r.intent_id = i.id
    where i.provider = 'revant_pay' and i.status = 'pending' and i.provider_reference is not null
      and (r.intent_id is null or r.next_attempt_at <= clock_timestamp())
      and case when p_intent_id is not null then i.id = p_intent_id
               else i.created_at between now() - interval '7 days' and now() - interval '1 minute' end
    order by r.next_attempt_at nulls first, i.created_at
    limit greatest(least(coalesce(p_limit, 1), 5, v_budget), 0)
  ), claimed as (
    insert into sc_private.sc_payment_reconciliation as t (intent_id, attempts, last_attempt_at, next_attempt_at)
    select d.id, 1, clock_timestamp(), clock_timestamp() + interval '20 seconds' from due d
    on conflict on constraint sc_payment_reconciliation_pkey do update set
      attempts = t.attempts + 1, last_attempt_at = clock_timestamp(),
      next_attempt_at = clock_timestamp() + case when t.attempts < 30 then interval '20 seconds'
                                                 when t.attempts < 60 then interval '5 minutes' else interval '1 hour' end
    returning t.intent_id as id
  )
  select d.id, d.ref from due d join claimed c on c.id = d.id;
end;
$$;
revoke all on function public.sc_claim_payment_reconciliation(uuid,int) from public, anon, authenticated;
grant execute on function public.sc_claim_payment_reconciliation(uuid,int) to service_role;

-- 3) Gravar a mesma referência duas vezes deixa de ser erro: acontece quando dois pedidos iguais recebem
--    do provedor a mesma cobrança (Idempotency-Key) ou quando o webhook recuperou a referência antes.
--    Uma referência diferente continua recusada.
create or replace function public.sc_checkout_attach_provider_reference(
  p_intent_id uuid, p_provider text, p_provider_reference text, p_extra_metadata jsonb default '{}'::jsonb
) returns void language plpgsql security definer set search_path = '' as $$
declare
  v_intent public.sc_payment_intents%rowtype;
begin
  select * into v_intent from public.sc_payment_intents where id = p_intent_id for update;
  if not found then
    raise exception 'payment intent not found' using errcode = 'P0002';
  end if;
  if v_intent.provider is distinct from p_provider then
    raise exception 'provider mismatch for this intent' using errcode = '22023';
  end if;
  if p_provider_reference is null or length(trim(p_provider_reference)) = 0 then
    raise exception 'provider reference required' using errcode = '22023';
  end if;
  if v_intent.provider_reference = p_provider_reference then
    update public.sc_payment_intents set metadata = coalesce(p_extra_metadata, '{}'::jsonb) || metadata where id = p_intent_id;
    return;
  end if;
  if v_intent.status <> 'pending' then
    raise exception 'intent is no longer pending' using errcode = '55000';
  end if;
  if v_intent.provider_reference is not null then
    raise exception 'intent already has a provider reference' using errcode = '55000';
  end if;
  update public.sc_payment_intents
    set provider_reference = p_provider_reference, metadata = metadata || coalesce(p_extra_metadata, '{}'::jsonb), updated_at = now()
    where id = p_intent_id;
end;
$$;
revoke all on function public.sc_checkout_attach_provider_reference(uuid,text,text,jsonb) from public, anon, authenticated;
grant execute on function public.sc_checkout_attach_provider_reference(uuid,text,text,jsonb) to service_role;

-- 4) Processador: mesma assinatura e mesmas validações. Muda só o que está comentado dentro dele:
--    referência perdida, pagamento depois de 'failed', estorno antes do pagamento e Destaque sem vaga.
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
        metadata = metadata || case when v_intent.status = 'failed' then '{"late_settlement":true}'::jsonb else '{}'::jsonb end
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
    update public.sc_payment_intents set status = p_new_status, updated_at = now() where id = v_intent.id;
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
