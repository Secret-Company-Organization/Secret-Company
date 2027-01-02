// Domínio próprio: CORS da API e da galeria, e Worker do frontend.
// Nenhuma rede externa, credencial real ou cobrança: a API sobe contra um Supabase inexistente.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { stripTypeScriptTypes } from 'node:module';
import worker from '../apps/web-edge/worker.mjs';

const RAILWAY = 'https://secret-company-web-preview-1b8fc3ac.up.railway.app';
const ALLOWED = ['https://secretcompany.site', 'https://www.secretcompany.site', RAILWAY];
const DENIED = ['https://example.com', 'http://secretcompany.site', 'https://secretcompany.site.example.com',
 'https://api.secretcompany.site', 'https://xsecretcompany.site', 'null'];
const SECRET = 'segredo-sintetico';
const PORT = 18473, BASE = `http://127.0.0.1:${PORT}`;
const env = cors => ({ PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, PORT: String(PORT),
 SUPABASE_URL: 'http://127.0.0.1:9', SUPABASE_SERVICE_ROLE_KEY: 'falsa', SUPABASE_PUBLISHABLE_KEY: 'falsa',
 REVANT_PAY_WEBHOOK_SECRET: SECRET, CORS_ORIGIN: cors });
const serverPath = new URL('../apps/api/server.js', import.meta.url);

test('API', async t => {
 const api = spawn(process.execPath, [serverPath.pathname.replace(/^\/([A-Z]:)/i, '$1')], { env: env(ALLOWED.join(', ')), stdio: 'ignore' });
 t.after(() => api.kill());
 for (let i = 0; i < 60; i++) { try { await fetch(BASE + '/health'); break; } catch { await new Promise(r => setTimeout(r, 100)); } }
 const routes = [['GET', '/v1/payments/charges/revant_pay/x'], ['POST', '/v1/payments/charges/revant_pay'], ['POST', '/v1/payments/featured/revant_pay'],
  ['GET', '/v1/verification/prontoid/status'], ['POST', '/v1/verification/prontoid/age/session'], ['POST', '/v1/verification/prontoid/kyc/session'],
  ['GET', '/v1/live/eligibility'], ['POST', '/v1/live/private-requests'], ['POST', '/v1/live/media/token']];
 await t.test('origens autorizadas recebem a própria origem; rotas continuam exigindo login', async () => {
  for (const origin of ALLOWED) {
   const health = await fetch(BASE + '/health', { headers: { origin } });
   assert.equal(health.status, 200);
   assert.equal(health.headers.get('access-control-allow-origin'), origin);
   assert.equal(health.headers.get('vary'), 'Origin');
   for (const [method, path] of routes) {
    const pre = await fetch(BASE + path, { method: 'OPTIONS', headers: { origin, 'access-control-request-method': method, 'access-control-request-headers': 'authorization,content-type' } });
    assert.equal(pre.status, 204);
    assert.equal(pre.headers.get('access-control-allow-origin'), origin);
    assert.match(pre.headers.get('access-control-allow-headers'), /authorization/);
    const call = await fetch(BASE + path, { method, headers: { origin } });
    assert.equal(call.status, 401, path);
    assert.equal(call.headers.get('access-control-allow-origin'), origin);
   }
  }
 });
 await t.test('origens fora da lista são recusadas sem cabeçalho de liberação', async () => {
  for (const origin of DENIED) for (const method of ['GET', 'OPTIONS']) {
   const r = await fetch(BASE + '/health', { method, headers: { origin } });
   if (method === 'GET') assert.equal(r.status, 403, origin);
   assert.equal(r.headers.get('access-control-allow-origin'), null, origin);
  }
 });
 await t.test('webhook Revant Pay (servidor a servidor, sem Origin) mantém a assinatura obrigatória', async () => {
  const body = JSON.stringify({ event: 'webhook.test' }), ts = Math.floor(Date.now() / 1000);
  const sign = key => `t=${ts},v1=` + crypto.createHmac('sha256', key).update(`${ts}.${body}`).digest('hex');
  const post = headers => fetch(BASE + '/v1/payments/webhooks/revant_pay', { method: 'POST', body, headers });
  assert.equal((await post({ 'x-revantpay-signature': sign(SECRET) })).status, 200);
  assert.equal((await post({ 'x-revantpay-signature': sign('outro') })).status, 401);
  assert.equal((await post({})).status, 401);
 });
});

