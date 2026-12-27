# Secret Company V30 — checklist definitivo de homologação (issue #66)

Consolidação final para Codex e Max. Referências completas: `docs/demo-homologation-profiles.md`
(contas/cenários), `docs/v30-integration-contract.md` §15 (contrato/achados da Ordem 10),
`docs/prontoid-deployment-readiness.md` (ProntoID). Este arquivo só resume e cruza os três.

## 0. Único passo pendente — upload físico das 20 capas (ação humana, sem chave/segredo)

Tudo do lado do banco já está pronto (linhas em `advertiser_media` aprovadas, `cover_storage_path`
preenchido — ver §4). Falta só subir os 20 arquivos PNG, já gerados e versionados no repositório
em `supabase/seed/demo-covers/teste-01.png`..`teste-20.png` (ilustrações abstratas, sem nenhuma
semelhança com pessoa real), para o bucket privado `advertiser-gallery-private`, no caminho exato
já configurado em cada perfil:

| Perfil | Caminho exato no bucket |
|---|---|
| TESTE 01 | `df03979a-474e-4eda-ae71-979575b6e29e/demo-cover.png` |
| TESTE 02 | `39cdbc41-dea7-4ba9-92b5-2ed07c556338/demo-cover.png` |
| TESTE 03 | `33d5d569-77c7-4777-a192-c875e61364e4/demo-cover.png` |
| TESTE 04 | `40a078aa-5550-4725-aca1-ffb4f90e83b9/demo-cover.png` |
| TESTE 05 | `cf1a2b2a-b3c3-478c-8cbd-85b64603a4b0/demo-cover.png` |
| TESTE 06 | `18a95ddc-ee2e-43f4-9004-403b52a1dbdc/demo-cover.png` |
| TESTE 07 | `d7ca687e-b4e1-498e-b6cb-9ed043865f31/demo-cover.png` |
| TESTE 08 | `48868b43-2c98-4233-a015-27103972fc02/demo-cover.png` |
| TESTE 09 | `1968c797-0b20-4f34-99cf-2ff436ec33a1/demo-cover.png` |
| TESTE 10 | `fefb5588-16b8-4ea3-8bc6-df8cc5814d77/demo-cover.png` |
| TESTE 11 | `3d2c7a8e-741e-408e-b74f-16875bf2e55f/demo-cover.png` |
| TESTE 12 | `dff079f2-6c3b-4d81-830e-6556c8dd6184/demo-cover.png` |
| TESTE 13 | `c3221f82-7c6c-4472-9250-7e879fd277ee/demo-cover.png` |
| TESTE 14 | `8d9b8db8-8144-456a-9242-b5645a0d6170/demo-cover.png` |
| TESTE 15 | `4dd3e45f-c8a3-4dac-8ce1-5cce40b33c78/demo-cover.png` |
| TESTE 16 | `2e008fdb-6382-4b58-bf6b-f07e25686b07/demo-cover.png` |
| TESTE 17 | `d3c6af1f-2d6d-4779-be05-c906dcda41b4/demo-cover.png` |
| TESTE 18 | `ebd3bcf6-c393-446c-9237-cf1c7271613d/demo-cover.png` |
| TESTE 19 | `37b5334d-1b24-46ec-85a6-a85a24d2e1f4/demo-cover.png` |
| TESTE 20 | `36cbb98e-4426-4a79-bd56-f1659dabf9bd/demo-cover.png` |

**Como subir (nenhuma opção precisa da service role key):**
- **Opção A — painel do Supabase** (igual ao que a Roxane já fez para as contas): Storage →
  `advertiser-gallery-private` → criar uma pasta com o nome exato de cada UUID acima → subir o
  arquivo `teste-NN.png` correspondente dentro dela, renomeado para `demo-cover.png`.
- **Opção B — script local** (`supabase/seed/demo_cover_photos_seed.mjs`, precisa da
  `SUPABASE_SERVICE_ROLE_KEY` só no terminal local, como o seed de contas): já faz o upload e
  reconfirma a mesma ligação no banco (idempotente, não duplica).

Assim que o upload (qualquer uma das opções) terminar, as 20 capas funcionam imediatamente — nada
mais precisa ser mudado no banco.

