# Plano definitivo de aplicação em produção — issue #66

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
- `sc_conversation_reports`: hoje, **a submissão de denúncia de conversa está de fato quebrada** em produção (RLS enabled, zero política — toda tentativa de INSERT falha). Esta migration a conserta. Se já existir alguma denúncia inserida por outro caminho (improvável, dado o RLS atual, mas não verificado por `select count(*)` ao vivo antes desta migration — ver checklist), ela continuará visível, só ganha `status='open'` por padrão.
- `sc_profile_comment_reports`: a migration faz `revoke all ... from anon, authenticated` antes de conceder só `select`. Se o frontend atual fizer qualquer leitura/escrita DIRETA nesta tabela via PostgREST (sem ser pela RPC `sc_report_profile_comment`), ela pararia de funcionar. **Não identificado nenhum consumidor direto** (grep em todo o repositório não aplicável ao frontend por estar fora do escopo desta sessão) — recomenda-se Max confirmar rapidamente no `index.html`/JS do frontend antes de aplicar, já que este agente não pode inspecionar o frontend nesta rodada.
- `sc_live_reports`: só adiciona colunas; nenhum grant/política muda.

## 4. Backup (antes de qualquer aplicação)
Capturar e guardar fora do banco (ex.: colar num arquivo local, não commitado):
```sql
select pg_get_functiondef('public.sc_report_profile_comment'::regproc);
select grantee, privilege_type from information_schema.role_table_grants
  where table_schema='public' and table_name='sc_profile_comment_reports';
select count(*) from public.sc_conversation_reports;
select count(*) from public.sc_profile_comment_reports;
select count(*) from public.sc_live_reports;
```
Supabase mantém backup automático diário do projeto (plano atual) — nenhuma ação extra de backup além da acima é necessária; não é uma migration destrutiva (nenhum `drop table`/`drop column`/`delete`).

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
- **Migrations 1, 2, 3, 4, 7**: aditivas, sem risco — rollback só é necessário se uma delas causar um erro inesperado; nesse caso, reverter via `drop table`/`drop function` do que ela criou (nenhuma delas altera tabela pré-existente além de `advertiser_media`'s trigger, que pode ser removida com `drop trigger sc_enforce_media_quota on public.advertiser_media`).
- **Migration 5** (planos/quotas): mesma lógica — `drop trigger sc_enforce_media_quota`, `drop table sc_advertiser_plan, sc_plan_media_quota cascade`.
- **Migration 6** (a única de risco médio): rollback de 2 níveis, mesmo padrão do #45:
  - Nível 1 (preferido): `revoke`/`grant` de volta ao estado anterior em `sc_profile_comment_reports` (reabre o grant largo — **não recomendado a menos que algo dependa dele**, ver seção 3) e `drop policy` das duas novas políticas de `sc_conversation_reports` (volta a ficar "quebrado" como estava, mas nunca foi exposição, era fail-closed).
  - Nível 2 (emergência): `drop column` das colunas de status/resolução adicionadas e `drop function` das 9 RPCs admin novas.
- **Node (`apps/api/server.js`)**: redeploy da versão anterior do serviço no Railway (rollback de 1 clique, mesmo mecanismo já usado antes).

## 7. Testes já realizados (não repetir)
19 cenários (Order 5) + 8 cenários (Order 6, incluindo a verificação isolada de aal2) em containers Postgres 17 descartáveis — ver `memory/CLAUDE_LOG.md` das entradas de 27 e 29/12/2026. Cobrem: isolamento por RLS, idempotência de notificação, bloqueio de conversa respeitado, quota com/sem configuração, expiração de tier, submissão de denúncia antes-quebrada agora funcionando, grant hardening, aal2 obrigatório em toda RPC admin nova, rejeição de staff sem aal2 e de não-staff com aal2 (isolando os dois fatores).

## 8. Decisão pendente de Max
Autorizar a aplicação das 7 migrations + o redeploy do Node, nesta ordem, nesta ou em janelas
separadas — e confirmar a checagem do item da seção 3 sobre `sc_profile_comment_reports` antes da
migration 6 especificamente, já que este agente não pôde inspecionar o frontend para confirmar
ausência de uso direto da tabela.
