// Ordem 27 P0 (#66/#71): chat interno + Realtime — SELECT de participantes, isolamento, conta vencida, entrega seletiva real via Realtime (WebSocket), reativação e inscrição já aberta.
// Pré-requisito: supabase db reset --local (+ seed isolado). Stack local real: PostgREST, GoTrue, Realtime, JWT.
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

const API = process.env.SC_API_URL || 'http://127.0.0.1:54321';
const DB = process.env.SC_DB_URL || 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const ANON = process.env.SC_ANON_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0';
if (!/127\.0\.0\.1|localhost/.test(API + DB)) throw new Error('recusado: este teste só roda contra o stack local');

const sql = (q) => execFileSync('psql', [DB, '-At', '-v', 'ON_ERROR_STOP=1', '-c', q], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
let pass = 0; const fails = [];
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log('  ok  ', name); } else { fails.push(name); console.log('  FAIL', name, extra); } };

function base32(s) { const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; let bits = ''; for (const c of s.replace(/=+$/, '')) bits += A.indexOf(c).toString(2).padStart(5, '0'); const out = []; for (let i = 0; i + 8 <= bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8), 2)); return Buffer.from(out); }
function totp(secret) { const c = Buffer.alloc(8); c.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000))); const h = crypto.createHmac('sha1', base32(secret)).update(c).digest(); const o = h[19] & 15; return String(((h.readUInt32BE(o) & 0x7fffffff) % 1e6)).padStart(6, '0'); }

async function http(path, { method = 'POST', body, token, headers = {} } = {}) {
  const r = await fetch(API + path, { method, headers: { apikey: ANON, 'content-type': 'application/json', ...headers, ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text(); let j = null; try { j = t ? JSON.parse(t) : null; } catch { j = t; }
  return { status: r.status, body: j };
}
const rpc = (fn, args, token) => http('/rest/v1/rpc/' + fn, { body: args ?? {}, token });
const code = (r) => r.body?.code;

async function signup(email) {
  const r = await http('/auth/v1/signup', { body: { email, password: 'Hml-Pass-2026!x' } });
  if (!r.body?.access_token) throw new Error('signup falhou ' + JSON.stringify(r.body));
  return { id: r.body.user.id, token: r.body.access_token };
}
async function toAal2(u) {
  const f = await http('/auth/v1/factors', { token: u.token, body: { factor_type: 'totp', friendly_name: 'hml', issuer: 'hml' } });
  const ch = await http(`/auth/v1/factors/${f.body.id}/challenge`, { token: u.token, body: {} });
  const v = await http(`/auth/v1/factors/${f.body.id}/verify`, { token: u.token, body: { challenge_id: ch.body.id, code: totp(f.body.totp.secret) } });
  if (!v.body?.access_token) throw new Error('MFA verify falhou ' + JSON.stringify(v.body));
  return v.body.access_token;
}
const jwtAal = (t) => JSON.parse(Buffer.from(t.split('.')[1], 'base64url').toString()).aal;

const run = Date.now();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ANONK = ANON;
const mkUser = async (tag) => signup(`${tag}-${run}-${Math.random().toString(36).slice(2, 6)}@hml.test`);
async function mkCompanion(tag, uf = 'SP', city = 'Cidade', { app = true, plan = null } = {}) {
  const u = await mkUser(tag);
  if (app) sql(`insert into advertiser_applications(user_id,status) values ('${u.id}','approved')`);
  sql(`insert into sc_public_listings(advertiser_id,stage_name,city,state_code,published,published_at) values ('${u.id}','${tag}-${u.id.slice(0, 4)}','${city}','${uf}',true,now())`);
  sql(`update sc_public_listings set state_code='${uf}' where advertiser_id='${u.id}'`); // o trigger copia a UF do rascunho; aqui fixa a UF validada
  if (plan) sql(`insert into sc_advertiser_plan(user_id,tier,status,tier_expires_at) values ('${u.id}','${plan}','active',now()+interval '30 days')`);
  u.listing = sql(`select id from sc_public_listings where advertiser_id='${u.id}'`);
  return u;
}
async function mkSub(tag) {
  const u = await mkUser(tag);
  sql(`insert into sc_identity_reviews(user_id,age_verified,identity_verified,verified_at) values ('${u.id}',true,true,now())`);
  return u;
}
const fn = (q) => sql(q);

const WS = API.replace('http', 'ws') + '/realtime/v1/websocket?apikey=' + ANON + '&vsn=1.0.0';
// cliente Realtime mínimo: junta no canal com o JWT do usuário e coleta os INSERTs entregues (postgres_changes)
async function rtSub(token, table = 'sc_conversation_messages') {
  const got = []; let ready = false; const ws = new WebSocket(WS);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('ws')); });
  ws.onmessage = (m) => { const d = JSON.parse(m.data);
    if (d.event === 'postgres_changes' && d.payload?.data?.record) got.push(d.payload.data.record.id);
    if (d.event === 'system' && /Subscribed to PostgreSQL/.test(d.payload?.message ?? '')) ready = true; };
  ws.send(JSON.stringify({ topic: 'realtime:chat-' + Math.random().toString(36).slice(2), event: 'phx_join', ref: '1', join_ref: '1',
    payload: { config: { broadcast: { self: false }, presence: { key: '' }, postgres_changes: [{ event: 'INSERT', schema: 'public', table }] }, access_token: token } }));
  for (let i = 0; i < 60 && !ready; i++) await sleep(250);
  if (!ready) throw new Error('Realtime não confirmou a inscrição');
  return { got, close: () => ws.close() };
}
const msgInsert = (conv, sender, body, token) => http('/rest/v1/sc_conversation_messages', { body: { conversation_id: conv, sender_id: sender, body }, token, headers: { Prefer: 'return=representation' } });
const rowsOf = async (path, token) => { const r = await http(path, { method: 'GET', token }); return Array.isArray(r.body) ? r.body : null; };

