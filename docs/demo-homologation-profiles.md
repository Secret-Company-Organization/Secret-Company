# Perfis de homologação — Secret Company V30 (issue #66)

Preparado e testado em container isolado. **Não aplicado em produção** — requer autorização de Max
para rodar `supabase/seed/demo_profiles_seed.mjs` contra o projeto real.

## 1. O que existe

- Migration `supabase/migrations/20261230090000_demo_homologation_profiles_infrastructure.sql`:
  colunas `sc_public_listings.is_demo`/`verified_badge`, tabela `sc_demo_accounts` e 3 RPCs
  staff-only (aal2 + `sc_is_staff()`): `sc_admin_demo_profiles_status()`,
  `sc_admin_set_demo_profiles_active(boolean)`, `sc_admin_remove_demo_profiles()`.
- Script `supabase/seed/demo_profiles_seed.mjs`: cria as 22 contas (Admin API) + 20 listings +
  presença online para 10 delas. `node supabase/seed/demo_profiles_seed.mjs --activate` já publica
  e atribui Destaque. Sem `--activate`, cria tudo com `published=false` (invisível) até alguém
  chamar `sc_admin_set_demo_profiles_active(true)`.

## 2. Contas (e-mails; senhas geradas na hora, nunca commitadas — ver seção 5)

| Label | E-mail | Papel | Categoria |
|---|---|---|---|
| TESTE 01–05 | teste.acompanhante01..05@secretcompany.test | acompanhante | Destaque, online |
| TESTE 06–10 | teste.acompanhante06..10@secretcompany.test | acompanhante | Destaque, offline |
| TESTE 11–15 | teste.acompanhante11..15@secretcompany.test | acompanhante | Verificado (demo), online |
| TESTE 16–20 | teste.acompanhante16..20@secretcompany.test | acompanhante | Verificado (demo), offline |
| ASSINANTE TESTE 1/2 | teste.assinante01/02@secretcompany.test | assinante | contas autenticadas de teste |

Cidades/bairros/idade/corpo/cor/categoria variados entre as 20 (ver `CITIES`/`BODY_TYPES`/etc. no
script) para exercitar os filtros da Busca V30.

## 3. Decisões de segurança (por que o design é assim)

- **"Verificado" é só um flag de exibição** (`sc_public_listings.verified_badge`), nunca escreve em
  `sc_identity_reviews`/`identity_verification_requests` (tabelas reais de KYC). Nenhuma verificação
  real é falsificada.
- **Nenhum perfil demonstrativo pode hospedar Secret Live real**: `advertiserEligible()`
  (`apps/api/server.js`) exige `sc_identity_reviews` real + `advertiser_applications.status =
  'approved'`, nenhum dos quais é criado para contas demo. Logo, `/v1/live/rooms/public` e
  `/v1/live/media/*` rejeitam essas contas por construção — **impossível simular uma transmissão
  ativa perante visitantes reais**, sem precisar de nenhuma checagem nova no Node.
- **"Online"/"offline" nos 20 perfis é o indicador de presença** (`sc_private.advertiser_presence`,
  o ponto verde do catálogo), não uma sala do Secret Live — mecanismo já existente, zero código novo.
- **"Destaque" usa a RPC real `sc_assign_home_featured`**, sem nenhum mecanismo paralelo.
- **Visibilidade pública — decidido por Max em 27/12/2026**: os 20 cartões ficam com `published=true`
  quando ativados (mesmo caminho real de RLS/catálogo que qualquer anunciante publicado) — aparecem
  na vitrine, nos Destaques, na Busca V30 e nas categorias demonstrativas Online/Offline do Secret
  Life, para qualquer visitante, **claramente identificados** (`stage_name` "TESTE NN" + bio com
  `[PERFIL DEMONSTRATIVO]`), sem possibilidade de confusão com acompanhantes reais, sem representar
  verificação de identidade real, transmissão ativa ou disponibilidade para contratação (ver acima).

## 4. Cenários de homologação (reaproveitam os mesmos perfis em todas as telas)

| Funcionalidade | Como testar |
|---|---|
| Página inicial / Busca V30 | Após ativar, os 20 aparecem na grade/carrossel; filtrar por cidade/idade/categoria usando as variações semeadas |
| Destaque | TESTE 01–10 aparecem no carrossel de Destaque (posições 1–10, 7 dias) |
| Verificado (demo) | TESTE 11–20 mostram `verified_badge=true` — Codex usa esse campo para estilizar o selo dourado |
| Favoritos | Logar como ASSINANTE TESTE 1/2 → `sc_toggle_favorite`/`sc_my_favorites` sobre qualquer TESTE NN |
| Mensagens | ASSINANTE TESTE inicia conversa com um TESTE NN (listing publicado) |
| Notificações | Mensagem/decisão de moderação sobre uma conta demo dispara `sc_notifications` normalmente |
| Galeria | Upload de mídia sintética para um `advertiser_media` de uma conta TESTE NN (fotos/placeholders fictícios, nunca de pessoa real) |
| Moderação/denúncias | Denunciar uma conversa/comentário envolvendo um TESTE NN; staff resolve pelas RPCs já existentes |
| Estatísticas | `sc_advertiser_stats()` logado como um TESTE NN mostra views/favoritos/mensagens reais gerados no teste |
| Salas Secret Live | **Não** testar com os 20 TESTE — usar uma conta já elegível e verificada de verdade (fora deste lote), por design (seção 3) |

## 5. Procedimento (quando Max autorizar)

```
cd apps/api   # ou raiz do repo, onde supabase/seed estiver acessível
SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node supabase/seed/demo_profiles_seed.mjs --activate
```
Copiar as 22 senhas impressas no terminal para um cofre (1Password/etc.) — nunca para um arquivo do
repositório. Rodar de novo sem `--activate` é idempotente (pula e-mails já existentes).

## 6. Pendências exclusivas de Max

1. ~~Confirmar o nível de visibilidade pública~~ — **decidido em 27/12/2026**: visibilidade pública
   em produção (vitrine, Destaques, Busca V30, categorias demonstrativas Online/Offline do Secret
   Life), conforme já implementado (seção 3).
2. **Contas de assinante de teste e verificação**: hoje `teste.assinante01/02` ficam **sem**
   `sc_identity_reviews` (não verificadas) — não falsificamos KYC. Isso bloqueia testar fluxos que
   exigem `sc_is_verified_subscriber()` (contato, galeria). Se a Prontoid tiver um modo
   sandbox/teste genuíno, essas 2 contas podem passar por ele de verdade; senão, ficam limitadas aos
   fluxos não-verificados. **Ainda pendente.**
3. **Autorizar a execução do script** contra produção (seção 5) — nada foi inserido ainda.
   **Ainda pendente** (a autorização de visibilidade pública define o design; a inserção em si
   requer uma ordem própria, por envolver criação de contas reais e alteração de schema em produção).

## 7. Remoção/desativação coletiva
- Pausar sem apagar: `select public.sc_admin_set_demo_profiles_active(false);` (staff, aal2).
- Reativar: `select public.sc_admin_set_demo_profiles_active(true);`.
- Apagar os dados (listings + conversas/denúncias ligadas): `select
  public.sc_admin_remove_demo_profiles();`. Para apagar as 22 contas por completo, usar a Admin API
  (`supabase.auth.admin.deleteUser(id)` para cada `user_id` de `sc_demo_accounts`) — cascade cuida
  do resto (mídia, favoritos, presença, etc.).
