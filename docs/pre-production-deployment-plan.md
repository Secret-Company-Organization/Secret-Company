# Plano definitivo de aplicação em produção — issue #66

## APLICADO EM PRODUÇÃO EM 2026-12-27, COM AUTORIZAÇÃO EXPRESSA DE MAX
As 7 migrations (seção 1.1) e o redeploy do Node (seção 1.2) descritos abaixo **foram aplicados**
nesta data. Ver `memory/CLAUDE_LOG.md` (entrada "aplicação em produção") para o relato completo com
evidências. Este documento é mantido como registro do plano que foi seguido; o restante do texto
abaixo descreve o plano como preparado antes da aplicação.

Consolida TODAS as mudanças preparadas e ainda não aplicadas nas rodadas de 27–29/12/2026
(notificações, chat em tempo real, estatísticas, planos/quotas, reconciliação das tabelas de
chat, moderação de denúncias, rastreamento de participantes do Secret Live). Nada neste plano foi
executado. Aplicação requer autorização expressa de Max, igual ao padrão já usado para a #45.

## 1. Inventário do que está pendente

### 1.1 Migrations Supabase (ordem de aplicação = ordem cronológica do nome do arquivo)
| # | Arquivo | O que faz | Risco |
|---|---|---|---|
| 1 | `20261126170000_reconstitute_chat_core_tables.sql` | Recria (via `create table if not exists`) `sc_conversations`/`sc_conversation_messages`/`sc_conversation_blocks`/`sc_conversation_reports` — já existem em produção; **no-op esperado em produção**, só preenche a lacuna de histórico local. | Nenhum (defensivo, idempotente) |
| 2 | `20261228100000_internal_notifications.sql` | Tabela `sc_notifications` + 10 gatilhos + 4 RPCs | Baixo (aditivo, não toca dado existente) |
| 3 | `20261228110000_realtime_chat_and_notifications.sql` | Habilita Realtime para 3 tabelas | Baixo (config de publicação, zero custo) |
| 4 | `20261228120000_advertiser_stats_tracking.sql` | 2 tabelas novas (vazias) + 5 RPCs | Baixo (aditivo) |
| 5 | `20261228130000_plan_tier_quota_infrastructure.sql` | 2 tabelas novas (vazias) + 3 RPCs + 1 gatilho (`before insert` em `advertiser_media`, no-op enquanto `sc_plan_media_quota` estiver vazia) | Baixo — testado explicitamente que preserva acesso atual |
| 6 | `20261229090000_reports_moderation_and_audit_visibility.sql` | Altera 3 tabelas existentes (`sc_conversation_reports`, `sc_profile_comment_reports`, `sc_live_reports`) + aperta grants de `sc_profile_comment_reports` + 9 RPCs admin (todas aal2+staff) + estende `sc_notifications.kind` | **Médio** — é a única migration que altera RLS/grants de tabelas que já têm dados reais em produção (denúncias existentes, se houver). Ver seção 3. |
| 7 | `20261229092000_media_quota_status_rpc.sql` | 1 RPC de leitura | Nenhum |

### 1.2 Fora do Supabase: `apps/api/server.js` (Secret Live, Railway)
- Rastreamento de participantes (`sc_live_participants`, nunca escrito antes) em 5 pontos de `handleMedia`.
- Nova rota `POST /v1/live/reports`.
- Preenchimento de `left_at` em `disconnectEndedRoom`.
- **Requer redeploy do serviço Node no Railway** — ação separada das migrations Supabase, mesmo processo de deploy já usado para este serviço. Nenhuma variável de ambiente nova, nenhum serviço novo contratado.

