# V39 — Homologação técnica final, runbook de implantação e plano de staging (Ordem 29)

Status: **preparação. Nada aplicado em remoto.** Execução em staging/produção só com autorização expressa de Max.

## 1. Versões e branches
| Item | SHA | Observação |
|---|---|---|
| Backend `dev/claude-backend` | ver CLAUDE_LOG (HEAD da Ordem 29) | origem preservada |
| Frontend `dev/codex-frontend` | `fa547ca` | origem preservada, sem alterações em `supabase/` nem `apps/` |
| Integração `integration/ordem29-v38` | merge limpo dos dois | backend/`supabase`/`apps` idênticos ao backend; **não** mergeada em nenhuma branch original |

## 2. Evidências (stack local real: PostgREST, GoTrue, Realtime, Storage, JWT, MFA TOTP, LiveKit local)
Rodadas na branch de integração: Ordem 22 **72/72** · Ordem 25 **130/130** · Ordem 27 **62/62** · P0 chat/Realtime **30/30** · contrato front↔back **117 RPCs, 0 incompatibilidades** · `node --test` **23/23** · 20 migrations pendentes ≡ replay completo · ensaio backup→deploy→rollback aprovado (`rehearse-deploy-backup-restore.sh`; corrigidas asserções obsoletas do script, backup/restauração em si já estavam corretos).

**LiveKit local — 42/42** (`tests/homologation/order29-livekit-local.mjs`, `scripts/ops/livekit-local-homologation.sh`; API real + LiveKit 1.14.1 em docker com chaves de desenvolvimento + cliente RTC publicando áudio e vídeo sintéticos): token do anfitrião publica só câmera+microfone (TTL ≤ 60 s); viewer só assina e **não publica**; viewer/terceiro recebem áudio e vídeo; anfitrião não recebe mídia de viewers; não verificado, anônimo, anfitrião-como-viewer e terceiro em sala privada → 403/401; sala privada bidirecional, máx. 2 no provedor; encerramento pelo anfitrião/solicitante desconecta todos, remove a sala do provedor e fecha participantes; vencimento do direito durante a live encerra a sala (≤ 25 s) e bloqueia nova sala; expiração da janela de mídia encerra e limpa o vínculo.
**Achado comprovado e mitigação:** com a configuração padrão, o LiveKit **recria a sala** se um token residual (TTL 60 s) for usado após o encerramento. Com `room.auto_create: false` (`scripts/ops/livekit-local.yaml`) o token residual não reconecta e a sala não é recriada (42/42). **Exigência para staging/produção.** A API já cria a sala explicitamente (`createRoom`), portanto não depende de auto-criação.
Limites do que foi provado: LiveKit **local** (sem TURN/TLS reais, sem rede externa, sem carga). Não substitui o smoke em staging (§5).

