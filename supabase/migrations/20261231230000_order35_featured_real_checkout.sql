-- Ordem 35 (#66) — conclusão do checkout de Destaques por UF para provedor real (Revant Pay).
-- Achado: sc_my_featured_checkout_simulate (Ordem 25) já cobre o autoatendimento de Destaque de
-- ponta a ponta, mas só para provider='simulator' (sucesso síncrono, no mesmo statement que cria a
-- intenção). Não existia nenhum caminho equivalente para provedor real: sc_checkout_price (Ordem
-- 24) recusa purpose='featured' de propósito, e sc_process_payment_webhook_event (a função que
-- todo provedor real usa para confirmar pagamento de forma assíncrona) nunca tinha um branch para
-- 'featured' — ou seja, mesmo que uma cobrança real fosse paga, nenhum sc_featured_contracts seria
-- criado e o Destaque nunca apareceria na vitrine. Esta migration fecha essa lacuna, reaproveitando
-- integralmente os mesmos três interruptores de segurança já usados para wallet_topup/subscription
-- na Ordem 34 (suspensão de emergência, operating_mode='production', sc_payment_provider_features)
-- — nenhum interruptor novo, nenhum enable por esta migration.

-- 1) sc_process_payment_webhook_event: validação de valor/moeda ANTES de liberar qualquer
--    benefício (item 2 da Ordem 35), e novo branch para purpose='featured' no sucesso. A
--    referência (provider+provider_reference) já era validada antes desta migration pelo próprio
--    "select ... where provider = p_provider and provider_reference = p_provider_reference" — não
--    há o que adicionar aí, só documentar que já é o mecanismo de correspondência. O achado real
--    aqui é que p_amount_cents chegava até a função (vindo do payload do webhook) mas nunca era
--    comparado a v_intent.amount_cents no caminho de sucesso — só era usado para o cálculo de
--    estorno parcial. Moeda: sc_payment_intents.currency é sempre 'BRL' por padrão de coluna (nunca
--    escolhida pelo cliente) e a Revant Pay só opera em BRL — o "if v_intent.currency <> 'BRL'"
--    abaixo é uma salvaguarda de defesa em profundidade, não uma lacuna viva hoje.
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
      -- Validação de valor e moeda ANTES de liberar qualquer benefício (Ordem 35, item 2). Nunca
      -- aplica crédito de carteira, assinatura ou Destaque se o que o provedor confirmou não bate
      -- com o que foi travado pelo backend no momento da criação da cobrança.
      if v_intent.currency <> 'BRL' then
        update public.sc_webhook_events set processed_at = now() where id = v_event_id;
        raise exception 'unsupported intent currency' using errcode = '22023';
      end if;
      if p_amount_cents is not null and p_amount_cents <> v_intent.amount_cents then
        update public.sc_webhook_events set processed_at = now() where id = v_event_id;
        raise exception 'webhook amount does not match intent amount' using errcode = '22023';
      end if;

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
      elsif v_intent.purpose = 'featured' then
        -- Ordem 35: cria (se ainda não existir) e tenta posicionar o contrato de Destaque. Nunca
        -- desfaz a confirmação do pagamento por causa de uma vitrine cheia — ver comentário dentro
        -- da função.
        perform sc_private.sc_fulfill_featured_intent(v_intent);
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

-- 2) Efeito de sucesso para purpose='featured': cria o sc_featured_contracts (o "recibo" do que
--    foi pago — sempre gravado) e tenta posicionar na vitrine. Extraído da segunda metade de
--    sc_my_featured_checkout_simulate (Ordem 25), agora reutilizável tanto pelo simulador quanto
--    por qualquer provedor real, chamado de dentro de sc_process_payment_webhook_event.
--    Idempotência (item 3 da Ordem 35: "idempotência entre webhook, consulta e reenvio de
--    cobrança"): além da guarda de transição de estado em sc_process_payment_webhook_event (só
--    entra aqui na transição pending->succeeded), esta função nunca cria um segundo contrato para a
--    mesma intenção mesmo se chamada de novo por engano.
--    Importante: cotação e confirmação de pagamento acontecem em momentos diferentes para provedor
--    real (ao contrário do simulador, que é síncrono) — uma vaga livre na hora da cotação pode não
--    estar mais livre quando o Pix é confirmado minutos depois. Dinheiro já recebido nunca é
--    desfeito por causa disso: o contrato é sempre gravado (prova da compra), e só a POSIÇÃO na
--    vitrine fica pendente para a staff resolver com o sc_admin_place_featured_contract já existente
--    (sem necessidade de nenhuma fila/tabela nova — basta consultar sc_featured_contracts onde
--    placed_position is null and valid_until > now()).
create or replace function sc_private.sc_fulfill_featured_intent(p_intent public.sc_payment_intents)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_listing uuid;
  v_slug text;
  v_cid uuid;
  v_level smallint;
  v_period int;
  v_state text;
  v_list_cents int;
  v_price_cents int;
  v_promo boolean;
