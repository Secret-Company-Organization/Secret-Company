import test from 'node:test';
import assert from 'node:assert/strict';
import { routePayments, PROVIDERS } from '../apps/api/payments-gateway.mjs';

test('fora de /v1/payments não intercepta', () => assert.equal(routePayments('GET', '/health'), null));
test('lista provedores com operações reais bloqueadas', () => {
  const r = routePayments('GET', '/v1/payments/providers');
  assert.equal(r.status, 200);
  assert.equal(r.body.realOperationsBlocked, true);
  assert.deepEqual(r.body.providers, PROVIDERS);
});
for (const kind of ['webhooks', 'charges']) {
  test(`${kind}: provedor conhecido → 503 bloqueado`, () => {
    for (const p of PROVIDERS) assert.deepEqual(routePayments('POST', `/v1/payments/${kind}/${p}`), { status: 503, body: { error: 'real_payments_blocked' } });
  });
  test(`${kind}: provedor desconhecido → 404`, () => assert.equal(routePayments('POST', `/v1/payments/${kind}/evil`).status, 404));
}
test('método errado/rota desconhecida → 404', () => {
  assert.equal(routePayments('GET', '/v1/payments/webhooks/ggpix').status, 404);
  assert.equal(routePayments('POST', '/v1/payments/other').status, 404);
});
