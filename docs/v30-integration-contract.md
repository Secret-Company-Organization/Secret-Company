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

## 10. Moderação de denúncias, participantes do Secret Live e status de quota — infraestrutura pronta, preparada, não aplicada (issue #66, rodada 29/12/2026)
Migrations preparadas, **não aplicadas**: `supabase/migrations/20261126170000_reconstitute_chat_core_tables.sql`,
`supabase/migrations/20261229090000_reports_moderation_and_audit_visibility.sql`,
`supabase/migrations/20261229092000_media_quota_status_rpc.sql`. Mais a edição (também não implantada)
de `apps/api/server.js` (requer redeploy do serviço Node, não é migration Supabase).

- **Denúncia de conversa (Assinante/Acompanhante)**: `sc_conversation_reports` tinha RLS habilitada
  sem nenhuma política — a submissão de denúncia estava **de fato quebrada** em produção. Corrigido:
  insert direto na tabela (ou via RPC própria, se o frontend preferir expor uma) agora funciona para
  qualquer participante da conversa. Owner só lê a própria denúncia.
- **Denúncia de comentário de perfil**: `sc_profile_comment_reports` já funcionava via
  `sc_report_profile_comment(p_comment_id, p_reason)` (RPC já existente, sem mudança de assinatura).
  O que mudou foi o grant de tabela (antes `GRANT ALL` a `anon`+`authenticated`, agora só `SELECT` a
  `authenticated`, com política de leitura só do próprio denunciante) — hardening, não é breaking
  change para quem já usa a RPC.
- **Denúncia de sala do Secret Live (nova)**: `POST /v1/live/reports` (Node, `apps/api/server.js`) —
  body `{roomId, reason}` (reason 5–500 chars); exige ser o anfitrião ou ter participado da sala
  (ver participantes abaixo); `403` se não participou, `404` se a sala não existir, `201` com
  `{id, status, created_at}` em sucesso. Antes desta rodada **não existia nenhum caminho de
  submissão** para denúncia de sala.
- **Fila/decisão administrativa (Administrativo), todas staff-only com aal2 (2FA) obrigatório**:
  `sc_admin_conversation_reports_queue(p_status='open')`,
  `sc_admin_conversation_report_messages(p_report_id, p_limit=50)`,
  `sc_admin_resolve_conversation_report(p_report_id, p_decision, p_note=null)` (`decision` em
  `'resolved'|'dismissed'`),
  `sc_admin_profile_comment_reports_queue(p_status='open')`,
  `sc_admin_resolve_profile_comment_report(p_report_id, p_decision, p_note=null)`,
  `sc_admin_live_reports_queue(p_status='pending')`,
  `sc_admin_resolve_live_report(p_report_id, p_decision, p_note=null)`. Resolver qualquer denúncia
  notifica o denunciante (`kind='report_resolved'`, `payload.domain` em
  `'conversation'|'profile_comment'|'live_room'`).
- **Auditoria para o Administrativo (bonus, não pedido explicitamente mas lacuna encontrada)**:
  `sc_admin_listing_audit(p_user_id=null, p_limit=100)` e `sc_admin_live_audit_events(p_room_id=null,
  p_limit=100)` — essas tabelas já existiam e já eram escritas, mas não tinham nenhuma RPC de leitura
  para staff; agora têm.
- **Participantes do Secret Live (correção de funcionalidade adormecida)**: `sc_live_participants`
  existia desde a primeira migration do Secret Live mas **nunca foi escrito por nada no projeto**.
  Agora toda entrada/saída de sala (viewer ou host, em qualquer dos 5 pontos de `handleMedia`) grava
  `joined_at`/`left_at`. Isso também é o que torna o `403` de `/v1/live/reports` confiável (checa se
  o chamador é host ou tem linha em `sc_live_participants` para aquela sala).
