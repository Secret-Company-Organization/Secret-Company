// Conciliação Revant Pay com a API e as migrations reais, em Postgres local descartável (só 127.0.0.1).
// Opt-in: SC_TEST_PG_PORT=55432 [SC_TEST_PG_DB=postgres] NODE_PATH=<pasta com pg> node --test tests/revant-reconciliation.test.mjs
// A Revant Pay é simulada; o processo da API recusa qualquer saída que não seja 127.0.0.1. Sem dinheiro real.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const skip = !process.env.SC_TEST_PG_PORT, SECRET = 'segredo-sintetico';
const charges = new Map(), byKey = new Map();
const provider = { gets: 0, posts: 0, extra: 0, delay: 0, status: 200 };
let pool, fake, mock, api, base, log = '';
const json = (res, status, value) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
const read = async req => { let s = ''; for await (const c of req) s += c; return s ? JSON.parse(s) : {}; };
const listen = server => new Promise(r => server.listen(0, '127.0.0.1', () => r(server.address().port)));
const q = async (text, values) => (await pool.query(text, values)).rows;
const one = async (text, values) => Object.values((await q(text, values))[0] ?? { x: undefined })[0];
const sleep = ms => new Promise(r => setTimeout(r, ms));

// Mínimo de PostgREST: papel e JWT por requisição, para valerem os mesmos GRANTs e RLS da produção.
async function postgrest(req, res) {
 const url = new URL(req.url, 'http://x'), token = (req.headers.authorization || '').replace('Bearer ', '');
 const role = token === 'service' ? 'service_role' : /^(user|team):/.test(token) ? 'authenticated' : 'anon';
 const client = await pool.connect();
 try {
  await client.query('begin'); await client.query(`set local role ${role}`);
  await client.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: token.slice(5) || undefined, role, aal: token.startsWith('team:') ? 'aal2' : 'aal1' })]);
  const name = url.pathname.split('/').pop(); assert.match(name, /^sc_[a-z_]+$/);
  let out;
  if (url.pathname.includes('/rpc/')) {
   const args = Object.entries(await read(req)); args.forEach(([k]) => assert.match(k, /^p_[a-z_]+$/));
   const r = await client.query(`select * from public.${name}(${args.map(([k], i) => `${k}=>$${i + 1}`).join(',')})`, args.map(([, v]) => v && typeof v === 'object' ? JSON.stringify(v) : v));
   out = r.rows;
  } else {
   const where = [...url.searchParams].filter(([k]) => k !== 'select');
   const r = await client.query(`select ${url.searchParams.get('select')} from public.${name} where ${where.map(([k], i) => `${k}::text=$${i + 1}`).join(' and ')}`, where.map(([, v]) => v.replace(/^eq\./, '')));
   out = r.rows;
  }
  await client.query('commit'); json(res, 200, out);
 } catch (e) { await client.query('rollback'); json(res, 400, { code: e.code, message: e.message }); } finally { client.release(); }
}
const sessions = new Map(), payouts = new Map();
async function revant(req, res) {
 const path = req.url.split('?')[0], last = path.split('/').pop();
 if (path.startsWith('/payouts') || path.endsWith('/refund') || path.startsWith('/checkout-sessions') || path.startsWith('/balance')) return revantExtra(req, res, path, last);
 if (req.method === 'POST') {
  provider.posts++;
  const key = req.headers['idempotency-key'], b = await read(req);
  if (!byKey.has(key)) { const id = crypto.randomUUID(); byKey.set(key, id); charges.set(id, { charge_id: id, external_id: b.external_id, status: 'pending', amount: b.amount }); }
  if (path === '/charges/boleto') return json(res, 201, { ...charges.get(byKey.get(key)), method: 'boleto', boleto: { boleto_url: 'https://boleto.invalid/a.pdf', barcode: '34191', due_at: new Date(Date.now() + 2592e5).toISOString() } });
  return json(res, 201, { ...charges.get(byKey.get(key)), pix: { qr_code: 'sintetico', expires_at: new Date(Date.now() + 18e5).toISOString() } });
 }
 provider.gets++;
 if (provider.delay) await sleep(provider.delay);
 if (provider.status !== 200) return json(res, provider.status, { error: 'simulado' });
 json(res, 200, charges.get(req.url.split('/').pop()));
}
// op: 'ok' | 'timeout' (o provedor executa, mas a resposta se perde) | 'refuse' (4xx, nada executado)
async function revantExtra(req, res, path, last) {
 const b = req.method === 'POST' ? await read(req) : null;
 if (path === '/balance') return json(res, 200, { available: 120.5, pending: 10, documento: 'segredo' });
 if (path === '/balance/statement') return json(res, 200, { data: [{ id: 'm1', type: 'credit', amount: 9.9, created_at: '2027-01-02T00:00:00Z', description: 'Fulano CPF' }] });
 if (b) provider.extra++;
 if (b && provider.op === 'refuse') return json(res, 403, { error: 'sem permissao' });
 const lost = () => json(res, 504, { error: 'sem resposta' });
 if (path === '/checkout-sessions') { const id = crypto.randomUUID(); sessions.set(id, { session_id: id, external_id: b.external_id, amount: b.amount, methods: b.allowed_methods, status: 'open' }); return json(res, 201, { checkout_url: 'https://revantpay.com/c/' + id }); }
 if (path.startsWith('/checkout-sessions/')) return json(res, 200, sessions.get(last));
 if (path.endsWith('/refund')) { const c = charges.get(path.split('/')[2]); if (provider.op !== 'timeout-nothing') c.status = 'refunded'; return provider.op?.startsWith('timeout') ? lost() : json(res, 200, { charge_id: c.charge_id, status: 'approved' }); }
 if (b) { const id = crypto.randomUUID(); if (provider.op !== 'timeout-nothing') payouts.set(id, { id, external_id: b.external_id, amount: b.amount, pix_key: b.pix_key, status: 'processing' }); return provider.op?.startsWith('timeout') ? lost() : json(res, 201, payouts.get(id)); }
 return json(res, 200, last === 'payouts' ? { data: [...payouts.values()] } : payouts.get(last));
}
before(async () => {
 if (skip) return;
 const { Pool } = createRequire(import.meta.url)('pg');
 pool = new Pool({ host: '127.0.0.1', port: +process.env.SC_TEST_PG_PORT, user: 'postgres', database: process.env.SC_TEST_PG_DB || 'postgres', max: 30, connectionTimeoutMillis: 4000 });
 await q("update sc_financial_system_config set operating_mode='production', suspended=false");
 await q("update sc_payment_provider_features set enabled=(feature in ('charge','query')) where provider_id='revant_pay'");
 await q("insert into sc_payment_provider_methods(provider_id,method,enabled) values ('revant_pay','pix',true),('revant_pay','boleto',false),('revant_pay','card',false) on conflict(provider_id,method) do update set enabled=excluded.enabled");
 await q("update sc_payment_providers set is_default=false where is_default and id<>'revant_pay'"); await q("update sc_payment_providers set is_default=true,active=true,mode='live' where id='revant_pay'");
 fake = http.createServer(postgrest); mock = http.createServer(revant);
 const [fp, mp] = [await listen(fake), await listen(mock)];
 const guard = `const f=globalThis.fetch;globalThis.fetch=(u,o)=>{u=String(u?.url??u).replace('https://api.revantpay.com/v1','http://127.0.0.1:${mp}');if(!u.startsWith('http://127.0.0.1:'))throw Error('saida externa bloqueada');return f(u,o)}`;
 const port = 18600 + Math.floor(Math.random() * 300); base = `http://127.0.0.1:${port}`;
 api = spawn(process.execPath, ['--import', 'data:text/javascript,' + encodeURIComponent(guard), fileURLToPath(new URL('../apps/api/server.js', import.meta.url))], { env: {
  PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, PORT: String(port), HEALTH_SWEEP_MS: '300', CORS_ORIGIN: 'http://localhost', SUPABASE_URL: `http://127.0.0.1:${fp}`,
  SUPABASE_SERVICE_ROLE_KEY: 'service', SUPABASE_PUBLISHABLE_KEY: 'anon', REVANT_PAY_API_KEY: 'falsa', REVANT_PAY_WEBHOOK_SECRET: SECRET } });
 api.stderr.on('data', d => { log += d; });
 for (let i = 0; i < 60; i++) { try { await fetch(base + '/health'); return; } catch { await sleep(100); } }
 throw Error('API não iniciou: ' + log);
});
after(async () => { api?.kill(); fake?.close(); mock?.close(); await pool?.end(); });

