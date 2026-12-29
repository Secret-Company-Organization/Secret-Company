# Preparação da pré-produção integrada (#66, Ordem 19)

Base: backend `4cf64b7`, frontend `3ab7157`, homologação financeira concluída na Ordem 18
(`docs/v33-financial-closure-and-codex-contract.md`), cuja própria limitação registrada —
"o laboratório não valida desafio MFA real nem transporte PostgREST em rede" — é o ponto de
partida direto desta ordem. Este documento consolida os itens 1–6 da Ordem 19 e substitui, como
checklist único de liberação comercial, o §8 de `docs/v32-financial-production-readiness.md`.

## 1. Ambiente integrado de homologação (item 1)

Stack local real subida via Supabase CLI (`npx -y supabase start`, CLI 3.8.0, stack estável
padrão — não a stack experimental), 100% local/gratuita (imagens Docker `public.ecr.aws/
supabase/*`), isolada da produção: Postgres 17 + GoTrue (Auth) + PostgREST + Realtime +
Storage + Studio + Kong + postgres-meta, com a cadeia completa de 81 migrations do repositório
real (não um subconjunto financeiro isolado como nos testes das Ordens 11–18). Ambiente descartado
ao final desta ordem; nenhum custo, nenhuma rede externa, nenhuma credencial real.

Isto é qualitativamente diferente de toda validação financeira anterior (Ordens 11–18): aquelas
usavam `psql` direto num container Postgres descartável, com `set test.uid`/`set test.aal`
simulando `auth.uid()`/`auth.jwt()` por variável de sessão — nunca um JWT real emitido por GoTrue,
nunca uma chamada HTTP real ao PostgREST. Esta ordem é a primeira a validar contra o transporte
real.

### Gaps de reprodutibilidade descobertos ao reaplicar as 81 migrations do zero

Reaplicar a cadeia completa (não só o subconjunto financeiro) expôs 3 pontos onde o histórico de
migrations rastreadas não é suficiente, sozinho, para reconstruir o schema a partir de um banco
vazio — todos são drift de produção pré-existente, de sessões anteriores, **não** introduzidos
nesta ordem, e **fora do escopo financeiro** desta ordem para corrigir no repositório real:

