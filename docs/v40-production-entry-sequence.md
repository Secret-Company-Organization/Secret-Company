# V40 — Entrada em produção da versão integrada `234d189` (Ordem 30, simplificada)

Status: **preparado, nada executado em remoto.** Cada fase abaixo exige autorização expressa de Max. Reaproveita o V39 (`docs/v39-staging-runbook-and-go-nogo.md`); sem novas funcionalidades, sem nova infraestrutura.

## Fase 0 — Leitura somente (requer autorização de Max; não executada)
Pacote fechado, apenas consulta, sem escrita nem credencial nova (ferramentas já conectadas ao projeto):
1. `list_migrations` do projeto Supabase real → comparar **por nome** com `scripts/ops/pending-migrations.txt` (20 itens). Regra: toda migration remota presente no repositório = já aplicada (remover da lista); remota **ausente** no repositório = NO-GO até reconciliar; numeração local pode divergir da versão do Supabase (V32 §2).
2. `list_edge_functions` → versões de `catalog-gallery` e `catalog-cover` (para rollback).
3. Estado da API no host atual: `/health` (`mediaEnabled`), imagem/versão em execução, variáveis **apenas pelos nomes** (nunca valores).
4. Existência dos buckets `advertiser-gallery-private` e `secret-identity-documents` e `operating_mode` em `sc_financial_system_config` (esperado `simulation`).
Resultado: lista final de pendentes reais + inventário. Se algo divergir, parar e reportar.

## Sequência imediata (após Fase 0 e autorização da implantação)
1. **Janela exclusiva** + congelar escritas administrativas. Flags OFF (`sc_subscription_gating.enforce`, campanha, promo), `operating_mode='simulation'`, ProntoID OFF.
2. **Backup** (obrigatório antes de tudo): `pg_dump -Fc` (`public sc_private private auth storage` + `supabase_migrations`), sha256, restauração de teste em banco descartável, snapshot dos buckets, registro da imagem da API e das versões das edge functions.
3. **Migrations**: aplicar só as pendentes reais, em ordem, parando no primeiro erro. **Atenção**: `20261223150000_prontoid_verification.sql` deve ser a versão do backend (endurecida #28); se o remoto já tiver a antiga aplicada, é preciso migration corretiva (Fase 0 decide).
4. **Edge functions** `catalog-gallery` (com `?scope=private`) e `catalog-cover`; **API** (`apps/api` @ `234d189`); **frontend** (`fa547ca`) por último.
5. **Smoke** (V39 §4.4): `/health`, `sc_my_access_status`, `sc_public_home_featured`, `sc_my_financial_channel`, chat com JWT real (participante 1 conversa; terceiro 0), galeria privada, login+MFA, Storage do dono vs terceiro. Falha ⇒ rollback.
6. **Manter desativado**: campanha, promoção, gating de assinatura, ProntoID, provedores reais, live (até staging com `room.auto_create=false`), valores comerciais só pelas RPCs admin quando Max liberar.
**Rollback:** 1º desligar flags; 2º reverter frontend/API/edge functions às versões registradas; 3º restaurar backup em banco novo só se houver corrupção (decisão de Max; perde escritas pós-backup). Validado em ensaio (checksum idêntico).

## Impedimentos reais
**Implantação (técnicos):**
1. Fase 0 não executada (falta autorização de Max) — sem ela, a lista real de pendentes e o estado remoto são desconhecidos.
2. Possível migration ProntoID antiga já aplicada no remoto (verificar na Fase 0).
3. Live **fica desativada**: LiveKit só provado localmente; produção exige `room.auto_create=false` (ou equivalente comprovado no serviço gerenciado), TURN/TLS e credenciais próprias.
4. Probes Auth/Storage: 403 via proxy do ambiente de desenvolvimento, 200 direto, local ok (comentário 8175915403) — validar no remoto após a implantação, não bloqueia a entrada.
5. Calendário de feriados: carga/conferência na fonte oficial antes de habilitar saque com SLA.
**Faturamento (nada de cobrança real possível hoje):**
1. Nenhum provedor financeiro real contratado/ativo (adaptadores GGPix/RevantPay/SushiPay existem, mas sem contrato, credenciais, segredo de webhook e documentação suficiente — V32); `operating_mode` permanece `simulation`.
2. Sem valores comerciais gravados em produção (preços/quotas/categorias pelas RPCs admin, staff+AAL2, em ambiente autorizado) e sem data de lançamento.
3. Provedor e tarifa de saque não definidos.
4. Troca para `production` (`sc_admin_set_operating_mode`) só com confirmação de Max, provedor ativo e teste de webhook.
Tudo o mais (as 8 decisões, chat/Realtime, galeria, estorno, conta vencida) está homologado localmente e **não** é impedimento.
