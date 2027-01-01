-- Ordem 35 — encerramento: corrige duplicidade real de sc_featured_contracts no autoatendimento
-- simulado.
--
-- Achado: a Ordem 35 deu a sc_process_payment_webhook_event um novo branch para purpose='featured'
-- que chama sc_private.sc_fulfill_featured_intent (cria o sc_featured_contracts + tenta posicionar
-- na vitrine) na transição pending -> succeeded, para cobrir provedor real. Mas
-- public.sc_my_featured_checkout_simulate (Ordem 25, nunca tocada pela Ordem 35) já chamava
-- sc_process_payment_webhook_event('simulator', ...) diretamente E, logo em seguida, inseria o
-- próprio sc_featured_contracts + chamava sc_place_contract de novo — código que fazia sentido
-- antes da Ordem 35 (quando o webhook não criava contrato nenhum), mas que, desde a Ordem 35,
-- ficou redundante e passou a criar DOIS contratos por compra simulada: um dentro da chamada ao
-- webhook (via sc_fulfill_featured_intent) e outro logo depois, no corpo da própria função.
--
-- sc_fulfill_featured_intent é idempotente por intent_id (nunca cria um segundo contrato PARA A
-- MESMA chamada de webhook), mas isso não protege contra este caso: são duas inserções distintas
-- no mesmo fluxo de execução, ambas para o mesmo intent_id, uma vinda do webhook e outra do código
-- antigo logo abaixo — o guard de sc_fulfill_featured_intent só impede reprocessar o MESMO evento
-- de webhook duas vezes, não impede este segundo insert, que nunca passa por
-- sc_fulfill_featured_intent.
--
-- Correção: remove a criação duplicada de contrato do corpo de sc_my_featured_checkout_simulate.
-- A criação do contrato (e a tentativa de posicionamento na vitrine) passa a ser feita
-- exclusivamente por sc_private.sc_fulfill_featured_intent, chamada de dentro do webhook — exatamente
-- o mesmo caminho já usado por qualquer provedor real. O simulador continua chamando
-- sc_process_payment_webhook_event com a mesma assinatura de 6 argumentos posicionais, sem nenhuma
-- mudança de contrato externo; só o efeito colateral duplicado foi removido. O valor de retorno da
-- função (o id da intenção de pagamento) não muda.
create or replace function public.sc_my_featured_checkout_simulate(
  p_level smallint, p_period_days int, p_idempotency_key text, p_promo boolean default false)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_u uuid := auth.uid(); q record; v_req jsonb; v_ex public.sc_payment_intents%rowtype; v_id uuid; v_ref text;
  v_ok boolean;
begin
  if v_u is null then raise exception 'not authorized' using errcode = '42501'; end if;
  if p_idempotency_key is null or length(trim(p_idempotency_key)) = 0 then
    raise exception 'idempotency key required' using errcode = '22023'; end if;
  perform sc_private.sc_require_provider_mode('simulator');
  select enabled into v_ok from public.sc_payment_provider_features where provider_id = 'simulator' and feature = 'charge';
  if coalesce(v_ok, false) is not true then raise exception 'simulated checkout is disabled' using errcode = '55000'; end if;
  perform pg_advisory_xact_lock(hashtext('featured_buy:' || v_u::text));
  v_req := jsonb_build_object('level', p_level, 'period_days', p_period_days, 'promo', coalesce(p_promo, false));
  select * into v_ex from public.sc_payment_intents where user_id = v_u and purpose = 'featured' and idempotency_key = p_idempotency_key;
  if found then
    if v_ex.metadata->'request' is distinct from v_req then
      raise exception 'idempotency key reused with different parameters' using errcode = '22023'; end if;
    return v_ex.id;
  end if;
  select * into q from sc_private.sc_featured_quote(v_u, p_level, p_period_days, coalesce(p_promo, false));
  if not q.available then raise exception 'featured not available: %', q.reason using errcode = '55000'; end if;
  v_ref := gen_random_uuid()::text;
  insert into public.sc_payment_intents (user_id, purpose, amount_cents, provider, provider_reference, metadata, idempotency_key)
  values (v_u, 'featured', q.final_cents, 'simulator', v_ref,
    jsonb_build_object('request', v_req, 'level', q.level, 'period_days', q.period_days, 'promo', q.promo,
                       'state_code', q.state_code, 'list_cents', q.list_cents, 'currency', q.currency), p_idempotency_key)
  returning id into v_id;
  -- A criação do sc_featured_contracts e a tentativa de posicionamento na vitrine agora acontecem
  -- inteiramente dentro desta chamada, via sc_private.sc_fulfill_featured_intent (Ordem 35) — nunca
  -- mais repetidas aqui. Ver comentário no topo do arquivo.
  perform public.sc_process_payment_webhook_event('simulator', gen_random_uuid()::text, v_ref, 'succeeded',
    jsonb_build_object('simulated', true, 'self_checkout', true), null);
  return v_id;
end; $$;

-- sc_fulfill_featured_intent fixava a nota de auditoria em 'self checkout (provedor real)' porque,
-- antes desta correção, só era alcançada por um provedor real (a Ordem 35 nunca mudou o simulador).
-- Agora que o simulador também passa por aqui, a nota volta a refletir a origem de cada contrato,
-- sem nenhuma outra mudança de comportamento.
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
    raise warning 'featured intent % succeeded but advertiser % has no listing to place it on', p_intent.id, p_intent.user_id;
    return;
  end if;

  select slug into v_slug from public.sc_featured_periods where days = v_period and active order by days limit 1;
  insert into public.sc_featured_contracts (listing_id, advertiser_id, featured_level, period_slug, period_days, valid_until,
    note, created_by, state_code, list_cents, price_cents, promo, intent_id)
  values (v_listing, p_intent.user_id, v_level, case when v_promo then 'promo' else coalesce(v_slug, 'custom') end, v_period,
    now() + v_period * interval '24 hours',
    case when p_intent.provider = 'simulator' then 'self checkout (simulated)' else 'self checkout (provedor real)' end,
    p_intent.user_id, v_state, v_list_cents, v_price_cents, v_promo, p_intent.id)
  returning id into v_cid;

  begin
    perform sc_private.sc_place_contract(v_cid, null);
  exception when others then
    raise warning 'featured contract % paid but could not be placed in showcase: %', v_cid, sqlerrm;
  end;
end;
$$;