async function user({ listing } = {}) {
 const id = crypto.randomUUID(); await q('insert into auth.users(id,email) values ($1,$2)', [id, id + '@teste.invalid']);
 if (listing) {
  await q("insert into sc_public_listings(advertiser_id,stage_name,city,state_code,published,published_at) values ($1,'Teste','Cidade',$2,true,now())", [id, listing]);
  await q('update sc_public_listings set state_code=$2 where advertiser_id=$1', [id, listing]);
 }
 return id;
}
const call = async (u, method, path, body) => { const r = await fetch(base + path, { method, headers: { authorization: 'Bearer user:' + u, 'content-type': 'application/json' }, body: body && JSON.stringify(body) }); return { http: r.status, ...(await r.json()) }; };
const PRODUCTS = {
 carteira: { purpose: 'wallet_topup', packageSlug: 'recarga-25' },
 assinatura: { purpose: 'subscription', tier: 'basico', periodDays: 30 },
 destaque: { level: 1, periodDays: 30 } };
async function buy(kind, u, key = crypto.randomUUID()) {
 const r = await call(u, 'POST', `/v1/payments/${kind === 'destaque' ? 'featured' : 'charges'}/revant_pay`, { ...PRODUCTS[kind], idempotencyKey: key, customerName: 'Teste', customerEmail: 't@teste.invalid', customerCpf: '00000000000' });
 assert.ok(r.http === 201 || r.http === 200, JSON.stringify(r));
 return { id: r.intentId, ref: await one('select provider_reference from sc_payment_intents where id=$1', [r.intentId]), cents: await one('select amount_cents from sc_payment_intents where id=$1', [r.intentId]) };
}
async function hook(event, c, extra = {}) {
 const body = JSON.stringify({ event, data: { charge_id: c.ref, amount: c.cents / 100, ...extra } }), ts = Math.floor(Date.now() / 1000);
 return (await fetch(base + '/v1/payments/webhooks/revant_pay', { method: 'POST', body, headers: { 'x-revantpay-signature': `t=${ts},v1=` + crypto.createHmac('sha256', SECRET).update(`${ts}.${body}`).digest('hex') } })).status;
}
const poll = (u, c) => call(u, 'GET', '/v1/payments/charges/revant_pay/' + c.id);
const due = c => q("update sc_private.sc_payment_reconciliation set next_attempt_at=now()-interval '1 second', last_attempt_at=now()-interval '2 minutes' where intent_id=$1", [c.id]);
const state = c => one('select status from sc_payment_intents where id=$1', [c.id]);
// Quantas unidades do benefício o titular recebeu.
async function benefit(kind, u, c) {
 if (kind === 'carteira') return Number(await one('select coalesce(sum(amount_cents),0) from sc_wallet_ledger where user_id=$1', [u])) / 2500;
 if (kind === 'assinatura') return Math.round(Number(await one("select coalesce(max(extract(epoch from tier_expires_at-now())/86400),0) from sc_advertiser_plan where user_id=$1 and tier='basico'", [u])) / 30);
 return Number(await one('select count(*) from sc_featured_contracts where intent_id=$1', [c.id]));
}

