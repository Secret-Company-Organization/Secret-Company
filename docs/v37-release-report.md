# Relatório definitivo de liberação (#66, Ordem 24)

Referências: backend `9750758` (+ commit da Ordem 24), frontend `cb4cf1e`, branch de integração
`integration/homologacao-v37` (merge sem conflito, `main` intocada em `19d7364`, branches originais preservadas).
Nada foi aplicado em produção, nenhum deploy, serviço contratado, preço definido ou ProntoID ativado.

## 1. Veredito
**Tecnicamente pronto para homologação integrada e para a janela de implantação.** Não restou nenhum impedimento
técnico de código conhecido. O que impede o lançamento comercial são **decisões e ações de Max** (§5) e a
validação contra o ambiente hospedado real (§4), que só é possível com credenciais e janela autorizadas.

## 2. Itens da Ordem 24
1. **UF para preço regional — resolvido** (`20261231160000_regional_pricing_uf_resolution.sql`). A UF não vem do
   cliente: é `sc_public_listings.state_code` (já existente, CHECK nas 27 UFs, copiado do rascunho aprovado pela
   moderação; mudanças passam pela revisão de perfil), lida server-side como a cidade. Sem anúncio/UF → preço nacional
   (nunca assume UF). Regra cidade > estado > nacional preservada; preço continua congelado na intenção. Testado
   (5 verificações novas via PostgREST/MFA reais; UF sem regra → nacional, UF com regra → estadual, usuário sem anúncio
   → nacional, parâmetro de UF do cliente inexistente → recusado, checkout congela o valor estadual).
2. **HTTP 403 na sonda do GoTrue — revisado; não é defeito do backend.** GoTrue v2.200.0 saudável (healthcheck do
   container `healthy`, `/auth/v1/health` = 200 direto e via proxy do sandbox, login/MFA/JWT funcionando nas 72
   verificações). O 403 relatado pelo Codex é do **proxy do sandbox**, que recusa tráfego que não é loopback-isento
   (`HTTP(S)_PROXY` sem `127.0.0.1` em `NO_PROXY`, ou sonda passando por host fora da allowlist). Não reproduzido aqui
   (NO_PROXY inclui loopback). Mitigação: sonda direta (`curl --noproxy '*'`) já embutida em `scripts/ops/cloud-bootstrap.sh`
   com mensagem de diagnóstico; sem mudança de código de produção.
3. **Compatibilidade backend × frontend — validada.** `tests/homologation/frontend-backend-contract.mjs`: as 81 RPCs da
   whitelist de `financial-client.mjs` (`cb4cf1e`) existem com os parâmetros `p_<arg>` corretos e todo parâmetro sem
   default do banco é coberto pelo cliente (0 incompatibilidades). Na branch integrada: `node --test` 20/20
   (cliente financeiro 12/12 da Ordem 23 + gateway + adaptadores). Frontend não toca `supabase/` nem `apps/api/`.
4. **Branch de integração:** `integration/homologacao-v37` = `dev/claude-backend` + `dev/codex-frontend` (merge `--no-ff`,
   0 conflitos, 87 migrations, nenhuma versão duplicada). Serve só para homologação; **sem merge em `main`**.
5. **Migrations pendentes consolidadas:** **17** (v34 §5 mais Ordens 22 e 24), lista canônica em
   `scripts/ops/pending-migrations.txt`. Prova (`scripts/ops/verify-pending-migration-order.sh`, executada): base com todas
   as demais + as 14 não-reconciliação aplicadas **isoladamente, uma a uma, em transação, na ordem da lista** = schema
   **idêntico** ao replay completo (6154 linhas). As 3 primeiras (reconciliações) são no-op em produção e ficam na base:
   sem elas o banco não replica do zero — é o gap que elas fecham.
6. **Procedimentos de implantação, backup e rollback:** `docs/v36-release-runbook-and-checklist.md` (atualizado: 17
   migrations). Ensaio executado na Ordem 22 (backup → deploy → restauração com checksum idêntico); a migration da Ordem 24
   só substitui uma função, não altera o procedimento. Não repetido.

## 3. Evidência (todas em stack Supabase local real e descartável)
| Verificação | Resultado |
|---|---|
| Replay do zero das 87 migrations | sem erro |
| PostgREST + GoTrue + MFA TOTP reais (`order22-postgrest-mfa.mjs`) | 72/72 |
| Contrato frontend↔banco (81 RPCs) | 0 incompatibilidades |
| `node --test` na branch integrada | 20/20 |
| 17 pendentes isoladas ≡ replay completo | schema idêntico |
| Backup→deploy→restauração (Ordem 22) | checksum idêntico (não repetido) |

## 4. Impedimentos técnicos / de ambiente (nenhum é defeito de código)
- Validação contra o **projeto Supabase hospedado real** (JWT/MFA reais de produção): exige credenciais e janela de Max.
- **Backup real** e confirmação de PITR/backup diário do plano: exige credencial do banco (fica com Max).
- **Estado do banco de produção** desconhecido para linhas simuladas: se alguém usou o simulador lá, a virada para
  `production` é recusada de propósito (restore/limpeza necessários).
- **Provedor de pagamento real** nunca homologado em sandbox do provedor (não há contrato); rotas 503 por construção.
- Captura visual e navegador contra a branch integrada: feitas pelo Codex nas branches dele; aprovação visual pendente de Max.

## 5. Decisões e ações comerciais (somente Max)
- **Valores:** preços (plano × período × nível × UF × cidade), descontos/códigos, pacotes de crédito, comissões, tarifa
  de saque e saldo mínimo, quotas de mídia, períodos de Destaque ativos e mapeamento nível→posição.
- **Autorizar** janela, backup e aplicação das 17 migrations; autorizar o merge `main` (fora do escopo dos agentes).
- **Contratar** provedor(es) de pagamento, fornecer credenciais/segredos de webhook; autorizar o go-live
  (`sc_admin_set_operating_mode('production','ENTER_PRODUCTION')`, ledger limpo).
- **Ativar ProntoID** (decisão separada, continua bloqueado) e política de limite de uso de código de desconto.
- **Aprovar visualmente** os painéis (Codex).

## 6. Ordem de execução recomendada para o lançamento
1. Max define valores e autoriza janela → 2. backup real + checagem de PITR → 3. aplicar as 17 migrations em ordem
(`pending-migrations.txt`) → 4. validar leituras e RPCs com JWT aal2 real → 5. configurar valores pelo painel (histórico
registrado) → 6. contratar/homologar provedor em sandbox → 7. go-live com a virada de modo operacional.
