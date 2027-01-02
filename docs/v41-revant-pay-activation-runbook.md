# V41 — Runbook definitivo de ativação da Revant Pay (#66, encerramento da Ordem 35)

Status: **preparado, nada executado em remoto.** Cada fase abaixo exige autorização expressa de
Max e uma janela exclusiva. Backend pronto em `dev/claude-backend` @ `0897769` (Ordem 33 → 34 → 35
→ complemento → correção da duplicidade de contratos). Detalhe técnico completo em
`docs/v34-revant-pay-integration-contract.md`; este documento é só a sequência operacional, na
ordem em que deve ser executada.

## Fase 0 — Conferência pré-integração (leitura, já feita nesta ordem)

Resultado desta verificação, feita nesta ordem, sem escrever nada em remoto:

1. **Migrations pendentes** (`list_migrations` no projeto Supabase real, comparado com
   `supabase/migrations/` local) — **6 pendentes**, já na ordem correta por timestamp, nenhuma
   reordenação necessária:
   1. `20261231200000_order26_demo_profiles_chat_contact_block.sql` — não relacionada à Revant Pay
      (bloqueio de chat com perfis demo); precisa ir **primeiro** só porque seu timestamp é mais
      antigo, não tem nenhuma dependência nas migrations seguintes.
   2. `20261231210000_order33_revant_pay_catalog_update.sql`
   3. `20261231220000_order34_revant_pay_self_checkout.sql`
   4. `20261231230000_order35_featured_real_checkout.sql`
   5. `20261231240000_order35b_revant_pay_reconciliation_hardening.sql`
   6. `20261231250000_order35_fix_featured_contract_duplication.sql` (correção da duplicidade —
      **obrigatória nesta janela**, nunca aplicar as migrations 3-5 sem esta)
2. **Cobranças reais seguem bloqueadas no remoto** (confirmado por leitura direta): `public.sc_financial_system_config.operating_mode = 'simulation'`, `suspended = false`; `public.sc_payment_provider_features` para `provider_id = 'revant_pay'` — `charge`, `query`, `refund`, `split`, `transfer`, `webhook` todos `false`.
3. **Deploy atual no Railway**: serviço `secret-live-api`, ambiente `preview` (único ambiente deste
   projeto), domínio `secret-live-api-preview.up.railway.app`, rodando o commit `45efe38e` (merge do
   PR #77, branch `dev/v2-experiencia`) — **ainda sem nenhum commit da Revant Pay** (Ordem
   33-35/complemento/correção seguem só em `dev/claude-backend`, não integrados).
