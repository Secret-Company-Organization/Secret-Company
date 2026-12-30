-- Ordem 13 (#66), Etapa 2 — simulador de pagamentos para homologação integral, sem dinheiro
-- real. Não é um caminho paralelo "de mentira": as três funções abaixo só orquestram as RPCs
-- reais já existentes (sc_admin_create_payment_intent, sc_process_payment_webhook_event), com
-- um provedor fixo 'simulator' (sandbox, auto-provisionado) — então homologar com o simulador
-- exercita exatamente o mesmo código que qualquer provedor real vai usar depois (webhook
-- idempotente, estorno/chargeback com claw-back, ativação de assinatura), sem nenhuma chamada
-- de rede e sem nenhum valor comercial fixado (quem decide os valores simulados é quem chama,
-- sempre staff/aal2 — nunca o cliente final).

create or replace function public.sc_admin_simulate_payment_intent(
  p_user_id uuid, p_purpose text, p_amount_cents int, p_metadata jsonb default '{}'::jsonb
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_ref text;
begin
  if auth.uid() is null or coalesce((select auth.jwt()->>'aal'),'') <> 'aal2' or not public.sc_is_staff() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  insert into public.sc_payment_providers (id, label, mode, active)
  values ('simulator', 'Simulador de pagamentos (homologação, Ordem 13)', 'sandbox', true)
  on conflict (id) do update set active = true, mode = 'sandbox';
  v_ref := gen_random_uuid()::text;
  return public.sc_admin_create_payment_intent(p_user_id, p_purpose, p_amount_cents, 'simulator', v_ref, p_metadata);
end;
$$;
revoke all on function public.sc_admin_simulate_payment_intent(uuid,text,int,jsonb) from public, anon;
grant execute on function public.sc_admin_simulate_payment_intent(uuid,text,int,jsonb) to authenticated;

-- Simula o desfecho (aprovado/recusado/estornado/chargeback) chegando depois, como um webhook
-- real chegaria — útil para testar o caso assíncrono (intenção criada agora, confirmada depois)
-- e estornos parciais (passar p_amount_cents menor que o total da intenção).
create or replace function public.sc_admin_simulate_payment_outcome(
  p_intent_id uuid, p_outcome text, p_amount_cents int default null
)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_intent public.sc_payment_intents%rowtype;
begin
  if auth.uid() is null or coalesce((select auth.jwt()->>'aal'),'') <> 'aal2' or not public.sc_is_staff() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  select * into v_intent from public.sc_payment_intents where id = p_intent_id and provider = 'simulator';
  if not found then
    raise exception 'simulated payment intent not found' using errcode = '22023';
  end if;
  if p_outcome not in ('succeeded','failed','refunded','chargeback') then
    raise exception 'invalid simulated outcome' using errcode = '22023';
  end if;
  perform public.sc_process_payment_webhook_event(
    'simulator', gen_random_uuid()::text, v_intent.provider_reference, p_outcome,
    jsonb_build_object('simulated', true), p_amount_cents
  );
end;
$$;
revoke all on function public.sc_admin_simulate_payment_outcome(uuid,text,int) from public, anon;
grant execute on function public.sc_admin_simulate_payment_outcome(uuid,text,int) to authenticated;

-- Atalho para o caso comum (criar + confirmar na hora, sem simular o intervalo assíncrono).
create or replace function public.sc_admin_simulate_payment(
  p_user_id uuid, p_purpose text, p_amount_cents int, p_outcome text default 'succeeded',
  p_metadata jsonb default '{}'::jsonb
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  v_id := public.sc_admin_simulate_payment_intent(p_user_id, p_purpose, p_amount_cents, p_metadata);
  perform public.sc_admin_simulate_payment_outcome(v_id, p_outcome, null);
  return v_id;
end;
$$;
revoke all on function public.sc_admin_simulate_payment(uuid,text,int,text,jsonb) from public, anon;
grant execute on function public.sc_admin_simulate_payment(uuid,text,int,text,jsonb) to authenticated;

-- Ordem 13, Etapa 4 — alertas financeiros. Reaproveita sc_admin_financial_reconciliation() (não
-- duplica a lógica de divergência) e acrescenta dois sinais puramente operacionais (SLA de
-- "ficou parado", não valor comercial): pagamento pendente há muito tempo e repasse pendente há
-- muito tempo. Nenhum alerta aqui depende de preço, tarifa ou comissão — todos continuam
-- pendentes de Max.
create or replace function public.sc_admin_financial_alerts()
returns table(severity text, alert_type text, detail text, reference_id text, amount_cents bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or coalesce((select auth.jwt()->>'aal'),'') <> 'aal2' or not public.sc_is_staff() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  return query
  select 'critical'::text, 'system_suspended'::text,
         coalesce(c.reason, 'sistema financeiro em suspensão de emergência'), null::text, null::bigint
  from public.sc_financial_system_config c
  where c.id and c.suspended
  union all
  select 'critical'::text, r.check_type, r.detail, r.reference_id, r.amount_cents
  from public.sc_admin_financial_reconciliation() r
  union all
  select 'warning'::text, 'payment_intent_stuck_pending'::text,
         'intenção de pagamento pendente há mais de 24 horas', pi.id::text, pi.amount_cents::bigint
  from public.sc_payment_intents pi
  where pi.status = 'pending' and pi.created_at < now() - interval '24 hours'
  union all
  select 'warning'::text, 'payout_stuck_pending'::text,
         'repasse pendente há mais de 7 dias', p.id::text, p.net_cents::bigint
  from public.sc_payouts p
  where p.status = 'pending' and p.created_at < now() - interval '7 days'
  order by 1, 2;
end;
$$;
revoke all on function public.sc_admin_financial_alerts() from public, anon;
grant execute on function public.sc_admin_financial_alerts() to authenticated;
