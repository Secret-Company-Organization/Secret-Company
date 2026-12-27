# Secret Company V30 — checklist definitivo de homologação (issue #66)

Consolidação final para Codex e Max. Referências completas: `docs/demo-homologation-profiles.md`
(contas/cenários), `docs/v30-integration-contract.md` (contrato de RPCs/rotas por tela),
`docs/prontoid-deployment-readiness.md` (ProntoID). Este arquivo só resume e cruza os três.

## 0. Seed concluído (Ordem 9, 27/12/2026)
As 22 contas (criadas diretamente no painel do Supabase por Roxane, confirmadas 22/22
autenticadas) já estão configuradas e **publicadas em produção**: `sc_demo_accounts`=22,
`sc_public_listings` com `is_demo=true`=20, todas `published=true`. Nenhuma senha foi gerada,
lida ou alterada por este agente — as contas e suas senhas já existiam, criadas por Roxane.

Duas falhas do script `supabase/seed/demo_profiles_seed.mjs` foram encontradas e corrigidas antes
da configuração (ele nunca havia sido executado contra produção até agora):
- `body_type`/`race_color`/`profile_category` usavam valores que **não existem** nas check
  constraints reais de `sc_public_listings` (ex.: categoria "casal" não existe; só
  Homens/Mulheres/Pessoas trans). Corrigido no script e aplicado com os valores reais.
- A ativação de Destaque assumia posições 1–10 livres, mas a posição 1 **já pertencia a um
  anunciante real** (Mjunior, sem expiração). Corrigido para calcular dinamicamente as posições
  livres, preservando qualquer posição de anunciante real. Em produção as 10 vagas demo ficaram
  nas posições 2–11.

## 1. Backend confirmado vivo em produção
- ☑ Os 2 anunciantes reais (Mjunior, Pedro maia) e suas posições preservados: Mjunior continua na
  posição 1 (sem expiração), Pedro maia sem posição de destaque — nenhum dos dois foi tocado.
- ☑ `sc_catalog_identity_verified` reconfirmado ao vivo com os 20 perfis demo publicados: os 2
  anunciantes reais → `identity_verified: true`; todos os 20 TESTE (incluindo os 10 com
  `verified_badge=true`) → `identity_verified: false`. Separação real vs. decorativo comprovada
  com dado de produção, não só em container isolado.
- ☑ Favoritos (`sc_subscriber_favorites`) testados ao vivo: assinante teste favoritou um perfil
  demo sem erro de constraint/FK; registro removido logo em seguida (não deixado em produção).
- ☑ Planos/quota: anunciantes demo seguem o mesmo padrão dos 2 reais (nenhuma linha em
  `sc_advertiser_plan` = tier gratuito padrão) — nenhum caso especial necessário, nenhuma falha.
- ☑ Realtime com as 3 tabelas esperadas (`sc_conversations`, `sc_conversation_messages`,
  `sc_notifications`) — inalterado.
- ☑ 10 gatilhos de notificação, RPCs de estatísticas, galeria (2), moderação/denúncias (7 admin),
  auditoria (2) — presença e grants já confirmados na rodada anterior, não re-auditados agora.
