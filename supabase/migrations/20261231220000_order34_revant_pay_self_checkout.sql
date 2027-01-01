-- Ordem 34 (#66) — checkout de autoatendimento para provedor real (Revant Pay).
-- Resolve o achado da Ordem 33: sc_my_checkout_simulate só cria intenção 'simulator' (sucesso
-- imediato); sc_admin_create_payment_intent exige staff+MFA (inacessível pela service-role key do
-- apps/api). Esta migration cria o caminho que faltava, reaproveitando integralmente os mesmos
-- três interruptores já construídos nas Ordens 15/22/12 para provedor real — nenhum interruptor
-- novo, nenhum enable por esta migration:
--   1) sc_private.sc_require_financial_system_active() — suspensão de emergência (Ordem 12).
--   2) sc_private.sc_require_provider_mode(p_provider) — exige operating_mode='production', que
--      nasce 'simulation' e só muda por sc_admin_set_operating_mode() (staff+MFA, confirmação
--      'ENTER_PRODUCTION', ledger limpo, irreversível) — Ordem 22.
--   3) sc_payment_provider_features (provider_id, 'charge') — nasce enabled=false para todo
--      provedor real (Ordem 15) e não é alterado aqui.
-- Ou seja: esta função fica pronta e correta, mas continua recusando qualquer chamada real
-- enquanto Max não executar as duas ações administrativas acima, deliberadamente, fora desta
-- migration — exatamente como pedido na Ordem 34 ("manter os pagamentos reais bloqueados até...
-- autorização final de Max").

-- 1) Criação da intenção como PENDENTE (nunca marca sucesso aqui — diferente de
--    sc_my_checkout_simulate, que marca sucesso na hora por ser o simulador). O valor é sempre
--    calculado pelo backend: cliente só escolhe O QUÊ (tier+período, pacote, ou valor de recarga
--    livre), nunca o preço final. Sem customer_name/email/cpf/telefone aqui de propósito: esses
--    dados são repassados direto ao provedor pelo apps/api, no mesmo request HTTP, e nunca
--    persistidos nesta tabela (minimização de dado pessoal sensível, CPF incluído).
create or replace function public.sc_my_checkout_create_charge(
  p_provider text, p_idempotency_key text, p_purpose text,
  p_amount_cents int default null, p_tier text default null, p_period_days int default null,
  p_package_slug text default null, p_discount_code text default null
) returns table(
  id uuid, amount_cents int, currency text, status text, purpose text, provider text,
  provider_reference text, metadata jsonb
) language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_lifecycle text;
  v_health text;
  v_charge_enabled boolean;
  v_amount int;
  v_cur text := 'BRL';
  v_meta jsonb;
  v_q record;
  v_req jsonb;
  v_existing public.sc_payment_intents%rowtype;
  v_id uuid;