console.log('== setup'); const staff = await signup(`staff-${run}@hml.test`);
sql(`insert into sc_staff(user_id, role) values ('${staff.id}','admin')`); const S = await toAal2(staff);
const adv = await mkCompanion('cadv', 'SP', 'Cidade', { plan: 'basico' });
const adv2 = await mkCompanion('cadv2', 'SP', 'Cidade', { plan: 'basico' });
const a = await mkSub('ca'), c = await mkSub('cc'); // a = assinante participante; c = terceiro verificado
const conv = (await http('/rest/v1/sc_conversations', { body: { subscriber_id: a.id, advertiser_id: adv.id, listing_id: adv.listing }, token: a.token, headers: { Prefer: 'return=representation' } })).body?.[0]?.id;
ok('assinante cria a conversa (INSERT permissivo existente)', !!conv);
const conv2 = (await http('/rest/v1/sc_conversations', { body: { subscriber_id: c.id, advertiser_id: adv2.id, listing_id: adv2.listing }, token: c.token, headers: { Prefer: 'return=representation' } })).body?.[0]?.id;

console.log('== A) reprodução e correção: SELECT 1 conversa / 4 mensagens para ambos os participantes');
ok('assinante envia 2 mensagens', (await msgInsert(conv, a.id, 'olá 1', a.token)).status === 201 && (await msgInsert(conv, a.id, 'olá 2', a.token)).status === 201);
ok('acompanhante envia 2 mensagens', (await msgInsert(conv, adv.id, 'resp 1', adv.token)).status === 201 && (await msgInsert(conv, adv.id, 'resp 2', adv.token)).status === 201);
ok('assinante lê 1 conversa e 4 mensagens', (await rowsOf('/rest/v1/sc_conversations?select=id', a.token))?.length === 1 && (await rowsOf('/rest/v1/sc_conversation_messages?select=id', a.token))?.length === 4);
ok('acompanhante lê 1 conversa e 4 mensagens', (await rowsOf('/rest/v1/sc_conversations?select=id', adv.token))?.length === 1 && (await rowsOf('/rest/v1/sc_conversation_messages?select=id', adv.token))?.length === 4);