## 1. Achados da Ordem 10 corrigidos em produção (issue #71, commit 55f3118 do Codex)
- ☑ **UF/bairro nulos em todos os 20 perfis** — causa raiz: o gatilho `sc_copy_listing_location`
  (preexistente, pensado para anunciantes reais) sobrescreve `state_code`/`neighborhood`/
  `displayed_age` a partir de `advertiser_drafts` aprovado sempre que a listing é publicada —
  como os 20 TESTE nunca tiveram uma linha em `advertiser_drafts`, esses três campos ficavam nulos
  silenciosamente. Corrigido criando a linha `approved` correspondente para cada um e forçando o
  gatilho a rodar de novo. Ver `docs/v30-integration-contract.md` §15 para o detalhe técnico.
- ☑ **42501 em `is_demo`/`verified_badge`** — essas duas colunas nunca tiveram grant de coluna para
  `anon`/`authenticated` (só `postgres`/`service_role`). Corrigido com um grant estritamente
  dessas duas colunas (migration `20261230100000_demo_catalog_public_badge_grants.sql`),
  confirmado ao vivo simulando o papel `anon`.
- ☑ **Capas 404** — ligação completa do lado do banco feita (ver §0); só falta o upload físico.
- ☑ **Presença 0/20 online** — já tinha expirado naturalmente (mais de 2 minutos desde o último
  `last_seen_at`, comportamento correto, não um bug). Reatualizada para os 10 perfis "online"; cada
  um dos 20 ganhou uma linha `approved` em `advertiser_applications`, pré-requisito que faltava
  para a própria RPC de presença (`sc_touch_advertiser_presence`) funcionar numa sessão real
  logada como TESTE NN — agora qualquer sessão real mantém a presença viva como um anunciante
  real, com a mesma expiração natural de 2 minutos sem heartbeat.
- ☑ Secret Live real continua bloqueado para as 20 contas por desenho: nenhuma delas tem linha em
  `sc_identity_reviews`, então `verified()`/`advertiserEligible()` seguem `false` mesmo com
  `advertiser_applications.status='approved'` — nenhuma sala de transmissão real pode ser aberta.

## 2. Distribuição real dos 20 acompanhantes (dados de produção, 27/12/2026, pós-Ordem 10)
| Perfis | Categoria | Status | UF — Cidade — Bairro |
|---|---|---|---|
| TESTE 01 | Destaque | Online | RS — Porto Alegre — Moinhos de Vento |
| TESTE 02 | Destaque | Online | MA — São Luís — Renascença |
| TESTE 03 | Destaque | Online | RN — Natal — Ponta Negra |
| TESTE 04 | Destaque | Online | GO — Goiânia — Setor Bueno |
| TESTE 05 | Destaque | Online | SP — São Paulo — Moema |
| TESTE 06 | Destaque | Offline | PR — Curitiba — Batel |
| TESTE 07 | Destaque | Offline | MT — Cuiabá — Centro |
| TESTE 08 | Destaque | Offline | ES — Vitória — Praia do Canto |
| TESTE 09 | Destaque | Offline | RJ — Rio de Janeiro — Copacabana |
| TESTE 10 | Destaque | Offline | MG — Belo Horizonte — Savassi |
| TESTE 11 | Verificado demonstrativo | Online | SC — Florianópolis — Centro |
| TESTE 12 | Verificado demonstrativo | Online | BA — Salvador — Barra |
| TESTE 13 | Verificado demonstrativo | Online | PE — Recife — Boa Viagem |
| TESTE 14 | Verificado demonstrativo | Online | CE — Fortaleza — Meireles |
| TESTE 15 | Verificado demonstrativo | Online | PA — Belém — Nazaré |
| TESTE 16 | Verificado demonstrativo | Offline | DF — Brasília — Asa Sul |
| TESTE 17 | Verificado demonstrativo | Offline | AM — Manaus — Adrianópolis |
| TESTE 18 | Verificado demonstrativo | Offline | MS — Campo Grande — Centro |
| TESTE 19 | Verificado demonstrativo | Offline | PB — João Pessoa — Manaíra |
| TESTE 20 | Verificado demonstrativo | Offline | AL — Maceió — Pajuçara |

