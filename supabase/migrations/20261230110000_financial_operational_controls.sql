-- Ordem 12 (#66), Etapa 5 — procedimentos de ativação, suspensão emergencial e rollback.
-- "Ativação" de cada mecanismo financeiro já existe via os campos active=false/NULL por padrão
-- nas tabelas de configuração das Etapas 1-3 (sc_live_billing_config, sc_payment_providers,
-- sc_pricing_config, sc_virtual_gifts) — ligar um recurso é só Max/staff setar active=true com
-- valores reais. O que faltava era um interruptor único e central de EMERGÊNCIA: hoje, para
-- suspender toda movimentação financeira, seria preciso desativar cada tabela de configuração
-- uma a uma (lento, sujeito a esquecimento). Esta migration adiciona esse interruptor único,
-- aplicado no ponto central por onde TODA movimentação de carteira passa
-- (sc_private.sc_wallet_apply_entry, editada em 20261230120000) e também na entrada do
-- processador de webhook (20261230130000) — então um único sc_admin_set_financial_suspension()
-- bloqueia instantaneamente recargas, presentes, cobrança por minuto, repasses e processamento
-- de webhook, sem precisar de deploy nem de desligar cada chave individualmente.
-- "Rollback": como nenhuma destas migrations financeiras foi aplicada em produção (restrição da
-- Ordem 11/12), reverter é simplesmente não aplicar o arquivo; depois de aplicado, reverter uma
-- mudança de configuração pontual (ex.: uma tarifa errada) é sempre a mesma chamada admin que a
-- criou, nunca uma migration nova — e qualquer operação que falhar no meio sempre desfaz 100% do
-- que tentou fazer (atomicidade transacional do Postgres: nenhuma linha fica "meio aplicada").

create table public.sc_financial_system_config (
  id boolean primary key default true check (id),
  suspended boolean not null default false,
  reason text,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id)
);
alter table public.sc_financial_system_config enable row level security;
revoke all on public.sc_financial_system_config from anon, authenticated;
insert into public.sc_financial_system_config (id, suspended, reason) values (true, false, null);

-- Chamada no início de todo ponto de entrada que move dinheiro (ver sc_wallet_apply_entry e
-- sc_process_payment_webhook_event). Interna: nunca exposta a anon/authenticated.
create or replace function sc_private.sc_require_financial_system_active()
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_suspended boolean;
begin
  select suspended into v_suspended from public.sc_financial_system_config where id;
  if coalesce(v_suspended, false) then
    raise exception 'financial system is under emergency suspension' using errcode = '55000';
  end if;
end;
$$;
revoke all on function sc_private.sc_require_financial_system_active() from public, anon, authenticated;

create or replace function public.sc_admin_set_financial_suspension(p_suspended boolean, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or coalesce((select auth.jwt()->>'aal'),'') <> 'aal2' or not public.sc_is_staff() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  update public.sc_financial_system_config set
    suspended = p_suspended,
    reason = p_reason,
    updated_at = now(),
    updated_by = auth.uid()
  where id;
end;
$$;
revoke all on function public.sc_admin_set_financial_suspension(boolean,text) from public, anon;
grant execute on function public.sc_admin_set_financial_suspension(boolean,text) to authenticated;

-- Detalhe completo (motivo, quem e quando) é só para staff — evita expor notas internas de
-- incidente a qualquer usuário autenticado.
create or replace function public.sc_admin_financial_system_status()
returns table(suspended boolean, reason text, updated_at timestamptz, updated_by uuid)
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or coalesce((select auth.jwt()->>'aal'),'') <> 'aal2' or not public.sc_is_staff() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  return query select c.suspended, c.reason, c.updated_at, c.updated_by from public.sc_financial_system_config c where c.id;
end;
$$;
revoke all on function public.sc_admin_financial_system_status() from public, anon;
grant execute on function public.sc_admin_financial_system_status() to authenticated;

-- Status mínimo (só o booleano), público para o frontend do Codex poder exibir um aviso de
-- manutenção antes de tentar uma operação que será recusada — sem expor o motivo interno.
create or replace function public.sc_financial_system_status()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select suspended from public.sc_financial_system_config where id), false);
$$;
revoke all on function public.sc_financial_system_status() from public;
grant execute on function public.sc_financial_system_status() to anon, authenticated;