- **`public.sc_my_media_quota_status()`** → linhas `{media_type: 'image'|'video', used, max_allowed,
  tier}` — chamar na tela de upload de mídia do Acompanhante para mostrar "X de Y usados" antes de
  tentar o envio (o próprio `INSERT` em `advertiser_media` já é a fonte de verdade/bloqueio real, via
  o gatilho de `sc_plan_media_quota` da rodada anterior; esta RPC é só para a UI mostrar o número
  com antecedência). `max_allowed=null` significa "sem limite" (nenhuma linha de quota configurada
  para o tier efetivo) — mesmo comportamento "preservar acesso atual" do item 3.
- Testado em container isolado (8 cenários + 2 checagens de aal2 isoladas, ver
  `memory/CLAUDE_LOG.md` 29/12): ver `docs/pre-production-deployment-plan.md` seção 7 para a lista
  completa.
- **Atenção antes de integrar `sc_profile_comment_reports` diretamente no frontend**: se V30 hoje lê
  ou escreve essa tabela diretamente (fora da RPC `sc_report_profile_comment`), confirmar com Max
  antes da aplicação da migration 6 — ver `docs/pre-production-deployment-plan.md` seção 3.

## 11. Mapa por tela — função/API/RPC/evento disponível para cada uma (consolidado)

| Tela | Fonte de dados | Ação do usuário | RPC / rota | Evento Realtime |
|---|---|---|---|---|
| Assinante — Catálogo/busca | `sc_public_listings`, `sc_catalog_online`, `sc_catalog_specialty_*` | navegar/filtrar | SELECT direto (RLS pública) | — |
| Assinante — Perfil do anúncio | `sc_public_listings`, `sc_public_contact_links`, `sc_public_profile_comments`, `sc_public_listing_sensitive_attributes` | abrir perfil | `sc_track_profile_view(listing_id)` ao carregar | — |
| Assinante — Contato | `sc_public_contact_links` | revelar contato | `sc_public_contact_links` + `sc_track_contact_click(listing_id)` | — |
| Assinante — Favoritos | `sc_advertiser_favorites` | favoritar/listar | `sc_toggle_favorite(listing_id)`, `sc_my_favorites()` | — |
| Assinante — Chat | `sc_conversations`, `sc_conversation_messages` | enviar/ler mensagem | `INSERT` direto (RLS) | `postgres_changes` em `sc_conversation_messages` filtrado por `conversation_id` |
| Assinante — Denunciar conversa | `sc_conversation_reports` | denunciar | `INSERT` direto (RLS participante) | — |
| Assinante — Denunciar comentário | `sc_profile_comment_reports` | denunciar | `sc_report_profile_comment(comment_id, reason)` | — |
| Assinante/Acompanhante — Notificações | `sc_notifications` | ler/marcar lida | `sc_my_notifications()`, `sc_unread_notification_count()`, `sc_mark_notification_read(id)`, `sc_mark_all_notifications_read()` | `postgres_changes` em `sc_notifications` filtrado por `user_id` |
| Acompanhante — Meu perfil/autosserviço | `advertiser_applications`, listing próprio | editar | `sc_set_advertiser_{bio,specialty,contact_channel,contact_consent,self_service_fields}`, `sc_submit_advertiser_draft` | — |
| Acompanhante — Galeria/mídia | `advertiser_media` | upload | fluxo `catalog-gallery` (edge function, exige assinante verificado p/ leitura; upload próprio do anunciante) + `sc_my_media_quota_status()` p/ exibir limite | — |
| Acompanhante — Estatísticas | `sc_profile_interactions`, `sc_advertiser_favorites`, conversas, `sc_live_*` | abrir painel | `sc_advertiser_stats()` | — |
| Acompanhante — Meu plano | `sc_advertiser_plan` | consultar | `sc_my_plan()` | — |
| Acompanhante — Secret Live (host) | `sc_live_rooms`, `sc_live_participants` | abrir/encerrar sala | `POST /v1/live/rooms/public`, `POST /v1/live/media/{start,activate}`, `POST /v1/live/rooms/end`, `GET /v1/live/rooms/mine` | — |
| Assinante — Secret Live (espectador) | `sc_live_rooms` | assistir/pedir privado | `GET /v1/live/public-directory`, `POST /v1/live/media/join`, `POST /v1/live/private-requests` | — |
| Assinante/Acompanhante — Denunciar sala | `sc_live_reports` | denunciar | `POST /v1/live/reports` | — |
| Assinante/Acompanhante — Suporte | `sc_subscriber_tickets`/mensagens | abrir/responder ticket | RPCs de suporte já existentes (`sc_admin_support_*` para staff; autosserviço já existente para o usuário) | `sc_notifications` (`support_reply`) |
| Administrativo — Fila de documentos/identidade | `identity_verification_requests` | aprovar/recusar | `sc_admin_document_queue`, `sc_admin_decide_comment`, `sc_review_media` (já existentes) | — |
| Administrativo — Moderação (casos/apelos) | `sc_moderation_cases`, `sc_advertiser_appeals` | decidir | `sc_admin_*` já existentes | `sc_notifications` (`moderation_case_resolution`/`appeal_decision`) |
| Administrativo — Fila de denúncias (conversa) | `sc_conversation_reports` | revisar/resolver | `sc_admin_conversation_reports_queue`, `sc_admin_conversation_report_messages`, `sc_admin_resolve_conversation_report` | `sc_notifications` (`report_resolved`) |
| Administrativo — Fila de denúncias (comentário) | `sc_profile_comment_reports` | revisar/resolver | `sc_admin_profile_comment_reports_queue`, `sc_admin_resolve_profile_comment_report` | `sc_notifications` (`report_resolved`) |
| Administrativo — Fila de denúncias (Secret Live) | `sc_live_reports` | revisar/resolver | `sc_admin_live_reports_queue`, `sc_admin_resolve_live_report` | `sc_notifications` (`report_resolved`) |
| Administrativo — Auditoria de listagem | `sc_listing_audit` | consultar | `sc_admin_listing_audit(user_id, limit)` | — |
| Administrativo — Auditoria Secret Live | `sc_live_audit_events` | consultar | `sc_admin_live_audit_events(room_id, limit)` | — |
| Administrativo — Planos/tiers | `sc_advertiser_plan` | atribuir tier | `sc_admin_set_advertiser_tier(user_id, tier, expires_at)` | — |
| Administrativo — Destaque na home | `home_featured_position` | atribuir posição | `sc_assign_home_featured` (já existente) | — |

