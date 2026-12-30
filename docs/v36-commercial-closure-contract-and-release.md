# Encerramento comercial e preparação para implantação — contrato para o Codex (#66, Ordem 22)

Base: backend `fc5450b` (Ordem 20); frontend `70bc57c` (Ordem 21). Migration nova (aditiva, **nada
aplicada em produção**, nenhum preço/comissão/quota/valor definido):
`supabase/migrations/20261231150000_commercial_closure_and_checkout.sql`. Todas as RPCs `sc_admin_*`
abaixo exigem sessão `authenticated` + `sc_is_staff()` + `aal2` (senão `42501`), igual às da Ordem 20.

## 1. Períodos de Destaque configuráveis
`sc_featured_periods` (slug, label, days, active) nasce com os 5 períodos estruturais — `weekly` 7,
`biweekly` 14, `monthly` 30, `quarterly` 90, `semiannual` 180 — **todos inativos**. Enquanto nenhum
estiver ativo vale o conjunto fixo antigo 7/14/21/30 (comportamento idêntico ao da Ordem 20). Com ao
menos um ativo, `sc_assign_home_featured`/`sc_admin_set_home_featured` só aceitam `days` ∈ períodos ativos.
- `sc_admin_set_featured_period(p_slug text, p_label text, p_days int, p_active boolean) → void`
- `sc_admin_list_featured_periods() → setof sc_featured_periods`
- `sc_public_featured_periods() → (slug, label, days)` — só ativos; `anon, authenticated`.

## 2. Nível comercial contratado ≠ posição na vitrine
- `sc_admin_set_featured_level_position(p_level smallint, p_position smallint, p_active boolean default true) → void`
  e `sc_admin_list_featured_level_positions()` — mapeamento nível (1–10) → posição (1–20), vazio por padrão.
- `sc_admin_grant_featured_contract(p_listing uuid, p_level smallint, p_period_slug text, p_note text default null) → uuid`
  — registra o **nível e o período contratados** (congelados). Exige período ativo (fail closed `55000`).
- `sc_admin_place_featured_contract(p_contract uuid, p_position smallint default null) → timestamptz` —
  coloca na vitrine: posição explícita **ou** a mapeada para o nível; sem nenhuma das duas → `55000`.
  Remapear nível depois **não move** quem já está posicionado.
- `sc_admin_list_featured_contracts(p_listing uuid default null)`; `sc_my_featured_contracts()` (o
  anunciante vê só os próprios: `id, featured_level, period_slug, valid_from, valid_until, placed_position`).
Tudo entra no histórico único (`sc_admin_commercial_config_history`, chaves `featured_period:*`,
`featured_level_position:*`, `featured_contract:*`, `operating_mode`).

## 3. Checkout simulado com preço do servidor
- `sc_my_checkout_quote(p_purpose text, p_tier text default null, p_period_days int default null, p_package_slug text default null, p_discount_code text default null) → (list_cents, discount_cents, final_cents, credit_cents, currency, discount_id)` — `authenticated`. Mostra o que o servidor vai cobrar.
- `sc_my_checkout_simulate(p_purpose, p_idempotency_key, p_amount_cents, p_tier, p_period_days, p_package_slug default null, p_discount_code default null) → uuid` — **compatível com a chamada atual do painel** (os 2 parâmetros novos têm default; a assinatura antiga de 5 args foi substituída, mesmo padrão da Ordem 20).
- Preço de assinatura: `sc_resolve_price` (vigência; cidade vem do **anúncio do próprio usuário**, nunca do
  cliente; estado não é derivável hoje → só regra nacional/cidade com estado `*`). Pacote: `sc_credit_packages`
  (paga `price_cents`, recebe `credit_cents`). Desconto: `sc_public_discount` (percentual e/ou fixo, vigência; código
  inexistente → `22023`; resultado ≤ 0 → `22023`, checkout gratuito não existe).
- Idempotência: mesma chave + mesmos parâmetros → mesma intenção (mesmo que o preço tenha mudado); mesma chave +
  parâmetros diferentes → `22023`. Preço, desconto e crédito ficam **congelados** em `sc_payment_intents.metadata`:
  mudar preço/desativar desconto/editar pacote nunca altera compra já feita (testado).