## 3. Compatibilidade das 20 migrations pendentes
Lista: `scripts/ops/pending-migrations.txt` (20, ordenada, todas presentes; inclui `20261231170000` Ordem 25, `20261231180000` Ordem 27, `20261231190000` P0 chat). Aplicadas uma a uma sobre o estado base ≡ replay completo (`verify-pending-migration-order.sh`). Total no checkout: 90.
Alterações em outras branches (comparadas por conteúdo):
- `main` e `dev/primeiro-prototipo`: 0 migrations.
- `integration/homologacao-v37`: 87, todas idênticas às nossas.
- `dev/agent-coordination`: 15; 3 ausentes aqui (`20261213190000_home_featured_positions`, `20261213202000_home_featured_periods`, `20261215053000_catalog_search_attributes`) — são versões antigas anteriores à numeração atual; **não aplicar**.
- `dev/v2-experiencia` e `dev/codex-frontend`: 38, todas presentes aqui; **1 divergente: `20261223150000_prontoid_verification.sql`**. Nossa versão é a **endurecida (#28)**: `sc_create_prontoid_session(p_kind, p_user_id)` só aceita `service_role`; as outras branches têm a versão antiga (`auth.uid()`), que permite esgotar a cota por chamada direta. **Ao integrar em `dev/v2-experiencia`, manter a versão do backend.** A migration está na lista de pendentes (não aplicada no remoto).
- **Pendência de verificação remota (read-only, requer autorização):** comparar `supabase_migrations.schema_migrations` do projeto remoto com a lista acima antes de aplicar; qualquer migration aplicada remotamente que não esteja no repositório é NO-GO até reconciliar.

## 4. Procedimento definitivo (staging primeiro, depois produção — cada passo exige autorização)
**4.1 Pré-requisitos:** janela exclusiva; congelar alterações; flags OFF (`sc_subscription_gating.enforce`, campanha, promo); `operating_mode='simulation'`; ProntoID desligado; provedor financeiro simulador.
**4.2 Backup (antes de tudo):** `pg_dump -Fc` dos schemas `public sc_private private auth storage` + tabela de migrations; registrar sha256 e tamanho; testar restauração em banco descartável (ver `rehearse-deploy-backup-restore.sh`); copiar objetos do bucket `advertiser-gallery-private`/`secret-identity-documents` (snapshot do Storage); anotar versões das edge functions e da imagem da API vigentes.
**4.3 Implantação (ordem):** (1) `supabase db push` com as 20 pendentes, em ordem, uma transação por arquivo; parar no primeiro erro; (2) deploy das edge functions `catalog-gallery` (com `?scope=private`) e `catalog-cover`; (3) deploy da API (`apps/api`) com variáveis do §5.2; (4) publicar frontend (Codex `fa547ca`) apenas depois dos passos 1–3; (5) **só então** configurar valores comerciais pelas RPCs staff+AAL2 (preços, quotas, categorias) e calendário de feriados conferido na fonte oficial; flags continuam OFF até a decisão de Max.
**4.4 Validação pós-deploy (smoke):** `/health` da API (`mediaEnabled` conforme ambiente); `sc_my_access_status`, `sc_public_home_featured`, `sc_my_financial_channel`; chat: participante lê 1 conversa/mensagens, terceiro 0 (JWT real) + entrega Realtime; galeria privada (autorizado/terceiro/revogado/expirado); estorno de Destaque em simulador; Auth/Storage (login+MFA, upload/leitura no prefixo do dono, terceiro negado); live (§5.3). Qualquer falha ⇒ NO-GO e rollback.
**4.5 Rollback (não destrutivo):** (a) **primeira resposta = desligar flags** (tudo aditivo; sem dropar tabelas); (b) reverter frontend/API/edge functions para as imagens anteriores; (c) restauração do backup lógico em banco novo + troca de string de conexão **somente** se houver corrupção de dados — decisão de Max, com perda de escritas posteriores ao backup; (d) migrations aplicadas não são revertidas por `down`: o rollback é por flags/restauração, validado no ensaio (checksum idêntico, migration nova ausente).

## 5. Plano de homologação em staging
**5.1 Infraestrutura (projeto separado de produção, sem dados reais):** projeto Supabase de staging (Postgres, Auth com MFA, Storage, Realtime, Edge Functions); host da API (container Node ≥ 22, HTTPS) em staging; frontend de staging; LiveKit de staging com **TURN e TLS reais** e `room.auto_create=false` (LiveKit Cloud projeto de staging **ou** self-host: VM com portas 443/7881/UDP e TURN); domínio/subdomínio com certificado; log/monitoramento básico.
**5.2 Credenciais necessárias (a fornecer por Max, nunca no repositório/chat; usar o cofre/`request_credential`):** URL e chaves do projeto Supabase de staging (anon/publishable e service role, só no host da API); `LIVEKIT_URL` (wss), `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` de staging; `CORS_ORIGIN`; acesso de deploy (token do CLI Supabase e do host da API); conta de teste staff com MFA; **nenhuma** credencial de provedor financeiro real nem ProntoID.
**5.3 Casos de teste em staging:** reexecutar `order22/25/27/p0-chat/contrato` apontando para o staging (os scripts recusam hosts não locais — usar variante com allow-list explícita de host de staging, a criar com autorização); live ponta a ponta com dois navegadores reais (áudio/vídeo, permissões, bloqueio de terceiro, token residual com `auto_create=false`, encerramento por vencimento/expiração, qualidade com rede restrita/TURN); carga leve (≈ 50 viewers por sala pública, limite do código); probes Auth/Storage dos relatórios do Codex (comando exato necessário); restore real do backup de staging.
**5.4 Custos (sem estimar valores):** Supabase (plano do projeto de staging + egress de Storage/Realtime); host da API; LiveKit (minutos de participante/banda ou VM+TURN); domínio/certificado (grátis com Let's Encrypt); tempo de equipe. Valores dependem das tabelas vigentes dos provedores e do plano escolhido — Max aprova antes de qualquer contratação. **Nenhuma contratação feita.**

## 6. Checklist GO/NO-GO
**Impedimentos técnicos (abertos):**
1. [ ] Homologação LiveKit **em staging** com TURN/TLS reais e `auto_create=false` (local: ok).
2. [ ] Comparação read-only de `schema_migrations` do remoto com as 20 pendentes (requer autorização).
3. [ ] Probes Auth/Storage do Codex: **não reproduziram** localmente; falta o comando exato; Auth/Storage locais ok.
4. [ ] Calendário de feriados conferido na fonte oficial vigente antes de produção (seed é só referência).
5. [ ] Ao integrar em `dev/v2-experiencia`: preservar `20261223150000_prontoid_verification.sql` da versão endurecida.
6. [ ] Smoke completo pós-deploy em staging (§4.4) e restore real de staging.
7. [ ] Browser/E2E do frontend (suites do Codex) contra o backend de staging.
**Decisões comerciais/administrativas (Max):** data real de lançamento e campanha; preços/valores comerciais definitivos pelas RPCs admin; provedor e tarifa de saque; relação de custos/contratos de staging e produção; ativar ou não ProntoID; autorização formal de produção e janela exclusiva.
**Já resolvido e comprovado:** as 8 decisões da Ordem 27; chat/Realtime P0; galeria privada; estorno de Destaque; conta vencida; saque; bloqueio por assinatura; LiveKit local (áudio, vídeo, permissões, isolamento, encerramento); backup/rollback ensaiado; integração `fa547ca` sem incompatibilidades.
**Regra:** GO somente com todos os itens técnicos fechados **e** as decisões de Max registradas. Qualquer smoke falho ⇒ NO-GO + rollback pelo §4.5.