Toda RPC `sc_admin_*` desta tabela exige staff (`sc_is_staff()`) **e** segundo fator (`aal2`) — sem
exceção, mesmo padrão já usado em todo o projeto desde antes desta rodada.

## 12. O que depende exclusivamente de autorização/decisão de Max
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
6. **Autorizar a aplicação em produção das 7 migrations + o redeploy do Node preparados até agora**
   (`20261126170000`, `20261228100000`, `20261228110000`, `20261228120000`, `20261228130000`,
   `20261229090000`, `20261229092000`, mais `apps/api/server.js`) — nenhuma foi aplicada; sequência
   definitiva, backup e rollback em `docs/pre-production-deployment-plan.md`.
7. Atribuir o primeiro tier/quota real em `sc_advertiser_plan`/`sc_plan_media_quota` quando Max
   decidir os números do item 3 — até lá a infraestrutura fica tecnicamente pronta e sem nenhum
   efeito (ver item 3 acima).
8. ~~Gap de cobertura das 4 tabelas de chat~~ — **resolvido nesta rodada**: migration
   `20261126170000_reconstitute_chat_core_tables.sql` reconstitui as 4 tabelas via DDL capturado ao
   vivo (ainda não aplicada, ver item 6).
9. ~~Confirmar se o frontend lê/escreve `sc_profile_comment_reports` diretamente~~ — **resolvido**:
   Roxane verificou o frontend (`dev/v2-experiencia` e `dev/codex-frontend`) e confirmou uso
   exclusivo da RPC `sc_report_profile_comment`, sem acesso direto à tabela. Compatibilidade também
   confirmada ao vivo (a RPC é `SECURITY DEFINER`, imune ao hardening de grant). Ver
   `docs/pre-production-deployment-plan.md` seção 8.
