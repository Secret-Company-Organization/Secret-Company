// Secret Live de ponta a ponta, só em 127.0.0.1: LiveKit, PostgREST, Postgres com as migrations, a API real e o site no
// Chrome com câmera e microfone simulados. Nenhum acesso a produção, nenhum dinheiro real.
// PostgREST: BIN_POSTGREST, ou já aberto em 127.0.0.1:55440 com o mesmo SECRET (por exemplo, a imagem oficial no Docker).
// Uso: PG_PORT=55432 BIN_LIVEKIT=... NODE_PATH=<pg e playwright> node tests/live-billing-e2e.mjs <pasta temporária>
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const require = createRequire(path.join(process.env.NODE_PATH.split(path.delimiter)[0], 'x.js'));
const load = name => { for (const dir of process.env.NODE_PATH.split(path.delimiter)) try { return createRequire(path.join(dir, 'x.js'))(name); } catch { /* próxima */ } return require(name); };
const { Pool } = load('pg'), { chromium } = load('playwright');
const root = fileURLToPath(new URL('..', import.meta.url)), tmp = path.resolve(process.argv[2]);
const PG = process.env.PG_PORT, DB = process.env.PG_DB || 'postgres', SECRET = 'segredo-sintetico-de-teste-com-32-caracteres';
const P = { rest: 55440, shim: 56001, web: 56002, api: 56003, tls: 56004, lk: 56005, lkTcp: 56006 };
const LKKEY = 'devkey', LKSECRET = 'segredo-livekit-local-com-32-caracteres';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (label, fn, ms = 20000) => { const end = Date.now() + ms; let last; for (;;) { try { last = await fn(); if (last) return last; } catch (e) { last = e.message; } if (Date.now() > end) throw Error('tempo esgotado: ' + label + ' → ' + JSON.stringify(last)); await sleep(150); } };
const b64 = v => Buffer.from(JSON.stringify(v)).toString('base64url');
const jwt = claims => { const body = b64({ alg: 'HS256', typ: 'JWT' }) + '.' + b64({ exp: Math.floor(Date.now() / 1000) + 3600, iat: Math.floor(Date.now() / 1000), ...claims }); return body + '.' + crypto.createHmac('sha256', SECRET).update(body).digest('base64url'); };
const pool = new Pool({ host: '127.0.0.1', port: PG, user: 'postgres', database: DB });
const q = async (text, values) => (await pool.query(text, values)).rows;
const one = async (text, values) => Object.values((await q(text, values))[0] ?? { x: undefined })[0];
const children = []; let apiLog = '', passed = 0;
const ok = label => { passed++; console.log('  ok  ' + label); };
const run = (bin, args, env) => { const c = spawn(bin, args, { env: { ...process.env, ...env } }); children.push(c); return c; };