begin
  if exists (select 1 from public.sc_featured_contracts where intent_id = p_intent.id) then
    return; -- idempotência defensiva: nunca duplica o contrato para a mesma intenção.
  end if;

  v_level := (p_intent.metadata->>'level')::smallint;
  v_period := (p_intent.metadata->>'period_days')::int;
  v_state := p_intent.metadata->>'state_code';
  v_list_cents := (p_intent.metadata->>'list_cents')::int;
  v_price_cents := coalesce((p_intent.metadata->>'price_cents')::int, p_intent.amount_cents);
  v_promo := coalesce((p_intent.metadata->>'promo')::boolean, false);

  select l.id into v_listing from public.sc_public_listings l where l.advertiser_id = p_intent.user_id;
  if v_listing is null then
    -- Corner case raríssimo: perfil despublicado/apagado entre a cobrança e a confirmação
    -- assíncrona do Pix. O pagamento em si já foi gravado como succeeded por quem chamou; sem
    -- perfil não há onde colocar o Destaque. Fica registrado em sc_webhook_events (auditoria) e
    -- nos logs — nunca derruba a transação do pagamento.
    raise warning 'featured intent % succeeded but advertiser % has no listing to place it on', p_intent.id, p_intent.user_id;
    return;
  end if;

  select slug into v_slug from public.sc_featured_periods where days = v_period and active order by days limit 1;
  insert into public.sc_featured_contracts (listing_id, advertiser_id, featured_level, period_slug, period_days, valid_until,
    note, created_by, state_code, list_cents, price_cents, promo, intent_id)
  values (v_listing, p_intent.user_id, v_level, case when v_promo then 'promo' else coalesce(v_slug, 'custom') end, v_period,
    now() + v_period * interval '24 hours', 'self checkout (provedor real)', p_intent.user_id, v_state, v_list_cents, v_price_cents, v_promo, p_intent.id)
  returning id into v_cid;

  begin
    perform sc_private.sc_place_contract(v_cid, null);
  exception when others then
    raise warning 'featured contract % paid but could not be placed in showcase: %', v_cid, sqlerrm;
  end;
end;
$$;
revoke all on function sc_private.sc_fulfill_featured_intent(public.sc_payment_intents) from public, anon, authenticated;

-- 3) RPC de autoatendimento equivalente a sc_my_checkout_create_charge (Ordem 34), mas para
--    purpose='featured', reaproveitando sc_private.sc_featured_quote (preço por UF, vaga
--    disponível, promoção, "já tem contrato ativo") em vez de sc_checkout_price (que recusa
--    'featured' de propósito desde a Ordem 24) — nenhuma regra comercial nova. Cria a intenção como
--    PENDENTE (nunca sucesso imediato: isso é exclusivo de sc_my_featured_checkout_simulate).
create or replace function public.sc_my_featured_checkout_create_charge(
  p_provider text, p_idempotency_key text, p_level smallint, p_period_days int, p_promo boolean default false
) returns table(
  id uuid, amount_cents int, currency text, status text, purpose text, provider text,
  provider_reference text, metadata jsonb
) language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_lifecycle text;
  v_health text;
  v_charge_enabled boolean;
  v_req jsonb;
  v_existing public.sc_payment_intents%rowtype;
  v_q record;
  v_meta jsonb;
  v_id uuid;
begin
  if v_user is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_idempotency_key is null or length(trim(p_idempotency_key)) = 0 then
    raise exception 'idempotency key required' using errcode = '22023';
  end if;
  if p_provider is null or p_provider = 'simulator' then
    raise exception 'provider must be a real payment provider' using errcode = '22023';
  end if;
  perform sc_private.sc_require_financial_system_active();

  select lifecycle, health_status into v_lifecycle, v_health
    from public.sc_payment_providers where public.sc_payment_providers.id = p_provider;
  if v_lifecycle is null then
    raise exception 'unknown payment provider' using errcode = '22023';
  end if;
  if v_lifecycle <> 'adapter_ready' then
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

  v_req := jsonb_build_object('level', p_level, 'period_days', p_period_days, 'promo', coalesce(p_promo, false));
  select * into v_existing from public.sc_payment_intents
    where user_id = v_user and public.sc_payment_intents.purpose = 'featured' and idempotency_key = p_idempotency_key;
  if found then
    if v_existing.provider is distinct from p_provider then
      raise exception 'idempotency key already used with a different provider' using errcode = '22023';
    end if;
    if coalesce(v_existing.metadata->'request', v_req) is distinct from v_req then
      raise exception 'idempotency key reused with different parameters' using errcode = '22023';
    end if;
    return query select v_existing.id, v_existing.amount_cents, v_existing.currency, v_existing.status,
      v_existing.purpose, v_existing.provider, v_existing.provider_reference, v_existing.metadata;
    return;
  end if;

  select * into v_q from sc_private.sc_featured_quote(v_user, p_level, p_period_days, coalesce(p_promo, false));
  if not v_q.available then
    raise exception 'featured not available: %', v_q.reason using errcode = '55000';
  end if;

  v_meta := jsonb_build_object('request', v_req, 'level', v_q.level, 'period_days', v_q.period_days, 'promo', v_q.promo,
    'state_code', v_q.state_code, 'list_cents', v_q.list_cents, 'price_cents', v_q.final_cents);

  -- provider_reference fica NULL aqui de propósito, no mesmo padrão da Ordem 34: o apps/api chama
  -- o adaptador DEPOIS desta função devolver, com o valor já travado pelo backend, e só então grava
  -- a referência real via sc_checkout_attach_provider_reference (Ordem 34, inalterada — já é
  -- genérica por propósito e funciona sem nenhuma mudança para 'featured').
  insert into public.sc_payment_intents (user_id, purpose, amount_cents, currency, provider, provider_reference, metadata, idempotency_key)
  values (v_user, 'featured', v_q.final_cents, v_q.currency, p_provider, null, v_meta, p_idempotency_key)
  returning sc_payment_intents.id into v_id;

  return query select v_id, v_q.final_cents, v_q.currency, 'pending'::text, 'featured'::text, p_provider, null::text, v_meta;
end;
$$;
revoke all on function public.sc_my_featured_checkout_create_charge(text,text,smallint,int,boolean) from public, anon;
grant execute on function public.sc_my_featured_checkout_create_charge(text,text,smallint,int,boolean) to authenticated;