## 2. Ordem de aplicação recomendada
1. Backup/snapshot do estado atual (seção 4).
2. Migrations 1→7, em sequência, via `apply_migration` (MCP) ou `supabase db push` — cada uma é rápida (segundos) e não há janela de indisponibilidade esperada (nenhuma delas revoga um grant que algo em produção já dependa ativamente, diferente do caso #45).
3. Validação pós-cada-migration crítica (seção 5), em especial depois da migration 6.
4. Redeploy do `apps/api/server.js` no Railway.
5. Validação pós-deploy do Node (seção 5.4).
6. Monitoramento por 30–60 min (logs do Postgres + `function_edge_logs` não se aplica aqui, é só Postgres + Railway logs).

Não há razão técnica para separar em janelas diferentes — nenhuma migration depende de uma pausa de tráfego — mas Max pode preferir aplicar em lotes (ex.: 1–5 numa janela, 6–7 noutra) dado que a migration 6 é a única com risco médio.

## 3. Atenção especial — migration 6 (`20261229090000`)
- `sc_conversation_reports`: hoje, **a submissão de denúncia de conversa está de fato quebrada** em produção (RLS enabled, zero política — toda tentativa de INSERT falha). Esta migration a conserta. Confirmado ao vivo nesta revisão: `count(*) = 0` — nenhuma denúncia existente para migrar/preservar.
- `sc_profile_comment_reports`: a migration faz `revoke all ... from anon, authenticated` antes de conceder só `select`. **Compatibilidade confirmada nesta revisão, não mais pendente**: Roxane verificou o frontend (`dev/v2-experiencia` e `dev/codex-frontend`) e a denúncia de comentário usa exclusivamente a RPC `sc_report_profile_comment`, sem acesso direto à tabela. Confirmado também ao vivo (`pg_get_functiondef`) que essa RPC é `SECURITY DEFINER` e insere só `comment_id, reporter_id, reason` — roda com o privilégio do dono da função, não do chamador, portanto **é insensível ao grant da tabela**: apertar o grant de `anon`/`authenticated` não quebra essa RPC de jeito nenhum. `count(*) = 0` — nenhuma denúncia existente.
- `sc_live_reports`: só adiciona colunas; nenhum grant/política muda. `count(*) = 0`.
- `sc_live_participants`: `count(*) = 0` — tabela nunca foi escrita até hoje; nenhum risco de perda de histórico.
- `sc_conversations` (2 linhas) e `sc_conversation_messages` (5 linhas): **têm dado real**. Nenhuma migration desta rodada altera, deleta ou lê destrutivamente essas duas tabelas — a migration 1 só garante que elas existem (`create table if not exists`, já existem) e a migration 6 não as toca. Ver seção 6 para a garantia explícita de rollback.

## 4. Backup (antes de qualquer aplicação)
Capturado nesta revisão (27/12/2026), estado real confirmado ao vivo — usar como linha de base para comparar pós-deploy:
```
sc_report_profile_comment: SECURITY DEFINER, insere só (comment_id, reporter_id, reason)
sc_profile_comment_reports grants: anon=ALL, authenticated=ALL (estado hoje, antes do hardening)
sc_conversation_reports:      0 linhas
sc_profile_comment_reports:   0 linhas
sc_live_reports:              0 linhas
sc_live_participants:         0 linhas
sc_conversations:             2 linhas (dado real)
sc_conversation_messages:     5 linhas (dado real)
sc_conversation_blocks:       0 linhas
```
**Recuperação de backup, se algo der errado**: o projeto Supabase mantém backup automático diário
(fora do controle destas migrations — nenhuma ação extra necessária antes de aplicar). Procedimento
de restauração, caso necessário após a aplicação: Supabase Dashboard → Database → Backups →
selecionar o backup anterior ao horário da aplicação → "Restore". Isso restaura o banco inteiro ao
estado daquele ponto (perde qualquer escrita real feita entre o backup e a restauração — incluindo
as 2 conversas/5 mensagens reais, se novas tiverem sido criadas nesse intervalo). Por isso a
restauração completa é o **último recurso**; o rollback de SQL direcionado (seção 6) é preferível
sempre que o problema estiver isolado nas tabelas/funções desta rodada, pois não afeta nenhum outro
dado criado nesse meio-tempo. Nenhuma restauração foi executada ou testada nesta revisão (exigiria
afetar produção, fora do escopo autorizado).

## 5. Validação pós-deploy

### 5.1 Depois de cada migration (leitura, não destrutivo)
```sql
select * from public.sc_notifications limit 1; -- existe, select funciona
select * from public.sc_my_plan(); -- (como um usuário de teste, ou só checar que não dá erro de definição)
select * from pg_publication_tables where pubname='supabase_realtime'; -- 3 tabelas a mais
```

### 5.2 Depois da migration 6 especificamente
```sql
-- confirmar que a política de submissão de denúncia de conversa existe e está correta
select polname, polcmd from pg_policies where tablename='sc_conversation_reports';
-- confirmar que o grant de sc_profile_comment_reports foi apertado
select grantee, privilege_type from information_schema.role_table_grants
  where table_schema='public' and table_name='sc_profile_comment_reports' and grantee in ('anon','authenticated');
-- esperado: só authenticated/SELECT
```

### 5.3 Smoke test funcional (com uma conta de teste, não uma conta real — mesmo cuidado do #45)
- Enviar uma mensagem entre duas contas de teste → confirmar 1 linha nova em `sc_notifications` para o destinatário.
- Chamar `sc_toggle_favorite`/`sc_track_profile_view` → confirmar contagem em `sc_advertiser_stats()`.
- Como staff de teste (aal2): `sc_admin_conversation_reports_queue('open')` → não deve dar erro de permissão.

### 5.4 Depois do redeploy do Node
- `GET /health` → `{ok:true}`.
- Entrar numa sala pública de teste → confirmar linha nova em `sc_live_participants` (`select * from sc_live_participants where room_id=...`).
- `POST /v1/live/reports` sem ter participado da sala → esperar `403`.
- `POST /v1/live/reports` tendo participado → esperar `201` e depois `sc_admin_live_reports_queue('pending')` (staff) mostrar a linha.

## 6. Rollback
**Garantia explícita, verificada nesta revisão**: nenhum passo de rollback abaixo remove
`sc_conversations` ou `sc_conversation_messages` — as únicas duas tabelas tocadas por estas 7
migrations que hoje têm dado real (2 e 5 linhas respectivamente, confirmado ao vivo nesta revisão).
Nenhum `drop table`/`drop column`/`delete` deste plano toca essas duas tabelas em nenhum nível.

- **Migration 1** (`20261126170000`, reconciliação do chat): **nada a reverter em produção.**
  `create table if not exists` é um no-op ali, já que `sc_conversations`/`sc_conversation_messages`/
  `sc_conversation_blocks`/`sc_conversation_reports` já existem — a migration não cria, não altera
  e não lê essas tabelas de forma destrutiva, só confirma/garante grants já concedidos (`do $$ ...
  if not already granted $$`). Em produção, rollback = não fazer nada (reaplicar o arquivo depois
  também seria no-op). **Atenção só se este arquivo for usado para provisionar um ambiente novo
  vazio** (ex.: staging do zero) — lá, e só lá, ele de fato cria as 4 tabelas, e um rollback nesse
  contexto isolado (`drop table sc_conversation_reports, sc_conversation_blocks,
  sc_conversation_messages, sc_conversations cascade`) seria seguro por não haver dado real a
  perder. Nunca executar esse `drop table` contra o projeto de produção atual.
- **Migrations 2, 3, 4, 7**: aditivas, sem risco — rollback só é necessário se uma delas causar um
  erro inesperado; nesse caso, reverter via `drop table`/`drop function` só das tabelas/funções que
  cada uma efetivamente criou do zero (`sc_notifications`; a publicação Realtime via `alter
  publication supabase_realtime drop table ...`; `sc_profile_interactions`/`sc_advertiser_favorites`;
  a RPC de quota) — nenhuma delas cria, altera ou lê `sc_conversations`/`sc_conversation_messages`.
- **Migration 5** (planos/quotas): mesma lógica — `drop trigger sc_enforce_media_quota`, `drop table sc_advertiser_plan, sc_plan_media_quota cascade` (ambas nascem vazias; nenhuma perda real possível).
- **Migration 6** (a única de risco médio): rollback de 2 níveis, mesmo padrão do #45:
  - Nível 1 (preferido): `revoke`/`grant` de volta ao estado anterior em `sc_profile_comment_reports` (reabre o grant largo — **não recomendado a menos que algo dependa dele**, ver seção 3) e `drop policy` das duas novas políticas de `sc_conversation_reports` (volta a ficar "quebrado" como estava, mas nunca foi exposição, era fail-closed).
  - Nível 2 (emergência): `drop column` das colunas de status/resolução adicionadas e `drop function` das 9 RPCs admin novas.
- **Node (`apps/api/server.js`)**: redeploy da versão anterior do serviço no Railway (rollback de 1 clique, mesmo mecanismo já usado antes).

## 7. Testes já realizados (não repetir)
19 cenários (Order 5) + 8 cenários (Order 6, incluindo a verificação isolada de aal2) em containers Postgres 17 descartáveis — ver `memory/CLAUDE_LOG.md` das entradas de 27 e 29/12/2026. Cobrem: isolamento por RLS, idempotência de notificação, bloqueio de conversa respeitado, quota com/sem configuração, expiração de tier, submissão de denúncia antes-quebrada agora funcionando, grant hardening, aal2 obrigatório em toda RPC admin nova, rejeição de staff sem aal2 e de não-staff com aal2 (isolando os dois fatores).

## 8. Revisão final (27/12/2026) — pronto para autorização
Revisão solicitada por Max após verificação de frontend feita por Roxane. Resultado:
- **Compatibilidade com a versão publicada do frontend**: confirmada. `sc_report_profile_comment`
  (única via de denúncia de comentário usada pelo frontend, em `dev/v2-experiencia` e
  `dev/codex-frontend`, segundo Roxane) é `SECURITY DEFINER` e portanto imune ao hardening de grant
  da migration 6 — verificado ao vivo nesta revisão, não só por leitura do código local.
- **Rollback das 7 migrations**: revisado e corrigido nesta rodada — o texto anterior bundava a
  migration 1 (reconciliação do chat) junto com as aditivas sob uma instrução genérica de "drop
  table do que criou", o que seria perigoso se seguido ao pé da letra em produção, já que
  `sc_conversations`/`sc_conversation_messages` têm dado real lá. Corrigido na seção 6: nenhum passo
  de rollback deste plano remove essas duas tabelas; a migration 1 não tem rollback nenhum a fazer em
  produção (é no-op ali).
- **Backup**: estado real capturado ao vivo nesta revisão (seção 4) — linha de base para comparação
  pós-deploy. Recuperação via backup diário automático do Supabase documentada (Dashboard → Database
  → Backups → Restore), com a ressalva de que é o último recurso por ser uma restauração completa do
  banco, não seletiva.
- **Sequência e validação pós-deploy**: revisadas (seções 1–2 e 5), sem mudanças necessárias — a
  ordem 1→7 + redeploy do Node continua correta, e as queries de validação pós-cada-migration
  continuam suficientes.
- **Testes**: não repetidos (nenhuma mudança de lógica SQL nesta revisão, só de documentação/plano de
  rollback e confirmação de compatibilidade) — os 8+2 cenários da rodada anterior seguem válidos.

**Pendência exclusiva de Max**: autorizar a aplicação das 7 migrations + o redeploy do Node, nesta
ordem, nesta ou em janelas separadas. Nenhuma outra confirmação está pendente.