// --- serviços
fs.mkdirSync(tmp, { recursive: true });
const key = path.join(tmp, 'k.pem'), cert = path.join(tmp, 'c.pem');
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '1', '-subj', '/CN=127.0.0.1'], { stdio: 'ignore', env: { ...process.env, MSYS_NO_PATHCONV: '1' } });
if (process.env.BIN_POSTGREST) run(process.env.BIN_POSTGREST, [], { PGRST_DB_URI: `postgres://postgres@127.0.0.1:${PG}/${DB}`, PGRST_DB_SCHEMAS: 'public', PGRST_DB_ANON_ROLE: 'anon', PGRST_JWT_SECRET: SECRET, PGRST_SERVER_PORT: String(P.rest), PGRST_SERVER_HOST: '127.0.0.1' }).stderr.on('data', d => fs.appendFileSync(path.join(tmp, 'rest.log'), d));
fs.writeFileSync(path.join(tmp, 'lk.yaml'), `port: ${P.lk}\nbind_addresses: [127.0.0.1]\nrtc:\n  tcp_port: ${P.lkTcp}\n  port_range_start: 57000\n  port_range_end: 57199\n  use_external_ip: false\n  node_ip: 127.0.0.1\nkeys:\n  ${LKKEY}: ${LKSECRET}\n`);
run(process.env.BIN_LIVEKIT, ['--config', path.join(tmp, 'lk.yaml')]).stderr.on('data', d => fs.appendFileSync(path.join(tmp, 'lk.log'), d));
const tls = https.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert) }, (req, res) => { const p = http.request({ host: '127.0.0.1', port: P.lk, path: req.url, method: req.method, headers: req.headers }, r => { res.writeHead(r.statusCode, r.headers); r.pipe(res); }); p.on('error', () => res.destroy()); req.pipe(p); });
tls.on('upgrade', (req, sock, head) => { const s = net.connect(P.lk, '127.0.0.1', () => { s.write(`${req.method} ${req.url} HTTP/1.1\r\n` + Object.entries(req.headers).map(([k, v]) => `${k}: ${v}`).join('\r\n') + '\r\n\r\n'); s.write(head); s.pipe(sock); sock.pipe(s); }); s.on('error', () => sock.destroy()); sock.on('error', () => s.destroy()); });
// Supabase mínimo: sessão conferida por assinatura, dados no PostgREST com os mesmos papéis e RLS.
const claimsOf = token => { try { const [h, p, s] = token.split('.'); return crypto.createHmac('sha256', SECRET).update(h + '.' + p).digest('base64url') === s ? JSON.parse(Buffer.from(p, 'base64url')) : null; } catch { return null; } };
const shim = http.createServer((req, res) => {
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
  const claims = claimsOf((req.headers.authorization || '').slice(7));
  if (req.url.startsWith('/auth/v1/user')) { res.writeHead(claims?.sub ? 200 : 401, { ...cors, 'content-type': 'application/json' }); return res.end(JSON.stringify(claims?.sub ? { id: claims.sub, aud: 'authenticated', role: 'authenticated', email: 'teste@hml.invalid', app_metadata: {}, user_metadata: {} } : { msg: 'invalid' })); }
  if (!req.url.startsWith('/rest/v1')) { res.writeHead(404, cors); return res.end('{}'); }
  const headers = { ...req.headers }; if (!claims) delete headers.authorization;
  const p = http.request({ host: '127.0.0.1', port: P.rest, path: req.url.slice(8), method: req.method, headers }, r => { res.writeHead(r.statusCode, { ...r.headers, ...cors }); r.pipe(res); });
  p.on('error', () => res.destroy()); req.pipe(p);
});
const types = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.html': 'text/html' };
const web = http.createServer((req, res) => { const f = path.join(root, decodeURIComponent(req.url.split('?')[0]).replace(/\/$/, '/index.html')); if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); } const real = f.endsWith('financial-client.js') ? f.replace('.js', '.mjs') : f; res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(real).pipe(res); });
await Promise.all([[tls, P.tls], [shim, P.shim], [web, P.web]].map(([s, port]) => new Promise(r => s.listen(port, '127.0.0.1', r))));
const ORIGIN = `http://localhost:${P.web}`;
function startApi() {
  const c = run(process.execPath, [path.join(root, 'apps/api/server.js')], { PORT: String(P.api), SUPABASE_URL: `http://127.0.0.1:${P.shim}`, SUPABASE_SERVICE_ROLE_KEY: jwt({ role: 'service_role' }), SUPABASE_PUBLISHABLE_KEY: 'publicavel', CORS_ORIGIN: ORIGIN, LIVEKIT_URL: `wss://127.0.0.1:${P.tls}`, LIVEKIT_API_KEY: LKKEY, LIVEKIT_API_SECRET: LKSECRET, NODE_TLS_REJECT_UNAUTHORIZED: '0', LIVE_TICK_MS: '700', LIVE_HOST_GRACE_MS: '4000', REVANT_PAY_API_KEY: '' });
  c.stdout.on('data', d => apiLog += d); c.stderr.on('data', d => apiLog += d); return c;
}
let api = startApi(), browser;
const call = async (user, url, body, method = 'POST') => { const r = await fetch(`http://127.0.0.1:${P.api}${url}`, { method, headers: { authorization: 'Bearer ' + user.token, 'content-type': 'application/json' }, body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined }); return { status: r.status, body: await r.json() }; };