4. **Duplicidade de contratos** (achado independente do Codex, registrado no PR #78: "Uma intenção
   gerou dois contratos na mesma posição em 907c1bb e novamente em 3e04aa0") — **confirmado e
   corrigido** no commit `0897769`, com regressão completa (15 + 6 cenários) revalidada do zero.
   Ver `docs/v34-revant-pay-integration-contract.md`, subseção "Encerramento da Ordem 35".

## Fase 1 — Integração do backend (Codex + Max, fora do escopo de execução deste agente)

1. Trazer `dev/claude-backend` @ `0897769` para a árvore conjunta que o PR #78 referencia
   ("usar a árvore conjunta que inclui `c0ab8d1`, migrations pendentes em ordem, API e site com
   `simulation` e Revant Pay desligada").
2. Build/deploy da imagem da API com o backend integrado, **sem** alterar `operating_mode` nem
   nenhuma feature de `sc_payment_provider_features` — sobe com tudo no mesmo estado bloqueado de
   hoje (confirmado na Fase 0).
3. Smoke test pós-deploy (qualquer um pode rodar, não exige credencial real):
   - `GET /health` (ou rota equivalente) responde.
   - Sem `Authorization`, as rotas de pagamento (`/v1/payments/...`) respondem `401`.
   - Com sessão válida e `operating_mode='simulation'`, as rotas de provedor real continuam
     recusando com `503`.
   - Um checkout simulado de Destaque (`sc_my_featured_checkout_simulate`) gera **exatamente 1**
     `sc_featured_contracts` por intenção — o teste de aceite que o PR #78 pediu antes do aceite.

## Fase 2 — Aplicação das migrations pendentes (só com autorização de Max, janela exclusiva)

1. Backup do banco antes de qualquer migration (`pg_dump -Fc`, mesmo padrão do V40).
2. Aplicar as 6 migrations listadas na Fase 0, **nesta ordem**, parando no primeiro erro.
3. Reconferir após aplicar: `operating_mode` continua `'simulation'`; todas as features de
   `revant_pay` continuam `false` (as migrations nunca tocam esses valores — é sempre uma ação
   administrativa separada, Fase 4).

## Fase 3 — Validação da chave real e do webhook (só com autorização de Max)

1. **Validar a `REVANT_PAY_API_KEY` real**: `REVANT_PAY_API_KEY="<chave real>"
   node scripts/ops/revant-pay-health-check.mjs` (só Max tem acesso à chave real no Railway; este
   agente nunca a leu nem a lerá). Esperado: `GET /v1/health` responde `200` (hoje, com chave de
   teste, responde `401` — conectividade real já confirmada na Ordem 33).
2. **Registrar a URL pública do webhook** na conta da Revant Pay
   (`https://revantpay.com/api-keys`): `https://<domínio real do Railway>/v1/payments/webhooks/revant_pay`.
   Alternativa por cobrança: variável `REVANT_PAY_WEBHOOK_URL` no Railway (opcional; se vazia, usa o
   que estiver configurado no painel deles).
3. **Confirmar `REVANT_PAY_WEBHOOK_SECRET`** configurado no Railway bate com o segredo real da conta
   — o autoteste local de assinatura em `scripts/ops/revant-pay-health-check.mjs` ajuda a validar
   isso sem depender de uma entrega real de webhook.
4. **Aceitação comercial/KYC da Revant Pay** para a conta do Secret Company — item exclusivo de Max
   junto ao fornecedor, fora deste repositório; sem isso a API real responde `403`.

## Fase 4 — Habilitar o faturamento (só com autorização explícita de Max, depois das fases 1-3)

Duas ações administrativas, **nesta ordem exata** (RPCs já existentes, staff + MFA aal2):

1. `select sc_admin_set_operating_mode('production', 'ENTER_PRODUCTION');` — **irreversível**: não
   existe caminho de volta para `'simulation'` (a função recusa explicitamente). Exige o ledger
   livre de qualquer intenção do provedor `'simulator'` — se o projeto tiver dados de teste do
   simulador, a função recusa com `'ledger contains simulated or manual entries'`; resolver antes
   (não há script automático para isso — decisão de Max sobre como tratar dados de teste
   acumulados, se houver).
2. `select sc_admin_set_payment_provider_feature('revant_pay', 'charge', true);` e, quando pronto,
   `'query'`/`'webhook'` (painel administrativo já existente da Ordem 15). **Estas duas ações valem
   igualmente para carteira/assinatura E Destaque** — não há interruptor separado por produto.
3. Teste de aceite final, com valor mínimo real (ex.: R$3,00, o mínimo documentado do Pix Revant
   Pay): uma cobrança real ponta a ponta — criação, QR, pagamento, webhook confirmando, e conferência
   de que **exatamente 1** benefício foi liberado (carteira creditada uma vez, ou **exatamente 1**
   `sc_featured_contracts` criado) — o mesmo teste de aceite da Fase 1, agora com dinheiro real.

## O que este runbook não muda

Preços, comissões, LiveKit, ProntoID e saques (`createTransfer`) permanecem exatamente como estão
hoje — nenhuma fase acima os toca. Nenhuma fase foi executada por este agente; tudo aqui é
preparação, não execução.
