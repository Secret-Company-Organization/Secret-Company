// Testes isolados dos adaptadores de provedor de pagamento (#66, Ordem 15). Sem rede, sem
// dependência de banco — só exercita as funções puras (build*/parse*/verifyWebhookSignature) e
// confirma que toda função que faria uma chamada real (createCharge/getChargeStatus/
// createRefund/createTransfer) está bloqueada por construção, nunca por uma flag de ambiente.
// Executar: node tests/financial-provider-adapters.test.mjs
import assert from 'node:assert/strict';
import { hmacSha256Hex } from '../apps/api/providers/contract.mjs';
import * as sushipay from '../apps/api/providers/sushipay.mjs';
import * as ggpix from '../apps/api/providers/ggpix.mjs';
import * as revantPay from '../apps/api/providers/revant_pay.mjs';

const results = [];
const check = (label, fn) => { try { fn(); results.push(['OK', label]); } catch (e) { results.push(['FAIL', label, e.message]); } };
const checkAsyncRejects = async (label, fn) => {
  try { await fn(); results.push(['FAIL', label, 'did not reject']); }
  catch { results.push(['OK', label]); }
};

// --- SushiPay -----------------------------------------------------------------------------------
check('sushipay:buildChargeRequest valid shape', () => {
  const req = sushipay.buildChargeRequest({ amountCents: 1000, description: 'x', idempotencyKey: 'k1' });
  assert.equal(req.method, 'POST');
  assert.equal(req.path, '/pix/charges');
  assert.equal(req.body.amount, 1000);
  assert.equal(req.headers['Idempotency-Key'], 'k1');
});
check('sushipay:buildChargeRequest rejects amount below minimum', () => {
  assert.throws(() => sushipay.buildChargeRequest({ amountCents: 50 }));
});
check('sushipay:parseChargeResponse maps documented fields', () => {
  const parsed = sushipay.parseChargeResponse({ id: 'abc', status: 'pending', amount: 1000, fee: 50, br_code: 'BR123', qr_code_base64: 'Zm9v', expires_at: '2027-01-01T00:00:00Z' });
  assert.equal(parsed.providerReference, 'abc');
  assert.equal(parsed.status, 'pending');
  assert.equal(parsed.qrCode, 'BR123');
});
check('sushipay:verifyWebhookSignature accepts a correctly computed signature', () => {
  const secret = 'shh';
  const timestamp = '1700000000';
  const rawBody = '{"event":"sale.paid"}';
  const signature = hmacSha256Hex(secret, `${timestamp}.${rawBody}`);
  const ok = sushipay.verifyWebhookSignature({ rawBody, headers: { 'x-sushipay-timestamp': timestamp, 'x-sushipay-signature-v2': signature }, secret });
  assert.equal(ok, true);
});
check('sushipay:verifyWebhookSignature rejects a wrong signature', () => {
  const ok = sushipay.verifyWebhookSignature({ rawBody: '{}', headers: { 'x-sushipay-timestamp': '1', 'x-sushipay-signature-v2': 'deadbeef' }, secret: 'shh' });
  assert.equal(ok, false);
});
check('sushipay:verifyWebhookSignature rejects when headers are missing', () => {
  assert.equal(sushipay.verifyWebhookSignature({ rawBody: '{}', headers: {}, secret: 'shh' }), false);
});
check('sushipay:parseWebhookEvent maps sale.paid to succeeded', () => {
  const evt = sushipay.parseWebhookEvent({ event: 'sale.paid', id: 'evt1', data: { id: 'ref1', amount: 1000 } });
  assert.equal(evt.newStatus, 'succeeded');
  assert.equal(evt.providerReference, 'ref1');
});
check('sushipay:parseWebhookEvent maps unknown event to null', () => {
  const evt = sushipay.parseWebhookEvent({ event: 'withdrawal.created', id: 'evt2', data: {} });
  assert.equal(evt.newStatus, null);
});
check('sushipay:createRefund/createSplit are not implemented (undocumented capability)', () => {
  assert.equal(sushipay.createRefund, undefined);
  assert.equal(sushipay.createSplit, undefined);
});
await checkAsyncRejects('sushipay:createCharge is blocked', () => sushipay.createCharge());
await checkAsyncRejects('sushipay:getChargeStatus is blocked', () => sushipay.getChargeStatus());
await checkAsyncRejects('sushipay:createTransfer is blocked', () => sushipay.createTransfer());