begin
  if v_user is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_idempotency_key is null or length(trim(p_idempotency_key)) = 0 then
    raise exception 'idempotency key required' using errcode = '22023';
  end if;
  if p_purpose not in ('wallet_topup','subscription') then
    raise exception 'invalid purpose' using errcode = '22023';
  end if;
  -- 'simulator' continua exclusivamente pela rota existente (sc_my_checkout_simulate); esta
  -- função é só para provedor real, para nunca duplicar/confundir os dois caminhos.
  if p_provider is null or p_provider = 'simulator' then
    raise exception 'provider must be a real payment provider' using errcode = '22023';
  end if;
  perform sc_private.sc_require_financial_system_active();

  -- sc_payment_providers.id é referenciado por nome de tabela de propósito: esta função devolve
  -- uma TABLE cujas colunas de saída (id, provider, status, purpose, provider_reference,
  -- metadata...) viram variáveis implícitas em todo o corpo — um "id" ou "provider" sem
  -- qualificar aqui colidiria com a variável de saída, não com a coluna da tabela (achado real,
  -- descoberto ao testar esta função isoladamente em container descartável).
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

  v_req := jsonb_build_object('tier', p_tier, 'period_days', p_period_days, 'package', p_package_slug,
                              'code', p_discount_code, 'amount', case when p_package_slug is null and p_purpose = 'wallet_topup' then p_amount_cents end);
  -- Idempotência (item 2 da Ordem: "idempotência... criação da intenção como pendente"): mesma
  -- chave do mesmo usuário devolve a MESMA intenção (inclusive se já tiver provider_reference —
  -- quem chama decide o que fazer com isso, nunca cria uma segunda cobrança real aqui).
  select * into v_existing from public.sc_payment_intents
    where user_id = v_user and public.sc_payment_intents.purpose = p_purpose and idempotency_key = p_idempotency_key;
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

  if p_purpose = 'wallet_topup' and p_package_slug is null then
    if p_amount_cents is null or p_amount_cents <= 0 then
      raise exception 'invalid amount' using errcode = '22023';
    end if;
    v_amount := p_amount_cents;
    v_meta := jsonb_build_object('request', v_req);
  else
    -- Mesmo cálculo de preço (tabela + desconto + vigência) já usado por sc_my_checkout_simulate —
    -- nenhuma regra comercial nova, nenhum preço/comissão diferente (item 2: "preservar todos os
    -- preços, comissões e regras comerciais aprovados por Max").
    select * into v_q from sc_private.sc_checkout_price(v_user, p_purpose, p_tier, p_period_days, p_package_slug, p_discount_code);
    v_amount := v_q.final_cents;
    v_cur := v_q.currency;
    v_meta := jsonb_build_object('request', v_req, 'list_cents', v_q.list_cents, 'discount_cents', v_q.discount_cents,
                                 'discount_id', v_q.discount_id, 'currency', v_q.currency);
    if p_purpose = 'subscription' then
      v_meta := v_meta || jsonb_build_object('tier', p_tier, 'period_days', p_period_days);
    else
      v_meta := v_meta || jsonb_build_object('package_slug', p_package_slug, 'credit_cents', v_q.credit_cents);
    end if;
  end if;

  -- provider_reference fica NULL aqui de propósito: ainda não existe cobrança real nenhuma no
  -- provedor. O apps/api chama o adaptador DEPOIS desta função devolver, com o valor/id já
  -- travados pelo backend, e só então grava a referência real via
  -- sc_checkout_attach_provider_reference (abaixo) — nunca o contrário.
  insert into public.sc_payment_intents (user_id, purpose, amount_cents, currency, provider, provider_reference, metadata, idempotency_key)
  values (v_user, p_purpose, v_amount, v_cur, p_provider, null, v_meta, p_idempotency_key)
  returning sc_payment_intents.id into v_id;

  return query select v_id, v_amount, v_cur, 'pending'::text, p_purpose, p_provider, null::text, v_meta;
end;
$$;
revoke all on function public.sc_my_checkout_create_charge(text,text,text,int,text,int,text,text) from public, anon;
grant execute on function public.sc_my_checkout_create_charge(text,text,text,int,text,int,text,text) to authenticated;

-- 2) Grava a referência real DEPOIS que o apps/api confirma que o provedor aceitou a cobrança.
--    Nunca exposta a anon/authenticated (mesmo padrão de sc_process_payment_webhook_event): só o
--    backend com a service-role key chama isto, e só depois de já ter recebido uma resposta 2xx
--    real do provedor — nunca o cliente, que não tem como inventar uma provider_reference válida.
--    Idempotente por construção: uma intenção só aceita UMA referência (recusa se já tiver uma),
--    então duas chamadas concorrentes para a mesma intenção nunca sobrescrevem uma pela outra.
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
  if v_intent.status <> 'pending' then
    raise exception 'intent is no longer pending' using errcode = '55000';
  end if;
  if v_intent.provider_reference is not null then
    raise exception 'intent already has a provider reference' using errcode = '55000';
  end if;
  if p_provider_reference is null or length(trim(p_provider_reference)) = 0 then
    raise exception 'provider reference required' using errcode = '22023';
  end if;
  update public.sc_payment_intents
    set provider_reference = p_provider_reference, metadata = metadata || coalesce(p_extra_metadata, '{}'::jsonb), updated_at = now()
    where id = p_intent_id;
end;
$$;
revoke all on function public.sc_checkout_attach_provider_reference(uuid,text,text,jsonb) from public, anon, authenticated;