1. `20261121051910_restrict_internal_rls_event_trigger_execute.sql` referencia
   `public.rls_auto_enable()`, função interna da plataforma hospedada do Supabase, inexistente no
   stack local — o próprio arquivo já se identifica como reconstrução ("Already live; do not
   reapply", ver `docs/migrations-reconciliation-45.md`).
2. `20261126175136_companion_panel_availability_and_conversation_access.sql` faz `alter policy`
   em `messages_participant_send` (tabela `sc_conversation_messages`) e `conversation_subscriber_
   create` (`sc_conversations`) — políticas cujo `create policy` original nunca existiu em nenhuma
   migration rastreada nem no ledger remoto. **Já documentado** no cabeçalho de
   `20261126170000_reconstitute_chat_core_tables.sql` e em `docs/v30-integration-contract.md`
   §9 — gap conhecido, confirmado novamente aqui por quem tentou reaplicar do zero.
3. **Novo nesta ordem**: as 5 tabelas `sc_subscriber_favorites`, `sc_subscriber_notifications`,
   `sc_subscriber_preferences`, `sc_subscriber_saved_searches` e `sc_subscriber_tickets` não têm
   `create table` em nenhuma migration rastreada — `20261220224315_least_privilege_default_tables.
   sql` já assume sua existência para fazer `revoke`/`grant`, e `20261225010000_support_center_
   queues_and_replies.sql` já assume colunas (`status`, `user_id`, `subject`, `message`,
   `updated_at`) em `sc_subscriber_tickets`. Mesma classe de drift dos itens 1–2, nunca antes
   detectada porque nenhuma ordem anterior tentou reaplicar a cadeia inteira do zero.

Os 3 pontos foram contornados **somente na cópia descartável usada nesta ordem** (stubs mínimos e
neutralização do `revoke` órfão) — nenhum arquivo real do repositório foi alterado nesta ordem.

**Resolvido na Ordem 20** (`docs/v35-commercial-admin-autonomy-contract.md` §6): os 3 pontos
ganharam migration real no repositório (`20261121051900`, `20261126170500`, `20261220224310`),
cada uma guardada por `if not exists`/checagem em `pg_policies`, confirmadas no-op em produção
(onde os objetos já existem) e suficientes para um replay completo do zero — validado na própria
Ordem 20 com as 85 migrations (81 anteriores + as 3 de reconciliação + a de autonomia comercial)
aplicadas em sequência, sem erro, num stack Supabase local real.

## 2. Validação real de PostgREST, autenticação, permissões, RLS e MFA (item 2)

Script Node (`fetch` nativo, sem dependências, TOTP implementado com `node:crypto` puro) contra o
stack do item 1, usando as chaves demo locais impressas por `supabase start` (públicas, iguais em
qualquer projeto Supabase local — não são segredo de produção). 12 verificações, todas aprovadas:

1. GoTrue emite um JWT real para um usuário recém-criado (`aal1`).
2. `service_role` insere em `sc_staff` via PostgREST real (não `psql`).
3. **Achado relevante**: `anon` não recebe nem um conjunto vazio por RLS em `sc_staff` — recebe
   `401`/`42501` "permission denied", porque `20261220224315_least_privilege_default_tables.sql`
   não concede privilégio nenhum a `anon` nesta tabela. Mais forte que RLS sozinho (bloqueio na
   camada de GRANT, antes mesmo do RLS ser avaliado) — confirma, contra o transporte real, que o
   endurecimento das Issues #6/#7 funciona como desenhado.
4. Usuário `authenticated` marcado como staff lê `sc_staff` normalmente.
5. `sc_admin_financial_overview()` **rejeita** o mesmo usuário staff em `aal1` real (`403`).
6. Enroll real de fator TOTP via GoTrue (`POST /auth/v1/factors`).
7. Challenge real do fator (`POST /auth/v1/factors/{id}/challenge`).
8. Verify real com código TOTP calculado localmente (RFC 6238, HMAC-SHA1) devolve uma nova sessão.
9. O novo JWT carrega `aal2` de fato (claim real emitida por GoTrue, `amr: [totp, password]`) —
   não um valor fabricado.
10. `sc_admin_financial_overview()` **aceita** o mesmo usuário staff com o JWT `aal2` real.
11. Usuário autenticado não-staff continua bloqueado por RLS em `sc_staff` mesmo com REST real.
12. Usuário autenticado não-staff é rejeitado pela RPC financeira mesmo que tivesse `aal2`.

Conclusão: a cadeia `sc_is_staff()` + `auth.jwt()->>'aal' = 'aal2'`, usada por toda RPC
administrativa financeira desde a Ordem 11, foi confirmada pela primeira vez contra autenticação,
PostgREST e MFA reais — não apenas contra o stub de variável de sessão usado nas Ordens 11–18.
Nenhuma regressão encontrada.

## 3–4. Configuração comercial — administrável pelo painel sem alterar código? (itens 3 e 4)

Nenhum valor comercial foi fixado nesta ordem (preço, comissão, quota, posição) — apenas
verificação de que o mecanismo de configuração existe e é alcançável pelo painel Administrativo
via PostgREST com uma sessão `authenticated` staff+`aal2` (o único padrão de acesso que o painel
usa em todo o projeto; não existe, e não deveria existir, uma rota de backend própria com
`service_role`).

| Parâmetro comercial | RPC/tabela | Concedida a `authenticated`? | staff+`aal2` interno? | Administrável sem alterar código? |
|---|---|---|---|---|
| Planos/tiers (gratuito, premium) | `sc_admin_set_advertiser_tier`, `sc_plan_tiers` | Sim | Sim | **Sim** |
| Preços e períodos de assinatura | `sc_admin_set_pricing` / `sc_pricing_config` | Sim | Sim | **Sim** |
| Créditos/carteira (saldo, ajuste) | `sc_admin_wallet_topup`, `sc_admin_wallet_adjust` | Sim | Sim | **Sim** |
| Presentes virtuais | `sc_admin_set_gift` | Sim | Sim | **Sim** |
| Comissões | `sc_admin_set_commission_rule` | Sim | Sim | **Sim** |
| Tarifa/minuto de transmissão privada | `sc_admin_set_live_billing` | Sim | Sim | **Sim** |
| **Posições de Destaque (home featured)** | `sc_assign_home_featured` | **Não** — revogada de `public, anon, authenticated`; concedida só a `service_role` | Não verifica staff/`aal2` internamente (depende inteiramente da concessão) | **Não** — o painel Administrativo (sessão `authenticated`) não consegue chamar esta RPC hoje; precisaria de um proxy privilegiado inexistente ou de uma migration nova que a conceda a `authenticated` com checagem interna de staff+`aal2`, no mesmo padrão de todas as outras acima |
| **Número de posições e durações de Destaque** (1–20 posições; 7/14/21/30 dias) | `CHECK` em `sc_public_listings.home_featured_position` e lista fixa `p_days in (7,14,21,30)` dentro de `sc_assign_home_featured` | — | — | **Não** — limites fixos em `CHECK`/PL/pgSQL; mudar a quantidade de posições ou as durações oferecidas exige uma migration nova, não uma ação do painel |
| **Quotas de mídia por plano** (`max_photos`/`max_videos`) | `sc_plan_media_quota` | Revogada de `anon, authenticated`; nenhuma RPC de escrita existe | — | **Não** — tabela intencionalmente vazia desde a criação (`20261228130000`), sem nenhuma RPC administrativa para popular ou editar; hoje só é editável por migration ou escrita direta com `service_role` |

Dois achados novos desta ordem (Destaque e quotas de mídia) não haviam sido auditados em nenhuma
ordem anterior — confirmado por busca no histórico de migrations e nos docs v30–v33, que cobrem
preços/comissões/carteira/presentes em detalhe mas não mencionam Destaque nem quotas de mídia.

## 5. Procedimento definitivo de implantação, backup, validação e rollback (item 5)

> **Atualizado pela Ordem 22:** a sequência passa a 16 migrations e o procedimento executável/checklist final estão em `docs/v36-release-runbook-and-checklist.md`.

Substitui e consolida `docs/v30-financial-integration-contract.md` §11 e `docs/v32-financial-
production-readiness.md` §7. Confirmado por leitura direta do projeto real (`mqtzyuusvninahljvvwf`,
`list_migrations`, somente leitura) em 2026-12-28: a última migration aplicada em produção é
`20261227230728_demo_catalog_public_badge_grants` (equivalente ao arquivo local
`20261230100000_demo_catalog_public_badge_grants.sql` — nomes de arquivo locais e remotos
divergem por reconciliação, nomes de migration não). **Nenhuma migration financeira está em
produção.**

1. **Backup**: snapshot do banco real antes de qualquer aplicação (procedimento padrão do
   projeto, fora deste repositório).
2. **Sequência de aplicação** (atualizada pela Ordem 20: 15 migrations ainda não aplicadas — as
   11 já confirmadas mais 4 novas — na ordem abaixo):
   1. `20261121051900_reconcile_rls_auto_enable_stub.sql` — reconciliação (Ordem 20, item 6);
      **no-op em produção** (a função real já existe lá; o `if not exists` nunca dispara).
   2. `20261126170500_reconcile_chat_participant_policies.sql` — reconciliação; **no-op em
      produção** (as duas políticas já existem lá).
   3. `20261220224310_reconcile_subscriber_tables_schema.sql` — reconciliação; **no-op em
      produção** (as 5 tabelas já existem lá com este schema, confirmado por introspecção direta
      na Ordem 20).
   4. `20261223150000_prontoid_verification.sql` — cria a infraestrutura; **não ativa** o
      ProntoID (ativação é decisão comercial separada, continua bloqueada por esta e por toda
      ordem anterior).
   5. `20261227110000_harden_search_path_specialty_gate.sql`
   6. `20261228130100_plan_tier_expansion_for_financial_backend.sql` — altera dado real existente
      (`sc_advertiser_plan`/`sc_plan_media_quota`); as demais só criam objetos novos ou são no-op.
   7. `20261230110000_financial_operational_controls.sql`
   8. `20261230120000_financial_wallet_credits.sql`
   9. `20261230130000_financial_billing_payouts.sql`
   10. `20261230140000_financial_admin_reporting.sql`
   11. `20261231100000_financial_payment_simulator.sql`
   12. `20261231110000_financial_provider_manager.sql`
   13. `20261231120000_financial_consolidation_and_production_readiness.sql`
   14. `20261231130000_financial_closure_and_production_blockers.sql`
   15. `20261231140000_commercial_admin_autonomy.sql` — RPCs/tabelas da Ordem 20 (Destaque, quotas
       de mídia, preços v2, descontos, pacotes de crédito, regras de saque, histórico unificado);
       aditiva, nenhum valor comercial fixado.
   Diferente dos 22 arquivos de `docs/migrations-reconciliation-45.md` (puramente documentais,
   **nunca** devem ser enviados a produção), os 3 primeiros desta lista foram escritos para serem
   enviados — confirmados no-op por replay completo na Ordem 20.
3. **Validação pós-aplicação** (confirmar só por leitura):
   - `sc_payment_providers` com 13 linhas, `simulator` com `is_default = true`, adaptadores
     preparados com `active = false`.
   - As 12 verificações do item 2 desta ordem repetidas contra o ambiente real (JWT real, `aal2`
     real, não o stub) — primeira vez que isso se torna possível em produção, já que a aplicação
     anterior só validava via `psql`.
   - `sc_plan_media_quota` revisado e populado antes do lançamento comercial (§3–4) — hoje vazio.
4. **Rollback**: as migrations aditivas (todas exceto `20261228130100`) revertem por simplesmente
   não serem aplicadas; qualquer configuração pontual feita por engano (provedor padrão errado,
   preço/desconto/quota configurado, funcionalidade ligada) se desfaz pela própria RPC
   administrativa que a criou, nunca por migration nova. O rollback específico de `20261228130100`
   (única que altera dado real) está em `docs/v30-financial-integration-contract.md` §5. Nenhum
   destes 15 arquivos foi aplicado nesta ordem — permanece exigindo autorização e janela exclusiva
   de Max, como em toda ordem anterior.
5. **Limitação registrada** (não bloqueia este procedimento, que parte de um snapshot do estado
   vivo, não de um banco vazio): os 3 gaps de reprodutibilidade do §1 significam que um
   disaster-recovery que precisasse reconstruir do zero, sem snapshot, pararia nesses 3 pontos
   hoje — ação futura recomendada, fora do escopo desta ordem.

## 6. Checklist único de liberação comercial

**Atualizado pela Ordem 20** (`docs/v35-commercial-admin-autonomy-contract.md`): itens marcados
`[x]` abaixo foram resolvidos nessa ordem — mecanismo criado, nenhum valor comercial fixado.

- [ ] **Decisão comercial de valores** — preços, comissões, moeda, descontos, pacotes de crédito,
  saldo mínimo de saque (mecanismo pronto e configurável pelo painel desde a Ordem 20, nenhum
  valor fixado; v30 §6).
- [ ] **Checkout self-service do assinante** — RPC de criação de intenção de pagamento iniciada
  pelo próprio assinante (hoje só staff/simulador cria `sc_payment_intents`; parcialmente
  endereçado na Ordem 17/v33 item 4 — confirmar escopo final antes de marcar como concluído). A
  Ordem 20 criou o catálogo de pacotes de crédito (`sc_public_credit_packages`) que esse checkout
  deve consultar, mas não implementou o checkout em si.
- [ ] **Credenciais reais de provedor de pagamento** — nenhuma existe; depende de contrato
  comercial assinado.
- [ ] **Endpoint de webhook real roteado** em `apps/api/server.js` — adaptadores existem como
  módulos preparados, nunca importados.
- [x] **`sc_assign_home_featured` inacessível ao painel Administrativo** — resolvido na Ordem 20:
  `sc_admin_set_home_featured`/`sc_admin_clear_home_featured`/`sc_admin_list_home_featured`,
  staff+`aal2`, granted a `authenticated`.
- [ ] **Número de posições/durações de Destaque fixos em código** — decisão de produto ainda não
  tomada: manter fixo ou tornar configurável por tabela (Ordem 20 não alterou isso).
- [x] **Quotas de mídia por plano nunca populadas** — mecanismo resolvido na Ordem 20
  (`sc_admin_set_media_quota`/`sc_admin_list_media_quota`/`sc_my_media_quota`); a tabela continua
  vazia (sem limite) até Max definir números reais.
- [ ] **11 migrations (ProntoID, hardening, financeiras) ainda não aplicadas em produção**, mais
  as 4 novas desta ordem (3 reconciliações + autonomia comercial) — pré-requisito técnico básico;
  pendente de autorização e janela, não de trabalho técnico (§5; sequência completa atualizada em
  `docs/v35-commercial-admin-autonomy-contract.md`).
- [x] **Gaps de reprodutibilidade de replay-do-zero** (`rls_auto_enable`, 2 políticas de chat, 5
  tabelas de assinante) — resolvidos na Ordem 20 com 3 migrations de reconciliação reais, no-op em
  produção (confirmado por replay completo das 85 migrations sem erro).
- [ ] **Painéis visuais** (Administrativo/Acompanhante/Assinante) sobre o contrato financeiro e
  sobre a autonomia comercial da Ordem 20 — entregue ao Codex, implementação pendente do lado
  dele.
- [ ] **Indicador de disponibilidade de provedor é manual** — aceitável para o lançamento inicial;
  melhoria futura, não bloqueio.

Itens das Ordens 11–18 já fechados e **não repetidos aqui**: separação do simulador, privilégio
mínimo de `sc_charge_private_broadcast_minute`, provedor secundário preparado, métodos de
pagamento, solicitação de repasse do acompanhante, `clawed_back_cents` nos relatórios, isolamento
do simulador contra saldo elegível real — ver `docs/v33-financial-closure-and-codex-contract.md`.

## Evidência de testes desta ordem

Stack Supabase local completo (Postgres 17 + GoTrue + PostgREST + Realtime + Storage + Studio via
Docker, `supabase start`), cadeia real de 81 migrations do repositório (não um subconjunto),
3 gaps de reprodutibilidade contornados somente na cópia descartável. 12 verificações funcionais
novas contra transporte real (PostgREST HTTP, JWT real do GoTrue, MFA TOTP real ponta a ponta),
0 falhas. Nenhuma rede ou credencial de produção envolvida; nenhuma migration aplicada em
produção; nenhum valor comercial definido; nenhum serviço contratado; nenhuma infraestrutura paga
criada.
