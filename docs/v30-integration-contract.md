# Contratos de backend para integração com o frontend V30

Consolidação do que já existe, do que está proposto e do que depende só de decisão comercial de Max,
para o frontend V30 poder planejar a integração sem esperar os preços definitivos.

## 1. O que já é contrato estável hoje (pode integrar agora)

### Secret Live (`apps/api/server.js`, Node, fora do PostgREST)
Único serviço HTTP próprio do projeto; todo o resto é PostgREST/RPC direto no Supabase.
- `GET /health`, `GET /v1/live/public-directory`, `GET /v1/live/public-availability`
- `GET /v1/live/eligibility`
- `POST /v1/live/rooms/public`, `POST /v1/live/private-requests`,
  `GET /v1/live/private-requests/{inbox,mine}`, `POST /v1/live/private-requests/respond`
- `GET /v1/live/rooms/mine`, `POST /v1/live/rooms/end`
- `GET /v1/live/media/public`, `POST /v1/live/media/{start,activate,join}`
- `POST /v1/verification/prontoid/{age,kyc}/session`, `GET /v1/verification/prontoid/status`,
  webhooks `age/webhook`, `kyc/webhook`
- Contrato de grants LiveKit validado dinamicamente nesta etapa (29/29 cenários, ver
  `memory/CLAUDE_LOG.md` 27/12): sala pública é sempre unidirecional (host publica, espectador só
  assina); sala privada é bidirecional só para os dois participantes aceitos; terceiros e salas
  expiradas são sempre recusados antes de qualquer token; `/rooms/end` isola de verdade (sala some do
  provedor, 404 para qualquer novo `/join`/`/start`).

### Painéis (Assinante, Acompanhante, Administrativo) — PostgREST/RPC direto, sem camada própria
- Catálogo público: `sc_public_listings`, `sc_catalog_online`, `sc_catalog_specialty_*`,
  `sc_public_contact_links`, `sc_public_profile_comments`, `sc_public_listing_sensitive_attributes`.
- Autosserviço do anunciante (após aprovação inicial): `sc_set_advertiser_{bio,specialty,contact_channel,contact_consent,self_service_fields}`,
  `sc_submit_advertiser_draft`, `sc_my_contact_channels`, `sc_my_advertiser_specialties`.
- Fila/decisão administrativa: `sc_admin_*` (comentários, especialidades sensíveis, documentos,
  identidade, suporte, listagem, casos de moderação, apelos) — todas `SECURITY DEFINER` com checagem
  interna de `sc_is_staff()`.
- Suporte: `sc_admin_support_{counts,history,queue,reply,thread}`.
- Nenhuma mudança de frontend foi feita nesta etapa; estes contratos já existiam e foram só
  revisados/confirmados.

## 2. O que já foi corrigido e está em produção
- **Galeria privada (#45)**: **aplicada em produção em 2026-12-27**, com autorização expressa de Max
  (migration `20261227100000` + redeploy de `catalog-gallery`, v2). Testada (10/10 positivo/negativo
  antes do deploy; grants, corpo das funções e smoke tests ao vivo confirmados depois). V30 já pode
  assumir que `catalog-gallery` exige assinante verificado — qualquer chamada sem `Authorization`
  recebe 401. Detalhes em `docs/gallery-security-fix-45.md` e `docs/gallery-fix-45-production-runbook.md`.
- **Histórico de migrations**: as 22 migrations que só existiam no Supabase agora têm arquivo local
  (`docs/migrations-reconciliation-45.md`) — isso não muda nenhum comportamento em produção, só torna
  o Git uma fonte de verdade completa para qualquer ambiente novo que V30 (ou outro agente) precise
  provisionar.

## 3. Planos (Gratuito/Premium/Destaque) — proposto, não implementado, preços em aberto
Arquitetura completa em `docs/plan-tiers-architecture.md`: nova tabela `sc_advertiser_plan`,
quota de mídia por tier em tabela staff-only (`sc_plan_media_quota`), trigger de bloqueio (nunca
apaga mídia existente), atribuição manual por staff até existir gateway de pagamento.
- **Incompatibilidade a resolver com Max antes do V30 travar a tela de planos**: a cópia atual do
  `index.html` ("Plano Básico"/"Plano Premium") descreve **dois** planos; a arquitetura nova propõe
  **três** (Gratuito/Premium/Destaque), e "Destaque" já é hoje um mecanismo independente (posição em
  destaque na home, `home_featured_position`/`sc_assign_home_featured`, 7/14/21/30 dias, sem
  dependência de plano). A proposta trata o novo tier "Destaque" como uma camada comercial que
  **exige** Premium ativo como pré-requisito, sem substituir o mecanismo técnico já existente — isso
  precisa ser confirmado por Max antes do V30 nomear a tela, para não nomear algo que depois muda.
- Nenhum valor numérico de quota de mídia foi fixado (proposital — depende de Max).

## 4. Preços, períodos e limite de Destaque por estado — proposto, sem valores
Contrato completo em `docs/pricing-access-contract.md`: `sc_pricing_config` (tier × período × preço
em centavos, `active`, nunca grátis por padrão), períodos passam a ser "o que estiver configurado" em
vez de uma lista fixa, e um mecanismo **aditivo** de limite de Destaque por estado
(`sc_home_featured_state_limits`/`sc_home_featured_state_position`) que não altera o pool global de 20
posições já existente — estados sem limite configurado continuam usando o pool global, sem regressão.
Nenhum preço, moeda ou limite numérico foi definido.

## 5. Carteira / cobrança por minuto / presentes — apenas diagnóstico, zero código
Confirmado nesta etapa (grep em todo `supabase/migrations/*.sql`, `apps/api/*.js`,
`supabase/functions/*/index.ts`): não existe nenhuma tabela, função ou endpoint de saldo, ledger,
cobrança ou presente no projeto. O diagnóstico de 26/12 (`memory/CLAUDE_LOG.md`) propõe um desenho
(ledger append-only, idempotência por `room_id`+minuto, saldo congelado no aceite, taxa/preço em
config staff-only, segundo intervalo de servidor para creditar/debitar) mas **nenhuma linha de SQL ou
TypeScript foi escrita** — é puramente um contrato de referência para quando Max decidir PSP, moeda,
repasse ao anunciante e política de estorno. **V30 não tem nada para integrar aqui ainda.**

## 6. O que depende exclusivamente de autorização/decisão de Max
1. ~~Aplicar a migration + redeploy da edge function do item #45~~ — **feito em 2026-12-27**, com
   autorização expressa de Max.
2. Confirmar se "Destaque" (tier comercial) exige Premium ativo, e o que acontece com o destaque se o
   Premium expirar no meio do período contratado.
3. Números: quotas de mídia por tier, preços por tier/período, limites de Destaque por estado, moeda.
4. Escopo e provedor de pagamento (PSP) para carteira/cobrança/presentes — nada será construído até
   essa decisão.
5. Ativar "Leaked Password Protection" no Auth do Supabase (achado do advisor de segurança desta
   etapa, `get_advisors`; é um toggle de configuração, sem deploy, zero risco — recomendado, mas é
   uma mudança de configuração do projeto e por isso fica para Max decidir/aplicar).
