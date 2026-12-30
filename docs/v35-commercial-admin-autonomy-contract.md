# Autonomia comercial do Administrativo — contrato para o Codex (#66, Ordem 20)

Base: commit `4ed0d51` (Ordem 19) e `docs/v34-pre-production-homologation-and-release-checklist.md`.
Migrations novas (aditivas, nenhuma aplicada em produção): `20261121051900_reconcile_rls_auto_
enable_stub.sql`, `20261126170500_reconcile_chat_participant_policies.sql`, `20261220224310_
reconcile_subscriber_tables_schema.sql`, `20261231140000_commercial_admin_autonomy.sql`.

Nenhum valor comercial é fixado por esta ordem (toda tabela nova fica vazia; todo singleton nasce
neutro/inativo). Todas as RPCs abaixo seguem o único padrão de acesso já usado em todo o projeto:
sessão `authenticated` com `sc_is_staff()` verdadeiro e `auth.jwt()->>'aal' = 'aal2'` — nunca
`service_role` no cliente. Toda chamada sem essas duas condições recebe `42501`.

## 1. Destaque (home featured) — agora alcançável pelo painel

`sc_assign_home_featured` (Ordem 11, service_role-only) não muda. Três RPCs novas, cada uma
checando staff+aal2 internamente:

- `sc_admin_set_home_featured(p_listing uuid, p_position smallint, p_days integer) returns
  timestamptz` — mesmas regras de `sc_assign_home_featured` (posição 1-20, período em
  7/14/21/30 dias; esses limites continuam fixos em código, decisão de produto não tomada nesta
  ordem).
- `sc_admin_clear_home_featured(p_listing uuid) returns void` — remove o Destaque do anúncio.
- `sc_admin_list_home_featured() returns table(listing_id uuid, home_featured_position smallint,
  home_featured_until timestamptz)` — lista o que está em Destaque hoje, ordenado por posição.

## 2. Quotas de mídia por plano

- `sc_admin_set_media_quota(p_tier text, p_max_photos int, p_max_videos int) returns void`.
- `sc_admin_list_media_quota() returns setof sc_plan_media_quota` (colunas: `tier, max_photos,
  max_videos, updated_at`).
- `sc_my_media_quota() returns table(tier text, max_photos int, max_videos int)` — o próprio
  anunciante vê o limite do seu tier efetivo (mesmo cálculo de `sc_my_plan`).

`sc_plan_media_quota` continua vazia (sem limite = sem restrição, comportamento inalterado) até
Max definir números reais via estas RPCs.

## 3. Preços — plano, nível de Destaque, estado, cidade e período

`sc_pricing_config` (Ordem 14) ganhou 3 dimensões e vigência real. **Contrato público inalterado**:
`sc_public_pricing()` continua retornando exatamente `(tier, period_days, price_cents, currency)`
— só a linha "global" (sem Destaque, sem estado/cidade). Nenhum código existente do Codex quebra.

Novo, para o preço completo (incluindo Destaque/estado/cidade):

```
sc_resolve_price(
  p_tier text, p_period_days int, p_featured_level smallint default 0,
  p_state_code text default null, p_city text default null
) returns table(price_cents int, currency text, matched_state_code text, matched_city text)
```
Granted a `anon, authenticated`. Resolve por especificidade: cidade > estado > nacional. Sem
fallback entre `featured_level` diferentes — preço ausente para um nível = não pode ser comprado
(fail closed). `featured_level` é só uma dimensão comercial (0 = fora do Destaque); **não há
nenhum mapeamento automático entre `featured_level` e `home_featured_position`** — essa
correspondência é decisão de produto futura, fora do escopo desta ordem.

Escrita (staff+aal2):
```
sc_admin_set_pricing(
  p_tier text, p_period_days int, p_price_cents int, p_active boolean default true,
  p_currency text default 'BRL', p_featured_level smallint default 0,
  p_state_code text default null, p_city text default null
) returns uuid
```
`p_state_code`/`p_city` omitidos (`null`) = regra nacional/qualquer cidade (`'*'` internamente).
Cada chamada **fecha a vigência da linha anterior** para a mesma combinação (tier, período, nível,
estado, cidade) e insere uma nova — o histórico nunca é apagado (ver item 5). Assinatura antiga de
5 argumentos foi removida (era ambígua com a nova); todo chamador que já usava só os 5 primeiros
argumentos continua funcionando sem alteração, porque os 3 novos têm default.

Leitura administrativa completa (histórico incluso): `sc_admin_list_pricing(p_tier text default
null) returns setof sc_pricing_config`.

## 4. Descontos, pacotes de crédito, saldo mínimo/saque — mecanismos novos

**Descontos** (nenhum existia antes desta ordem):
- `sc_admin_set_discount_rule(p_scope text, p_code text default null, p_tier text default null,
  p_percent_bps int default null, p_fixed_cents int default null, p_valid_from timestamptz
  default now(), p_valid_until timestamptz default null, p_active boolean default true) returns
  uuid`. `p_scope` em `('subscription','gift','credit_package','live_minute')`.
- `sc_admin_set_discount_rule_active(p_id uuid, p_active boolean) returns void` — desativa sem
  apagar (histórico preservado).
- `sc_admin_list_discount_rules(p_scope text default null) returns setof sc_discount_rules`.
- `sc_public_discount(p_scope text, p_code text default null, p_tier text default null) returns
  table(id uuid, percent_bps int, fixed_cents int)` — granted a `anon, authenticated`.

