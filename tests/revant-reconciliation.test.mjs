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
const provider = { gets: 0, posts: 0, delay: 0, status: 200 };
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
 const role = token === 'service' ? 'service_role' : token.startsWith('user:') ? 'authenticated' : 'anon';
 const client = await pool.connect();
 try {
  await client.query('begin'); await client.query(`set local role ${role}`);
  await client.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: token.slice(5) || undefined, role })]);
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
async function revant(req, res) {
 if (req.method === 'POST') {
  provider.posts++;
  const key = req.headers['idempotency-key'], b = await read(req);
  if (!byKey.has(key)) { const id = crypto.randomUUID(); byKey.set(key, id); charges.set(id, { charge_id: id, external_id: b.external_id, status: 'pending', amount: b.amount }); }
  return json(res, 201, { ...charges.get(byKey.get(key)), pix: { qr_code: 'sintetico', expires_at: new Date(Date.now() + 18e5).toISOString() } });
 }
 provider.gets++;
 if (provider.delay) await sleep(provider.delay);
 if (provider.status !== 200) return json(res, provider.status, { error: 'simulado' });
 json(res, 200, charges.get(req.url.split('/').pop()));
}
before(async () => {
 if (skip) return;
 const { Pool } = createRequire(import.meta.url)('pg');
 pool = new Pool({ host: '127.0.0.1', port: +process.env.SC_TEST_PG_PORT, user: 'postgres', database: process.env.SC_TEST_PG_DB || 'postgres', max: 30, connectionTimeoutMillis: 4000 });
 await q("update sc_financial_system_config set operating_mode='production', suspended=false");
 await q("update sc_payment_provider_features set enabled=(feature in ('charge','query')) where provider_id='revant_pay'");
 fake = http.createServer(postgrest); mock = http.createServer(revant);
 const [fp, mp] = [await listen(fake), await listen(mock)];
 const guard = `const f=globalThis.fetch;globalThis.fetch=(u,o)=>{u=String(u?.url??u).replace('https://api.revantpay.com/v1','http://127.0.0.1:${mp}');if(!u.startsWith('http://127.0.0.1:'))throw Error('saida externa bloqueada');return f(u,o)}`;
 const port = 18600 + Math.floor(Math.random() * 300); base = `http://127.0.0.1:${port}`;
 api = spawn(process.execPath, ['--import', 'data:text/javascript,' + encodeURIComponent(guard), fileURLToPath(new URL('../apps/api/server.js', import.meta.url))], { env: {
  PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, PORT: String(port), CORS_ORIGIN: 'http://localhost', SUPABASE_URL: `http://127.0.0.1:${fp}`,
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
