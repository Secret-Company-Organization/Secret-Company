-- Ordem 24 (#66) — UF para preço regional. A UF NÃO vem do cliente: é `sc_public_listings.state_code`
-- (já existente, restrito às 27 UFs por CHECK, copiado do rascunho aprovado pela moderação por trigger;
-- alterações passam pela revisão de perfil). Usuário sem anúncio publicado/UF → regra nacional (fail
-- closed para regiões: nunca assume UF). Só `sc_checkout_price` muda; nenhuma assinatura/contrato público.
-- Preço continua congelado na intenção no momento da compra.
create or replace function sc_private.sc_checkout_price(
  p_user uuid, p_purpose text, p_tier text, p_period_days int, p_package_slug text, p_discount_code text
) returns table(list_cents int, discount_cents int, final_cents int, credit_cents int, currency text, discount_id uuid)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_list int; v_cur text := 'BRL'; v_credit int; v_scope text;
  v_city text; v_state text; v_rule record; v_disc int := 0; v_did uuid;
begin
  if p_discount_code is not null and not exists (
    select 1 from public.sc_discount_rules where code = p_discount_code and active
      and now() >= valid_from and (valid_until is null or now() < valid_until)) then
    raise exception 'invalid discount code' using errcode = '22023';
  end if;
  if p_purpose = 'subscription' then
    if p_tier is null or p_period_days is null then
      raise exception 'tier and period are required for a subscription checkout' using errcode = '22023';
    end if;
    select l.city, l.state_code into v_city, v_state from public.sc_public_listings l where l.advertiser_id = p_user;
    select r.price_cents, r.currency into v_list, v_cur from public.sc_resolve_price(p_tier, p_period_days, 0::smallint, v_state, v_city) r;
    if v_list is null then
      raise exception 'pricing not configured for this tier/period' using errcode = '55000';
    end if;
    v_scope := 'subscription';
  elsif p_purpose = 'wallet_topup' and p_package_slug is not null then
    select cp.price_cents, cp.credit_cents, cp.currency into v_list, v_credit, v_cur
      from public.sc_credit_packages cp where cp.slug = p_package_slug and cp.active;
    if v_list is null then
      raise exception 'credit package not available' using errcode = '55000';
    end if;
    v_scope := 'credit_package';
  else
    raise exception 'invalid checkout item' using errcode = '22023';
  end if;

  select d.id, d.percent_bps, d.fixed_cents into v_rule from public.sc_public_discount(v_scope, p_discount_code, p_tier) d;
  if v_rule.id is not null then
    v_did := v_rule.id;
    v_disc := coalesce((v_list::bigint * coalesce(v_rule.percent_bps, 0) / 10000)::int, 0)
              + coalesce(v_rule.fixed_cents, 0);
    v_disc := least(v_disc, v_list);
  end if;
  if v_list - v_disc <= 0 then
    raise exception 'zero-value checkout is not supported' using errcode = '22023';
  end if;
  return query select v_list, v_disc, v_list - v_disc, v_credit, v_cur, v_did;
end;
$$;