console.log('== B) isolamento e papéis');
ok('terceiro vê só a própria conversa (1) e 0 mensagens da conversa alheia', (await rowsOf('/rest/v1/sc_conversations?select=id', c.token))?.[0]?.id === conv2 && (await rowsOf(`/rest/v1/sc_conversation_messages?conversation_id=eq.${conv}&select=id`, c.token))?.length === 0);
ok('terceiro não envia na conversa alheia', (await msgInsert(conv, c.id, 'intruso', c.token)).status >= 400);
ok('terceiro não forja sender_id de outro', (await msgInsert(conv, a.id, 'forjada', c.token)).status >= 400);
ok('anon não lê nem escreve', (await http('/rest/v1/sc_conversation_messages?select=id', { method: 'GET', token: ANON })).status >= 400 && (await msgInsert(conv, a.id, 'x', ANON)).status >= 400);
ok('sem UPDATE/DELETE para clientes (somente SELECT/INSERT)', sql(`select count(*) from information_schema.role_table_grants where grantee='authenticated' and table_name in ('sc_conversations','sc_conversation_messages') and privilege_type not in ('SELECT','INSERT')`) === '0');
ok('só políticas SELECT dos participantes + restritivas (sem permissivo amplo)', sql(`select count(*) from pg_policies where tablename in ('sc_conversations','sc_conversation_messages') and cmd='SELECT' and permissive='PERMISSIVE' and qual not like '%auth.uid%' and qual not like '%participant%'`) === '0');
sql(`insert into sc_conversation_blocks(blocker_id,blocked_id) values ('${adv.id}','${a.id}')`);
ok('bloqueio entre participantes impede envio (regra existente preservada)', (await msgInsert(conv, a.id, 'bloqueado', a.token)).status >= 400);
sql(`delete from sc_conversation_blocks where blocker_id='${adv.id}'`);

console.log('== C) Realtime: entrega seletiva real');
const rA = await rtSub(a.token), rB = await rtSub(adv.token), rC = await rtSub(c.token);
const m1 = (await msgInsert(conv, a.id, 'rt-1', a.token)).body?.[0]?.id; await sleep(2500);
ok('controle positivo: assinante e acompanhante recebem a mensagem', rA.got.includes(m1) && rB.got.includes(m1));
ok('terceiro NÃO recebe mensagem de conversa alheia', !rC.got.includes(m1) && rC.got.length === 0);
const m2 = (await msgInsert(conv2, c.id, 'rt-2', c.token)).body?.[0]?.id; await sleep(2500);
ok('terceiro recebe a própria conversa; participantes da outra não recebem', rC.got.includes(m2) && !rA.got.includes(m2) && !rB.got.includes(m2));