10. ~~Autorizar a aplicação em produção de `20261227160000_public_verified_identity_indicator.sql`~~
    — **feito em 27/12/2026**, autorização expressa de Max. Ver seção 13.

## 13. Indicador público real de identidade verificada (selo dourado V30) — APLICADO EM PRODUÇÃO (27/12/2026, autorização expressa de Max)

**Contrato definitivo, pronto para integração do Codex:**
```
sc_catalog_identity_verified(p_ids uuid[]) returns table(listing_id uuid, identity_verified boolean)
```
- Chamável sem login (RLS-free, `anon`+`authenticated`+`service_role`), mesmo padrão de
  `sc_catalog_online(p_ids)` — já usado pelo catálogo hoje. Até 40 ids por chamada; ids não
  publicados simplesmente não aparecem no resultado (sem erro).
- Deriva exclusivamente de `sc_identity_reviews` (`age_verified AND identity_verified AND
  verified_at is not null` — idêntico ao `verified()` de `apps/api/server.js`, a mesma checagem
  real que já decide elegibilidade de anunciante/Secret Live). Retorna só o booleano — nunca
  documento, data de verificação ou qualquer outro dado da revisão (privacidade preservada por
  desenho: a função nunca expõe uma coluna além de `listing_id`/`identity_verified`).
- **`sc_public_listings.verified_badge` NÃO é este selo** — é decorativo, exclusivo dos 10 perfis
  demonstrativos "Verificado" da issue #66, nunca derivado de dado real. Usar
  `sc_catalog_identity_verified` para o selo dourado geral do produto; `verified_badge` só para
  estilizar os cartões `is_demo=true` de homologação.

**Validação em produção (27/12/2026, só leitura, nenhum dado real alterado)**:
- Os 2 anunciantes reais existentes (Mjunior, Pedro maia), ambos genuinamente
  `identity_verified=true`/`age_verified=true`/`verified_at` preenchido, retornam `identity_verified: true`
  ao chamar a RPC com seus ids — confirmado ao vivo.
- Um id aleatório/inexistente não retorna linha (nem erro) — confirmado ao vivo.
- Grants conferidos pós-aplicação: idênticos a `sc_catalog_online` (`anon`, `authenticated`,
  `service_role`).
- Contagens de `sc_public_listings`/`sc_identity_reviews`/`auth.users` idênticas antes/depois —
  zero efeito colateral, a migration só cria uma função.
