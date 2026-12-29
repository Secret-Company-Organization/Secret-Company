# Implantação, backup, rollback e checklist definitivo de liberação comercial (#66, Ordem 22)

> **Ordem 24:** a lista de migrations pendentes passou a **17** (acrescenta `20261231160000_regional_pricing_uf_resolution.sql`); lista canônica em `scripts/ops/pending-migrations.txt` e relatório final em `docs/v37-release-report.md`. Onde este documento diz "16 migrations", leia 17.

Substitui `docs/v34-…-checklist.md` §5–6 (que continua válido como histórico). Tudo que está marcado
**EXECUTADO** foi rodado de verdade no stack Supabase local descartável; **NÃO EXECUTADO** exige produção,
credenciais ou autorização de Max — nenhum passo de produção foi realizado.

## 1. Ambiente de homologação (executável em qualquer sessão cloud nova)
```bash
scripts/ops/cloud-bootstrap.sh                      # dockerd + Supabase CLI + stack local (MFA TOTP habilitado em supabase/config.jsonc)
supabase db reset --local                           # estado limpo: replay das 86 migrations (obrigatório entre execuções)
node tests/homologation/order22-postgrest-mfa.mjs   # 67 verificações via PostgREST + GoTrue + MFA TOTP reais
node --test tests/payments-gateway.test.mjs tests/financial-provider-adapters.test.mjs
SUPABASE_BIN=/tmp/tools/node_modules/.bin/supabase scripts/ops/rehearse-deploy-backup-restore.sh
```
Limites do cloud: sem `docker` daemon por padrão (o bootstrap sobe `dockerd`); imagens vêm de `public.ecr.aws`/`ghcr.io`
(liberados); `pkg-containers.githubusercontent.com` é recusado (só o serviço opcional não usado); nenhum acesso ao
projeto real. O stack usa `-x studio,imgproxy,vector,logflare,edge-runtime,inbucket,postgres-meta,mailpit`.
**Resultado desta ordem (EXECUTADO):** 86 migrations aplicadas do zero sem erro; 67/67 verificações; 8/8 testes node.

## 2. Procedimento de implantação (produção) — NÃO EXECUTADO
1. **Janela exclusiva + autorização expressa de Max.** Congelar escritas administrativas.
2. **Backup** (credencial do banco fica com Max; nunca no repositório):
   `pg_dump "$PROD_DB_URL" -Fc --no-owner -n public -n sc_private -n private -n auth -n storage -n supabase_migrations -f pre-deploy.dump`
   + `sha256sum pre-deploy.dump` + `pg_restore -l pre-deploy.dump >/dev/null` (integridade). Confirmar também que o plano
   do projeto tem PITR/backup diário; guardar o dump fora do repositório. O mesmo fluxo foi **EXECUTADO** localmente
   (`rehearse-deploy-backup-restore.sh`): dump → migration → restauração em banco novo → checksum idêntico ao pré-deploy.
3. **Aplicar as 16 migrations pendentes, em ordem, uma a uma** (`psql "$PROD_DB_URL" -1 -v ON_ERROR_STOP=1 -f <arquivo>`;
   não usar `db push` cego: nomes locais e remotos divergem, ver v34 §5): as 15 de v34 §5 +
   16. `20261231150000_commercial_closure_and_checkout.sql` (aditiva; redefine `sc_process_payment_webhook_event`,
   `sc_admin_create_payment_intent`, `sc_admin_create_payout`, `sc_assign_home_featured`, `sc_my_checkout_simulate`).
4. **Validação pós-aplicação (somente leitura + as RPCs de teste com JWT aal2 real):** `sc_admin_operating_mode()` =
   `simulation`; `sc_public_featured_periods()` vazio; `sc_admin_list_featured_periods()` com 5 inativos; repetir
   `order22-postgrest-mfa.mjs` apontando `SC_API_URL`/`SC_DB_URL`/`SC_ANON_KEY` **somente se** o alvo for um banco
   descartável (o script recusa hosts que não sejam locais). Em produção, validar manualmente as RPCs de leitura.
5. **Não usar o simulador em produção** (impede a virada de modo). Virada para `production` só no go-live comercial.

## 3. Rollback
- **Antes de dados novos:** restaurar `pre-deploy.dump` em banco novo (`createdb` + `pg_restore --no-owner`, como
  superusuário do cluster), validar checksums e repontar a aplicação. **EXECUTADO localmente** com prova de equivalência.
- **Depois de dados novos (pós go-live):** as migrations são aditivas; configuração errada desfaz-se pela própria RPC
  administrativa (nunca por migration nova). Dinheiro real não se desfaz por restore — usar estorno/`sc_admin_*`.
- `operating_mode` é mão única por desenho: voltar de produção para simulação só por restore de backup.
- Rollback específico de `20261228130100` (única que altera dado real): `docs/v30-financial-integration-contract.md` §5.

## 4. Checklist definitivo de liberação comercial
**Tecnicamente concluído (Ordens 11–22):** [x] RPCs V35 e da Ordem 22 homologadas via PostgREST/JWT/MFA reais ·
[x] replay do zero das 86 migrations · [x] isolamento simulado×real por modo operacional + relatório de segregação ·
[x] checkout simulado com preço/desconto/pacote do servidor, vigência e idempotência · [x] contratos adquiridos preservados
(preço congelado na intenção) · [x] rotas de pagamento/webhook preparadas e bloqueadas · [x] períodos de Destaque e nível≠posição
configuráveis · [x] ensaio de backup/restauração/rollback · [x] contrato complementar para a Ordem 23.

**Pendências reais (nenhuma é trabalho técnico de backend):**
- [ ] **Max:** definir valores — preços (tier×período×nível×cidade), descontos, pacotes de crédito, comissões, tarifa de saque/saldo
  mínimo, quotas de mídia, períodos de Destaque ativos e mapeamento nível→posição.
- [ ] **Max:** autorizar janela e aplicar as 16 migrations em produção (§2) e fazer o backup real (§2.2).
- [ ] **Max:** contratar provedor(es) de pagamento e fornecer credenciais/segredos de webhook (fora do repositório); depois,
  ligar o adaptador em `apps/api/payments-gateway.mjs` e habilitar `lifecycle`/`charge` — hoje 503 por construção.
- [x] UF do anunciante para preço regional resolvida na Ordem 24 (`sc_public_listings.state_code`).
- [ ] **Max/produto:** limite de usos de código de desconto.
- [ ] **Max:** ativar ProntoID (decisão separada, continua bloqueado).
- [ ] **Codex (Ordem 23):** itens 1–6 do contrato `docs/v36-commercial-closure-contract-and-release.md` §7 + aprovação visual de Max.
- [ ] **Go-live:** `sc_admin_set_operating_mode('production','ENTER_PRODUCTION')` só com ledger limpo, provedor real `adapter_ready`
  com `charge`/`webhook` habilitados e homologado em sandbox do provedor (nunca feito: não há contrato).
- [ ] **Configuração do ambiente cloud (opcional, exige aprovação do usuário):** salvar `scripts/ops/cloud-bootstrap.sh` como
  script de setup do ambiente para que futuras sessões já iniciem com Docker + Supabase CLI prontos.