test('função de confirmação: só a API executa', { skip }, async () => {
 for (const fn of ['sc_process_payment_webhook_event(text,text,text,text,jsonb,int,text)', 'sc_claim_payment_reconciliation(uuid,int)', 'sc_checkout_attach_provider_reference(uuid,text,text,jsonb)']) {
  for (const [role, expected] of [['anon', false], ['authenticated', false], ['service_role', true]]) assert.equal(await one('select has_function_privilege($1,$2,$3)', [role, 'public.' + fn, 'execute']), expected, role + ' ' + fn);
 }
});
for (const kind of Object.keys(PRODUCTS)) {
 const make = async () => { const u = await user({ listing: kind === 'destaque' ? ['RJ', 'MG', 'PR', 'BA', 'SC', 'RS', 'PE', 'CE'][Math.floor(Math.random() * 8)] : null }); return [u, await buy(kind, u)]; };
 test(`${kind}: webhook com a flag administrativa desligada, repetido e simultâneo à consulta, libera uma vez`, { skip }, async () => {
  const [u, c] = await make();
  assert.equal(await one("select enabled from sc_payment_provider_features where provider_id='revant_pay' and feature='webhook'"), false);
  assert.equal(await benefit(kind, u, c), 0);
  charges.get(c.ref).status = 'approved';
  const r = await Promise.all([...Array(8)].flatMap(() => [hook('charge.paid', c), poll(u, c)]));
  assert.ok(r.filter((_, i) => i % 2 === 0).every(s => s === 200));
  assert.equal(await state(c), 'succeeded'); assert.equal(await benefit(kind, u, c), 1);
  assert.equal(await hook('charge.expired', c), 200); assert.equal(await state(c), 'succeeded');
 });
 test(`${kind}: sem webhook, a consulta confirma e libera uma vez`, { skip }, async () => {
  const [u, c] = await make();
  charges.get(c.ref).status = 'approved';
  const r = await Promise.all([...Array(10)].map(() => poll(u, c)));
  assert.ok(r.some(x => x.status === 'succeeded')); assert.equal(await benefit(kind, u, c), 1);
  assert.equal(await hook('charge.paid', c), 200); assert.equal(await benefit(kind, u, c), 1);
 });
 test(`${kind}: expirada sem pagamento não libera; paga no limite do prazo libera uma vez`, { skip }, async () => {
  const [u, c] = await make();
  assert.equal(await hook('charge.expired', c), 200); assert.equal(await state(c), 'failed'); assert.equal(await benefit(kind, u, c), 0);
  await Promise.all([hook('charge.paid', c), hook('charge.paid', c)]);
  assert.equal(await state(c), 'succeeded'); assert.equal(await benefit(kind, u, c), 1);
  assert.equal(await one("select metadata->>'late_settlement' from sc_payment_intents where id=$1", [c.id]), 'true');
 });
 test(`${kind}: estorno que chega antes do pagamento impede a liberação`, { skip }, async () => {
  for (const [event, final] of [['charge.refunded', 'refunded'], ['charge.charged_back', 'chargeback']]) {
   const [u, c] = await make();
   assert.equal(await hook(event, c), 200); assert.equal(await hook('charge.paid', c), 200);
   assert.equal(await state(c), final); assert.equal(await benefit(kind, u, c), 0);
  }
 });
 test(`${kind}: valor ausente, divergente ou de outra cobrança não libera`, { skip }, async () => {
  const [u, c] = await make();
  assert.equal(await hook('charge.paid', c, { amount: c.cents / 100 - 0.01 }), 500);
  assert.equal(await hook('charge.paid', c, { amount: undefined }), 500);
  assert.equal(await hook('charge.paid', c, { external_id: crypto.randomUUID() }), 500);
  assert.equal(await state(c), 'pending'); assert.equal(await benefit(kind, u, c), 0);
  assert.equal(await hook('charge.paid', c), 200, 'a reentrega correta ainda funciona'); assert.equal(await benefit(kind, u, c), 1);
 });
}
test('consulta: uma por cobrança a cada 20 s, mesmo com pedidos simultâneos', { skip }, async () => {
 const u = await user(), c = await buy('carteira', u);
 provider.delay = 150; provider.gets = 0;
 await Promise.all([...Array(25)].map(() => poll(u, c))); assert.equal(provider.gets, 1);
 await poll(u, c); assert.equal(provider.gets, 1);
 assert.ok(await one("select next_attempt_at-last_attempt_at >= interval '19 seconds' from sc_private.sc_payment_reconciliation where intent_id=$1", [c.id]));
 await due(c); await Promise.all([...Array(25)].map(() => poll(u, c))); assert.equal(provider.gets, 2);
 provider.delay = 0;
 const other = await call(await user(), 'GET', '/v1/payments/charges/revant_pay/' + c.id); assert.equal(other.http, 404);
});
test('reserva no banco: 20 conexões simultâneas, uma vencedora; teto global de 40/min; recuo progressivo', { skip }, async () => {
 const u = await user(), c = await buy('carteira', u);
 const claim = id => q('select * from sc_claim_payment_reconciliation($1,1)', [id]);
 assert.equal((await Promise.all([...Array(20)].map(() => claim(c.id)))).flat().length, 1);
 await q("update sc_private.sc_payment_reconciliation set attempts=60, next_attempt_at=now() where intent_id=$1", [c.id]); await claim(c.id);
 assert.ok(await one("select next_attempt_at > now()+interval '59 minutes' from sc_private.sc_payment_reconciliation where intent_id=$1", [c.id]));
 await q("update sc_private.sc_payment_reconciliation set last_attempt_at=now()-interval '2 minutes'");
 const ids = (await q(`insert into sc_payment_intents(user_id,purpose,amount_cents,provider,provider_reference) select $1,'wallet_topup',500,'revant_pay',gen_random_uuid()::text from generate_series(1,50) returning id`, [u])).map(r => r.id);
 assert.equal((await Promise.all(ids.map(claim))).flat().length, 40);
 await q("update sc_payment_intents set status='failed' where id=any($1)", [ids]);
 await q("update sc_private.sc_payment_reconciliation set last_attempt_at=now()-interval '2 minutes'");
});
test('pendência de quem fechou a aba é recuperada pela varredura', { skip }, async () => {
 const u = await user(), c = await buy('carteira', u), other = await user(), trigger = await buy('carteira', other);
 await q("update sc_payment_intents set status='failed' where status='pending' and id<>$1 and id<>$2", [c.id, trigger.id]);
 await q("update sc_payment_intents set created_at=now()-interval '10 minutes' where id=$1", [c.id]);
 charges.get(c.ref).status = 'approved';
 await hook('charge.paid', trigger);
 for (let i = 0; i < 30 && await state(c) !== 'succeeded'; i++) await sleep(100);
 assert.equal(await state(c), 'succeeded'); assert.equal(await benefit('carteira', u, c), 1);
});
test('referência perdida na criação é recuperada pelo webhook assinado', { skip }, async () => {
 const u = await user(), key = crypto.randomUUID(), c = await buy('carteira', u, key);
 await q("update sc_payment_intents set provider_reference=null, metadata=metadata-'provider_charge' where id=$1", [c.id]);
 charges.get(c.ref).status = 'approved';
 assert.equal(await hook('charge.paid', c), 200); assert.equal(await state(c), 'succeeded'); assert.equal(await benefit('carteira', u, c), 1);
 assert.equal(await hook('charge.paid', { ref: crypto.randomUUID(), cents: 2500 }), 500, 'cobrança desconhecida continua recusada');
});
test('dois pedidos iguais simultâneos geram uma cobrança e uma intenção', { skip }, async () => {
 const u = await user(), key = crypto.randomUUID(); const first = await buy('carteira', u, key);
 await q("update sc_payment_intents set provider_reference=null, metadata=metadata-'provider_charge' where id=$1", [first.id]);
 const r = await Promise.all([buy('carteira', u, key), buy('carteira', u, key), buy('carteira', u, key)]);
 assert.deepEqual([...new Set(r.map(x => x.ref))], [first.ref]);
 assert.equal(Number(await one('select count(*) from sc_payment_intents where user_id=$1', [u])), 1);
});
test('Destaque pago com a vitrine cheia ou sem perfil: pagamento mantido e marcado para revisão', { skip }, async () => {
 await q("update sc_public_listings set home_featured_position=null, home_featured_until=null where state_code='AC'");
 const u = await user({ listing: 'AC' }), c = await buy('destaque', u);
 for (let p = 81; p <= 100; p++) { const o = await user({ listing: 'AC' }); await q("update sc_public_listings set home_featured_position=$2, home_featured_until=now()+interval '5 days' where advertiser_id=$1", [o, p]); }
 assert.equal(await hook('charge.paid', c), 200);
 assert.equal(await state(c), 'succeeded'); assert.equal(await benefit('destaque', u, c), 1);
 assert.equal(await one("select metadata->>'fulfillment_review' from sc_payment_intents where id=$1", [c.id]), 'not_placed');
 const v = await user({ listing: 'AP' }), d = await buy('destaque', v); await q('delete from sc_public_listings where advertiser_id=$1', [v]);
 assert.equal(await hook('charge.paid', d), 200);
 assert.equal(await one("select metadata->>'fulfillment_review' from sc_payment_intents where id=$1", [d.id]), 'no_contract');
});
test('suspensão e flag de consulta desligada: nada sai e nada libera; depois a reentrega funciona', { skip }, async () => {
 const u = await user(), c = await buy('carteira', u); charges.get(c.ref).status = 'approved'; provider.gets = 0;
 await q("update sc_payment_provider_features set enabled=false where provider_id='revant_pay' and feature='query'");
 await poll(u, c); assert.equal(provider.gets, 0);
 await q("update sc_payment_provider_features set enabled=true where provider_id='revant_pay' and feature='query'");
 await q('update sc_financial_system_config set suspended=true');
 try { await poll(u, c); assert.equal(provider.gets, 0); assert.equal(await hook('charge.paid', c), 500); assert.equal(await benefit('carteira', u, c), 0); }
 finally { await q('update sc_financial_system_config set suspended=false'); }
 assert.equal(await hook('charge.paid', c), 200); assert.equal(await benefit('carteira', u, c), 1);
});
// Executa como equipe com MFA (ou com os dados informados), pelo papel real do painel.
async function staff(sql, values, claims = {}) {
 const id = await user(); await q("insert into sc_staff(user_id,role) values ($1,'admin')", [id]);
 const client = await pool.connect();
 try {
  await client.query('begin'); await client.query('set local role authenticated');
  await client.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: id, role: 'authenticated', aal: 'aal2', ...claims })]);
  const { rows } = await client.query(sql, values); await client.query('commit'); return rows;
 } catch (e) { await client.query('rollback'); throw e; } finally { client.release(); }
}
const alerts = async ref => (await staff('select * from sc_admin_financial_alerts()')).filter(a => !ref || a.reference_id === ref).map(a => a.alert_type);
const housekeeping = () => q('select sc_private.sc_payment_housekeeping()');
test('evento recusado vira incidente, some quando a reentrega corrige e exige equipe com MFA para encerrar', { skip }, async () => {
 const u = await user(), c = await buy('carteira', u);
 const open = async ref => (await staff('select * from sc_admin_payment_incidents()')).filter(i => i.provider_reference === ref);
 await hook('charge.paid', c, { amount: 1 }); await hook('charge.paid', c, { amount: 1 });
 const [found] = await open(c.ref);
 assert.equal(found.occurrences, 2); assert.match(found.message, /amount/); assert.deepEqual(await alerts(found.id), ['payment_incident']);
 await hook('charge.paid', c); assert.equal((await open(c.ref)).length, 0);
 const ref = crypto.randomUUID(); await hook('charge.paid', { ref, cents: 2500 }); const [unknown] = await open(ref);
 for (const claims of [{ aal: 'aal1' }, { sub: u }]) for (const sql of ['select * from sc_admin_payment_incidents()', `select sc_admin_resolve_payment_incident('${unknown.id}','teste')`, 'select * from sc_admin_financial_alerts()', "select sc_admin_set_payment_provider_feature('revant_pay','query',true)"])
  await assert.rejects(staff(sql, [], claims), { code: '42501' });
 await assert.rejects(staff("select sc_admin_resolve_payment_incident($1,'')", [unknown.id]), { code: '22023' });
 await staff("select sc_admin_resolve_payment_incident($1,'conferido no provedor')", [unknown.id]); assert.equal((await open(ref)).length, 0);
 await hook('charge.paid', { ref, cents: 2500 }); assert.equal((await open(ref)).length, 1, 'nova ocorrência reabre');
 for (const role of ['anon', 'authenticated']) assert.equal(await one("select has_function_privilege($1,'public.sc_log_payment_incident(text,text,text,text,text)','execute')", [role]), false);
});
test('alertas: estorno de assinatura e Destaque não acusa crédito perdido; o de recarga gasta acusa', { skip }, async () => {
 const divergences = async u => (await staff('select r.* from sc_admin_financial_reconciliation() r')).filter(r => r.reference_id === u).map(r => r.check_type);
 const refundId = c => one('select id from sc_refunds where payment_intent_id=$1', [c.id]);
 const a = await user(), sub = await buy('assinatura', a); await hook('charge.paid', sub); await hook('charge.refunded', sub);
 assert.deepEqual(await divergences(await refundId(sub)), []); assert.ok((await alerts(a)).includes('reversed_subscription_active'));
 const b = await user(), early = await buy('carteira', b); await hook('charge.refunded', early); assert.deepEqual(await divergences(await refundId(early)), []);
 const d = await user(), spent = await buy('carteira', d); await hook('charge.paid', spent);
 await q("select sc_private.sc_wallet_apply_entry($1,-1000,'gift_sent','teste','x')", [d]); await hook('charge.refunded', spent);
 assert.deepEqual(await divergences(await refundId(spent)), ['refund_shortfall']);
});
test('manutenção: checkout sem cobrança expira em 24 h e, se for pago depois, ainda é recuperado', { skip }, async () => {
 const u = await user(), c = await buy('carteira', u), fresh = await buy('carteira', u);
 await q("update sc_payment_intents set provider_reference=null where id=any($1)", [[c.id, fresh.id]]);
 await q("update sc_payment_intents set created_at=now()-interval '25 hours' where id=$1", [c.id]);
 await housekeeping(); assert.equal(await state(c), 'failed'); assert.equal(await state(fresh), 'pending');
 charges.get(c.ref).status = 'approved'; assert.equal(await hook('charge.paid', c), 200);
 assert.equal(await state(c), 'succeeded'); assert.equal(await benefit('carteira', u, c), 1);
});
test('manutenção: Destaque pago sem vaga ou perfil é entregue sozinho quando possível, uma vez', { skip }, async () => {
 await q("update sc_public_listings set home_featured_position=null, home_featured_until=null where state_code in ('AC','AP')");
 await q("update sc_payment_intents set metadata=metadata-'fulfillment_review' where metadata ? 'fulfillment_review'");
 const stuck = await user(); await q(`insert into sc_payment_intents(user_id,purpose,amount_cents,provider,provider_reference,status,metadata,created_at) select $1,'featured',100,'revant_pay',gen_random_uuid()::text,'succeeded','{"fulfillment_review":"no_contract"}',now()-interval '1 day' from generate_series(1,250)`, [stuck]);
 const u = await user({ listing: 'AC' }), c = await buy('destaque', u); let last;
 for (let p = 81; p <= 100; p++) { last = await user({ listing: 'AC' }); await q("update sc_public_listings set home_featured_position=$2, home_featured_until=now()+interval '5 days' where advertiser_id=$1", [last, p]); }
 const v = await user({ listing: 'AP' }), d = await buy('destaque', v); await q('delete from sc_public_listings where advertiser_id=$1', [v]);
 await hook('charge.paid', c); await hook('charge.paid', d); await housekeeping();
 const contract = await one('select id from sc_featured_contracts where intent_id=$1', [c.id]);
 assert.deepEqual(await alerts(contract), ['featured_not_placed']); assert.deepEqual(await alerts(d.id), ['paid_without_benefit']);
 await q('update sc_public_listings set home_featured_position=null, home_featured_until=null where advertiser_id=$1', [last]);
 await q("insert into sc_public_listings(advertiser_id,stage_name,city,state_code,published,published_at) values ($1,'Teste','Cidade','AP',true,now())", [v]);
 await q("update sc_public_listings set state_code='AP' where advertiser_id=$1", [v]);
 await Promise.all([housekeeping(), housekeeping()]); await housekeeping();
 for (const x of [c, d]) { assert.equal(Number(await one('select count(*) from sc_featured_contracts where intent_id=$1 and placed_position is not null', [x.id])), 1); assert.equal(await one("select metadata ? 'fulfillment_review' from sc_payment_intents where id=$1", [x.id]), false); }
 assert.deepEqual(await alerts(contract), []); assert.deepEqual(await alerts(d.id), []);
});
test('agendador: só há trabalho com pendência vencida, e /health dispara a varredura', { skip }, async () => {
 const pending = () => one('select sc_private.sc_payment_reconciliation_due()');
 await q("update sc_payment_intents set status='failed' where status='pending'"); assert.equal(await pending(), false);
 const u = await user(), c = await buy('carteira', u); await q("update sc_payment_intents set created_at=now()-interval '5 minutes' where id=$1", [c.id]);
 assert.equal(await pending(), true);
 await q("update sc_payment_provider_features set enabled=false where provider_id='revant_pay' and feature='query'");
 assert.equal(await pending(), false); assert.ok((await alerts()).includes('contingency_disabled'));
 await staff("select sc_admin_set_payment_provider_feature('revant_pay','query',true)"); assert.equal(await pending(), true);
 assert.equal(await one("select action from sc_payment_provider_audit_log order by id desc limit 1"), 'set_feature:query');
 charges.get(c.ref).status = 'approved';
 for (let i = 0; i < 24 && await state(c) !== 'succeeded'; i++) { await fetch(base + '/health'); await sleep(500); }
 assert.equal(await state(c), 'succeeded'); assert.equal(await benefit('carteira', u, c), 1); assert.equal(await pending(), false);
});
// --- Ordem de finalização: meios, estorno, saque, chargeback e relatórios ---
const team = async (method, path, body) => { const r = await fetch(base + path, { method, headers: { authorization: 'Bearer team:' + staffId, 'content-type': 'application/json' }, body: body && JSON.stringify(body) }); return { http: r.status, ...(await r.json()) }; };
let staffId;
const feature = (name, on) => staff(`select sc_admin_set_payment_provider_feature('revant_pay','${name}',${on})`);
const method = (name, on) => staff(`select sc_admin_set_payment_provider_method('revant_pay','${name}',${on})`);
const sweep = async done => { for (let i = 0; i < 26 && !await done(); i++) { await fetch(base + '/health'); await sleep(500); } assert.ok(await done(), 'varredura não concluiu: ' + log.slice(-600)); };
const order = (u, extra) => call(u, 'POST', '/v1/payments/charges/revant_pay', { ...PRODUCTS.carteira, idempotencyKey: crypto.randomUUID(), customerName: 'Teste', customerEmail: 't@teste.invalid', customerCpf: '00000000000', ...extra });
const balance = async u => Number(await one('select coalesce(sum(balance_cents),0) from sc_wallet where user_id=$1', [u]));
const quiet = () => q("update sc_payment_intents set status='failed' where status='pending'");

