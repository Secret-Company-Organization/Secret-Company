import { callBlocked, hmacSha256Hex, constantTimeHexEqual, WEBHOOK_TIMESTAMP_TOLERANCE_SECONDS } from './contract.mjs';

// GGPix (https://ggpixapi.com/docs) — pesquisa de 28/12/2026 (ver docs/v31-payment-provider-
// architecture.md). Campos marcados "SUMMARY" abaixo vieram de um resumo do agente de pesquisa
// sobre texto que não foi lido byte a byte (refund/split/status) — tratados como NÃO COMPROVADOS
// no catálogo (sc_payment_providers.capabilities) e aqui mesmo nos comentários, exatamente como a
// Ordem pede ("registre todas as capacidades não comprovadas"). O resto é verbatim da doc oficial.
export const code = 'ggpix';
export const baseUrl = 'https://ggpixapi.com/api/v1';
export const contingencyBaseUrl = 'https://ggatepixapi.com/api/v1';
export const capabilities = Object.freeze({
  charge: true, query: true, webhook: true,
  refund: 'nao_comprovado_detalhe', split: 'nao_comprovado_detalhe', transfer: true, sandbox: 'nao_encontrado',
});

// POST /api/v1/pix/in — confirmado.
export function buildChargeRequest({ amountCents, description, payerName, payerDocument, externalId, kycCustomerId, webhookUrl, payerEmail, payerPhone, metadata }) {
  if (!Number.isInteger(amountCents) || amountCents < 100) {
    throw new Error('ggpix: amountCents deve ser inteiro >= 100 (centavos)');
  }
  if (!payerName && !kycCustomerId) {
    throw new Error('ggpix: payerName é obrigatório quando kycCustomerId não é informado');
  }
  if (!payerDocument || !/^\d{11}$|^\d{14}$/.test(payerDocument)) {
    throw new Error('ggpix: payerDocument deve ter 11 (CPF) ou 14 (CNPJ) dígitos');
  }
  return {
    method: 'POST',
    path: '/pix/in',
    body: { amountCents, description, payerName, payerDocument, externalId, kycCustomerId, webhookUrl, payerEmail, payerPhone, metadata },
  };
}

export function parseChargeResponse(json) {
  return {
    providerReference: json?.id ?? null,
    status: json?.status ?? null, // PENDING | COMPLETE | FAILED | CANCELED (confirmado)
    amountCents: json?.amount ?? null,
    qrCode: json?.pixCode ?? null,
    qrCodeCopyPaste: json?.pixCopyPaste ?? null,
    feeCents: json?.fees?.total ?? null,
    netAmountCents: json?.fees?.netAmount ?? null,
    splits: json?.splits ?? null,
    raw: json,
  };
}

// SUMMARY (não lido verbatim): GET /api/v1/transactions/:id.
export function buildStatusRequest(providerReference) {
  return { method: 'GET', path: `/transactions/${encodeURIComponent(providerReference)}` };
}

// Confirmado: assinatura OPCIONAL. Sem segredo configurado, a GGPix não envia nenhum cabeçalho de
// assinatura — este adaptador trata a ausência de assinatura como "não verificado", nunca como
// "verificado com sucesso": sem secret, verifyWebhookSignature sempre devolve false, e o chamador
// (apps/api) deve decidir separadamente, fora deste arquivo, se aceita operar sem assinatura (só
// seria aceitável antes de qualquer contrato comercial real — nunca com dinheiro de verdade).
// Header confirmado: X-Webhook-Signature: t=<unix>,v1=<hex>. Conteúdo assinado: timestamp + '.' +
// rawBody, HMAC-SHA256 hex. Idade máxima 300s contra replay/evento atrasado (item 9 da Ordem).
export function verifyWebhookSignature({ rawBody, headers, secret, now = Date.now() }) {
  if (!secret) return false;
  const header = headers['x-webhook-signature'];
  if (!header) return false;
  const match = /^t=(\d+),v1=([0-9a-f]+)$/.exec(header);
  if (!match) return false;
  const [, timestampStr, signature] = match;
  const timestamp = Number(timestampStr);
  if (!Number.isFinite(timestamp) || Math.abs(now / 1000 - timestamp) > WEBHOOK_TIMESTAMP_TOLERANCE_SECONDS) return false;
  const expected = hmacSha256Hex(secret, `${timestampStr}.${rawBody}`);
  return constantTimeHexEqual(expected, signature);
}

// Confirmado: payload traz transactionId, externalId, status, type, amount, netAmount,
// gatewayFee, paidAt, createdAt, merchantId, endToEndId, payer, recipient, payerMessage,
// failureReason. type inclui PIX_IN, PIX_OUT, CARD_REFUND, ATM_OUT — só PIX_IN é mapeado para o
// vocabulário interno de cobrança (wallet_topup/subscription); os demais tipos não correspondem a
// uma intenção de cobrança nossa e são ignorados (newStatus null) até que repasses/transferências
// via GGPix sejam efetivamente contratados.
const STATUS_MAP = { COMPLETE: 'succeeded', FAILED: 'failed', CANCELED: 'failed' };
export function parseWebhookEvent(json) {
  const newStatus = json?.type === 'PIX_IN' ? (STATUS_MAP[json?.status] ?? null) : null;
  return {
    providerEventId: json?.transactionId ?? null, // GGPix não documenta um id de evento separado do id da transação.
    providerReference: json?.transactionId ?? null,
    newStatus,
    amountCents: json?.amount ?? null,
    raw: json,
  };
}

// SUMMARY (não lido verbatim) — fluxo de duas etapas documentado: iniciar verificação e consultar
// resultado depois. Restrito a PIX_OUT/COPIAECOLA e a uma janela de 10 dias, segundo o resumo.
export function buildRefundRequest(providerReference) {
  return { method: 'POST', path: `/transactions/${encodeURIComponent(providerReference)}/verify-refund` };
}
export function buildRefundStatusRequest(providerReference) {
  return { method: 'GET', path: `/transactions/${encodeURIComponent(providerReference)}/refund-status` };
}

// Confirmado: POST /api/v1/pix/out. amountCents min 100, max 50_000_000 (centavos).
export function buildTransferRequest({ amountCents, pixKey, pixKeyType, externalId, recipientDocument, description, metadata }) {
  if (!Number.isInteger(amountCents) || amountCents < 100 || amountCents > 50_000_000) {
    throw new Error('ggpix: amountCents deve ser inteiro entre 100 e 50000000 (centavos)');
  }
  return {
    method: 'POST',
    path: '/pix/out',
    body: { amountCents, pixKey, pixKeyType, externalId, recipientDocument, description, metadata },
  };
}

export async function createCharge() { return callBlocked(code, 'createCharge'); }
export async function getChargeStatus() { return callBlocked(code, 'getChargeStatus'); }
export async function createRefund() { return callBlocked(code, 'createRefund'); }
export async function createTransfer() { return callBlocked(code, 'createTransfer'); }