// --- contas fictícias
const person = async (verified = true) => { const id = crypto.randomUUID(); await q('insert into auth.users(id,email) values($1,$2)', [id, id + '@hml.invalid']); if (verified) await q('insert into sc_identity_reviews(user_id,age_verified,identity_verified,verified_at) values($1,true,true,now())', [id]); return { id, token: jwt({ sub: id, role: 'authenticated', aal: 'aal1', aud: 'authenticated', email: 'teste@hml.invalid' }) }; };
const credit = (u, cents) => q("select sc_private.sc_wallet_apply_entry($1,$2,'admin_adjustment','teste',gen_random_uuid()::text)", [u.id, cents]);
const balance = async u => Number(await one('select balance_cents from sc_wallet where user_id=$1', [u.id]) ?? 0);
const host = async name => { const h = await person(); await q("insert into advertiser_applications(user_id,status) values($1,'approved')", [h.id]); await q("insert into sc_advertiser_plan(user_id,tier,status,tier_expires_at) values($1,'premium','active',now()+interval '30 days')", [h.id]); await q("insert into sc_public_listings(advertiser_id,stage_name,city,state_code,published,published_at) values($1,$2,'Cidade','SP',true,now())", [h.id, name]); h.listing = await one('select id from sc_public_listings where advertiser_id=$1', [h.id]); return h; };
async function open(user, hash) {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, permissions: ['camera', 'microphone'] });
  const page = await context.newPage(); page.said = []; page.errors = [];
  page.on('dialog', d => { page.said.push(d.message()); void (page.refuse ? d.dismiss() : d.accept()); });
  page.on('pageerror', e => page.errors.push(e.message));
  const to = port => async route => { const u = new URL(route.request().url()); try { await route.fulfill({ response: await route.fetch({ url: `http://127.0.0.1:${port}${u.pathname}${u.search}` }) }); } catch { await route.abort().catch(() => {}); } };
  await context.route('https://mqtzyuusvninahljvvwf.supabase.co/**', to(P.shim));
  await context.route('https://secret-live-api-preview.up.railway.app/**', to(P.api));
  await context.addInitScript(([token, id]) => localStorage.setItem('sb-mqtzyuusvninahljvvwf-auth-token', JSON.stringify({ access_token: token, refresh_token: 'x', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id, aud: 'authenticated', role: 'authenticated', email: 'teste@hml.invalid', app_metadata: {}, user_metadata: {} } })), [user.token, user.id]);
  await page.goto(`${ORIGIN}/${hash}`); return page;
}
// O menu do painel não faz parte deste teste: a seção do estúdio é só forçada a aparecer.
const studio = async h => { const page = await open(h, '#/acompanhante/live'); await page.addStyleTag({ content: '.sc-v4-section:has(#scSecretLiveStudio){display:block!important}' }); await page.waitForFunction(() => window.scLoadLiveStudio); await sleep(1500); await page.evaluate(() => window.scLoadLiveStudio()); await until('estúdio liberado', () => button(page, 'Criar sala').first().isEnabled()); return page; };
const button = (page, name) => page.locator('#scSecretLiveStudio').getByRole('button', { name, exact: typeof name === 'string' });
const playing = page => page.evaluate(async () => { const v = document.querySelector('.sc-live-viewer-media video'); if (!v || !v.videoWidth) return false; const t = v.currentTime; await new Promise(r => setTimeout(r, 300)); return v.currentTime > t; });
const hearing = page => page.evaluate(() => { const a = document.querySelector('.sc-live-viewer-media audio'); return !!a && a.srcObject?.getAudioTracks().some(t => t.readyState === 'live' && !t.muted); });
const gone = page => page.locator('.sc-live-viewer').evaluate(n => n.hidden);
const roomOf = h => one("select id from sc_live_rooms where advertiser_id=$1 order by created_at desc limit 1", [h.id]);
const statusOf = id => one('select status from sc_live_rooms where id=$1', [id]);
const session = (room, u) => q('select * from sc_live_billing_sessions where room_id=$1 and viewer_id=$2', [room, u.id]).then(r => r[0]);
const nextMinute = (room, u) => q("update sc_live_billing_sessions set paid_until=clock_timestamp()-interval '1 second' where room_id=$1 and viewer_id=$2", [room, u.id]);
async function goLive(page) { await button(page, 'Iniciar transmissão').first().click(); await until('no ar', () => page.locator('#scSecretLiveStudio .sc-live-stage').evaluate(n => !n.hidden), 25000); await button(page, 'Microfone').click(); await until('microfone', async () => await button(page, 'Microfone').getAttribute('aria-pressed') === 'true'); }
const watch = (u, h) => open(u, '#ao-vivo').then(async page => { await page.waitForFunction(() => window.scOpenPublicLive); await page.evaluate(id => window.scOpenPublicLive(id), h.listing); return page; });

