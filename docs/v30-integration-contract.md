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

## 3. Planos e quotas (Gratuito/Premium) — infraestrutura pronta, preparada, não aplicada
Arquitetura em `docs/plan-tiers-architecture.md` (ver nota de correção nela: a implementação real
diverge da proposta original num ponto — "sem configuração = permitir", não "negar", para não
alterar o acesso de ninguém hoje). Migration preparada, **não aplicada**:
`supabase/migrations/20261228130000_plan_tier_quota_infrastructure.sql`.

- `sc_advertiser_plan(user_id pk, tier 'gratuito'|'premium', tier_expires_at, tier_granted_by, ...)`
  — nasce **vazia**. Todo anunciante é implicitamente 'gratuito' até staff atribuir algo.
- `sc_plan_media_quota(tier pk, max_photos, max_videos)` — nasce **vazia**. Sem linha para o tier
  efetivo do chamador, o upload de mídia continua **sem nenhum limite**, idêntico a hoje.
- `public.sc_my_plan()` → `{tier, tier_expires_at, effective_tier}`. `effective_tier` já cai para
  'gratuito' sozinho quando `tier_expires_at` vence — sem necessidade de nenhuma varredura/cron.
- `public.sc_admin_set_advertiser_tier(user_id, tier, expires_at)` — staff-only (`sc_is_staff()`),
  mesmo padrão de `sc_assign_home_featured`.
- Testado em container isolado (19 cenários, ver `memory/CLAUDE_LOG.md`): sem quota configurada o
  upload passa normalmente; com quota configurada o 1º envio acima do limite é recusado (`23514`)
  e a mídia já aprovada não é tocada; tier premium eleva o limite; tier expirado volta ao limite
  gratuito automaticamente.
- **Incompatibilidade ainda em aberto com Max antes do V30 travar a tela de planos**: a cópia atual
  do `index.html` ("Plano Básico"/"Plano Premium") descreve **dois** planos; a proposta comercial em
  `docs/plan-tiers-architecture.md` fala de um terceiro tier comercial "Destaque", que hoje já é um
  mecanismo técnico independente (`home_featured_position`/`sc_assign_home_featured`). Isso não foi
  resolvido nesta rodada — é decisão de produto, não de infraestrutura.
- Nenhum valor numérico de quota, preço ou regra comercial foi fixado — `sc_plan_media_quota` e
  `sc_pricing_config` (item 4) continuam vazias até Max decidir.
- **V30 pode integrar `sc_my_plan()` já agora** (tela "meu plano" sempre mostra 'gratuito' até Max
  atribuir algo) — mas não há nada para cobrar ou cronometrar ainda.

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

## 6. Notificações internas — infraestrutura pronta, preparada, não aplicada (issue #66 item 1)
Migration preparada, **não aplicada**: `supabase/migrations/20261228100000_internal_notifications.sql`.
Um único mecanismo (`sc_notifications` + `sc_private.sc_notify()`) acionado por gatilhos sobre
tabelas já existentes — nenhuma auditoria/estrutura nova além da própria tabela de notificação.

- `public.sc_my_notifications(p_limit=50, p_offset=0, p_unread_only=false)` → linhas de
  `sc_notifications` (`id, kind, payload jsonb, read_at, created_at`), só as do próprio usuário
  (RLS).
- `public.sc_unread_notification_count()` → `bigint`.
- `public.sc_mark_notification_read(p_id)` / `public.sc_mark_all_notifications_read()`.
- `kind` possíveis e quem recebe: `message` (o outro participante da conversa — nunca quem
  acabou de mandar), `application_decision`/`media_decision`/`identity_decision` (o próprio
  anunciante/assinante, quando o status vira `approved`/`rejected`), `moderation_case_resolution`/
  `appeal_decision` (o anunciante, quando vira `resolved`/`dismissed`/`accepted`/`denied`),
  `support_reply` (o dono do ticket, só quando quem respondeu é staff — a própria mensagem do
  requerente nunca gera notificação para ele mesmo), `live_request_new` (o anunciante, ao receber
  pedido) / `live_request_decision` (quem pediu, ao ser aceito/recusado), `listing_status_change`
  (o anunciante, toda vez que `sc_admin_set_listing` grava em `sc_listing_audit` — publicação,
  despublicação, etc.).
- `payload` traz os ids de referência (ex.: `{"conversation_id":...}`, `{"ticket_id":...}`) para o
  frontend montar o link/deep-link — nunca o texto completo do evento (evita duplicar dado
  sensível fora da tabela de origem).
- Testado em container isolado (ver `memory/CLAUDE_LOG.md`): cada gatilho dispara para o
  destinatário certo e só ele; update "sem mudança real" (ex. `approved→approved`) não duplica
  notificação; resposta do próprio requerente de suporte não notifica ninguém; isolamento por RLS
  confirmado (um usuário nunca lê notificação de outro).
- **Bloqueio de conversa**: nenhuma lógica nova foi necessária — uma mensagem de quem está
  bloqueado já não chega a existir (RLS de `sc_conversation_messages`, migration `20261126175136`
  via `sc_private.can_send_conversation_message`), então o gatilho de notificação nunca dispara
  para esse caso.