**Pacotes de crédito** (catálogo para um futuro checkout self-service; nenhum checkout é
implementado nesta ordem):
- `sc_admin_set_credit_package(p_slug text, p_label text, p_credit_cents int, p_price_cents int,
  p_active boolean default true, p_currency text default 'BRL') returns void`.
- `sc_admin_list_credit_packages() returns setof sc_credit_packages`.
- `sc_public_credit_packages() returns table(slug text, label text, credit_cents int, price_cents
  int, currency text)` — granted a `anon, authenticated`.

**Saldo mínimo e regras de saque** — singleton `sc_withdrawal_rules`, nasce com
`active = false` (comportamento idêntico ao de antes desta ordem: sem mínimo, sem tarifa):
- `sc_admin_set_withdrawal_rules(p_min_withdrawal_cents bigint, p_fee_bps int, p_active boolean)
  returns void`.
- `sc_my_withdrawal_rules() returns table(min_withdrawal_cents bigint, fee_bps int, active
  boolean)` — granted a `authenticated`, para o anunciante ver o mínimo antes de pedir repasse.
- `sc_my_request_payout` (mesma assinatura `bigint -> uuid` da Ordem 17) passa a recusar
  (`23514`) um pedido abaixo do mínimo quando `active=true`, e a reter a tarifa configurada como
  `commission_cents` no próprio repasse (`sc_payouts.net_cents` já reflete o valor líquido).

**Comissões, presentes e tarifa de transmissão** já eram configuráveis desde as Ordens 11-13
(`sc_admin_set_commission_rule`, `sc_admin_set_gift`, `sc_admin_set_live_billing`) — mesma
assinatura, nenhuma mudança de comportamento, só passaram a alimentar o histórico do item 5.

## 5. Histórico único de alterações comerciais

```
sc_admin_commercial_config_history(p_config_key text default null, p_limit int default 100)
returns table(id bigint, config_key text, old_value jsonb, new_value jsonb, changed_by uuid,
changed_at timestamptz)
```
Um único lugar para o painel mostrar TODA alteração comercial (preço, Destaque, quota, desconto,
pacote de crédito, regra de saque, comissão, presente, tarifa de transmissão) — `config_key` segue
o padrão `"<tipo>:<identificador>"` (ex.: `pricing:premium:30:0:*:*`, `home_featured:<listing_id>`,
`discount:<id>`, `media_quota:<tier>`, `withdrawal_rules`). `old_value`/`new_value` são o snapshot
jsonb da linha antes/depois.

Vigência dos preços (`valid_from`/`valid_until` em `sc_pricing_config`) e o histórico acima, juntos,
cobrem o item 5 da Ordem 20. **Preservação dos contratos já adquiridos**: nenhuma RPC de concessão
(assinatura, presente, minuto) relê `sc_pricing_config`/`sc_discount_rules` depois da concessão
inicial — o valor cobrado fica congelado no extrato (`sc_wallet_ledger`)/`sc_payment_intents` no
momento da compra. Mudar um preço ou desativar um desconto nunca altera nada já concedido.

## 6. Reconciliação de schema (3 migrations novas, sem efeito em produção)

Os 3 gaps de replay-do-zero descobertos na Ordem 19 (`rls_auto_enable`, 2 políticas de chat, 5
tabelas `sc_subscriber_*`) agora têm migration real no repositório — todas guardadas por `if not
exists`/`pg_policies`, no-op em produção (onde os objetos já existem). Sem efeito em dado real,
sem mudança de contrato para o frontend.

## 7. Testes desta ordem

Replay completo das 85 migrations (as 81 anteriores + as 4 novas) via stack Supabase local real
(`supabase start`/`db reset`, Postgres 17 + GoTrue + PostgREST + Storage, 100% local/gratuito,
descartado ao final) — sucesso sem erros, incluindo os 3 pontos de reconciliação. Testes
funcionais via `psql` com JWT staff+aal2 simulado (mesmo padrão de validação de schema das Ordens
11-18; MFA/transporte real já confirmado na Ordem 19, não repetido aqui por economia): Destaque
(atribuir/listar/limpar), quotas de mídia, preços (nacional e por estado/cidade/nível, resolução
por especificidade, vigência preservando histórico ao reconfigurar), descontos (criar, consultar,
desativar sem apagar), pacotes de crédito, regras de saque (inativo = comportamento antigo
idêntico; ativo = mínimo recusa valor baixo, tarifa de 5% retida corretamente), histórico unificado
(9 registros capturados nas chamadas acima), e regressão: usuário autenticado não-staff/aal1
recusado (`42501`) em todas as RPCs administrativas novas. Um bug real foi encontrado e corrigido
durante o teste (ambiguidade de coluna em `sc_admin_list_home_featured`, mesma classe de erro já
documentada na Ordem 17) e uma constraint de vigência foi ajustada (`>=` em vez de `>`, para
permitir fechar/abrir vigência no mesmo instante de transação).

## Pendências para o Codex

- Painel Administrativo: telas para Destaque (atribuir/listar/limpar), quotas de mídia, matriz de
  preços (tier × nível de Destaque × estado × cidade × período), descontos, pacotes de crédito,
  regras de saque e o histórico unificado (item 5). Nenhuma tela existente precisa mudar — tudo é
  aditivo.
- Nenhum valor real foi definido; os formulários devem partir vazios/neutros.
- `sc_resolve_price`/`sc_public_discount`/`sc_public_credit_packages` são as RPCs que uma futura
  tela pública/checkout deve consultar — ainda não há nenhum checkout self-service implementado.
