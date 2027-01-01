-- Ordem 35 (#66) — complemento final. A partir do commit 907c1bb, fecha exclusivamente:
--   1) Exigir o valor integral confirmado e não nulo em pagamentos reais, tanto pelo webhook
--      quanto pela consulta.
--   2) Validar moeda, referência da cobrança e identificador externo conforme o contrato do
--      provedor.
--   3) Retornar o estado efetivamente persistido no banco após a conciliação.
--   4) Validar concorrência entre webhook e consulta, recuperação após timeout e prevenção de
--      duplicidade.
--   5) Manter o simulador e as demais funcionalidades inalterados.
-- Nenhum interruptor de segurança é tocado por esta migration; nenhuma cobrança real é ativada.

-- 1) sc_process_payment_webhook_event ganha um parâmetro novo (p_external_id), sempre opcional com
--    default null — toda chamada existente (sc_my_checkout_simulate, sc_my_featured_checkout_
--    simulate, qualquer chamada posicional com 6 argumentos) continua funcionando sem nenhuma
--    mudança, exatamente como pedido no item 5 ("manter o simulador... inalterado").
--    Dois reforços, ambos restritos a p_provider <> 'simulator' (o simulador sempre chama com
--    amount_cents/external_id nulos de propósito — sucesso imediato sem valor real a confirmar —
--    e isso nunca deve ser tratado como uma violação):
--    a) (item 1) Para a transição 'succeeded', um provedor real agora É OBRIGADO a informar o
--       valor confirmado (p_amount_cents não pode ser nulo). Antes desta migration, um
--       p_amount_cents nulo simplesmente pulava a validação de valor (achado da Ordem 35) — agora
--       a ausência do valor é, ela mesma, motivo de recusa, tanto vindo do webhook quanto da
--       consulta/reconciliação (ambos os chamadores em server.js passam a informar o valor real
--       nesta mesma entrega).
--    b) (item 2) Quando o chamador informa p_external_id (o identificador que NÓS mesmos geramos —
--       sempre o id da nossa própria sc_payment_intents, enviado como external_id na criação da
--       cobrança), ele precisa bater com a intenção localizada pela referência do provedor. Isto é
--       uma camada extra sobre a correspondência por (provider, provider_reference) que já existia:
--       nunca confia só na referência do provedor quando o próprio provedor também devolve o
--       identificador externo que nós demos a ele.
-- Achado real ao testar esta migration em container isolado: "create or replace function" NÃO
-- substitui uma função existente quando a lista de parâmetros muda (aqui, ganhar um 7º parâmetro)
-- — Postgres identifica a função pela assinatura (tipos dos parâmetros), então isto criaria uma
-- SEGUNDA função sobrecarregada, deixando a versão de 6 parâmetros das migrations anteriores
-- (Ordem 11/15/34/35) ainda presente e tornando qualquer chamada com um literal `null` sem tipo
-- explícito ambígua entre as duas ("function ... is not unique"). Por isso a versão antiga precisa
-- ser removida explicitamente antes de criar a nova — nunca deixando duas versões coexistirem.
drop function if exists public.sc_process_payment_webhook_event(text, text, text, text, jsonb, int);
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
  if not found then
    update public.sc_webhook_events set processed_at = now() where id = v_event_id;
    raise exception 'unknown payment intent for webhook reference' using errcode = '22023';
  end if;

  if p_new_status = 'succeeded' then
    if v_intent.status = 'pending' then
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