test('meios: cada um com a própria chave; desligado é recusado no servidor', { skip }, async () => {
 staffId = await user(); await q("insert into sc_staff(user_id,role) select $1, role from sc_staff limit 1", [staffId]);
 const u = await user();
 for (const m of ['boleto', 'card']) { const n = provider.posts; assert.equal((await order(u, { method: m })).http, 503); assert.equal(provider.posts, n); }
 assert.equal((await order(u, { method: 'crypto' })).http, 400);
 await method('pix', false); assert.equal((await order(u, {})).http, 503); await method('pix', true);
 await feature('query', false); await method('card', true);
 assert.equal((await q("select * from sc_public_payment_methods() where method='card'")).length, 0, 'cartão exige a consulta');
 await feature('query', true); assert.equal((await q("select * from sc_public_payment_methods() where method='card'")).length, 1);
 await method('boleto', true);
});
test('boleto: emite, não repete, não troca de meio e credita uma vez com a taxa registrada', { skip }, async () => {
 const u = await user(), idempotencyKey = crypto.randomUUID(), r = await order(u, { method: 'boleto', idempotencyKey });
 assert.equal(r.http, 201, JSON.stringify(r)); assert.equal(r.boletoBarcode, '34191'); assert.equal(r.boletoUrl, 'https://boleto.invalid/a.pdf');
 const n = provider.posts; assert.equal((await order(u, { method: 'boleto', idempotencyKey })).boletoBarcode, '34191'); assert.equal(provider.posts, n);
 assert.equal((await order(u, { method: 'pix', idempotencyKey })).http, 400);
 const c = { id: r.intentId, cents: 2500, ref: await one('select provider_reference from sc_payment_intents where id=$1', [r.intentId]) };
 assert.equal(await hook('charge.paid', c, { fee: 3.99, net_amount: 21.01, method: 'boleto', payer_name: 'Fulano', payer_document: 'DOC-X' }), 200);
 assert.equal(await hook('charge.paid', c), 200); assert.equal(await benefit('carteira', u, c), 1);
 assert.deepEqual(await q('select fee_cents,net_cents from sc_private.sc_payment_fees where intent_id=$1', [c.id]), [{ fee_cents: 399, net_cents: 2101 }]);
 assert.equal(await one("select payload::text ~ 'Fulano|DOC-X' from sc_webhook_events where provider_event_id=$1", ['charge.paid:' + c.ref]), false, 'dado do pagador não é guardado');
});
test('cartão: página oficial, tentativa recusada não encerra, pagamento confirma uma vez', { skip }, async () => {
 const u = await user(), idempotencyKey = crypto.randomUUID(), r = await order(u, { method: 'card', idempotencyKey });
 assert.equal(r.http, 201, JSON.stringify(r)); assert.match(r.checkoutUrl, /^https:\/\/revantpay\.com\/c\//);
 const n = provider.extra; assert.equal((await order(u, { method: 'card', idempotencyKey })).checkoutUrl, r.checkoutUrl); assert.equal(provider.extra, n);
 const sid = r.checkoutUrl.split('/').pop(), c = { id: r.intentId, cents: 2500 }; assert.deepEqual(sessions.get(sid).methods, ['card']);
 const bad = crypto.randomUUID(); charges.set(bad, { charge_id: bad, external_id: c.id, status: 'failed', amount: 25 });
 assert.equal(await hook('charge.failed', { ref: bad, cents: 2500 }), 200); assert.equal(await state(c), 'pending');
 assert.equal(await one('select provider_reference from sc_payment_intents where id=$1', [c.id]), null);
 c.ref = crypto.randomUUID(); charges.set(c.ref, { charge_id: c.ref, external_id: c.id, status: 'approved', amount: 25, fee: 2, net_amount: 23 });
 await Promise.all([hook('charge.paid', c), hook('charge.paid', c)]); assert.equal(await hook('charge.paid', c), 200);
 assert.equal(await state(c), 'succeeded'); assert.equal(await benefit('carteira', u, c), 1);
});
test('cartão: sem webhook nem external_id, a sessão identifica a cobrança; valor diferente não libera', { skip }, async () => {
 await quiet();
 for (const [amount, final] of [[25, 'succeeded'], [27.5, 'pending']]) {
  const u = await user(), r = await order(u, { method: 'card' }), c = { id: r.intentId };
  assert.equal(r.http, 201, JSON.stringify(r)); await poll(u, c); assert.equal(await state(c), 'pending');
  const id = crypto.randomUUID(); charges.set(id, { charge_id: id, status: 'approved', amount }); sessions.get(r.checkoutUrl.split('/').pop()).charge_id = id;
  await due(c); await poll(u, c); assert.equal(await state(c), final); assert.equal(await benefit('carteira', u, c), final === 'succeeded' ? 1 : 0);
 }
 const u = await user(), r = await order(u, { method: 'card' });
 await q("update sc_payment_intents set metadata=metadata||jsonb_build_object('checkout_expires_at',now()-interval '31 minutes') where id=$1", [r.intentId]);
 await q('select sc_private.sc_payment_housekeeping()'); assert.equal(await state({ id: r.intentId }), 'failed');
});
async function paid(u = null) { u ??= await user(); const c = await buy('carteira', u); charges.get(c.ref).status = 'approved'; assert.equal(await hook('charge.paid', c), 200); return [u, c]; }
test('estorno: desligado, sem MFA ou de terceiro não sai; aceito só vale na confirmação; não duplica', { skip }, async () => {
 await quiet(); const [u, c] = await paid(), ask = () => team('POST', '/v1/payments/admin/refund', { intentId: c.id, reason: 'Pedido do cliente' });
 let n = provider.extra; assert.equal((await ask()).http, 409); await feature('refund', true);
 assert.equal((await call(staffId, 'POST', '/v1/payments/admin/refund', { intentId: c.id, reason: 'sem mfa' })).http, 403);
 assert.equal((await call(u, 'POST', '/v1/payments/admin/refund', { intentId: c.id, reason: 'cliente' })).http, 403); assert.equal(provider.extra, n);
 const r = await Promise.all([ask(), ask(), ask()]); assert.deepEqual(r.map(x => x.http).sort(), [200, 409, 409]); assert.equal(provider.extra, n + 1);
 assert.equal(await state(c), 'succeeded'); assert.equal(await balance(u), 2500, 'só a confirmação retira o crédito');
 assert.equal(await hook('charge.refunded', c), 200); assert.equal(await hook('charge.refunded', c), 200);
 assert.equal(await state(c), 'refunded'); assert.equal(await balance(u), 0);
});
test('estorno: recusa libera novo pedido; resposta perdida é resolvida pela consulta', { skip }, async () => {
 await quiet(); const ask = c => team('POST', '/v1/payments/admin/refund', { intentId: c.id, reason: 'Pedido do cliente' });
 const [u, c] = await paid(); provider.op = 'refuse'; assert.equal((await ask(c)).status, 'rejected');
 provider.op = 'timeout'; assert.equal((await ask(c)).status, 'uncertain'); assert.equal((await ask(c)).http, 409, 'não repete às cegas');
 await q("update sc_private.sc_refund_requests set requested_at=now()-interval '1 minute' where intent_id=$1", [c.id]);
 await sweep(async () => await state(c) === 'refunded'); assert.equal(await balance(u), 0);
 const [, d] = await paid(); provider.op = 'timeout-nothing'; assert.equal((await ask(d)).status, 'uncertain');
 await q("update sc_private.sc_refund_requests set requested_at=now()-interval '11 minutes' where intent_id=$1", [d.id]);
 await sweep(async () => await one('select status from sc_private.sc_refund_requests where intent_id=$1', [d.id]) === 'rejected');
 assert.equal(await state(d), 'succeeded'); provider.op = 'ok'; assert.equal((await ask(d)).status, 'submitted');
});
async function payout({ approve = true } = {}) {
 const u = await user();
 await q("insert into sc_payout_destinations(user_id,pix_key_type,pix_key,holder_name,status) values ($1,'email','t@teste.invalid','Teste','verified')", [u]);
 await q("select sc_private.sc_wallet_apply_entry($1,60000,'contribution_received','teste',$2)", [u, crypto.randomUUID()]);
 const id = await one('select sc_private.teste_saque($1)', [u]);
 if (approve) await staff(`select sc_admin_approve_payout('${id}')`);
 return [u, id];
}
const send = id => team('POST', '/v1/payments/admin/payout', { payoutId: id }), pstate = id => one('select status from sc_payouts where id=$1', [id]);
const tstate = id => one('select status from sc_private.sc_payout_transfers where payout_id=$1', [id]);
const checkNow = id => q("update sc_private.sc_payout_transfers set next_check_at=now()-interval '1 second' where payout_id=$1", [id]);
test('saque: desligado não solicita nem envia; aprovado sai uma vez e só vira pago com confirmação', { skip }, async () => {
 await q(`create or replace function sc_private.teste_saque(u uuid) returns uuid language plpgsql as $$ begin perform set_config('request.jwt.claims', json_build_object('sub',u,'role','authenticated')::text, true); return public.sc_my_request_payout(30000); end $$`);
 provider.op = 'ok'; await feature('transfer', false); await assert.rejects(payout(), /withdrawals are disabled/); await feature('transfer', true);
 const [u, id] = await payout({ approve: false }); let n = provider.extra; assert.equal(await balance(u), 30000);
 assert.equal((await send(id)).http, 409, 'sem aprovação'); await staff(`select sc_admin_approve_payout('${id}')`);
 assert.equal((await call(staffId, 'POST', '/v1/payments/admin/payout', { payoutId: id })).http, 403);
 await feature('transfer', false); assert.equal((await send(id)).http, 409); await feature('transfer', true);
 await q("update sc_payout_destinations set status='pending' where user_id=$1", [u]); assert.equal((await send(id)).http, 409); await q("update sc_payout_destinations set status='verified' where user_id=$1", [u]);
 assert.equal(provider.extra, n);
 const r = await Promise.all([send(id), send(id), send(id)]); assert.deepEqual(r.map(x => x.http).sort(), [200, 409, 409]); assert.equal(provider.extra, n + 1);
 assert.equal(await pstate(id), 'pending'); await assert.rejects(staff(`select sc_admin_mark_payout_paid('${id}')`), /in progress/);
 const p = [...payouts.values()].find(x => x.external_id === id); assert.equal(p.amount, 300); assert.equal(p.pix_key, 't@teste.invalid');
 await feature('transfer', false); p.status = 'completed'; await checkNow(id); await sweep(async () => await pstate(id) === 'paid'); await feature('transfer', true);
 assert.equal(await balance(u), 30000); assert.equal((await send(id)).http, 409);
});
test('saque: falha devolve uma vez; resposta perdida é localizada pelo identificador; divergência não encerra', { skip }, async () => {
 const [u, id] = await payout(); await send(id); const p = [...payouts.values()].find(x => x.external_id === id);
 p.amount = 299; p.status = 'completed'; await checkNow(id); await sweep(async () => /divergente/.test(await one('select message from sc_private.sc_payout_transfers where payout_id=$1', [id]) || '')); assert.equal(await pstate(id), 'pending');
 p.amount = 300; p.status = 'failed'; await checkNow(id); await sweep(async () => await pstate(id) === 'failed'); assert.equal(await balance(u), 60000);
 await q("select sc_settle_payout_transfer($1,'failed')", [id]); assert.equal(await balance(u), 60000);
 const [, lost] = await payout(); provider.op = 'timeout'; assert.equal((await send(lost)).status, 'uncertain'); assert.equal((await send(lost)).http, 409);
 [...payouts.values()].find(x => x.external_id === lost).status = 'paid'; await checkNow(lost); await sweep(async () => await pstate(lost) === 'paid');
 const [w, none] = await payout(); provider.op = 'timeout-nothing'; assert.equal((await send(none)).status, 'uncertain');
 await q("update sc_private.sc_payout_transfers set requested_at=now()-interval '20 minutes' where payout_id=$1", [none]); assert.ok((await alerts()).includes('payout_transfer_unconfirmed'));
 await staff(`select sc_admin_resolve_payout('${none}','retry','Conferido no painel')`); provider.op = 'refuse'; assert.equal((await send(none)).status, 'rejected'); assert.equal(await pstate(none), 'pending');
 await staff(`select sc_admin_resolve_payout('${none}','returned','Sem permissão na chave')`); assert.equal(await balance(w), 60000); assert.equal(await tstate(none), 'failed');
 await assert.rejects(staff(`select sc_admin_resolve_payout('${none}','returned','de novo')`)); assert.equal(await balance(w), 60000); provider.op = 'ok';
});
test('chargeback: aberto gera alerta; vencido devolve o crédito uma vez; perdido não devolve', { skip }, async () => {
 for (const won of [true, false]) {
  const [u, c] = await paid(); assert.equal(await hook('charge.charged_back', c), 200); assert.equal(await balance(u), 0); assert.ok((await alerts()).includes('chargeback_open'));
  const id = await one('select id from sc_chargebacks where payment_intent_id=$1', [c.id]), close = () => staff(`select sc_admin_resolve_chargeback('${id}',${won},'Decisão do banco')`);
  await close(); await assert.rejects(close()); assert.equal(await balance(u), won ? 2500 : 0); assert.equal(await state(c), won ? 'succeeded' : 'chargeback');
 }
});
test('relatório contábil fecha com os lançamentos; saldo do provedor só para equipe com MFA', { skip }, async () => {
 const period = "now()-interval '1 day', now()+interval '1 minute'";
 const lines = Object.fromEntries((await staff(`select * from sc_admin_accounting_report(${period})`)).map(r => [r.line, Number(r.amount_cents)]));
 const rows = (await staff(`select * from sc_admin_accounting_entries(${period},5000)`)), sum = k => rows.filter(r => r.entry === k).reduce((t, r) => t + Number(r.amount_cents), 0);
 for (const [line, entry] of [['gross_received', 'payment'], ['refunds_total', 'refund'], ['chargebacks_total', 'chargeback'], ['chargebacks_won', 'chargeback_won'], ['payouts_paid', 'payout']]) { assert.equal(lines[line], sum(entry), line); assert.notEqual(lines[line], 0, line); }
 assert.equal(lines.received_net, lines.gross_received + lines.provider_fees); assert.ok(lines.provider_fees < 0);
 assert.equal((await call(staffId, 'GET', '/v1/payments/admin/balance')).http, 403); assert.equal((await fetch(base + '/v1/payments/admin/balance')).status, 401);
 const r = await team('GET', '/v1/payments/admin/balance'); assert.deepEqual(r.balance, { availableCents: 12050, pendingCents: 1000, blockedCents: null }); assert.equal(r.statement[0].amountCents, 990); assert.doesNotMatch(JSON.stringify(r), /Fulano|segredo/);
});
test('novas funções: cliente e chave pública não executam as internas; as da equipe exigem MFA', { skip }, async () => {
 for (const fn of ['sc_claim_checkout_method(uuid,text)', 'sc_attach_checkout_session(uuid,text,text,timestamptz)', 'sc_record_payment_fee(text,int,int,text)', 'sc_record_refund_result(uuid,text,text)', 'sc_refund_still_approved(uuid)', 'sc_settle_payout_transfer(uuid,text,text,text,text)', 'sc_claim_payout_checks(int)', 'sc_claim_payment_reconciliation(uuid,int)'])
  for (const [role, ok] of [['anon', false], ['authenticated', false], ['service_role', true]]) assert.equal(await one('select has_function_privilege($1,$2,$3)', [role, 'public.' + fn, 'execute']), ok, role + fn);
 const id = crypto.randomUUID();
 for (const sql of [`sc_admin_request_refund('${id}','abc')`, `sc_admin_begin_payout_transfer('${id}')`, `sc_admin_resolve_payout('${id}','paid','abc')`, `sc_admin_resolve_chargeback('${id}',true,'abc')`, 'sc_admin_payout_queue()', 'sc_admin_payout_destinations()', 'sc_admin_refund_requests()', 'sc_admin_accounting_report(now()-interval \'1 day\')', 'sc_admin_accounting_entries(now()-interval \'1 day\')']) {
  const c = await pool.connect();
  try { await c.query('begin'); await c.query('set local role authenticated'); await c.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: staffId, role: 'authenticated', aal: 'aal1' })]); await assert.rejects(c.query('select * from ' + sql), /not authorized/, sql); } finally { await c.query('rollback'); c.release(); }
  assert.equal(await one('select has_function_privilege($1,$2,$3)', ['anon', (await one('select oid::regprocedure::text from pg_proc where proname=$1', [sql.split('(')[0]])), 'execute']), false, sql);
 }
 await q('drop function sc_private.teste_saque(uuid)'); for (const f of ['refund', 'transfer']) await feature(f, false); for (const m of ['boleto', 'card']) await method(m, false);
});
// Por último: a pausa de 60 s vale para todo o processo da API.
test('429 do provedor pausa todas as consultas; webhook continua', { skip }, async () => {
 const u = await user(), a = await buy('carteira', u), b = await buy('carteira', u);
 provider.status = 429; provider.gets = 0;
 assert.equal((await poll(u, a)).status, 'pending'); await poll(u, b); assert.equal(provider.gets, 1);
 provider.status = 200; assert.equal(await hook('charge.paid', a), 200); assert.equal(await state(a), 'succeeded');
});
test('saque, transferência, divisão e estorno seguem desligados', { skip }, async () => {
 assert.equal(Number(await one("select count(*) from sc_payment_provider_features where provider_id='revant_pay' and feature in ('refund','split','transfer','webhook') and enabled")), 0);
});