try {
  await until('API', async () => (await (await fetch(`http://127.0.0.1:${P.api}/health`)).json()).mediaEnabled);
  await until('PostgREST', async () => (await fetch(`http://127.0.0.1:${P.rest}/`)).status < 500);
  await q("insert into sc_live_modality_rates(modality,rate_cents_per_minute,active) values('public_room',0,true),('collective_paid',300,true),('private_individual',500,true) on conflict(modality) do update set active=true,rate_cents_per_minute=excluded.rate_cents_per_minute");
  assert.deepEqual(await q("select modality,rate_cents_per_minute r from sc_live_modality_rates where modality<>'public_room' order by 1"), [{ modality: 'collective_paid', r: 300 }, { modality: 'private_individual', r: 500 }]);
  await q("insert into sc_commission_rules(scope,commission_bps,active) select 'live_minute',2000,true where not exists(select 1 from sc_commission_rules where scope='live_minute' and active)");
  browser = await chromium.launch({ channel: 'chrome', args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
  const only = process.env.SCENARIO;

  const free = async () => {
    const h = await host('Livre'), a = await person(), b = await person(), u = await person(false);
    const page = await studio(h); await button(page, 'Criar sala').first().click(); await goLive(page); const id = await roomOf(h);
    const [va, vb] = await Promise.all([watch(a, h), watch(b, h)]);
    await Promise.all([va, vb].map(async v => { await until('vídeo', () => playing(v), 25000); await until('áudio', () => hearing(v)); })); ok('pública: câmera e microfone chegam a dois espectadores');
    assert.equal((await call(u, '/v1/live/media/join', { roomId: id })).status, 403); ok('sem identidade verificada não entra');
    await button(page, 'Câmera').click(); await until('câmera desligada', async () => await button(page, 'Câmera').getAttribute('aria-pressed') === 'false'); await button(page, 'Câmera').click(); await until('vídeo volta', () => playing(va)); ok('câmera desliga e volta');
    assert.equal(Number(await one('select count(*) from sc_live_billing_sessions where room_id=$1', [id])), 0); ok('pública não cobra');
    await button(page, 'Encerrar').click(); await until('espectadores fora', async () => await gone(va) && await gone(vb)); assert.equal(await statusOf(id), 'ended'); ok('encerrar derruba todos');
    assert.deepEqual([page.errors, va.errors], [[], []]);
  };
  const collective = async () => {
    const h = await host('Coletiva'), a = await person(), b = await person(), poor = await person(); await credit(a, 650); await credit(b, 5000); await credit(poor, 299);
    const page = await studio(h); const paid = button(page, /Criar sala coletiva/); await until('botão', () => paid.isVisible()); assert.match(await paid.textContent(), /R\$\s3,00\/min/);
    await paid.click(); await goLive(page); const id = await roomOf(h);
    assert.equal((await call(b, '/v1/live/media/join', { roomId: id })).status, 409); assert.equal((await call(b, '/v1/live/media/join', { roomId: id, acceptRateCents: 1 })).status, 409); ok('sem aceite do preço exato não entra');
    assert.equal((await call(poor, '/v1/live/media/join', { roomId: id, acceptRateCents: 300 })).status, 402); ok('saldo menor que um minuto não entra');
    const raw = await call(b, '/v1/live/media/join', { roomId: id, acceptRateCents: 300 }); assert.equal(raw.status, 200); await sleep(1800); assert.equal(await balance(b), 5000); ok('pedir acesso sem conectar não cobra');
    const [va, vb] = await Promise.all([watch(a, h), watch(b, h)]);
    await Promise.all([va, vb].map(v => until('vídeo pago', () => playing(v), 25000))); assert.ok(va.said.some(m => /R\$\s3,00\/min/.test(m)));
    await until('cobrança', async () => await balance(a) === 350 && await balance(b) === 4700); assert.equal(await balance(h), 480); ok('R$ 3 de cada um, 80% para a anfitriã (comissão de 20%)');
    await sleep(2500); await Promise.all(Array.from({ length: 20 }, (_, i) => q('select * from sc_live_bill_viewer($1,$2)', [id, (i % 2 ? a : b).id])));
    assert.deepEqual([await balance(a), await balance(b), await balance(h)], [350, 4700, 480]); ok('20 cobranças repetidas e simultâneas: nada a mais');
    await nextMinute(id, a); await Promise.all(Array.from({ length: 12 }, () => q('select * from sc_live_bill_viewer($1,$2)', [id, a.id])));
    assert.deepEqual([await balance(a), await balance(h)], [50, 720]); assert.equal((await session(id, a)).minutes_charged, 2); ok('minuto vencido cobrado uma vez sob concorrência');
    api.kill(); await sleep(600); api = startApi(); await until('API de volta', async () => (await fetch(`http://127.0.0.1:${P.api}/health`)).ok); await sleep(1500);
    assert.equal(await balance(b), 4700); await nextMinute(id, b); await until('cobrança retomada', async () => await balance(b) === 4400); ok('reinício da API não duplica e a cobrança continua');
    await nextMinute(id, a); await until('sem saldo sai', () => gone(va)); assert.equal(await balance(a), 50); assert.equal((await session(id, a)).end_reason, 'insufficient_balance');
    await until('aviso', async () => /saldo acabou/.test(await va.locator('#scLiveExplorer > .sc-live-status').first().textContent())); assert.equal(await statusOf(id), 'live'); assert.ok(await playing(vb)); ok('saldo insuficiente: sai só quem ficou sem saldo, com aviso');
    await credit(a, 300); const back = await watch(a, h); await until('volta', () => playing(back), 25000); await until('cobra ao voltar', async () => await balance(a) === 50); ok('após recarga, volta e paga o minuto novo');
    const hostBefore = await balance(h), viewerBefore = await balance(b);
    await q('update sc_identity_reviews set identity_verified=false where user_id=$1', [b.id]); await until('verificação retirada', () => gone(vb)); assert.equal(await balance(b), viewerBefore); ok('identidade retirada durante a live: sai sem nova cobrança');
    await page.context().close(); await until('anfitriã ausente encerra', async () => await statusOf(id) === 'ended', 15000); await until('espectador fora', () => gone(back));
    assert.equal(await balance(h), hostBefore); assert.equal((await q('select status from sc_live_bill_viewer($1,$2)', [id, a.id]))[0].status, 'closed'); ok('anfitriã ausente: encerramento automático e fim da cobrança');
    const rows = await q("select user_id,sum(amount_cents)::int total from sc_wallet_ledger where reference_type='live_minute' and split_part(reference_id,':',1)::uuid in (select id from sc_live_billing_sessions where room_id=$1) group by 1", [id]);
    const of = u => rows.find(r => r.user_id === u.id).total; assert.equal(of(h), -(of(a) + of(b)) * .8); ok('extrato fecha: anfitriã = 80% do pago');
    await q("update sc_identity_reviews set identity_verified=true where user_id=$1", [b.id]);
    assert.equal((await call(b, '/v1/live/media/join', { roomId: id, acceptRateCents: 300 })).status, 404); ok('sala encerrada não aceita entrada');
    const { RoomServiceClient } = createRequire(path.join(root, 'apps/api/server.js'))('livekit-server-sdk'), lk = new RoomServiceClient(`http://127.0.0.1:${P.lk}`, LKKEY, LKSECRET);
    await lk.createRoom({ name: 'sc-' + id, emptyTimeout: 300 }); await until('sala recriada removida', async () => !(await lk.listRooms(['sc-' + id])).length, 20000); ok('sala recriada no servidor de mídia depois do fim é removida');
  };
  const secluded = async () => {
    const h = await host('Privada'), v = await person(), other = await person(); await credit(v, 1100); await credit(other, 5000);
    const page = await studio(h), viewer = await open(v, '#ao-vivo'); await viewer.waitForFunction(() => window.scRequestFromListing);
    await viewer.evaluate(([l, a]) => window.scRequestFromListing(l, document.createElement('button'), a), [h.listing, h.id]);
    assert.ok(viewer.said.some(m => /R\$\s5,00\/min/.test(m))); ok('pedido privado mostra R$ 5,00/min');
    assert.equal((await call(other, '/v1/live/private-requests', { listingId: h.listing })).status, 409);
    await page.evaluate(() => window.scLoadLiveStudio()); await button(page, 'Aceitar').click(); await goLive(page); const id = await roomOf(h); await sleep(1500); assert.equal(await balance(v), 1100); ok('sem o espectador na sala não há cobrança');
    assert.equal((await call(other, '/v1/live/media/join', { roomId: id, acceptRateCents: 500 })).status, 403); ok('terceiro não entra na privada');
    await viewer.getByRole('button', { name: 'Atualizar salas e solicitações' }).first().click(); await viewer.locator('.sc-private-request button').first().click();
    await until('vídeo privado', () => playing(viewer), 25000); await until('cobrança', async () => await balance(v) === 600); assert.equal(await balance(h), 400); ok('R$ 5 por minuto, 80% para a anfitriã');
    await button(page, 'Câmera').click(); await button(page, 'Microfone').click(); await sleep(1500); await nextMinute(id, v); await sleep(2500); assert.equal(await balance(v), 600); ok('câmera e microfone fechados: não cobra');
    await button(page, 'Microfone').click(); await until('segundo minuto', async () => await balance(v) === 100);
    await nextMinute(id, v); await until('encerrada por saldo', async () => await statusOf(id) === 'ended'); await until('fora', () => gone(viewer)); assert.deepEqual([await balance(v), await balance(h)], [100, 800]); ok('privada sem saldo: sala encerrada automaticamente');
    assert.equal(await one('select status from sc_live_private_requests where room_id=$1', [id]), 'completed');
  };
  const limits = async () => {
    const h = await host('Limites'), v = await person(); await credit(v, 3000);
    const page = await studio(h); await until('botão', () => button(page, /Criar sala coletiva/).isVisible()); await button(page, /Criar sala coletiva/).click(); await goLive(page); let id = await roomOf(h);
    await assert.rejects(q('update sc_live_rooms set rate_cents_per_minute=1 where id=$1', [id]), /frozen/); ok('preço congelado na sala');
    const viewer = await watch(v, h); await until('cobrança', async () => await balance(v) === 2700, 25000);
    await q("update sc_live_rooms set media_expires_at=now() where id=$1", [id]); await until('tempo máximo', async () => await statusOf(id) === 'ended', 25000); await until('fora', () => gone(viewer)); assert.equal(await balance(v), 2700); ok('tempo máximo encerra a sala e a cobrança');
    const client = await pool.connect();
    try {
      for (const role of ['anon', 'authenticated']) { await client.query('begin'); await client.query('set local role ' + role); await assert.rejects(client.query('select * from public.sc_live_bill_viewer($1,$2)', [id, v.id]), { code: '42501' }); await client.query('rollback'); await client.query('begin'); await client.query('set local role ' + role); await assert.rejects(client.query('select * from public.sc_live_billing_sessions'), { code: '42501' }); await client.query('rollback'); }
    } finally { client.release(); } ok('navegador não consegue cobrar nem ler sessões alheias');
  };
  const all = { free, collective, secluded, limits };
  const results = await Promise.allSettled(Object.entries(all).filter(([k]) => !only || only.split(',').includes(k)).map(([, f]) => f()));
  for (const r of results) if (r.status === 'rejected') { process.exitCode = 1; console.error('FALHA', r.reason.stack); }
  // Por último, sozinho: a suspensão vale para o sistema inteiro.
  if (!process.exitCode && !only) {
    const h = await host('Suspensa'), v = await person(); await credit(v, 3000); const page = await studio(h); await until('botão', () => button(page, /Criar sala coletiva/).isVisible()); await button(page, /Criar sala coletiva/).click(); await goLive(page); const id = await roomOf(h), viewer = await watch(v, h);
    await until('cobrança', async () => await balance(v) === 2700, 25000); await q('update sc_financial_system_config set suspended=true where id');
    try { await until('suspensão encerra', async () => await statusOf(id) === 'ended'); await until('fora', () => gone(viewer)); assert.equal(await balance(v), 2700); ok('suspensão financeira encerra salas pagas'); } finally { await q('update sc_financial_system_config set suspended=false where id'); }
    await q("update sc_live_modality_rates set active=false where modality='collective_paid'"); assert.equal((await call(h, '/v1/live/rooms/public', { paid: true })).status, 409); ok('modalidade desligada não abre sala paga');
  }
  const errors = apiLog.split('\n').filter(l => /Secret Live/.test(l)); if (errors.length) console.log('log da API:', [...new Set(errors)].join(' | '));
  console.log(`${passed} verificações aprovadas`);
} catch (e) { process.exitCode = 1; console.error('FALHA', e.stack, apiLog.slice(-1500)); }
finally { await browser?.close(); for (const c of children) c.kill(); tls.closeAllConnections(); tls.close(); shim.close(); web.close(); await pool.end(); setTimeout(() => process.exit(), 300); }
