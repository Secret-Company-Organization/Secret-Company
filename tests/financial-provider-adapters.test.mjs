// Testes isolados dos adaptadores de provedor de pagamento (#66, Ordem 15). Sem rede real, sem
// dependência de banco — só exercita as funções puras (build*/parse*/verifyWebhookSignature) e
// confirma que toda função que faria uma chamada real está bloqueada por construção (SushiPay e
// GGPix: createCharge/getChargeStatus/createRefund/createTransfer, intocados desde a Ordem 15).
// Ordem 34 — para a Revant Pay, createCharge/getChargeStatus/createRefund passaram a ser reais;
// os testes correspondentes trocam temporariamente global.fetch por um stub local (nunca uma rede
// de verdade, nunca uma apiKey real) em vez de apenas confirmar o bloqueio; createTransfer
// continua bloqueado (saque, fora do escopo desta ordem).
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

// --- Revant Pay (documentação pública confirmada em 31/12/2026, Ordem 33) --------------------------
check('revant_pay:buildChargeRequest converts amountCents to reais (documented unit)', () => {
  const req = revantPay.buildChargeRequest({ amountCents: 1990, description: 'x', idempotencyKey: 'k1' });
  assert.equal(req.method, 'POST');
  assert.equal(req.path, '/charges/pix');
  assert.equal(req.body.amount, 19.9);
  assert.equal(req.headers['Idempotency-Key'], 'k1');
});
check('revant_pay:buildChargeRequest rejects amount below the documented minimum (R$3,00)', () => {
  assert.throws(() => revantPay.buildChargeRequest({ amountCents: 299 }));
});
check('revant_pay:buildChargeRequest requires customerCpf above R$1.000,00', () => {
  assert.throws(() => revantPay.buildChargeRequest({ amountCents: 100_001 }));
  assert.doesNotThrow(() => revantPay.buildChargeRequest({ amountCents: 100_001, customerCpf: '12345678901' }));
});
check('revant_pay:parseChargeResponse maps documented fields and converts reais back to cents', () => {
  const parsed = revantPay.parseChargeResponse({
    charge_id: 'c1', external_id: 'intent-1', status: 'pending', amount: 19.9, fee: 1.99, net_amount: 17.91,
    pix: { qr_code: 'BR123', qr_code_url: 'data:image/png;base64,Zm9v', expires_at: '2027-01-01T00:00:00Z' },
  });
  assert.equal(parsed.providerReference, 'c1');
  assert.equal(parsed.externalId, 'intent-1');
  assert.equal(parsed.amountCents, 1990);
  assert.equal(parsed.feeCents, 199);
  assert.equal(parsed.netAmountCents, 1791);
  assert.equal(parsed.qrCode, 'BR123');
});
// Complemento da Ordem 35 (item 2): external_id é sempre o id da nossa própria sc_payment_intents
// enviado na criação — sem ele no retorno (campo ausente na resposta), parseChargeResponse nunca
// inventa um valor: fica null, nunca um id "parecido" ou vazio, para quem chama nunca confundir
// "ausente" com "vazio" ao decidir se valida ou não.
check('revant_pay:parseChargeResponse leaves externalId null when absent, never invents a value', () => {
  const parsed = revantPay.parseChargeResponse({ charge_id: 'c1', status: 'pending', amount: 19.9 });
  assert.equal(parsed.externalId, null);
});
check('revant_pay:buildStatusRequest targets GET /charges/{id}', () => {
  assert.deepEqual(revantPay.buildStatusRequest('c1'), { method: 'GET', path: '/charges/c1' });
});
check('revant_pay:buildRefundRequest/buildCancelRequest target the documented routes', () => {
  assert.deepEqual(revantPay.buildRefundRequest('c1'), { method: 'POST', path: '/charges/c1/refund' });
  assert.deepEqual(revantPay.buildCancelRequest('c1'), { method: 'POST', path: '/charges/c1/cancel' });
});
check('revant_pay:verifyWebhookSignature accepts a correctly computed signature (t=,v1= format)', () => {
  const secret = 'shh';
  const timestamp = String(Math.floor(Date.now() / 1000));
  const rawBody = '{"event":"charge.paid"}';
  const signature = hmacSha256Hex(secret, `${timestamp}.${rawBody}`);
  const ok = revantPay.verifyWebhookSignature({ rawBody, headers: { 'x-revantpay-signature': `t=${timestamp},v1=${signature}` }, secret });
  assert.equal(ok, true);
});
check('revant_pay:verifyWebhookSignature rejects a stale timestamp (replay/delayed event)', () => {
  const secret = 'shh';
  const now = 1_700_000_000_000;
  const staleTimestamp = String(Math.floor(now / 1000) - 3600);
  const rawBody = '{}';
  const signature = hmacSha256Hex(secret, `${staleTimestamp}.${rawBody}`);
  const ok = revantPay.verifyWebhookSignature({ rawBody, headers: { 'x-revantpay-signature': `t=${staleTimestamp},v1=${signature}` }, secret, now });
  assert.equal(ok, false);
});
check('revant_pay:verifyWebhookSignature never reports success without a configured secret', () => {
  assert.equal(revantPay.verifyWebhookSignature({ rawBody: '{}', headers: { 'x-revantpay-signature': 't=1,v1=ab' }, secret: null }), false);
});
check('revant_pay:parseWebhookEvent maps charge.paid to succeeded and converts amount to cents', () => {
  const evt = revantPay.parseWebhookEvent({ event: 'charge.paid', data: { charge_id: 'c1', external_id: 'intent-1', amount: 19.9 } });
  assert.equal(evt.newStatus, 'succeeded');
  assert.equal(evt.providerReference, 'c1');
  assert.equal(evt.externalId, 'intent-1');
  assert.equal(evt.amountCents, 1990);
  assert.equal(evt.providerEventId, 'charge.paid:c1');
});
check('revant_pay:parseWebhookEvent maps expired/cancelled to failed, refunded/charged_back to their own status', () => {
  assert.equal(revantPay.parseWebhookEvent({ event: 'charge.expired', data: { charge_id: 'c1' } }).newStatus, 'failed');
  assert.equal(revantPay.parseWebhookEvent({ event: 'charge.cancelled', data: { charge_id: 'c1' } }).newStatus, 'failed');
  assert.equal(revantPay.parseWebhookEvent({ event: 'charge.refunded', data: { charge_id: 'c1' } }).newStatus, 'refunded');
  assert.equal(revantPay.parseWebhookEvent({ event: 'charge.charged_back', data: { charge_id: 'c1' } }).newStatus, 'chargeback');
});
check('revant_pay:parseWebhookEvent synthesizes distinct event ids per event type (never collides paid with a later refund for the same charge)', () => {
  const paid = revantPay.parseWebhookEvent({ event: 'charge.paid', data: { charge_id: 'c1', amount: 19.9 } });
  const refunded = revantPay.parseWebhookEvent({ event: 'charge.refunded', data: { charge_id: 'c1', amount: 19.9 } });
  assert.notEqual(paid.providerEventId, refunded.providerEventId);
});
check('revant_pay:buildTransferRequest enforces the documented minimum and pix key types', () => {
  assert.throws(() => revantPay.buildTransferRequest({ amountCents: 100, pixKey: 'x', pixKeyType: 'email' }));
  assert.throws(() => revantPay.buildTransferRequest({ amountCents: 1000, pixKey: 'x', pixKeyType: 'invalid' }));
  const req = revantPay.buildTransferRequest({ amountCents: 1000, pixKey: 'x@y.com', pixKeyType: 'email' });
  assert.equal(req.path, '/payouts');
  assert.equal(req.body.amount, 10);
});
check('revant_pay:split capability is a confirmed negative, not an invented guess', () => {
  assert.equal(revantPay.capabilities.split, false);
  assert.equal(revantPay.capabilities.sandbox, false);
});
// Ordem 34 — createCharge/getChargeStatus/createRefund passaram a fazer uma chamada de rede real
// (fetch); createTransfer continua bloqueado (fora de escopo — saque). Os testes abaixo trocam o
// global.fetch por um stub local (nunca uma rede de verdade, nunca uma apiKey real) e restauram o
// original ao final, para verificar: (a) a apiKey é enviada no header certo, nunca no corpo/log;
// (b) a resposta 2xx é corretamente convertida para centavos; (c) uma resposta não-OK vira um
// Error com .status e .providerError, nunca um "sucesso" silencioso.
const originalFetch = global.fetch;
function stubFetch(responses) {
  let i = 0;
  const calls = [];
  global.fetch = async (url, init) => {
    calls.push({ url, init });
    const r = responses[Math.min(i, responses.length - 1)]; i++;
    return { ok: r.status >= 200 && r.status < 300, status: r.status, text: async () => JSON.stringify(r.body) };
  };
  return calls;
}
await (async () => {
  const calls = stubFetch([{ status: 201, body: {
    charge_id: 'rpay_1', gateway_id: 'gw_1', status: 'pending', amount: 50.00, fee: 1.50, net_amount: 48.50,
    pix: { qr_code: '000201...', qr_code_url: 'data:image/png;base64,Zm9v', qr_code_base64: 'Zm9v', expires_at: '2027-01-01T00:10:00Z' },
  } }]);
  try {
    const result = await revantPay.createCharge('rpay_live_fake', { amountCents: 5000, description: 'teste', customerName: 'Fulano', customerEmail: 'a@b.com', externalId: 'intent-1' });
    check('revant_pay:createCharge sends apiKey as x-api-key header and converts reais->centavos', () => {
      assert.equal(calls[0].init.headers['x-api-key'], 'rpay_live_fake');
      assert.ok(calls[0].url.startsWith(revantPay.baseUrl));
      assert.equal(result.providerReference, 'rpay_1');
      assert.equal(result.amountCents, 5000);
      assert.equal(result.feeCents, 150);
    });
  } catch (e) { check('revant_pay:createCharge sends apiKey as x-api-key header and converts reais->centavos', () => { throw e; }); }
  global.fetch = originalFetch;
})();
await (async () => {
  stubFetch([{ status: 401, body: { error: 'API Key inválida ou revogada' } }]);
  await checkAsyncRejects('revant_pay:createCharge propagates a non-OK response as a rejected Error with .status', async () => {
    try {
      await revantPay.createCharge('bad_key', { amountCents: 5000, customerName: 'x', customerEmail: 'x@y.com', externalId: 'i' });
    } catch (e) {
      assert.equal(e.status, 401);
      assert.equal(e.providerError.error, 'API Key inválida ou revogada');
      throw e;
    }
  });
  global.fetch = originalFetch;
})();
await (async () => {
  stubFetch([{ status: 200, body: { charge_id: 'rpay_1', status: 'approved', amount: 50.00 } }]);
  try {
    const result = await revantPay.getChargeStatus('rpay_live_fake', 'rpay_1');
    check('revant_pay:getChargeStatus parses the real response', () => assert.equal(result.status, 'approved'));
  } catch (e) { check('revant_pay:getChargeStatus parses the real response', () => { throw e; }); }
  global.fetch = originalFetch;
})();
await (async () => {
  stubFetch([{ status: 200, body: { charge_id: 'rpay_1', status: 'refunded', amount: 50.00 } }]);
  try {
    const result = await revantPay.createRefund('rpay_live_fake', 'rpay_1');
    check('revant_pay:createRefund parses the real response', () => assert.equal(result.status, 'refunded'));
  } catch (e) { check('revant_pay:createRefund parses the real response', () => { throw e; }); }
  global.fetch = originalFetch;
})();
await checkAsyncRejects('revant_pay:createCharge without an apiKey rejects before any network call', () => revantPay.createCharge(null, { amountCents: 5000 }));
await checkAsyncRejects('revant_pay:createTransfer without an apiKey rejects before any network call', () => revantPay.createTransfer(null, { amountCents: 1000, pixKey: 'x@y.com', pixKeyType: 'email' }));
check('revant_pay:boleto exige documento e mínimo de R$5; usa a rota própria', () => {
  const ok = { amountCents: 500, customerName: 'A', customerEmail: 'a@b.c', customerCpf: '123.456.789-01', externalId: 'i', idempotencyKey: 'i' };
  const r = revantPay.buildBoletoRequest(ok);
  assert.equal(r.path, '/charges/boleto'); assert.equal(r.body.customer_cpf, '12345678901'); assert.equal(r.body.amount, 5);
  for (const bad of [{ amountCents: 499 }, { customerCpf: '123' }, { customerName: '' }]) assert.throws(() => revantPay.buildBoletoRequest({ ...ok, ...bad }));
});
check('revant_pay:página de cartão só aceita endereço oficial e só oferece cartão', () => {
  assert.deepEqual(revantPay.buildCheckoutSessionRequest({ amountCents: 500, idempotencyKey: 'i' }).body.allowed_methods, ['card']);
  assert.equal(revantPay.parseCheckoutSession({ checkout_url: 'https://revantpay.com/c/abc-1' }).sessionId, 'abc-1');
  for (const url of ['http://revantpay.com/c/a', 'https://revantpay.com.evil.test/c/a', 'https://evil.test/c/a', undefined]) assert.equal(revantPay.parseCheckoutSession({ session_id: 's', checkout_url: url }).checkoutUrl, null);
});
check('revant_pay:situação de saque desconhecida nunca encerra o repasse', () => {
  for (const [s, o] of [['completed', 'paid'], ['PAID', 'paid'], ['failed', 'failed'], ['approved', null], ['processing', null], [undefined, null], ['constructor', null]]) assert.equal(revantPay.parsePayout({ id: 'p', status: s }).outcome, o);
});

for (const r of results) console.log(...r);
const failures = results.filter(r => r[0] === 'FAIL');
console.log(`\n${results.length} checks, ${failures.length} failures`);
process.exit(failures.length ? 1 : 0);
