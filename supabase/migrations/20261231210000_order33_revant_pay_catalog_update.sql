-- Ordem 33 (#66) — Revant Pay foi escolhida por Max como primeiro provedor; a
-- REVANT_PAY_API_KEY já está cadastrada no Railway (secret-live-api). Esta migration só
-- atualiza o CATÁLOGO (sc_payment_providers) com a documentação pública real, confirmada em
-- 31/12/2026 (https://www.revantpay.com/openapi.json + https://revantpay.com/llms-full.txt),
-- substituindo os placeholders "desconhecido" da Ordem 15 (28/12/2026, quando nenhuma
-- documentação pública existia). Puramente aditiva/atualização de metadado (mesmo padrão
-- "on conflict do update" já usado 3 vezes na migration da Ordem 15): nenhuma tabela nova, nenhum
-- DROP, nenhuma mudança na sc_payment_provider_features — a funcionalidade 'charge' (e todas as
-- outras) continua 'enabled = false' para revant_pay, exatamente como ficou na Ordem 15. Nenhuma
-- cobrança real é aceita por esta migration, mesmo depois de aplicada: isso depende só da
-- sc_admin_set_payment_provider_feature (painel administrativo), nunca de uma migration.
--
-- credential_ref/webhook_secret_ref guardam só o NOME da variável de ambiente já configurada no
-- Railway (REVANT_PAY_API_KEY, REVANT_PAY_WEBHOOK_SECRET) — nunca o valor; o mesmo CHECK de
-- formato da Ordem 15 (`^[A-Z][A-Z0-9_]*$`) continua em vigor e recusaria qualquer valor real
-- colado por engano.
insert into public.sc_payment_providers (id, label, mode, active, lifecycle, capabilities, docs_url, credential_ref, webhook_secret_ref)
values ('revant_pay', 'Revant Pay', 'sandbox', false, 'adapter_ready',
  jsonb_build_object(
    'auth', 'x-api-key: rpay_live_... (também aceita Authorization: Bearer rpay_live_...) (confirmado)',
    'charge', true, 'charge_detail', 'POST /v1/charges/pix, alias POST /v1/charges (confirmado)',
    'query', true, 'query_detail', 'GET /v1/charges/{charge_id} (confirmado)',
    'webhook', true, 'webhook_detail', 'X-Revantpay-Signature: t=..,v1=.. HMAC-SHA256(timestamp.rawBody), tolerância 300s (confirmado)',
    'refund', true, 'refund_detail', 'POST /v1/charges/{charge_id}/refund, sem valor parcial documentado (confirmado)',
    'split', false, 'split_detail', 'API pública não oferece subcontas nem split automático (confirmado negativo, FAQ)',
    'transfer', true, 'transfer_detail', 'POST /v1/payouts (Pix); exige allow_withdrawals=true na API key, desligado por padrão em chaves novas (confirmado)',
    'sandbox', false, 'sandbox_detail', 'Sem sandbox REST público: chaves rpay_test_ não autenticam a API REST (confirmado negativo)',
    'rate_limit', '100 req/min por API key, padrão (confirmado)',
    'amount_unit', 'reais (decimal) — nunca centavos, ao contrário de SushiPay/GGPix (confirmado)',
    'unverified', jsonb_build_array('transfer_detail_fee'),
    'sources', jsonb_build_array('https://www.revantpay.com/openapi.json', 'https://revantpay.com/llms-full.txt')
  ),
  'https://revantpay.com/api/docs', 'REVANT_PAY_API_KEY', 'REVANT_PAY_WEBHOOK_SECRET')
on conflict (id) do update set
  capabilities = excluded.capabilities,
  docs_url = excluded.docs_url,
  credential_ref = excluded.credential_ref,
  webhook_secret_ref = excluded.webhook_secret_ref,
  lifecycle = excluded.lifecycle;