- **Não há hoje, em produção, nenhum anunciante real não-verificado nem nenhum perfil
  demonstrativo** (o seed dos perfis TESTE ainda não foi executado — ver issue #66) para validar
  esses dois casos com dado real; por isso, e para preservar a privacidade/integridade dos dados
  reais existentes (nenhum dado fictício foi inserido em produção só para testar), esses dois
  cenários foram validados em container Postgres isolado antes da aplicação (ver seção acima:
  anunciante parcialmente verificado → `false`; conta demo com `verified_badge=true` mas sem
  `sc_identity_reviews` → `false`) — a mesma definição de função foi aplicada, byte a byte, em
  produção. Assim que os perfis TESTE forem semeados e/ou um anunciante real sem verificação
  completa existir, a mesma chamada pode ser reconferida ao vivo.

## 14. ProntoID (#28) — correção de segurança preparada, integração segue desativada
Max confirmou que o serviço ainda não foi contratado. Nada foi ativado; `docs/prontoid-deployment-readiness.md`
tem o roteiro completo e a lista do que falta confirmar com o fornecedor. Resumo do que mudou nesta
rodada (preparado, não aplicado):
- **Falha corrigida**: `sc_create_prontoid_session` aceitava qualquer chamada autenticada
  (`auth.uid()`), permitindo que um usuário comum reservasse cota diretamente, fora do `apps/api`, o
  bastante para esgotar sozinho a cota mensal da plataforma. Agora exige `auth.role() = 'service_role'`
  e recebe `p_user_id` explícito — só o `apps/api` (service role) consegue chamá-la. Testado em
  container isolado (7 cenários, incluindo a rejeição da chamada direta). `apps/api/server.js`
  ajustado para chamar a RPC pelo client de service role, usando o usuário já autenticado por
  `userFrom(req)` — nenhuma mudança de contrato para o frontend (as rotas HTTP continuam as mesmas).
- Integração segue com `PRONTOID_FEATURE_ENABLED=false`; nenhum custo, credencial ou contratação
  nesta rodada.

## 15. Correções da Ordem 10 (issue #71, commit 55f3118 do Codex) — todas em produção

- **`is_demo`/`verified_badge` agora legíveis por `anon`/`authenticated`** — essas duas colunas de
  `sc_public_listings` foram criadas sem grant de coluna (só `postgres`/`service_role` liam),
  diferente de toda outra coluna pública; qualquer select das duas por um visitante retornava
  42501. Corrigido com `grant select (is_demo, verified_badge) on sc_public_listings to anon,
  authenticated` (migration `20261230100000_demo_catalog_public_badge_grants.sql`) — só essas
  duas colunas, nenhuma outra (continuam restritas `cover_storage_path`, `race_color`,
  `profile_category`, estes dois últimos já eram uma pendência anterior, não tocada aqui).
- **`state_code`/`neighborhood`/`displayed_age` de um `sc_public_listings` publicado vêm sempre de
  `advertiser_drafts` aprovado** — gatilho `sc_copy_listing_location` (`BEFORE INSERT OR UPDATE OF
  city, published_at`), preexistente, pensado para anunciantes reais (impede editar localização
  sem passar por moderação). Qualquer novo perfil `is_demo` inserido direto por SQL (sem passar por
  `advertiser_drafts`) terá esses três campos nulados ao publicar — é exatamente o que causou o
  achado "todos sem UF e bairro" do Codex. Corrigido para os 20 TESTE criando a linha `approved`
  correspondente em `advertiser_drafts` para cada um e forçando o gatilho a rodar de novo
  (`update sc_public_listings set published_at = now() where is_demo`). **Para qualquer novo perfil
  demonstrativo futuro**: sempre inserir a linha em `advertiser_drafts` (`review_status='approved'`)
  antes de publicar, ou os três campos saem nulos silenciosamente (sem erro).
- **20 estados brasileiros distintos** (ver `docs/v30-final-homologation-checklist.md` §2) para
  homologar os filtros geográficos da Busca V30 — substituindo a distribuição anterior, que repetia
  poucos estados.
- **Capas das 20 fotos de demonstração**: ligadas ao mesmo mecanismo real dos 2 anunciantes (linha
  aprovada `is_cover=true` em `advertiser_media` + `sc_public_listings.cover_storage_path` +
  `sc_public_cover_source`/edge function `catalog-cover`, sem nenhum atalho). O lado do banco já
  está 100% ligado; falta só o upload físico dos 20 arquivos no bucket privado
  `advertiser-gallery-private` (ação humana fora do SQL — ver checklist §0).
- **Presença online/offline**: confirmada funcionando (TESTE 01–05/11–15 → online; 06–10/16–20 →
  offline), mas expira naturalmente 2 minutos após o último `last_seen_at` — por desenho, igual a
  qualquer anunciante real (`sc_touch_advertiser_presence()`, chamado por `assets/js/routes.js`
  enquanto a aba está visível). Cada conta TESTE 01–20 agora tem uma linha `approved` em
  `advertiser_applications` (pré-requisito da própria RPC de presença e da política de upload de
  galeria, nenhuma das quais era satisfeita antes) — uma sessão real logada como TESTE NN mantém a
  presença viva como qualquer acompanhante real. **Isso não habilita Secret Live real**: `verified()`
  continua `false` para as 20 (nenhuma linha em `sc_identity_reviews`), e `advertiserEligible()`
  exige os dois; nenhuma sala de transmissão real pode ser aberta por uma conta demo.
- Nenhuma mudança nas funções/colunas administrativas (`sc_admin_demo_profiles_status` etc.) e
  nenhuma alteração do gatilho em si — só dados novos (drafts/applications/media) e um grant
  estritamente adicional.