## 7. Chat em tempo real — Realtime habilitado, preparado, não aplicado (issue #66 item 2)
Migration preparada, **não aplicada**: `supabase/migrations/20261228110000_realtime_chat_and_notifications.sql`.
Adiciona `sc_conversations`, `sc_conversation_messages` e `sc_notifications` à publicação
`supabase_realtime` já existente no projeto (Postgres Changes) — nenhuma tabela, política ou
lógica nova; é só habilitação de uma funcionalidade já incluída no plano atual, sem custo.
- V30 assina o canal Realtime padrão do Supabase JS (`supabase.channel(...).on('postgres_changes',
  {event: 'INSERT', schema: 'public', table: 'sc_conversation_messages', filter:
  'conversation_id=eq.<id>'}, ...)`) — a RLS de SELECT (só os dois participantes) já é aplicada
  pelo Postgres Changes automaticamente; nenhum filtro adicional de segurança é necessário no
  cliente.
- Mesmo padrão para `sc_notifications` (filtrar por `user_id=eq.<self>`) para o badge de
  notificação atualizar sem polling, e para `sc_conversations` (lista de conversas atualiza
  quando uma nova é criada).
- **Eventos que o frontend deve registrar**: nenhum evento novo de analytics é necessário aqui —
  é consumo passivo de Realtime. O envio de mensagem continua sendo o `insert` direto em
  `sc_conversation_messages` já existente (nenhuma RPC nova).

## 8. Estatísticas do acompanhante — infraestrutura pronta, preparada, não aplicada (issue #66 item 3)
Migration preparada, **não aplicada**: `supabase/migrations/20261228120000_advertiser_stats_tracking.sql`.
Contadores reais, zerados até existir evento de verdade — nada fabricado.

- **`public.sc_track_profile_view(p_listing_id)`** — chamar no carregamento da página pública do
  anúncio (`listing` já publicado). Aceita `anon` e `authenticated` (visitante não logado também
  conta como view). Sem retorno relevante; falha silenciosa (não lança erro) se o listing não
  existir/estiver despublicado, para nunca quebrar a página pública.
- **`public.sc_track_contact_click(p_listing_id)`** — chamar logo após `sc_public_contact_links`
  revelar com sucesso um canal de contato. Só conta para assinante verificado logado
  (`sc_is_verified_subscriber()`); silenciosamente não faz nada caso contrário. Deliberadamente
  **não** foi embutido dentro de `sc_public_contact_links` (função já em produção, sensível) — é
  uma chamada separada, para não re-tocar/re-auditar aquele código nesta rodada.
- **`public.sc_toggle_favorite(p_listing_id)`** → `boolean` (true = favoritado agora, false =
  removido). Chamar no botão de favoritar/desfavoritar do card do anúncio. Lança erro se o listing
  não existir/estiver despublicado (só ao tentar favoritar; desfavoritar sempre funciona).
- **`public.sc_my_favorites()`** → lista de listings favoritados pelo assinante logado
  (`listing_id, stage_name, city, cover_storage_path, favorited_at`).
- **`public.sc_advertiser_stats()`** → chamado pelo próprio anunciante logado, sem parâmetro
  (identifica o listing dele via `auth.uid()`); lança erro se o chamador não tiver listing
  próprio. Retorna `views_total, views_7d, views_30d, contact_clicks_total, favorites_total,
  messages_total, conversations_total, live_requests_total` — todos reais, agregados ao vivo.
- Testado em container isolado (ver `memory/CLAUDE_LOG.md`): view de anon e de assinante contam;
  contact-click de assinante não-verificado é silenciosamente ignorado; favoritar/desfavoritar
  idempotente; `sc_advertiser_stats()` com números corretos e rejeitando quem não é dono de
  listing.
- **Sem fabricação de dados**: todas as tabelas (`sc_profile_interactions`,
  `sc_advertiser_favorites`) nascem vazias; os números só existem quando o frontend efetivamente
  chamar essas RPCs.

## 9. O que depende exclusivamente de autorização/decisão de Max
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
6. **Autorizar a aplicação em produção das 4 migrations preparadas nesta rodada**
   (`20261228100000`, `20261228110000`, `20261228120000`, `20261228130000`) — nenhuma foi aplicada;
   todas testadas isoladamente (ver `memory/CLAUDE_LOG.md`).
7. Atribuir o primeiro tier/quota real em `sc_advertiser_plan`/`sc_plan_media_quota` quando Max
   decidir os números do item 3 — até lá a infraestrutura fica tecnicamente pronta e sem nenhum
   efeito (ver item 3 acima).
8. **Gap de cobertura, ainda não resolvido**: `sc_conversations`, `sc_conversation_messages`,
   `sc_conversation_blocks` e `sc_conversation_reports` existem em produção e têm política RLS
   alterada na migration `20261126175136`, mas o `CREATE TABLE` original delas não existe em
   nenhuma migration local nem no ledger remoto (60 versões cobertas, nenhuma contém a criação).
   Diferente do caso das 22 migrations já recuperadas em `docs/migrations-reconciliation-45.md`
   (essas tinham `statements` recuperável no ledger), aqui não há nada a recuperar — a única fonte
   é o schema ao vivo, já extraído via `information_schema`/`pg_policies` nesta rodada. Não é um
   risco de segurança (RLS e comportamento estão corretos e testados), é só uma lacuna de
   documentação/reprodutibilidade. Fica para Max decidir se vale escrever uma migration
   "reconstituída" (mesmo padrão das 22 já feitas) numa rodada futura.
