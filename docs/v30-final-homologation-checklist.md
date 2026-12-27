# Secret Company V30 — checklist definitivo de homologação (issue #66)

Consolidação final para Codex e Max. Referências completas: `docs/demo-homologation-profiles.md`
(contas/cenários), `docs/v30-integration-contract.md` (contrato de RPCs/rotas por tela),
`docs/prontoid-deployment-readiness.md` (ProntoID). Este arquivo só resume e cruza os três.

## 0. Único passo pendente, bloqueando os itens 2–3 abaixo
As 22 contas demonstrativas (TESTE 01–20 + ASSINANTE TESTE 1–2) **ainda não existem em produção**
(confirmado por leitura em 27/12/2026: `sc_demo_accounts`=0, perfis `is_demo`=0). A migration já
está aplicada; só falta Max rodar o seed **localmente**, pois a chave de serviço nunca deve passar
por este agente (`docs/demo-homologation-profiles.md` §5):
```
cd apps/api
SUPABASE_URL=https://mqtzyuusvninahljvvwf.supabase.co SUPABASE_SERVICE_ROLE_KEY=<só no terminal> node supabase/seed/demo_profiles_seed.mjs --activate
```
Assim que confirmado, os itens ☐ abaixo passam a ser verificáveis ao vivo.

## 1. Backend já confirmado vivo em produção (não re-auditado, só checado nesta rodada)
- ☑ 10 gatilhos de notificação ativos, Realtime com as 3 tabelas esperadas, RPCs de favoritos,
  estatísticas, galeria (2), moderação/denúncias (7 admin), auditoria (2) e planos/quota (3) —
  todos presentes e com grant correto. Evidência completa da aplicação original:
  `memory/CLAUDE_LOG.md`, "continuação 7".
- ☑ `sc_catalog_identity_verified` — reconfirmado nesta rodada: os 2 anunciantes reais retornam
  `identity_verified: true`, `verified_badge: false` (coluna decorativa, separada por desenho).
- ☑ ProntoID (#28): `sc_create_prontoid_session` corrigida (só `service_role`), migration **não
  aplicada**, nada contratado/configurado/gasto. Roteiro de ativação pós-contratação em
  `docs/prontoid-deployment-readiness.md`.

## 2. Distribuição dos 20 acompanhantes (verificável só após o passo 0)
| Categoria | Perfis | Onde aparece | Identificação |
|---|---|---|---|
| Destaque | TESTE 01–10 | carrossel de Destaque (posições 1–10, 7 dias) + página inicial/Busca | `stage_name` "TESTE NN" + bio `[PERFIL DEMONSTRATIVO]` |
| Verificado demonstrativo | TESTE 11–20 | Busca V30, perfil próprio — `sc_catalog_identity_verified` retorna `false` (não é verificação real); `verified_badge=true` só estiliza o selo demo | idem acima |
| Secret Life Online | TESTE 01–05, 11–15 | `sc_private.advertiser_presence` com `last_seen_at` recente → ponto "online" no catálogo | idem acima; nunca cria sala real (`advertiserEligible()` sempre nega para contas demo) |
| Secret Life Offline | TESTE 06–10, 16–20 | sem linha de presença → ponto "offline" | idem acima |
| Busca V30 (filtros) | todos os 20 | cidade/bairro/idade/corpo/cor/categoria variados (ver script) | idem acima |

Checagem recomendada após o passo 0: `select public.sc_admin_demo_profiles_status();` (staff+aal2)
confirma `published`, `verified_badge` e `home_featured_position` de cada um dos 22 registros.

## 3. Acessos de teste — entrega segura (verificável só após o passo 0)
As senhas são impressas **uma única vez**, no terminal de Max, no momento do seed — nunca
commitadas, nunca enviadas neste chat. Procedimento de entrega ao Codex:
1. Max salva as 22 senhas no cofre da equipe (1Password/etc.) assim que rodar o seed.
2. Compartilha com o Codex só os e-mails + papel/categoria (já documentados em
   `docs/demo-homologation-profiles.md` §2, sem senha) e o acesso ao cofre pelo canal que a equipe
   já usa para credenciais — nunca por issue/commit/chat.
3. Cada conta já está identificada como demonstrativa tanto no nome (`TESTE NN`) quanto na bio.

## 4. Integrações de backend para o Codex integrar (contrato completo: `docs/v30-integration-contract.md` §11)
| Área | RPC/rota | Status |
|---|---|---|
| Notificações | `sc_my_notifications`, `sc_unread_notification_count`, `sc_mark_notification_read`, `sc_mark_all_notifications_read` + Realtime em `sc_notifications` | ☑ vivo |
| Realtime (chat) | `postgres_changes` em `sc_conversation_messages` | ☑ vivo |
| Favoritos | `sc_toggle_favorite`, `sc_my_favorites` | ☑ vivo |
| Estatísticas | `sc_advertiser_stats` | ☑ vivo |
| Galerias | `sc_public_gallery_items`, `sc_public_gallery_item_source` (edge function `catalog-gallery`) | ☑ vivo |
| Moderação/denúncias | `sc_admin_{conversation,profile_comment,live}_reports_queue` + `resolve` (7 RPCs) | ☑ vivo |
| Auditorias | `sc_admin_listing_audit`, `sc_admin_live_audit_events` | ☑ vivo |
| Planos/quotas | `sc_my_plan`, `sc_admin_set_advertiser_tier`, `sc_my_media_quota_status` | ☑ vivo |
| Indicador real de identidade | `sc_catalog_identity_verified` | ☑ vivo, separado de `verified_badge` |

Todas já validadas na aplicação original (triggers/grants/contagens) — não repetido nesta rodada,
só confirmada a presença/saúde atual (ver seção 1).

## 5. ProntoID (#28)
☐ Pendente de contratação por Max. Até lá: desativado, sem custo. Roteiro completo de ativação
(o que só o fornecedor confirma vs. a sequência técnica) em `docs/prontoid-deployment-readiness.md`.

## 6. Assinatura de homologação
- [ ] Max roda o seed (seção 0) e confirma a contagem de contas criadas.
- [ ] Codex confirma visualmente os 20 perfis na home/Destaque/Busca/Secret Life, com o rótulo
      demonstrativo visível, e integra as áreas da seção 4.
- [ ] Max autoriza (ou não) estender o indicador real de identidade a outras telas.
- [ ] Max decide quando contratar o ProntoID; nenhuma ação adicional até lá.
