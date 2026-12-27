# Perfis de homologação — Secret Company V30 (issue #66)

Testado em container isolado; migration aplicada em produção em 27/12/2026 (autorizada por Max).
**Ordem 9 (27/12/2026): concluído.** As 22 contas foram criadas por Roxane diretamente no painel
do Supabase (confirmadas 22/22 autenticadas); os 20 perfis demonstrativos + presença online/offline
foram configurados e publicados em produção, preservando os 2 anunciantes reais e suas posições de
Destaque. Ver `docs/v30-final-homologation-checklist.md` §0–2 para o resultado completo.

## 1. O que existe

- Migration `supabase/migrations/20261230090000_demo_homologation_profiles_infrastructure.sql` —
  **aplicada em produção**: colunas `sc_public_listings.is_demo`/`verified_badge`, tabela
  `sc_demo_accounts` e 3 RPCs staff-only (aal2 + `sc_is_staff()`): `sc_admin_demo_profiles_status()`,
  `sc_admin_set_demo_profiles_active(boolean)`, `sc_admin_remove_demo_profiles()`. Validado após a
  aplicação: 2 novas colunas, tabela e 3 RPCs presentes, `sc_public_listings`=2 e `auth.users`=7
  inalterados (zero perda de dado).
- Script `supabase/seed/demo_profiles_seed.mjs`: cria as 22 contas (Admin API) + 20 listings +
  presença online para 10 delas. `node supabase/seed/demo_profiles_seed.mjs --activate` já publica
  e atribui Destaque. Sem `--activate`, cria tudo com `published=false` (invisível) até alguém
  chamar `sc_admin_set_demo_profiles_active(true)`. **Corrigido em 27/12/2026** (achado ao aplicar
  em produção pela primeira vez): os valores de `body_type`/`race_color`/`profile_category`
  usavam rótulos e uma 4ª categoria ("casal") que não existem nas check constraints reais; e a
  atribuição de Destaque assumia posições 1–10 livres, quando a posição 1 já pertencia a um
  anunciante real. O script agora usa os valores reais e calcula as posições livres dinamicamente.

## 2. Contas (e-mails; senhas geradas na hora, nunca commitadas — ver seção 5)

| Label | E-mail | Papel | Categoria |
|---|---|---|---|
| TESTE 01–05 | teste.acompanhante01..05@secretcompany.test | acompanhante | Destaque, online |
| TESTE 06–10 | teste.acompanhante06..10@secretcompany.test | acompanhante | Destaque, offline |
| TESTE 11–15 | teste.acompanhante11..15@secretcompany.test | acompanhante | Verificado (demo), online |
| TESTE 16–20 | teste.acompanhante16..20@secretcompany.test | acompanhante | Verificado (demo), offline |
| ASSINANTE TESTE 1/2 | teste.assinante1/2@secretcompany.test | assinante | contas autenticadas de teste |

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
| Destaque | TESTE 01–10 aparecem no carrossel de Destaque (posições 2–11, 7 dias — posição 1 é de um anunciante real, preservada) |
| Verificado (demo) | TESTE 11–20 mostram `verified_badge=true` — Codex usa esse campo para estilizar o selo dourado |
| Favoritos | Logar como ASSINANTE TESTE 1/2 → `sc_toggle_favorite`/`sc_my_favorites` sobre qualquer TESTE NN |
| Mensagens | ASSINANTE TESTE inicia conversa com um TESTE NN (listing publicado) |
| Notificações | Mensagem/decisão de moderação sobre uma conta demo dispara `sc_notifications` normalmente |
| Galeria | Upload de mídia sintética para um `advertiser_media` de uma conta TESTE NN (fotos/placeholders fictícios, nunca de pessoa real) |
| Moderação/denúncias | Denunciar uma conversa/comentário envolvendo um TESTE NN; staff resolve pelas RPCs já existentes |
| Estatísticas | `sc_advertiser_stats()` logado como um TESTE NN mostra views/favoritos/mensagens reais gerados no teste |
| Salas Secret Live | **Não** testar com os 20 TESTE — usar uma conta já elegível e verificada de verdade (fora deste lote), por design (seção 3) |

## 5. Procedimento — execução local por Max (histórico; tornou-se desnecessário na Ordem 9)

As 22 contas acabaram sendo criadas por Roxane diretamente no painel do Supabase, então o
procedimento abaixo não chegou a ser executado — a configuração dos perfis (seção 1) foi feita
depois, ligando os perfis às contas já existentes, sem jamais tocar em senhas. Mantido aqui só como
referência para uma eventual recriação total das contas do zero.

A `SUPABASE_SERVICE_ROLE_KEY` de produção dá acesso total ao banco (ignora RLS). Por isso este
agente não deve manuseá-la, e o script deve ser executado por Max, localmente, sem nunca escrever
a chave em um arquivo rastreado pelo Git:

1. Pegue a `service_role key` real só no painel do Supabase (Project Settings → API) — nunca cole
   a chave no chat ou em qualquer arquivo do repositório.