test('API não inicia com CORS_ORIGIN inseguro ou malformado', () => {
 for (const cors of ['*', 'https://*.secretcompany.site', 'https://secretcompany.site/', 'secretcompany.site', 'null', ' , ']) {
  const r = spawnSync(process.execPath, [serverPath.pathname.replace(/^\/([A-Z]:)/i, '$1')], { env: env(cors), timeout: 8000, encoding: 'utf8' });
  assert.equal(r.status, 1, cors);
  assert.match(r.stderr, /CORS_ORIGIN|server configuration/);
 }
});

test('catalog-gallery', async () => {
 const source = stripTypeScriptTypes(fs.readFileSync(new URL('../supabase/functions/catalog-gallery/index.ts', import.meta.url), 'utf8')).replace(/^import .*$/m, '');
 let handler;
 new Function('Deno', 'createClient', source)({ env: { get: () => 'falso' }, serve: f => { handler = f; } },
  () => ({ rpc: async () => ({ data: [], error: null }) }));
 const url = 'https://x.invalid/?listing=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
 for (const origin of ALLOWED) {
  assert.equal((await handler(new Request(url, { method: 'OPTIONS', headers: { origin } }))).headers.get('access-control-allow-origin'), origin);
  const anon = await handler(new Request(url, { headers: { origin } }));
  assert.equal(anon.status, 401);
  const logged = await handler(new Request(url, { headers: { origin, authorization: 'Bearer x' } }));
  assert.equal(logged.status, 200);
  assert.equal(logged.headers.get('access-control-allow-origin'), origin);
 }
 for (const origin of DENIED) assert.equal((await handler(new Request(url, { headers: { origin } }))).headers.get('access-control-allow-origin'), null);
});

test('Worker do frontend', async t => {
 const real = globalThis.fetch, calls = [];
 let reply = () => new Response('ok', { headers: { etag: '"1"' } });
 globalThis.fetch = async (url, init) => { calls.push({ url, ...init }); return reply(); };
 t.after(() => { globalThis.fetch = real; });
 const ask = (url, init) => worker.fetch(new Request(url, init));

 let r = await ask('https://www.secretcompany.site/recuperar-senha.html?token_hash=abc&type=recovery');
 assert.equal(r.status, 308);
 assert.equal(r.headers.get('location'), 'https://secretcompany.site/recuperar-senha.html?token_hash=abc&type=recovery');
 assert.equal((await ask('http://secretcompany.site/')).headers.get('location'), 'https://secretcompany.site/');
 assert.equal((await ask('https://api.secretcompany.site/webhooks')).status, 404);
 assert.equal((await ask('https://secretcompany.site/', { method: 'POST', body: 'x' })).status, 405);
 assert.equal(calls.length, 0, 'nada acima chega ao servidor de origem');

 await ask('https://secretcompany.site/recuperar-senha.html?token_hash=abc', { headers: { cookie: 'a=b', authorization: 'Bearer x', 'if-none-match': '"1"' } });
 assert.equal(calls[0].url, RAILWAY + '/recuperar-senha.html');
 assert.equal(calls[0].headers.get('cookie'), null);
 assert.equal(calls[0].headers.get('authorization'), null);
 assert.equal(calls[0].headers.get('if-none-match'), '"1"');
 await ask('https://secretcompany.site/assets/js/app.js?v=3');
 assert.equal(calls[1].url, RAILWAY + '/assets/js/app.js?v=3');
 await ask('https://secretcompany.site//evil.example/x');
 assert.equal(new URL(calls[2].url).origin, RAILWAY);

 reply = () => new Response(null, { status: 301, headers: { location: RAILWAY.replace('https', 'http') + '/assets/' } });
 assert.equal((await ask('https://secretcompany.site/assets')).headers.get('location'), 'https://secretcompany.site/assets/');
 reply = () => new Response(null, { status: 304 });
 assert.equal((await ask('https://secretcompany.site/')).status, 304);
 reply = () => { throw new Error('fora do ar'); };
 assert.equal((await ask('https://secretcompany.site/')).status, 502);
});