- Estorno/chargeback de pacote recupera créditos **proporcionalmente** (`credit_cents × estornado ÷ pago`).
  `sc_refunds/sc_chargebacks.clawed_back_cents` agora conta **créditos** (pode exceder o valor estornado em dinheiro).
- Corrigido: a versão da Ordem 18 lia `sc_pricing_config` sem vigência/nível e podia pegar linha antiga do histórico.

## 4. Isolamento simulado × real (modo operacional)
`sc_financial_system_config.operating_mode` = `simulation` (padrão) | `production`. Em `simulation` só provedor
`lifecycle='simulator'` move dinheiro; em `production` só `adapter_ready` (e o simulador é recusado, `55000`) — em
intenção, webhook, repasse e checkout simulado. `sc_admin_set_operating_mode(p_mode, p_confirm)` exige
`p_confirm = 'ENTER_PRODUCTION'`, é **mão única** (produção→simulação recusado; use restore) e **recusa a virada**
se o ledger tiver intenção/repasse simulado ou `admin_topup/admin_adjustment`. `sc_admin_operating_mode()` lê o modo;
`sc_admin_financial_segregation_report() → (origin 'simulated'|'real', metric, item_count, amount_cents)` mostra os
dois lados sem somar. **Regra operacional:** não usar o simulador no banco de produção.

## 5. Rotas de pagamento/webhook (`apps/api`)
`apps/api/payments-gateway.mjs`, ligado em `server.js` antes da autenticação: `GET /v1/payments/providers` (lista +
`realOperationsBlocked:true`); `POST /v1/payments/{webhooks|charges}/<sushipay|ggpix|revant_pay>` → **503
`real_payments_blocked`**; provedor desconhecido → 404. Não lê corpo, não verifica assinatura, não chama rede nem
banco; o bloqueio é constante de código (`REAL_OPERATIONS_BLOCKED`), não variável de ambiente.

## 6. Compatibilidade com o frontend da Ordem 21 (`70bc57c`)
Todos os nomes `sc_*` usados por `financial-client.mjs`/`financial-panels.mjs` existem; checkout, quotas, preços,
Destaque, pacotes, saque e histórico funcionam com as chamadas exatas do painel (testado via PostgREST).
**Incompatibilidade real para a Ordem 23:** `sc_admin_set_discount_rule_active` recebe `p_id uuid`, mas o painel valida
`id:'number'` e `sc_admin_list_discount_rules` devolve `id` uuid (string) — a ação "Ativar ou desativar desconto"
não pode funcionar; trocar o campo para texto/uuid (a RPC não muda).

## 7. Pendências para o Codex executar a Ordem 23 (somente frontend)
1. Corrigir o campo `id` do desconto (item 6).
2. Acrescentar à whitelist e aos painéis: `sc_my_checkout_quote`, `sc_public_featured_periods`, e (admin)
   `sc_admin_set_featured_period/list_featured_periods`, `sc_admin_set_featured_level_position/list_featured_level_positions`,
   `sc_admin_grant_featured_contract/place_featured_contract/list_featured_contracts`, `sc_admin_financial_segregation_report`,
   `sc_admin_operating_mode`; painel do anunciante: `sc_my_featured_contracts`.
3. Checkout: mostrar a cotação do servidor (lista, desconto, final, crédito) antes de confirmar; opções de pacote e
   campo de código de desconto; passar `p_package_slug`/`p_discount_code` ao `sc_my_checkout_simulate`; **nunca**
   calcular preço no cliente; reaproveitar a mesma `idempotency_key` em retry.
4. Destaque: trocar o seletor fixo 7/14/21/30 pelos períodos de `sc_public_featured_periods` (fallback 7/14/21/30 se vazio);
   telas para períodos, mapeamento nível→posição e contratos; exibir claramente "nível contratado" vs "posição".
5. Exibir o modo operacional (simulação/produção) no cabeçalho Administrativo; nunca oferecer botão de virada para produção.
6. Nenhum valor comercial pré-preenchido (formulários vazios/neutros).