2. Rode o comando abaixo em um terminal local, passando a chave **só como variável de ambiente da
   própria chamada** (nunca em `.env` versionado; `.gitignore` deste repositório já exclui
   `.env`/`.env.*`, mas o jeito mais seguro continua sendo nunca escrevê-la em arquivo):
   ```
   cd apps/api   # ou raiz do repo, onde supabase/seed estiver acessível
   SUPABASE_URL=https://mqtzyuusvninahljvvwf.supabase.co SUPABASE_SERVICE_ROLE_KEY=<cole aqui, só no terminal> node supabase/seed/demo_profiles_seed.mjs --activate
   ```
3. Copie as 22 senhas impressas no terminal para um cofre (1Password/etc.) — nunca para um arquivo
   do repositório, nunca para o chat.
4. Feche o terminal/limpe o histórico do shell depois (`history -c` ou equivalente), já que a chave
   ficou visível no comando digitado.
5. Rodar de novo sem `--activate` é idempotente (pula e-mails já existentes) — útil para
   reexecutar caso algo falhe no meio.
6. Avise aqui quando terminar, com a contagem de contas criadas (não a chave) — este agente então
   valida os 20 perfis publicamente e a contagem de contas, só com leitura (sem jamais precisar da
   chave).

## 6. Pendências exclusivas de Max

1. ~~Confirmar o nível de visibilidade pública~~ — **decidido em 27/12/2026**: visibilidade pública
   em produção (vitrine, Destaques, Busca V30, categorias demonstrativas Online/Offline do Secret
   Life), conforme já implementado (seção 3).
2. ~~Contas de assinante de teste e verificação~~ — **resolvido em 27/12/2026**: confirmado por
   consulta direta à produção que `sc_prontoid_verifications`/`sc_prontoid_quota_config` **não
   existem no banco** (a integração ProntoID — issue #28 — nunca foi implantada em produção; o
   feature flag está indisponível por construção, não só desligado). Conforme autorizado, **nenhuma
   verificação será simulada**: `teste.assinante1/2` permanecem sem `sc_identity_reviews`,
   documentado como limitação funcional (fluxos que exigem `sc_is_verified_subscriber()` — contato,
   galeria — não são testáveis com essas 2 contas).
3. ~~Execução do seed script em produção~~ — **resolvido em 27/12/2026 (Ordem 9)**: as 22 contas
   foram criadas por Roxane via painel do Supabase; os 20 perfis + presença foram configurados e
   publicados em produção, com os 2 anunciantes reais e suas posições de Destaque preservados.
4. **Achado confirmado em 27/12/2026 — `verified_badge` NÃO está (e não deve ser confundido com)
   verificação real**: consulta direta mostrou que os 2 anunciantes reais (Mjunior, Pedro maia),
   ambos genuinamente `identity_verified=true`/`age_verified=true` em `sc_identity_reviews`, têm
   `verified_badge=false` — porque essa coluna é exclusivamente decorativa/demo, nunca escrita a
   partir de dados reais de KYC. **Atenção para o Codex**: usar `verified_badge` como "o" selo
   verificado geral do produto faria anunciantes reais verificados aparecerem como não-verificados.
   Ele deve ser lido só para linhas `is_demo=true` (os 10 perfis TESTE 11–20). Para um selo público
   real ligado a `sc_identity_reviews`, é necessária uma RPC pública nova e dedicada (recomendação
   já registrada desde a aplicação em produção do backend, issue #66, item 6) — não existe hoje.

## 7. Remoção/desativação coletiva
- Pausar sem apagar: `select public.sc_admin_set_demo_profiles_active(false);` (staff, aal2).
- Reativar: `select public.sc_admin_set_demo_profiles_active(true);`.
- Apagar os dados (listings + conversas/denúncias ligadas): `select
  public.sc_admin_remove_demo_profiles();`. Para apagar as 22 contas por completo, usar a Admin API
  (`supabase.auth.admin.deleteUser(id)` para cada `user_id` de `sc_demo_accounts`) — cascade cuida
  do resto (mídia, favoritos, presença, etc.).

## 8. Ordem 10 (27/12/2026) — correções pós-homologação do Codex (#71, commit 55f3118)

UF/bairro/idade dos 20 perfis estavam nulos (um gatilho preexistente de publicação só preenche
esses campos a partir de `advertiser_drafts` aprovado, que os TESTE nunca tinham); `is_demo`/
`verified_badge` davam 42501 para visitantes (faltava grant de coluna); as 20 capas davam 404
(nunca haviam sido ligadas); presença tinha expirado naturalmente. Tudo corrigido em produção —
detalhe técnico completo em `docs/v30-integration-contract.md` §15 e
`docs/v30-final-homologation-checklist.md` §0–1. Os 20 perfis agora estão em 20 estados brasileiros
distintos (tabela na checklist §2). Único passo que resta: upload físico das 20 imagens de capa
(já geradas em `supabase/seed/demo-covers/`, ligação no banco já pronta) — checklist §0.