- ☑ ProntoID (#28): `sc_create_prontoid_session` corrigida (só `service_role`), migration **não
  aplicada**, nada contratado/configurado/gasto. Roteiro de ativação pós-contratação em
  `docs/prontoid-deployment-readiness.md`.

## 2. Distribuição real dos 20 acompanhantes (dados de produção, 27/12/2026)
| Perfis | Categoria | Status demonstrativo | Onde aparece | Identificação |
|---|---|---|---|---|
| TESTE 01–05 | Destaque | Online (`advertiser_presence` atual) | Carrossel de Destaque, posições 2–6 (7 dias); Busca V30 | `stage_name` "TESTE NN" + bio `[PERFIL DEMONSTRATIVO]` |
| TESTE 06–10 | Destaque | Offline (sem linha de presença) | Carrossel de Destaque, posições 7–11 (7 dias); Busca V30 | idem |
| TESTE 11–15 | Verificado demonstrativo | Online | Busca V30, perfil próprio; `verified_badge=true` só estiliza o selo demo | idem; `sc_catalog_identity_verified`→`false` |
| TESTE 16–20 | Verificado demonstrativo | Offline | Busca V30, perfil próprio | idem |

Posições reais preservadas: posição 1 = Mjunior (real, sem expiração); Pedro maia sem posição de
destaque. Nenhum dos 20 perfis demo ocupa essas posições.

Checagem para Codex/Max: `select * from public.sc_admin_demo_profiles_status();` (requer
staff+aal2) retorna os 22 registros com `published`, `verified_badge` e `home_featured_position`.

## 3. Acessos de teste — entrega segura
As 22 contas e suas senhas foram criadas por Roxane diretamente no painel do Supabase — este
agente nunca teve acesso a elas e não pode fornecê-las. Procedimento de entrega ao Codex:
1. Max (ou Roxane) confirma que as 22 senhas já estão no cofre da equipe (1Password/etc.); se
   ainda não estiverem, salvá-las lá antes de qualquer compartilhamento.
2. Compartilhar com o Codex só os e-mails + papel/categoria (tabela da seção 2, sem senha) e o
   acesso ao cofre pelo canal que a equipe já usa para credenciais — nunca por issue/commit/chat.
3. Cada conta já está identificada como demonstrativa tanto no nome (`TESTE NN`) quanto na bio.
   E-mails: `teste.acompanhante01..20@secretcompany.test` (perfis) e
   `teste.assinante1/2@secretcompany.test` (assinantes, não verificados — ver limitação do
   ProntoID em `docs/demo-homologation-profiles.md`).

## 4. Integrações de backend para o Codex integrar (contrato completo: `docs/v30-integration-contract.md` §11)
| Área | RPC/rota | Status |
|---|---|---|
| Notificações | `sc_my_notifications`, `sc_unread_notification_count`, `sc_mark_notification_read`, `sc_mark_all_notifications_read` + Realtime em `sc_notifications` | ☑ vivo |
| Realtime (chat) | `postgres_changes` em `sc_conversation_messages` | ☑ vivo |
| Favoritos | `sc_toggle_favorite`, `sc_my_favorites` | ☑ vivo, testado com dado demo real |
| Estatísticas | `sc_advertiser_stats` | ☑ vivo |
| Galerias | `sc_public_gallery_items`, `sc_public_gallery_item_source` (edge function `catalog-gallery`) | ☑ vivo (perfis demo sem mídia própria enviada — retorno vazio esperado, não é falha) |
| Moderação/denúncias | `sc_admin_{conversation,profile_comment,live}_reports_queue` + `resolve` (7 RPCs) | ☑ vivo |
| Auditorias | `sc_admin_listing_audit`, `sc_admin_live_audit_events` | ☑ vivo |
| Planos/quotas | `sc_my_plan`, `sc_admin_set_advertiser_tier`, `sc_my_media_quota_status` | ☑ vivo, demo segue mesmo padrão dos reais |
| Indicador real de identidade | `sc_catalog_identity_verified` | ☑ vivo, reconfirmado com dado demo real em produção |

## 5. ProntoID (#28)
☐ Pendente de contratação por Max. Até lá: desativado, sem custo. Roteiro completo de ativação
(o que só o fornecedor confirma vs. a sequência técnica) em `docs/prontoid-deployment-readiness.md`.

## 6. Assinatura de homologação
- [x] As 22 contas existem e os 20 perfis demonstrativos estão publicados, distribuídos conforme
      a seção 2, com os 2 anunciantes reais e suas posições preservados.
- [ ] Codex confirma visualmente os 20 perfis na home/Destaque/Busca/Secret Life, com o rótulo
      demonstrativo visível, e integra as áreas da seção 4.
- [ ] Max (ou Roxane) disponibiliza as 22 credenciais ao Codex pelo cofre da equipe (seção 3).
- [ ] Max autoriza (ou não) estender o indicador real de identidade a outras telas.
- [ ] Max decide quando contratar o ProntoID; nenhuma ação adicional até lá.

## 7. Reversão (se necessário)
`select public.sc_admin_set_demo_profiles_active(false);` despublica os 20 perfis sem apagar
nada (staff+aal2). `select public.sc_admin_remove_demo_profiles();` remove as listings demo por
completo, também reversível a qualquer momento — nenhuma das duas afeta `is_demo=false`.
