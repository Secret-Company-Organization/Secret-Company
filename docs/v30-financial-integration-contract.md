# Contrato de integração financeira — Secret Company (Ordens 11, 12, 13 e 14, issue #66)

Status: **infraestrutura completa, compatível com a produção real e com a integração do Codex;
aguardando somente decisões comerciais e a escolha de provedor de pagamentos.** Nenhuma migration
financeira foi aplicada em produção. Nenhum valor comercial definido, nenhum serviço de pagamento
contratado, ProntoID continua desativado. Este documento é para o Codex integrar o painel
administrativo financeiro e, quando Max autorizar, para quem conectar um provedor de pagamentos
real.

> **Ordem 15 (#66)** — arquitetura financeira **multiprovedor** (matriz de compatibilidade de 9
> provedores, gerenciador de provedores desacoplado, adaptadores preparados para SushiPay/GGPix/
> Revant Pay, contrato para o Codex do painel administrativo) está em
> `docs/v31-payment-provider-architecture.md`, em cima deste documento — leia os dois juntos.

## Atualização (Ordem 14, #66) — correção de causa raiz do conflito de migration e fechamento

A Ordem 14 respondeu ao apontamento do Codex (issue #66, comentário
[8138010259](https://github.com/Secret-Company-Organization/Secret-Company/issues/66#issuecomment-8138010259)):
a Ordem 11 **reescreveu**, sob o mesmo nome de arquivo
(`20261228130000_plan_tier_quota_infrastructure.sql`), uma migration que já estava **aplicada em
produção** desde antes da Ordem 11 (confirmado por introspecção direta do schema vivo do projeto
Supabase: colunas, constraints e assinaturas de função do arquivo original batem exatamente com o
que já existe em produção hoje — dois tiers, `gratuito`/`premium`, sem vigência de assinatura).
Reescrever uma migration já aplicada quebra a reprodutibilidade: replayar o histórico real de
produção mais o arquivo reescrito tenta recriar `sc_advertiser_plan`, que já existe (`42P07`);
pular o arquivo (por já constar como aplicado) nunca cria os objetos novos de que o backend
financeiro depende. Nenhuma das cinco migrations "financeiras" (Etapas 2-5, Ordens 11-13) chegou a
ser aplicada em produção — só esta base de planos (Etapa 1) já estava lá, com o schema antigo de
dois tiers.

**Correção**: `20261228130000_plan_tier_quota_infrastructure.sql` foi restaurado ao conteúdo
original, byte a byte igual ao que já está em produção. Toda a evolução para quatro tiers
(`basico`/`destaque` novos), vigência de assinatura (`status`, `cancel_at_period_end`,
`canceled_at`, `auto_renew`) e precificação (`sc_pricing_config`) passou para uma migration nova
e estritamente incremental, `20261228130100_plan_tier_expansion_for_financial_backend.sql` — só
`ALTER TABLE`/`CREATE TABLE IF NOT EXISTS`/`ON CONFLICT DO NOTHING`, nenhum `DROP`/`DELETE`,
idempotente (reaplicável sem erro). Detalhe completo e evidência de preservação de dados na seção
7, cenário 15; procedimento de rollback específico na seção 5.

**Compatibilidade confirmada com a integração do Codex**: as 19 consultas e as três RPCs do
simulador de `assets/js/financial-client.mjs` (commit `1b166ec`, branch `dev/codex-frontend`)
foram exercitadas ponta a ponta contra a cadeia de migrations corrigida — nenhuma mudança de nome,
assinatura ou tipo de retorno foi necessária do lado das RPCs; o cliente do Codex já estava escrito
para o schema de quatro tiers e sete colunas de `sc_my_plan()` que a Ordem 11 pretendia entregar,
só não conseguia chegar lá por causa do conflito de migration. Evidência na seção 7, cenário 16.
Nenhuma outra incompatibilidade real foi encontrada (parâmetros, nomes de RPC, valores de enum
`status`/`purpose`/`outcome` e formato de `metadata` batem em todos os pontos verificados).

## Atualização (Ordem 12, #66) — auditoria técnica e correção de defeitos

A Ordem 12 auditou tecnicamente a arquitetura da Ordem 11 e corrigiu, nas próprias migrations
(nenhuma delas havia sido aplicada em nenhum ambiente, então editar em vez de empilhar patches
segue a mesma prática já usada neste projeto), defeitos reais de concorrência, de cobertura de
estorno/chargeback e de controle de repasse. Resumo dos achados e correções nas seções 2, 3 e 4
abaixo (marcados "Ordem 12"); evidência completa de reprodução e validação na seção 7. Nenhum
defeito chegou a ser aplicado em produção — todos foram encontrados e corrigidos dentro do
próprio ambiente isolado desta auditoria, antes do commit.

## Atualização (Ordem 13, #66) — preparação para integração

A Ordem 13 prepara a integração com o frontend (Codex) e um futuro provedor real, sem ativar
nada comercial. Novidades, por seção:
- **§8** — simulador de pagamentos (nova migration `20261231100000_financial_payment_simulator.sql`):
  orquestra as RPCs reais já existentes, sem nenhuma chamada de rede, para homologar o fluxo
  inteiro com valores simulados.
- **§9** — alertas financeiros (nova RPC `sc_admin_financial_alerts()`).
- **§10** — referência consolidada de todas as RPCs financeiras (tabela única, para o Codex não
  precisar vasculhar 6 arquivos de migration).
- **§11** — sequência de implantação, backup, validação e rollback.
- `docs/v30-financial-admin-panel-spec.md` (novo arquivo) — pacote de integração para o Codex:
  telas, campos, ações e permissões do painel administrativo financeiro.
- **Achado real da validação de integração**: `sc_commission_rules` já declarava o escopo
  `live_minute` desde a Ordem 11, mas `sc_charge_private_broadcast_minute` nunca o consultava —
  configurar uma comissão para transmissão privada não tinha nenhum efeito. Corrigido em
  `20261230120000_financial_wallet_credits.sql`; `sc_admin_commission_summary` (§4) passou a
  reportar também o escopo `live_minute`, reconstruído do extrato. Evidência de ponta a ponta
  (assinatura → carteira → presente → transmissão privada → repasse → chargeback após consumo →
  relatórios) na seção 7.

## 0. O que existe e onde

| Migration | Já em produção? | Etapa | Conteúdo |
|---|---|---|---|
| `supabase/migrations/20261228130000_plan_tier_quota_infrastructure.sql` | **Sim** (desde antes da Ordem 11; restaurado ao conteúdo original na Ordem 14) | 1 | `sc_advertiser_plan`/`sc_plan_media_quota` com dois tiers (`gratuito`/`premium`), sem vigência de assinatura |
| `supabase/migrations/20261228130100_plan_tier_expansion_for_financial_backend.sql` | Não (nova, Ordem 14) | 1 | `ALTER` incremental: `sc_plan_tiers` (quatro tiers), vigência/renovação/cancelamento em `sc_advertiser_plan`, `sc_pricing_config` + RPCs |
| `supabase/migrations/20261230110000_financial_operational_controls.sql` | Não | 5 (Ordem 12) | Interruptor único de suspensão de emergência (`sc_financial_system_config`) + RPCs de ativação/consulta |
| `supabase/migrations/20261230120000_financial_wallet_credits.sql` | Não | 2 | `sc_wallet`, `sc_wallet_ledger`, créditos para transmissão privada e presentes virtuais + RPCs |
| `supabase/migrations/20261230130000_financial_billing_payouts.sql` | Não | 3 | `sc_payment_providers`, `sc_commission_rules`, `sc_payment_intents`, `sc_webhook_events`, `sc_refunds`, `sc_chargebacks`, `sc_payouts` + RPCs |
| `supabase/migrations/20261230140000_financial_admin_reporting.sql` | Não | 4 | RPCs de leitura para o painel administrativo (Codex) + conciliação (Ordem 12) + comissão de `live_minute` (Ordem 13) |
| `supabase/migrations/20261231100000_financial_payment_simulator.sql` | Não | 2/4 (Ordem 13) | Simulador de pagamentos (`sc_admin_simulate_payment*`) + alertas financeiros (`sc_admin_financial_alerts`) |

Todas as sete foram validadas juntas, em ordem, em containers Docker `postgres:17`
descartáveis (schema `auth`/`sc_is_staff()` simulados via `current_setting`, sem nenhum dado
real nem conexão com o projeto Supabase do Secret Company — mesmo padrão de testes isolados já
usado em rodadas anteriores), incluindo dados pré-existentes simulados para confirmar preservação
na Etapa 1. Evidência resumida na seção 7.

## 1. Planos e assinaturas (Etapa 1)

- `sc_plan_tiers`: catálogo único dos tiers — `gratuito` (piso implícito), `basico`, `premium`,
  `destaque`. Qualquer tabela que precise de "tier válido" referencia esta, em vez de repetir um
  `CHECK` em cada lugar.
- `sc_advertiser_plan`: um anunciante tem um tier, `status` (`active`/`canceled`/`expired`),
  `tier_expires_at` (fim da vigência), `cancel_at_period_end`, `canceled_at`, `auto_renew`.
  Ausência de linha = `gratuito` implícito (nunca erro).
- `sc_my_plan()` (self-service): devolve o tier gravado **e** o `effective_tier` (cai para
  `gratuito` sozinho quando `tier_expires_at < now()`, sem nenhum cron).
- `sc_cancel_my_plan()` (self-service): só marca "não renovar" — acesso contínua até o fim do
  período já pago, igual a qualquer SaaS.
- `sc_admin_set_advertiser_tier` / `sc_admin_renew_advertiser_plan` /
  `sc_admin_cancel_advertiser_plan(p_immediate)` (staff + aal2): concessão, renovação por
  `p_period_days` e cancelamento (imediato ou só "não renovar") feitos por staff ou, depois de
  um pagamento confirmado, pelo próprio processador de webhook (seção 3).
- `sc_pricing_config` / `sc_public_pricing()` / `sc_admin_set_pricing()`: preço configurável por
  `(tier, period_days)`, **vazia** — `price_cents null` ou `active=false` nunca é tratado como
  grátis (fail closed). Implementa o desenho já proposto em `docs/pricing-access-contract.md`,
  agora com `basico` incluído via `sc_plan_tiers` em vez de `CHECK` duplicado.
- **Relação com "Destaque" de vitrine**: o tier `destaque` (assinatura) é só elegibilidade de
  produto — a posição física (`home_featured_position`, pool global de 20 vagas,
  `sc_assign_home_featured`) continua sendo concedida por staff, como hoje. Esta migration não
  liga as duas coisas automaticamente; a decisão de produto sobre como ligá-las (1 posição por
  assinatura? fila? por estado, como em `docs/pricing-access-contract.md` §"Limites de destaque
  por estado"?) é pendência de Max, não assumida aqui.
- `sc_plan_media_quota`: continua vazia (sem limite até Max definir números).

## 2. Carteira digital e créditos (Etapa 2)

- `sc_wallet` (saldo, nunca negativo — `CHECK balance_cents >= 0`) + `sc_wallet_ledger`
  (extrato append-only, nunca UPDATE/DELETE).
- Toda movimentação passa por `sc_private.sc_wallet_apply_entry()` (interna, sem grant a
  nenhum papel de cliente): trava a linha da carteira (`for update`), nunca deixa o saldo ficar
  negativo, e é **idempotente** por `(user_id, reference_type, reference_id)` — uma segunda
  chamada com a mesma referência não aplica de novo, só devolve o saldo já vigente.
- Self-service: `sc_wallet_balance()`, `sc_wallet_statement()`.
- Staff (homologação/correção, nunca para cobrar de verdade sem um provedor real por trás):
  `sc_admin_wallet_topup()`, `sc_admin_wallet_adjust()`.
- **Transmissão privada**: tarifa por minuto fica em `sc_live_billing_config` (singleton,
  `active=false` por padrão — nunca cobra um valor implícito). `sc_charge_private_broadcast_minute
  (room_id, minute_index, payer_id, host_id)` — chamada só pelo backend (sem grant a
  anon/authenticated, só service_role), idempotente por `room_id:minute_index` (um retry de rede
  do backend nunca cobra o mesmo minuto duas vezes). **Ordem 13 — achado real**: a comissão de
  escopo `live_minute` (já declarada em `sc_commission_rules` desde a Ordem 11) nunca era lida
  por esta função — configurá-la não tinha nenhum efeito. Corrigido: agora lê a comissão ativa do
  escopo `live_minute` (mesmo padrão de `sc_send_gift`, sem regra ativa = comissão 0%) e credita
  o anfitrião só do valor líquido; sem tabela de evento própria, o valor retido é reconstruído do
  extrato por `sc_admin_commission_summary` (§4).
- **Presentes virtuais**: catálogo `sc_virtual_gifts` (vazio), `sc_send_gift(recipient, slug,
  idempotency_key)` debita o remetente e credita o destinatário **na mesma transação** (se faltar
  saldo, a função inteira aborta — nunca debita sem creditar), menos a comissão de
  `sc_commission_rules` (escopo `gift`; sem regra ativa = comissão 0%, decisão pendente de Max).
  Idempotente em duas camadas: `sc_gift_events.idempotency_key` único e o próprio ledger.
- **Ordem 12 — correção de deadlock em operações de duas carteiras**: a auditoria reproduziu (ver
  seção 7) um deadlock real do Postgres quando duas transações concorrentes movem dinheiro em
  sentido oposto entre as mesmas duas carteiras (ex.: A manda presente pra B ao mesmo tempo que B
  manda pra A) — cada transação trava sua própria carteira primeiro e espera a outra, em ordem
  invertida. Corrigido com `sc_private.sc_wallet_lock_pair(user_a, user_b)`: trava as duas
  carteiras sempre na mesma ordem global (por uuid) antes de qualquer débito/crédito, chamada no
  início de `sc_send_gift` e `sc_charge_private_broadcast_minute`. Validado com 10 rodadas de
  presentes concorrentes em sentido oposto, zero erros.
- **Ordem 12 — interruptor de emergência**: toda chamada a `sc_private.sc_wallet_apply_entry`
  (ponto único por onde toda movimentação de carteira passa) e a `sc_process_payment_webhook_event`
  checa `sc_financial_system_config.suspended` primeiro (ver seção 5). Com o sistema suspenso,
  recarga, presente, cobrança por minuto, repasse e processamento de webhook são recusados com
  `55000`.

## 3. Cobranças e repasses (Etapa 3)

Nenhum provedor contratado — `sc_payment_providers` fica vazia. O desenho é agnóstico de
provedor:

- `sc_payment_intents`: uma linha por tentativa de cobrança (`wallet_topup` ou `subscription`),
  `(provider, provider_reference)` único.
- `sc_webhook_events`: todo evento recebido é gravado **antes** de qualquer efeito;
  `(provider, provider_event_id)` único garante que um webhook reenviado (comum em todo PSP)
  nunca é processado duas vezes.
- `sc_process_payment_webhook_event(provider, provider_event_id, provider_reference, new_status,
  payload, amount_cents default null)` — único ponto de entrada para qualquer provedor real no
  futuro: credita a carteira (`wallet_topup`) ou ativa a assinatura (`subscription`, lendo
  `tier`/`period_days` do `metadata` da intenção) quando `succeeded`; registra
  `sc_refunds`/`sc_chargebacks` e estorna a carteira quando `refunded`/`chargeback`. Sem grant a
  anon/authenticated — só a Edge Function do provedor (autenticada com a service role, depois de
  validar a assinatura do webhook do lado dela) deve chamar isto.
  **Ordem 12 — dois defeitos reais corrigidos** (reproduzidos e validados na seção 7):
  1. *Estorno após consumo de créditos*: a versão original sempre tentava estornar o valor cheio
     da intenção da carteira; se o usuário já tinha gastado parte/todo o crédito, o débito batia
     no saldo e a função inteira falhava (`insufficient balance`) — o estorno nunca era
     registrado. Agora `sc_private.sc_wallet_claw_back()` recupera só o que ainda existe na
     carteira (nunca deixa saldo negativo) e grava o valor efetivamente recuperado em
     `clawed_back_cents` (novo, em `sc_refunds`/`sc_chargebacks`); a diferença para `amount_cents`
     é prejuízo visível, não um erro engolido.
  2. *Estorno parcial*: o parâmetro `amount_cents` (novo, opcional) permite estornar uma fração
     da intenção — o status passa a `partially_refunded` (novo valor da coluna `status`) em vez
     de `refunded` até a soma de todos os estornos bem-sucedidos cobrir o valor total; um pedido
     que excederia o restante é recusado. Cada evento de estorno grava sua própria referência no
     extrato (inclui o id do evento de webhook) para que dois estornos parciais sobre a mesma
     intenção nunca sejam confundidos um com o outro pela idempotência.
- `sc_commission_rules` (escopo `gift`/`subscription`/`live_minute`) e `sc_payouts`
  (repasse a anunciante: bruto, comissão, líquido) — staff cria e marca como pago
  (`sc_admin_create_payout`, `sc_admin_mark_payout_paid`).
  **Ordem 12 — dois defeitos reais corrigidos**: a versão original aceitava qualquer
  bruto/comissão digitado por staff sem relação com o que o anunciante de fato acumulou em
  `sc_wallet_ledger` (presente/minuto recebidos), e sem nada impedindo dois repasses para o
  mesmo anunciante no mesmo período. Agora `sc_payouts` tem `unique(advertiser_id, period_start,
  period_end)` (uma segunda chamada para o mesmo período devolve o repasse já existente, sem
  debitar de novo) e a criação do repasse **debita o valor líquido diretamente da carteira do
  anunciante** pela mesma função central de todas as outras operações — se o saldo disponível for
  menor que o pedido, a criação inteira é recusada (`insufficient balance`), nunca gera uma
  obrigação maior do que a plataforma deve de fato.
- `sc_admin_create_payment_intent()` (staff, aal2): só para homologação/simulação enquanto não
  há provedor real — cria uma intenção sem nenhuma chamada de rede a nenhum PSP.

### Provedores — candidatos a avaliar (pendência de Max, nenhum contratado)
O modelo comercial do Secret Company é conteúdo adulto/serviços de acompanhamento — a maioria
dos PSPs brasileiros tradicionais recusa isso nos termos de uso. Candidatos que, por operarem
com conteúdo adulto/creator economy em outros mercados, tendem a aceitar esse perfil de negócio
e merecem contato direto para confirmação explícita por escrito antes de qualquer integração:
processadores especializados em "high-risk"/conteúdo adulto (ex. CCBill, Segpay, Epoch) para
cobrança internacional, e negociação direta com adquirentes/PSPs locais para Pix/boleto no
Brasil — nenhum tem hoje aceite confirmado; **nenhuma integração deve começar sem essa
confirmação por escrito**, para não repetir o risco de um PSP cancelar a conta depois de
operacional.

## 4. Gestão financeira administrativa (Etapa 4) — RPCs para o painel do Codex

Todas staff + aal2 (mesmo padrão de `sc_admin_set_advertiser_tier`), expostas via PostgREST
como qualquer outra RPC do projeto:

| RPC | Para o painel mostrar |
|---|---|
| `sc_admin_financial_overview(since)` | receita, estornos, chargebacks, comissão bruta, repasses pagos/pendentes, assinaturas ativas/vencidas, pagamentos pendentes |
| `sc_admin_subscriptions_list(expired)` | lista de assinaturas ativas ou vencidas |
| `sc_admin_pending_payments()` | intenções de pagamento com `status='pending'` |
| `sc_admin_payouts_list(status)` | repasses por status |
| `sc_admin_refunds_and_chargebacks(since)` | estornos e chargebacks unificados |
| `sc_admin_commission_summary(since)` | comissão por escopo (presentes, repasses) |
| `sc_admin_wallet_statement(user_id, limit)` | extrato de qualquer usuário (suporte/auditoria) |
| `sc_admin_financial_audit_log(since, limit)` | trilha de recargas/ajustes/estornos com ator e referência |
| `sc_admin_financial_reconciliation()` (Ordem 12) | linhas de **divergência** (nunca deveriam aparecer em operação saudável): saldo de carteira que não bate com o extrato, pagamento confirmado sem crédito correspondente, repasse sem débito correspondente, estorno/chargeback não totalmente recuperado |

Não há tabela de auditoria paralela: a trilha vem das próprias tabelas (`created_by`,
`reference_type`/`reference_id`, timestamps), já gravadas no momento de cada operação
staff-only — reaproveita o dado em vez de duplicá-lo.

`sc_admin_financial_overview` ganhou (Ordem 12) duas colunas: `wallet_total_liability_cents`
(soma de todo saldo em carteira de todos os usuários — o que a plataforma "deve" em créditos
ainda não gastos) e `advertiser_payable_unpaid_cents` (ganhos de anunciante — presente/minuto
recebidos — ainda não debitados por nenhum repasse). Nota de leitura: `revenue_cents` reflete
intenções **atualmente** com `status='succeeded'` — uma intenção que foi depois
parcial/totalmente estornada ou sofreu chargeback sai desse total (seu status mudou), o que é o
comportamento desde a Ordem 11; para "receita bruta histórica antes de qualquer estorno", somar
também `partially_refunded`, `refunded` e `chargeback`.

## 5. Procedimentos operacionais (Ordem 12, Etapa 5) — ativação, suspensão e rollback

- **Ativação de cada mecanismo**: já é o padrão desde a Ordem 11 — toda tabela de configuração
  (`sc_live_billing_config`, `sc_payment_providers`, `sc_pricing_config`, `sc_virtual_gifts`,
  `sc_commission_rules`) nasce vazia/`active=false`; ativar é Max/staff chamar a RPC
  `sc_admin_set_*` correspondente com valores reais. Nenhuma mudança de código é necessária para
  "ligar" um recurso.
- **Suspensão de emergência**: `sc_admin_set_financial_suspension(suspended, reason)`
  (staff + aal2, `supabase/migrations/20261230110000_financial_operational_controls.sql`) liga/
  desliga um único interruptor (`sc_financial_system_config.suspended`) checado no ponto central
  por onde toda movimentação de carteira e todo processamento de webhook passa — uma única
  chamada bloqueia recarga, presente, cobrança por minuto, repasse e webhook ao mesmo tempo, sem
  precisar desligar cada tabela de configuração uma a uma nem fazer deploy.
  `sc_financial_system_status()` (público, só o booleano) permite ao frontend do Codex mostrar um
  aviso de manutenção antes de tentar uma operação que será recusada;
  `sc_admin_financial_system_status()` (staff) devolve também o motivo e quem/quando suspendeu.
- **Rollback das seis migrations novas (Etapas 2-5 + a expansão de planos da Etapa 1)**: nenhuma
  delas foi aplicada em produção, então reverter hoje é simplesmente não aplicar o arquivo. Depois
  de aplicadas, reverter uma configuração pontual (uma tarifa errada, um provedor ativado por
  engano) é sempre a mesma RPC administrativa que a criou — nunca uma migration nova. E qualquer
  operação que falhe no meio do caminho desfaz 100% do que tentou fazer (atomicidade transacional
  do Postgres): nenhuma linha fica "meio aplicada", o que já foi confirmado nos testes de saldo
  insuficiente da seção 7.
- **Rollback específico de `20261228130100_plan_tier_expansion_for_financial_backend.sql`
  (Ordem 14)**: esta é a única migration deste contrato que se soma a algo **já aplicado** em
  produção (`20261228130000`). Se precisar desfazer só a expansão, preservando o schema de dois
  tiers que já está em produção: `drop table if exists public.sc_pricing_config;`,
  `drop function if exists public.sc_admin_set_pricing`, `sc_public_pricing`, `sc_cancel_my_plan`,
  `sc_admin_cancel_advertiser_plan`, `sc_admin_renew_advertiser_plan`; recriar
  `sc_my_plan()`/`sc_admin_set_advertiser_tier` com as assinaturas antigas (presentes no arquivo
  restaurado `20261228130000`); `alter table public.sc_advertiser_plan drop column status,
  drop column cancel_at_period_end, drop column canceled_at, drop column auto_renew, drop
  constraint sc_advertiser_plan_tier_fkey, add constraint sc_advertiser_plan_tier_check check
  (tier in ('gratuito','premium'));` e o equivalente em `sc_plan_media_quota`. Seguro mesmo com
  dados reais, porque toda coluna/tabela adicionada é descartável sem tocar `user_id`/`tier`
  originais — testado na seção 7, cenário 15 (inserção simulada antes da expansão, inalterada
  depois dela).

## 6. Decisões comerciais pendentes de Max (nenhuma assumida nesta rodada)

- Preços de `basico`/`premium`/`destaque` por período (`sc_pricing_config` fica com
  `price_cents = null`).
- Tarifa por minuto de transmissão privada (`sc_live_billing_config.active = false`).
- Catálogo e preço dos presentes virtuais (`sc_virtual_gifts` vazia).
- Percentual de comissão da plataforma por escopo (`sc_commission_rules` vazia — comissão
  efetiva é 0% em todo lugar até Max definir).
- Como a assinatura "Destaque" se relaciona com o pool de 20 posições de vitrine
  (`home_featured_position`) — hoje continuam desacoplados por decisão técnica, não comercial.
- Qual(is) provedor(es) de pagamento contratar (seção 3) — nenhum tem aceite confirmado do
  modelo de negócio do Secret Company.
- Moeda além de BRL, se houver.

## 7. Evidência de homologação (Ordens 11, 12, 13 e 14)

Ambiente: container Docker descartável `postgres:17` oficial, schema `auth`/`sc_is_staff()`
simulados via `current_setting` (sem Supabase Auth real), removido ao final de cada rodada.
Nenhum dado real, nenhuma gravação em produção. As sete migrations (incluindo a correção de
causa raiz da Ordem 14) foram aplicadas juntas, nesta ordem, sem nenhum erro.

### Cenários da Ordem 11 (regressão confirmada nesta auditoria)
1. **Plano**: concessão → consulta (`sc_my_plan`) → renovação → autocancelamento
   (`cancel_at_period_end=true`, acesso mantido) → expiração forçada → `effective_tier` cai para
   `gratuito` sozinho. Tier inválido rejeitado (`invalid tier`).
2. **Carteira**: recarga simulada; recarga **duplicada com a mesma referência não dobrou o
   saldo** (idempotência confirmada); ajuste que levaria a saldo negativo **rejeitado**
   (`insufficient balance`).
3. **Presentes**: envio debita o remetente e credita o destinatário já líquido da comissão
   configurada (10% no teste); **reenvio com a mesma `idempotency_key` não cobrou nem creditou de
   novo**; presente para si mesmo **rejeitado**.
4. **Transmissão privada**: tarifa por minuto cobrada uma vez por `room_id:minute_index`; **retry
   do mesmo minuto não cobrou de novo** (reconfirmado com duas chamadas idênticas: 2 lançamentos
   no extrato, não 4).
5. **Webhook de pagamento**: intenção de recarga confirmada via webhook creditou a carteira;
   **reenvio do mesmo evento não creditou de novo**; intenção de assinatura confirmada via
   webhook ativou o tier/vigência corretos a partir do `metadata`.
6. **Relatórios administrativos**: as RPCs da Etapa 4 retornaram dados consistentes com os
   cenários acima; chamada por um usuário sem `aal2`/staff **rejeitada** em todas.

### Cenários novos da Ordem 12 — defeitos reais reproduzidos e corrigidos
7. **Deadlock de concorrência (achado real)**: duas transações travando as carteiras A e B em
   ordem invertida (exatamente o padrão de `sc_send_gift`/`sc_charge_private_broadcast_minute`
   antes da correção) produziram, de fato, `ERROR: deadlock detected` do Postgres ao serem
   executadas concorrentemente. Após a correção (`sc_private.sc_wallet_lock_pair`, trava as duas
   carteiras sempre na mesma ordem global), **10 rodadas de presentes concorrentes em sentido
   oposto (A→B e B→A simultâneos) rodaram sem nenhum erro**; saldos finais conferidos
   matematicamente (cada lado: -10×500 enviados +10×450 líquidos recebidos = -500, de 10000 para
   9500 nos dois usuários).
8. **Estorno após consumo de créditos (achado real)**: usuário recarregou 3000, gastou 2500 em
   presentes (saldo restante 500), depois chegou um chargeback do valor **cheio** (3000) via
   webhook. Antes da correção isso teria falhado inteiro (`insufficient balance`) sem registrar
   nada; com a correção, o chargeback foi registrado (`amount_cents=3000`,
   `clawed_back_cents=500`, saldo foi a zero) e o prejuízo não recuperável (2500) ficou visível —
   confirmado depois na conciliação (item 10).
9. **Estorno parcial (achado real, recurso novo)**: sobre uma intenção de 4000, dois estornos
   parciais sequenciais de 1000 e depois 1500 foram processados corretamente como eventos
   distintos (status `partially_refunded` em ambos, dois registros separados em `sc_refunds` com
   os valores certos); uma terceira tentativa de estornar 2000 (mais que o restante de 1500) foi
   **rejeitada**.
10. **Repasse — teto de saldo e idempotência (achados reais)**: pedido de repasse maior que o
    saldo disponível do anunciante **rejeitado** (`insufficient balance`), sem deixar nenhuma
    linha órfã em `sc_payouts` (confirmado por contagem = 0 após a rejeição); repasse dentro do
    saldo criado normalmente e debitado da carteira; **repetir a mesma chamada para o mesmo
    período devolveu o mesmo id, sem debitar de novo** (idempotência por
    `unique(advertiser_id, period_start, period_end)`).
11. **Conciliação (`sc_admin_financial_reconciliation`, recurso novo)**: depois dos cenários
    acima, a RPC voltou exatamente uma divergência real e esperada (`chargeback_shortfall` de
    2500, referente ao cenário 8) e nenhuma falsa divergência nos outros três tipos de checagem —
    confirmando que o detector fica silencioso em estado saudável e aponta só problemas reais.
12. **Interruptor de emergência (recurso novo)**: com o sistema suspenso
    (`sc_admin_set_financial_suspension(true, ...)`), uma recarga e um envio de presente foram
    **ambos recusados** (`55000`); um usuário comum tentando desativar a suspensão foi
    **rejeitado** (`42501`); staff reativou e um presente voltou a funcionar normalmente.
13. **Bug de SQL encontrado e corrigido durante esta própria auditoria**:
    `sc_admin_financial_reconciliation` tinha uma coluna `amount_cents` ambígua (mesmo padrão de
    bug já visto e corrigido na Ordem 11 em `sc_admin_commission_summary`) — corrigido
    qualificando a referência à tabela antes de qualquer commit.

### Cenário de integração completa da Ordem 13 (todas as peças juntas, não isoladas)

14. **Ponta a ponta, um único fluxo coerente, tudo via simulador** (nenhuma chamada de rede,
    nenhum valor comercial real):
    - Staff configura comissão de presente (10%), comissão de transmissão privada (20%) e
      tarifa de transmissão (50/min) — valores só de teste, nunca aplicados de verdade.
    - `sc_admin_simulate_payment` confirma na hora uma **assinatura** premium de 30 dias para o
      anunciante A → `sc_advertiser_plan` gravou `tier='premium'`, `status='active'`,
      `tier_expires_at` 30 dias à frente.
    - `sc_admin_simulate_payment_intent` + `sc_admin_simulate_payment_outcome` (em dois passos,
      simulando o caso assíncrono real) confirmam uma **recarga** de 10000 para o viewer B.
    - B manda 2 **presentes** de 500 para A (comissão 10% = 100 retidos, A recebe 900 líquidos).
    - A transmite 5 **minutos** privados pagos por B a 50/minuto (comissão 20% = 50 retidos no
      total, A recebe 200 líquidos) — usando a correção do achado acima.
    - Staff cria um **repasse** de 1100 (exatamente 900+200, o que A acumulou) e marca como
      pago — debita a carteira de A a zero, sem exceder o saldo disponível (correção da Ordem
      12, agora validada dentro de um fluxo real de ponta a ponta).
    - Um **chargeback** do valor cheio da recarga de B (10000) chega depois de B já ter gastado
      1250 em presentes — recupera só os 8750 restantes (`clawed_back_cents=8750`), registra o
      prejuízo de 1250 não recuperável.
    - `sc_admin_financial_overview`, `sc_admin_commission_summary` (mostrando corretamente os
      três escopos — `gift`=100, `payout`=0, `live_minute`=50) e
      `sc_admin_financial_reconciliation`/`sc_admin_financial_alerts` (mostrando exatamente o
      prejuízo de 1250 do chargeback e nenhuma falsa divergência) bateram com a conta feita à
      mão em todos os valores.
    - Uma chamada sem `aal2`/staff ao simulador foi **rejeitada** (`42501`).

Nenhuma migration foi aplicada em nenhum ambiente além destes containers descartáveis, todos
removidos ao final.

### Cenários da Ordem 14 — correção de causa raiz e fechamento

15. **Reprodução do conflito, correção e preservação de dados**: em container descartável,
    aplicado `20261228130000` (restaurado, igual à produção) e inserida uma linha simulando um
    anunciante já existente (`tier='premium'`, `tier_expires_at` em 10 dias) mais uma linha de
    quota para `premium` — exatamente o estado hipotético de produção antes da correção. Em
    seguida aplicado `20261228130100` (expansão): sucesso sem erro, e a linha simulada manteve
    `user_id`/`tier`/`tier_expires_at` inalterados, com os novos campos corretos por default
    (`status='active'`, `cancel_at_period_end=false`, `canceled_at=null`, `auto_renew=true`).
    Reaplicar `20261228130100` uma segunda vez (idempotência) não produziu erro. As quatro linhas
    de `sc_plan_tiers` (`gratuito`/`basico`/`premium`/`destaque`) e a FK de `sc_plan_media_quota`
    confirmadas. Em seguida aplicadas, na mesma base, as cinco migrations financeiras restantes
    (incluindo `20261229092000_media_quota_status_rpc.sql`, pré-existente) sem nenhum erro.
16. **Compatibilidade de ponta a ponta com o cliente do Codex**: usando
    `assets/js/financial-client.mjs` (commit `1b166ec`) real, sem nenhuma adaptação, contra a
    base do cenário 15: as 18 consultas nomeadas em `reads` (mais `sc_is_staff`, chamada
    implicitamente por `authorize()` em toda leitura pessoal/administrativa — 19 no total) e as
    três RPCs do simulador responderam sem erro de assinatura/tipo. `sc_my_plan()` devolveu as
    sete colunas esperadas pelo cliente, inclusive para o anunciante com o plano simulado
    pré-existente (`effective_tier='premium'`). Uma assinatura `destaque` de 30 dias via
    `sc_admin_simulate_payment_intent`+`sc_admin_simulate_payment_outcome` (fluxo assíncrono em
    duas etapas) atualizou corretamente `sc_my_plan()` do titular; uma recarga via
    `sc_admin_simulate_payment` (atalho de uma chamada) creditou o valor exato na carteira do
    destinatário. 21 verificações, nenhuma falha. O teste de unidade puro do Codex
    (`tests/financial-client.test.mjs`, sem banco) também foi executado isoladamente e passou
    (6/6) — confirma que nenhuma mudança deste lado quebra a validação própria do cliente.

## 8. Simulador de pagamentos para homologação integral (Ordem 13, Etapa 2)

`supabase/migrations/20261231100000_financial_payment_simulator.sql`. Não é um caminho
paralelo "de mentira": orquestra as mesmas RPCs reais (`sc_admin_create_payment_intent`,
`sc_process_payment_webhook_event`) com um provedor fixo `simulator` (sandbox,
auto-provisionado) — homologar com o simulador exercita exatamente o mesmo código que qualquer
provedor real vai usar depois (webhook idempotente, estorno/chargeback com claw-back, ativação
de assinatura), sem nenhuma chamada de rede.

| RPC (staff + aal2) | Uso |
|---|---|
| `sc_admin_simulate_payment_intent(user_id, purpose, amount_cents, metadata)` | Cria a intenção simulada (estado `pending`), para testar o caso assíncrono |
| `sc_admin_simulate_payment_outcome(intent_id, outcome, amount_cents default null)` | Confirma o desfecho depois (`succeeded`/`failed`/`refunded`/`chargeback`); `amount_cents` permite estorno parcial |
| `sc_admin_simulate_payment(user_id, purpose, amount_cents, outcome default 'succeeded', metadata)` | Atalho: cria e confirma na mesma chamada, para o caso comum |

## 9. Alertas financeiros (Ordem 13, Etapa 4)

`sc_admin_financial_alerts()` (staff + aal2): reaproveita `sc_admin_financial_reconciliation()`
(nenhuma divergência é recalculada duas vezes) e acrescenta dois sinais puramente operacionais —
nenhum depende de preço, tarifa ou comissão:

| severity | alert_type | Condição |
|---|---|---|
| `critical` | `system_suspended` | Sistema financeiro em suspensão de emergência (§5) |
| `critical` | (qualquer `check_type` de `sc_admin_financial_reconciliation`) | Ver §4 |
| `warning` | `payment_intent_stuck_pending` | Intenção de pagamento pendente há mais de 24h |
| `warning` | `payout_stuck_pending` | Repasse pendente há mais de 7 dias |

## 10. Referência consolidada de RPCs financeiras (Ordem 13, Etapa 1)

Todas expostas via PostgREST, igual a qualquer outra RPC do projeto. "Caller" é quem tem grant
de execução — a checagem de staff/aal2 (quando aplicável) acontece dentro da função, não no
grant. `55000` = recusado por configuração/estado (ex.: sistema suspenso, tarifa não
configurada); `42501` = não autorizado; `22023` = entrada inválida; `23514` = violaria uma
restrição de integridade (ex.: saldo insuficiente).

| RPC | Caller | O que faz |
|---|---|---|
| `sc_my_plan()` | authenticated | Plano do próprio usuário + `effective_tier` |
| `sc_cancel_my_plan()` | authenticated | Autocancelamento (não renovar) |
| `sc_public_pricing()` | anon/authenticated | Preços ativos e configurados (vazio até Max definir) |
| `sc_admin_set_advertiser_tier(user_id, tier, expires_at, auto_renew)` | staff+aal2 | Concede/altera plano |
| `sc_admin_renew_advertiser_plan(user_id, period_days)` | staff+aal2 | Estende vigência |
| `sc_admin_cancel_advertiser_plan(user_id, immediate)` | staff+aal2 | Cancela (na hora ou só não renovar) |
| `sc_admin_set_pricing(tier, period_days, price_cents, active, currency)` | staff+aal2 | Define preço (pendente de Max) |
| `sc_financial_system_status()` | anon/authenticated | Só o booleano de suspensão (para UI de manutenção) |
| `sc_admin_financial_system_status()` | staff+aal2 | Suspensão + motivo + quem/quando |
| `sc_admin_set_financial_suspension(suspended, reason)` | staff+aal2 | Liga/desliga o interruptor de emergência |
| `sc_wallet_balance()` | authenticated | Saldo do próprio usuário |
| `sc_wallet_statement(limit, before_id)` | authenticated | Extrato do próprio usuário |
| `sc_admin_wallet_topup(user_id, amount_cents, reference_id, note)` | staff+aal2 | Recarga manual (homologação/correção) |
| `sc_admin_wallet_adjust(user_id, amount_cents, reference_id, note)` | staff+aal2 | Ajuste manual (positivo ou negativo) |
| `sc_admin_set_live_billing(rate_cents_per_minute, active)` | staff+aal2 | Tarifa de transmissão privada (pendente de Max) |
| `sc_charge_private_broadcast_minute(room_id, minute_index, payer_id, host_id)` | **service_role apenas** (sem grant a cliente) | Cobrança por minuto, chamada só pelo backend |
| `sc_public_gifts()` | anon/authenticated | Catálogo de presentes ativos |
| `sc_admin_set_gift(slug, name, price_cents, active)` | staff+aal2 | Cadastra/edita presente (pendente de Max) |
| `sc_send_gift(recipient_id, gift_slug, idempotency_key)` | authenticated | Envia presente |
| `sc_admin_set_payment_provider(id, label, mode, active)` | staff+aal2 | Cadastra provedor (nenhum real hoje) |
| `sc_admin_set_commission_rule(scope, commission_bps, active)` | staff+aal2 | Comissão por escopo (pendente de Max) |
| `sc_process_payment_webhook_event(provider, event_id, reference, status, payload, amount_cents)` | **service_role apenas** (sem grant a cliente) | Único ponto de entrada de webhook de PSP |
| `sc_admin_create_payment_intent(user_id, purpose, amount_cents, provider, reference, metadata)` | staff+aal2 | Cria intenção manual (homologação) |
| `sc_admin_create_payout(advertiser_id, period_start, period_end, gross_cents, commission_cents)` | staff+aal2 | Cria repasse (idempotente por período, limitado ao saldo) |
| `sc_admin_mark_payout_paid(payout_id)` | staff+aal2 | Marca repasse como pago |
| `sc_admin_simulate_payment_intent/_outcome/_payment(...)` | staff+aal2 | Simulador (§8) |
| `sc_admin_financial_overview(since)` | staff+aal2 | Visão geral consolidada |
| `sc_admin_subscriptions_list(expired)` | staff+aal2 | Assinaturas ativas/vencidas |
| `sc_admin_pending_payments()` | staff+aal2 | Pagamentos pendentes |
| `sc_admin_payouts_list(status)` | staff+aal2 | Repasses por status |
| `sc_admin_refunds_and_chargebacks(since)` | staff+aal2 | Estornos e chargebacks unificados |
| `sc_admin_commission_summary(since)` | staff+aal2 | Comissão por escopo (gift/payout/live_minute) |
| `sc_admin_wallet_statement(user_id, limit)` | staff+aal2 | Extrato de qualquer usuário |
| `sc_admin_financial_audit_log(since, limit)` | staff+aal2 | Trilha de recargas/ajustes/estornos |
| `sc_admin_financial_reconciliation()` | staff+aal2 | Divergências (§4) |
| `sc_admin_financial_alerts()` | staff+aal2 | Alertas (§9) |

## 11. Sequência de implantação, backup, validação e rollback (Ordem 13, Etapa 5; corrigida na
Ordem 14)

Esta seção é o roteiro para quando Max autorizar a aplicação em produção — nada aqui foi
executado fora do container isolado desta auditoria.

**0. `20261228130000_plan_tier_quota_infrastructure.sql` já está em produção.** Confirmado por
introspecção direta do schema vivo nesta rodada (Ordem 14) — não aplicar de novo (o arquivo no
repositório foi restaurado ao conteúdo exato já aplicado, exatamente para que uma tentativa de
reaplicação seja inofensiva/idempotente do ponto de vista de conteúdo, mas a ferramenta de
migration do Supabase deve reconhecê-la como já aplicada e pulá-la). A sequência real de
implantação começa em `20261228130100`.

**1. Backup antes de aplicar.** Snapshot do projeto Supabase (point-in-time recovery já ativo,
ou `pg_dump` manual do schema `public` antes da janela) — nenhuma das 7 migrations desta etapa
(`20261228130100` em diante) apaga tabela existente; a única que faz `ALTER` sobre dado já em
produção é `20261228130100` (adiciona colunas com default em `sc_advertiser_plan`/
`sc_plan_media_quota`, troca `CHECK` por `FOREIGN KEY` sem remover nenhuma linha) — validada com
dados simulados pré-existentes na seção 7, cenário 15. As demais só criam tabelas/funções novas e
estendem 3 funções já existentes (`sc_charge_private_broadcast_minute`,
`sc_process_payment_webhook_event`, `sc_admin_create_payout`) e 1 `CHECK`
(`sc_payment_intents.status`, novo valor `partially_refunded`) — risco de perda de dado é baixo,
mas o backup é a rede de segurança caso algo além do previsto apareça em produção.

**2. Ordem de aplicação** (igual à ordem de timestamp dos arquivos, nunca pular nem inverter;
`20261228130000` fica de fora por já estar aplicada — ver passo 0):
`20261228130100` → `20261229092000` (já existente, sem relação com esta auditoria, só citada para
não quebrar a sequência real do repositório) → `20261230110000` → `20261230120000` →
`20261230130000` → `20261230140000` → `20261231100000`.

**3. Validação pós-aplicação** (smoke test, antes de liberar para o Codex):
- `select sc_financial_system_status();` → `false` (nada suspenso).
- `select * from sc_public_pricing();` / `select * from sc_public_gifts();` → vazios (nenhum
  valor comercial vazou para produção).
- `select sc_admin_simulate_payment(<um user_id de teste>, 'wallet_topup', 100, 'succeeded');`
  seguido de `select sc_wallet_balance()` (como esse usuário) → confirma o fluxo ponta a ponta
  funcionando em produção, com 1 real (100 centavos) de crédito **simulado**, nunca uma cobrança
  real.
- `select * from sc_admin_financial_reconciliation();` e `select * from
  sc_admin_financial_alerts();` → vazios.
- Reverter o crédito de teste acima com `sc_admin_wallet_adjust` (mesmo valor negativo,
  referência diferente) para não deixar nenhum saldo de teste "sujando" a conta de um usuário
  real.

**4. Rollback.** Como nada disto está em produção ainda (exceto `20261228130000`, já aplicada
antes da Ordem 11 — ver passo 0), hoje "reverter" é só não aplicar o arquivo. Depois de aplicado,
três situações diferentes:
- *Configuração errada* (tarifa, comissão, provedor ativado por engano): sempre a mesma RPC
  administrativa que a criou — nunca uma migration nova.
- *Precisar desfazer só `20261228130100`* (a expansão de planos, a única que altera algo já em
  produção): procedimento específico, com preservação de dado, na seção 5.
- *Precisar desfazer a partir de `20261230110000`* (as cinco migrations puramente financeiras,
  cenário extremo, não esperado): como elas só adicionam objetos novos e estendem funções (nunca
  removem ou alteram dado existente), reverter é `DROP FUNCTION`/`DROP TABLE` na ordem inversa
  dos arquivos — nenhuma delas tem dependência de volta para o schema anterior à Ordem 11. Antes
  de qualquer `DROP`, suspender o sistema (`sc_admin_set_financial_suspension(true, 'rollback')`)
  para garantir que nenhuma
  operação financeira está em voo.

**5. Suspensão de emergência** (já implementada na Ordem 12, §5): é o primeiro passo de qualquer
incidente em produção, antes de investigar ou reverter qualquer coisa — para a movimentação
sem precisar de deploy.