Destaque ocupa as posições 2–11 (7 dias) — posição 1 é de um anunciante real (Mjunior, sem
expiração) e nunca foi tocada; Pedro maia (o outro anunciante real) segue sem posição de destaque.
Todos identificados: `stage_name` "TESTE NN" + bio `[PERFIL DEMONSTRATIVO]`; `is_demo`/
`verified_badge` agora públicos para o frontend estilizar o rótulo/selo demonstrativo.

Checagem para Codex/Max: `select * from public.sc_admin_demo_profiles_status();` (staff+aal2).

## 3. Acessos de teste — entrega segura
As 22 contas e suas senhas foram criadas por Roxane diretamente no painel do Supabase — este
agente nunca teve acesso a elas. Procedimento de entrega ao Codex:
1. Confirmar que as 22 senhas já estão no cofre da equipe (1Password/etc.).
2. Compartilhar com o Codex só os e-mails + papel/categoria (seção 2, sem senha) pelo canal que a
   equipe já usa para credenciais — nunca por issue/commit/chat.
3. Cada conta já está identificada como demonstrativa no nome (`TESTE NN`) e na bio.
   E-mails: `teste.acompanhante01..20@secretcompany.test` e `teste.assinante1/2@secretcompany.test`
   (assinantes, não verificados — ProntoID indisponível, ver `docs/demo-homologation-profiles.md`).

## 4. Integrações de backend para o Codex integrar (contrato completo: `docs/v30-integration-contract.md` §11, §15)
| Área | RPC/rota | Status |
|---|---|---|
| Notificações | `sc_my_notifications` + Realtime em `sc_notifications` | ☑ vivo |
| Realtime (chat) | `postgres_changes` em `sc_conversation_messages` | ☑ vivo |
| Favoritos | `sc_toggle_favorite`, `sc_my_favorites` | ☑ vivo, testado com dado demo real |
| Estatísticas | `sc_advertiser_stats` | ☑ vivo |
| Galerias | `sc_public_gallery_items`/`sc_public_gallery_item_source` | ☑ vivo |
| Capa do cartão | edge function `catalog-cover` → `sc_public_cover_source` | ☑ ligado no banco; falta só o upload físico (§0) |
| Moderação/denúncias | 7 RPCs `sc_admin_*_reports_queue`/`resolve` | ☑ vivo |
| Auditorias | `sc_admin_listing_audit`, `sc_admin_live_audit_events` | ☑ vivo |
| Planos/quotas | `sc_my_plan`, `sc_my_media_quota_status` | ☑ vivo, demo segue mesmo padrão dos reais |
| Indicador real de identidade | `sc_catalog_identity_verified` | ☑ vivo, separado de `verified_badge` |
| Online/offline (vitrine Secret Life V22) | `sc_catalog_online` | ☑ vivo; expira em 2min sem heartbeat real (por desenho) |
| Selo demonstrativo público | `is_demo`, `verified_badge` direto na tabela | ☑ vivo desde a Ordem 10 (antes dava 42501) |

## 5. ProntoID (#28)
☐ Pendente de contratação por Max. Até lá: desativado, sem custo.

## 6. Assinatura de homologação
- [x] 20 perfis demonstrativos publicados, distribuídos em 20 estados reais, com UF/bairro/idade
      corretos, posições de Destaque e presença online/offline corrigidas (Ordem 10).
- [x] `is_demo`/`verified_badge` publicamente legíveis; indicador real de identidade confirmado
      separado.
- [ ] Upload físico das 20 capas (seção 0) — único passo que falta para fechar o achado de 404.
- [ ] Codex confirma visualmente os 20 perfis nas telas e integra as áreas da seção 4.
- [ ] Max (ou Roxane) disponibiliza as 22 credenciais ao Codex pelo cofre da equipe (seção 3).
- [ ] Max decide quando contratar o ProntoID; nenhuma ação adicional até lá.

## 7. Reversão (se necessário)
`select public.sc_admin_set_demo_profiles_active(false);` despublica sem apagar nada (staff+aal2).
`select public.sc_admin_remove_demo_profiles();` remove as listings demo por completo (mantém
`sc_demo_accounts` e as contas). Nenhuma das duas afeta `is_demo=false` (os 2 anunciantes reais).