console.log('== D) conta vencida, reativação e inscrição já aberta');
await rpc('sc_admin_set_subscription_gating', { p_enforce: true }, S);
sql(`update sc_advertiser_plan set tier_expires_at=now()-interval '1 second', status='expired' where user_id='${adv.id}'`);
ok('acompanhante vencido (gating ON)', (await rpc('sc_my_access_status', {}, adv.token)).body?.[0]?.state === 'lapsed');
ok('vencido: assinante e acompanhante leem 0 conversas/0 mensagens', (await rowsOf('/rest/v1/sc_conversations?select=id', a.token))?.length === 0 && (await rowsOf('/rest/v1/sc_conversation_messages?select=id', adv.token))?.length === 0);
ok('vencido: envio negado a ambos', (await msgInsert(conv, a.id, 'neg', a.token)).status >= 400 && (await msgInsert(conv, adv.id, 'neg', adv.token)).status >= 400);
const m3 = sql(`insert into sc_conversation_messages(conversation_id,sender_id,body) values ('${conv}','${a.id}','durante-vencimento') returning id`).split('\n')[0]; await sleep(2500);
ok('vencido: inscrições JÁ ABERTAS não recebem (RLS reavaliada por evento)', !rA.got.includes(m3) && !rB.got.includes(m3));
const rA2 = await rtSub(a.token); // inscrição aberta durante o vencimento
sql(`update sc_advertiser_plan set tier_expires_at=now()+interval '30 days', status='active' where user_id='${adv.id}'`);
ok('reativado: acesso volta (leitura 1 conversa)', (await rowsOf('/rest/v1/sc_conversations?select=id', a.token))?.length === 1 && (await rowsOf('/rest/v1/sc_conversation_messages?select=id', adv.token))?.length >= 5);
const m4 = (await msgInsert(conv, adv.id, 'pós-reativação', adv.token)).body?.[0]?.id; await sleep(2500);
ok('reativado: inscrições abertas antes (A, B, A2) voltam a receber', rA.got.includes(m4) && rB.got.includes(m4) && rA2.got.includes(m4));
ok('mensagem do período vencido continua não entregue retroativamente por Realtime', !rA2.got.includes(m3));
sql(`update sc_advertiser_plan set tier_expires_at=now()-interval '1 second', status='expired' where user_id='${adv.id}'`);
const m5 = sql(`insert into sc_conversation_messages(conversation_id,sender_id,body) values ('${conv}','${adv.id}','expirou-de-novo') returning id`).split('\n')[0]; await sleep(2500);
ok('nova expiração: entrega volta a ser bloqueada em inscrição aberta', !rA.got.includes(m5) && !rB.got.includes(m5) && !rA2.got.includes(m5));
ok('terceiro com conversa própria segue funcionando durante o vencimento alheio', (await msgInsert(conv2, c.id, 'independente', c.token)).status === 201);
await rpc('sc_admin_set_subscription_gating', { p_enforce: false }, S);
[rA, rB, rC, rA2].forEach((r) => r.close());

console.log('== E) sondas locais de Auth e Storage (sem produção)');
const raw = (path, o = {}) => fetch(API + path, { ...o, headers: { apikey: ANON, ...(o.headers ?? {}) } });
ok('Auth: health 200 e /user com JWT 200; sem JWT 401', (await raw('/auth/v1/health')).status === 200 && (await raw('/auth/v1/user', { headers: { authorization: 'Bearer ' + a.token } })).status === 200 && (await raw('/auth/v1/user')).status === 401);
ok('Storage: status 200', (await fetch(API + '/storage/v1/status')).status === 200);
const obj = `/storage/v1/object/advertiser-gallery-private/${adv.id}/probe-${run}.jpg`;
const jpg = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACP/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==', 'base64');
const put = (t, p) => raw(p, { method: 'POST', headers: { authorization: 'Bearer ' + t, 'content-type': 'image/jpeg' }, body: jpg });
ok('Storage: dono (acompanhante com candidatura) envia ao próprio prefixo', (await put(adv.token, obj)).status === 200);
ok('Storage: terceiro não envia no prefixo alheio', (await put(a.token, obj.replace('probe-', 'x-'))).status >= 400);
ok('Storage: dono lê; terceiro e anônimo não leem; URL pública não existe', (await raw(obj, { headers: { authorization: 'Bearer ' + adv.token } })).status === 200
  && (await raw(obj, { headers: { authorization: 'Bearer ' + a.token } })).status >= 400
  && (await raw(obj, { headers: { authorization: 'Bearer ' + ANON } })).status >= 400
  && (await raw(obj.replace('/object/', '/object/public/'))).status >= 400);
ok('Storage: terceiro não lista o bucket do dono', ((await (await raw('/storage/v1/object/list/advertiser-gallery-private', { method: 'POST', headers: { authorization: 'Bearer ' + a.token, 'content-type': 'application/json' }, body: JSON.stringify({ prefix: adv.id }) })).json()) ?? []).length === 0);

console.log(`\n${pass} ok, ${fails.length} falhas`);
if (fails.length) { console.log('FALHAS:\n - ' + fails.join('\n - ')); process.exit(1); }
process.exit(0);
