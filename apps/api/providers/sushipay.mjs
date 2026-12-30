import { callBlocked, hmacSha256Hex, constantTimeHexEqual } from './contract.mjs';

// SushiPay (https://docs.sushipay.com.br/docs) — fatos abaixo são todos confirmados diretamente
// na documentação oficial em 28/12/2026 (ver docs/v31-payment-provider-architecture.md, matriz de
// compatibilidade). Nada aqui foi inventado: onde a doc não confirma um detalhe, o campo
// correspondente simplesmente não existe neste adaptador (ex.: estorno, split).
export const code = 'sushipay';
export const baseUrl = 'https://api.sushipay.com.br/api/v1';
export const capabilities = Object.freeze({
  charge: true, query: true, webhook: true, refund: 'nao_comprovado', split: 'nao_comprovado',
  transfer: true, sandbox: 'nao_comprovado',
});

// POST /api/v1/pix/charges — amount em centavos, mínimo 100 (confirmado).
export function buildChargeRequest({ amountCents, description, externalId, customer, metadata, idempotencyKey }) {
  if (!Number.isInteger(amountCents) || amountCents < 100) {
    throw new Error('sushipay: amountCents deve ser inteiro >= 100 (centavos)');
  }
  const headers = { 'content-type': 'application/json' };
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
  return {
    method: 'POST',
    path: '/pix/charges',
    headers,
    body: { amount: amountCents, description, external_id: externalId, customer, metadata },
  };
}

// Resposta documentada: id, status, amount, fee, net_amount, br_code, qr_code_base64, expires_at.
export function parseChargeResponse(json) {
  return {
    providerReference: json?.id ?? null,
    status: json?.status ?? null,
    amountCents: json?.amount ?? null,
    feeCents: json?.fee ?? null,
    qrCode: json?.br_code ?? null,
    qrCodeImageBase64: json?.qr_code_base64 ?? null,
    expiresAt: json?.expires_at ?? null,
    raw: json,
  };
}

export function buildStatusRequest(providerReference) {
  return { method: 'GET', path: `/pix/charges/${encodeURIComponent(providerReference)}` };
}

// Confirmado: hash_hmac('sha256', timestamp + '.' + rawBody, secret), headers
// X-SushiPay-Timestamp e X-SushiPay-Signature-V2. A assinatura legada X-SushiPay-Signature não
// tem formato documentado e nunca é aceita por este adaptador.
export function verifyWebhookSignature({ rawBody, headers, secret }) {
  const timestamp = headers['x-sushipay-timestamp'];
  const signature = headers['x-sushipay-signature-v2'];
  if (!timestamp || !signature || !secret) return false;
  const expected = hmacSha256Hex(secret, `${timestamp}.${rawBody}`);
  return constantTimeHexEqual(expected, signature);
}

// Eventos confirmados: sale.created/paid/expired/failed, withdrawal.created/completed/failed.
// Mapeamento para o vocabulário interno (succeeded/failed/refunded/chargeback) usado por
// sc_process_payment_webhook_event — refunded/chargeback nunca aparecem aqui porque a SushiPay
// não documenta esses eventos (capabilities.refund = 'nao_comprovado').
const EVENT_STATUS_MAP = {
  'sale.paid': 'succeeded',
  'sale.expired': 'failed',
  'sale.failed': 'failed',
};
export function parseWebhookEvent(json) {
  const newStatus = EVENT_STATUS_MAP[json?.event] ?? null;
  return {
    providerEventId: json?.id ?? null,
    providerReference: json?.data?.id ?? null,
    newStatus,
    amountCents: json?.data?.amount ?? null,
    raw: json,
  };
}

// POST /api/v1/withdrawals — confirmado (repasse/transferência via Pix).
export function buildTransferRequest({ amountCents, pixKeyType, pixKey, metadata, idempotencyKey }) {
  if (!Number.isInteger(amountCents) || amountCents < 100) {
    throw new Error('sushipay: amountCents deve ser inteiro >= 100 (centavos)');
  }
  const headers = { 'content-type': 'application/json' };
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
  return {
    method: 'POST',
    path: '/withdrawals',
    headers,
    body: { amount: amountCents, pix_key_type: pixKeyType, pix_key: pixKey, metadata },
  };
}

export async function createCharge() { return callBlocked(code, 'createCharge'); }
export async function getChargeStatus() { return callBlocked(code, 'getChargeStatus'); }
export async function createTransfer() { return callBlocked(code, 'createTransfer'); }
// Não documentado pela SushiPay: nunca implementado, nunca chamado.
export const createRefund = undefined;
export const createSplit = undefined;