// --- GGPix ---------------------------------------------------------------------------------------
check('ggpix:buildChargeRequest valid shape', () => {
  const req = ggpix.buildChargeRequest({ amountCents: 500, payerName: 'Fulano', payerDocument: '12345678901' });
  assert.equal(req.path, '/pix/in');
  assert.equal(req.body.amountCents, 500);
});
check('ggpix:buildChargeRequest requires payerName or kycCustomerId', () => {
  assert.throws(() => ggpix.buildChargeRequest({ amountCents: 500, payerDocument: '12345678901' }));
});
check('ggpix:buildChargeRequest validates document length', () => {
  assert.throws(() => ggpix.buildChargeRequest({ amountCents: 500, payerName: 'x', payerDocument: '123' }));
});
check('ggpix:parseChargeResponse maps documented fields', () => {
  const parsed = ggpix.parseChargeResponse({ id: 't1', status: 'COMPLETE', amount: 500, pixCode: 'abc', fees: { total: 10, netAmount: 490 } });
  assert.equal(parsed.status, 'COMPLETE');
  assert.equal(parsed.netAmountCents, 490);
});
check('ggpix:verifyWebhookSignature accepts a correctly computed signature within the tolerance window', () => {
  const secret = 'shh';
  const now = 1_700_000_000_000;
  const timestamp = String(Math.floor(now / 1000));
  const rawBody = '{"status":"COMPLETE"}';
  const signature = hmacSha256Hex(secret, `${timestamp}.${rawBody}`);
  const ok = ggpix.verifyWebhookSignature({ rawBody, headers: { 'x-webhook-signature': `t=${timestamp},v1=${signature}` }, secret, now });
  assert.equal(ok, true);
});
check('ggpix:verifyWebhookSignature rejects a timestamp outside the tolerance window (replay/delayed event)', () => {
  const secret = 'shh';
  const now = 1_700_000_000_000;
  const staleTimestamp = String(Math.floor(now / 1000) - 3600); // 1h atrás: muito além dos 300s.
  const rawBody = '{}';
  const signature = hmacSha256Hex(secret, `${staleTimestamp}.${rawBody}`);
  const ok = ggpix.verifyWebhookSignature({ rawBody, headers: { 'x-webhook-signature': `t=${staleTimestamp},v1=${signature}` }, secret, now });
  assert.equal(ok, false);
});
check('ggpix:verifyWebhookSignature returns false without a configured secret (never "verified")', () => {
  assert.equal(ggpix.verifyWebhookSignature({ rawBody: '{}', headers: { 'x-webhook-signature': 't=1,v1=ab' }, secret: null }), false);
});
check('ggpix:parseWebhookEvent maps PIX_IN COMPLETE to succeeded', () => {
  const evt = ggpix.parseWebhookEvent({ transactionId: 'tx1', type: 'PIX_IN', status: 'COMPLETE', amount: 500 });
  assert.equal(evt.newStatus, 'succeeded');
});
check('ggpix:parseWebhookEvent ignores non-PIX_IN types', () => {
  const evt = ggpix.parseWebhookEvent({ transactionId: 'tx2', type: 'PIX_OUT', status: 'COMPLETE' });
  assert.equal(evt.newStatus, null);
});
check('ggpix:buildTransferRequest enforces documented bounds', () => {
  assert.throws(() => ggpix.buildTransferRequest({ amountCents: 50, pixKey: 'x', pixKeyType: 'EMAIL' }));
  assert.throws(() => ggpix.buildTransferRequest({ amountCents: 60_000_000, pixKey: 'x', pixKeyType: 'EMAIL' }));
  const req = ggpix.buildTransferRequest({ amountCents: 1000, pixKey: 'x@y.com', pixKeyType: 'EMAIL' });
  assert.equal(req.path, '/pix/out');
});
await checkAsyncRejects('ggpix:createCharge is blocked', () => ggpix.createCharge());
await checkAsyncRejects('ggpix:getChargeStatus is blocked', () => ggpix.getChargeStatus());
await checkAsyncRejects('ggpix:createRefund is blocked', () => ggpix.createRefund());
await checkAsyncRejects('ggpix:createTransfer is blocked', () => ggpix.createTransfer());

// --- Revant Pay (sem documentação pública) --------------------------------------------------------
check('revant_pay:capabilities are all explicitly unknown, nothing invented', () => {
  for (const value of Object.values(revantPay.capabilities)) assert.equal(value, 'desconhecido');
});
check('revant_pay:pure builders throw instead of inventing a request shape', () => {
  assert.throws(() => revantPay.buildChargeRequest());
  assert.throws(() => revantPay.buildStatusRequest());
  assert.throws(() => revantPay.parseWebhookEvent());
});
check('revant_pay:verifyWebhookSignature never reports success', () => {
  assert.equal(revantPay.verifyWebhookSignature({}), false);
});
await checkAsyncRejects('revant_pay:createCharge is blocked', () => revantPay.createCharge());
await checkAsyncRejects('revant_pay:createTransfer is blocked', () => revantPay.createTransfer());

for (const r of results) console.log(...r);
const failures = results.filter(r => r[0] === 'FAIL');
console.log(`\n${results.length} checks, ${failures.length} failures`);
process.exit(failures.length ? 1 : 0);
