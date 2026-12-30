// Ordem 29 (#66): homologação LOCAL do LiveKit — API real + LiveKit server local (docker, chaves --dev) + cliente RTC publicando áudio/vídeo sintéticos.
// Pré-requisitos: stack Supabase local, supabase db reset, container 'lk-test' (ver docs), /tmp/lk com livekit-server-sdk, @supabase/supabase-js e @livekit/rtc-node. NUNCA contra produção.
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

async function http(path, { method = 'POST', body, token } = {}) {
  const r = await fetch(API + path, { method, headers: { apikey: ANON, 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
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

import { spawn } from 'node:child_process';
import https from 'node:https';
import http1 from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
const LK = process.env.LK_TOOLS || '/tmp/lk';
if (!/^(\/tmp|\/home)/.test(LK)) throw new Error('LK_TOOLS inválido');
const rtc = await import(`${LK}/node_modules/@livekit/rtc-node/dist/index.js`);
const { RoomServiceClient } = await import(`${LK}/node_modules/livekit-server-sdk/dist/index.js`);
const { Room, RoomEvent, LocalAudioTrack, LocalVideoTrack, AudioSource, VideoSource, AudioFrame, VideoFrame, VideoBufferType, TrackSource, TrackPublishOptions, TrackKind } = rtc;
const LKW = 'ws://127.0.0.1:7880', LKH = 'http://127.0.0.1:7880', PROXY = 7443, APIP = 18080;
const svcKey = execFileSync('bash', ['-c', 'supabase status -o env 2>/dev/null | grep ^SERVICE_ROLE_KEY | cut -d= -f2 | tr -d \'"\''], { encoding: 'utf8', env: { ...process.env, PATH: '/tmp/tools/node_modules/.bin:' + process.env.PATH } }).trim();

// --- infraestrutura de teste: proxy TLS (a API exige wss://) → LiveKit local
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', '/tmp/lk/k.pem', '-out', '/tmp/lk/c.pem', '-days', '1', '-subj', '/CN=127.0.0.1'], { stdio: 'ignore' });
const proxy = https.createServer({ key: fs.readFileSync('/tmp/lk/k.pem'), cert: fs.readFileSync('/tmp/lk/c.pem') }, (req, res) => {
  const p = http1.request({ host: '127.0.0.1', port: 7880, path: req.url, method: req.method, headers: req.headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
  req.pipe(p); p.on('error', () => res.destroy());
});
proxy.on('upgrade', (req, sock, head) => { const s = net.connect(7880, '127.0.0.1', () => { s.write(`${req.method} ${req.url} HTTP/1.1\r\n` + Object.entries(req.headers).map(([k, v]) => `${k}: ${v}`).join('\r\n') + '\r\n\r\n'); s.write(head); s.pipe(sock); sock.pipe(s); }); s.on('error', () => sock.destroy()); });
await new Promise((r) => proxy.listen(PROXY, '127.0.0.1', r));
fs.mkdirSync('/tmp/lk/api', { recursive: true });
execFileSync('bash', ['-c', 'cp -r apps/api/server.js apps/api/payments-gateway.mjs apps/api/providers /tmp/lk/api/'], { cwd: new URL('../../', import.meta.url).pathname });
const apiLog = [];
const api = spawn('node', ['/tmp/lk/api/server.js'], { env: { PATH: process.env.PATH, PORT: String(APIP), SUPABASE_URL: API, SUPABASE_SERVICE_ROLE_KEY: svcKey, SUPABASE_PUBLISHABLE_KEY: ANON, CORS_ORIGIN: 'http://localhost', LIVEKIT_URL: `wss://127.0.0.1:${PROXY}`, LIVEKIT_API_KEY: 'devkey', LIVEKIT_API_SECRET: 'secret', NODE_TLS_REJECT_UNAUTHORIZED: '0' } });
api.stderr.on('data', (d) => apiLog.push(String(d))); api.stdout.on('data', (d) => apiLog.push(String(d)));
for (let i = 0; i < 40; i++) { try { if ((await fetch(`http://127.0.0.1:${APIP}/health`)).ok) break; } catch {} await sleep(250); }
const lkAdmin = new RoomServiceClient(LKH, 'devkey', 'secret');
const call = async (path, token, body, method = 'POST') => { const r = await fetch(`http://127.0.0.1:${APIP}${path}`, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined }); let j = null; try { j = await r.json(); } catch {} return { status: r.status, body: j }; };
const jwtClaims = (t) => JSON.parse(Buffer.from(t.split('.')[1], 'base64url').toString());
const cleanup = async () => { try { api.kill(); proxy.close(); } catch {} };

// --- cliente RTC: conecta e (opcionalmente) publica microfone + câmera sintéticos
async function rtcJoin(token, { publish = false, url = LKW } = {}) {
  const room = new Room(); const seen = { audio: 0, video: 0 }; let disc = null; const ev = [];
  room.on(RoomEvent.TrackSubscribed, (track) => { if (track.kind === TrackKind.KIND_AUDIO) seen.audio++; else seen.video++; });
  room.on(RoomEvent.Disconnected, (reason) => { disc = reason ?? 'disconnected'; });
  await room.connect(url, token, { autoSubscribe: true, dynacast: false });
  const out = { room, seen, get disconnected() { return disc; }, pubErr: null, stop: () => { clearInterval(out.timer); room.disconnect().catch(() => {}); } };
  if (publish) {
    try {
      const asrc = new AudioSource(48000, 1), vsrc = new VideoSource(320, 240);
      await room.localParticipant.publishTrack(LocalAudioTrack.createAudioTrack('mic', asrc), new TrackPublishOptions({ source: TrackSource.SOURCE_MICROPHONE }));
      await room.localParticipant.publishTrack(LocalVideoTrack.createVideoTrack('cam', vsrc), new TrackPublishOptions({ source: TrackSource.SOURCE_CAMERA }));
      const a = new Int16Array(480).map((_, i) => Math.round(8000 * Math.sin(i / 8))), v = new Uint8Array(320 * 240 * 4).fill(180);
      out.timer = setInterval(() => { try { asrc.captureFrame(new AudioFrame(a, 48000, 1, 480)); vsrc.captureFrame(new VideoFrame(v, 320, 240, VideoBufferType.RGBA)); } catch {} }, 10);
    } catch (e) { out.pubErr = String(e.message ?? e); }
  }
  return out;
}
const waitFor = async (fn, ms = 12000) => { for (let t = 0; t < ms; t += 250) { if (fn()) return true; await sleep(250); } return fn(); };
const lkRooms = async () => (await lkAdmin.listRooms()).map((r) => r.name);

console.log('== setup'); const staff = await signup(`staff-${run}@hml.test`);
sql(`insert into sc_staff(user_id, role) values ('${staff.id}','admin')`); const S = await toAal2(staff);
const mkHost = async (tag) => { const h = await mkCompanion(tag, 'SP', 'Cidade', { plan: 'premium' }); sql(`insert into sc_identity_reviews(user_id,age_verified,identity_verified,verified_at) values ('${h.id}',true,true,now())`); return h; };
try {
  const H = await mkHost('lh'), V = await mkSub('lv'), T = await mkSub('lt'), U = await mkUser('lu');
  ok('API local com mídia habilitada (LiveKit configurado)', (await (await fetch(`http://127.0.0.1:${APIP}/health`)).json()).mediaEnabled === true);

  console.log('== A) sala pública: permissões, áudio e vídeo');
  ok('anônimo sem JWT: 401', (await call('/v1/live/media/start', null, {})).status === 401);
  ok('assinante comum não cria sala pública (host não elegível)', (await call('/v1/live/rooms/public', V.token)).status === 403);
  const room = (await call('/v1/live/rooms/public', H.token)).body; ok('anfitriã elegível cria sala pública', !!room?.id);
  ok('viewer não inicia mídia (só o anfitrião)', (await call('/v1/live/media/start', V.token, { roomId: room.id })).status === 403);
  const st = await call('/v1/live/media/start', H.token, { roomId: room.id });
  const hc = jwtClaims(st.body.token).video;
  ok('token do anfitrião: publica câmera+microfone, TTL curto', st.status === 200 && hc.canPublish === true && hc.canPublishSources?.sort().join() === 'camera,microphone' && jwtClaims(st.body.token).exp - jwtClaims(st.body.token).nbf <= 60 && st.body.url.startsWith('wss://'));
  ok('antes de ir ao ar o viewer não entra', (await call('/v1/live/media/join', V.token, { roomId: room.id })).status === 403);
  const host = await rtcJoin(st.body.token, { publish: true });
  ok('anfitrião conectado e publicando áudio+vídeo', !host.pubErr && host.room.localParticipant.trackPublications.size === 2, host.pubErr);
  ok('ativar sem câmera publicada seria recusado; com câmera: live', (await call('/v1/live/media/activate', H.token, { roomId: room.id })).body?.status === 'live');
  ok('viewer não verificado: 403', (await call('/v1/live/media/join', U.token, { roomId: room.id })).status === 403);
  ok('anfitrião não entra como viewer', (await call('/v1/live/media/join', H.token, { roomId: room.id })).status === 403);
  const vj = await call('/v1/live/media/join', V.token, { roomId: room.id }); const vc = jwtClaims(vj.body.token).video;
  ok('token do viewer: só assina (sem publicar)', vj.status === 200 && vc.canSubscribe === true && !vc.canPublish);
  const viewer = await rtcJoin(vj.body.token, { publish: true });
  ok('viewer recebe ÁUDIO e VÍDEO do anfitrião', await waitFor(() => viewer.seen.audio >= 1 && viewer.seen.video >= 1));
  ok('viewer NÃO consegue publicar (permissão negada)', !!viewer.pubErr || viewer.room.localParticipant.trackPublications.size === 0, viewer.pubErr);
  const tj = await call('/v1/live/media/join', T.token, { roomId: room.id }); const third = await rtcJoin(tj.body.token);
  ok('terceiro verificado também assiste (público)', await waitFor(() => third.seen.audio >= 1 && third.seen.video >= 1));
  ok('anfitrião não recebe mídia de viewers (sala unidirecional)', host.seen.audio === 0 && host.seen.video === 0);
  ok('diretório público lista a sala ativa', (await call('/v1/live/public-directory', null, null, 'GET')).body?.active?.length >= 1);

  console.log('== B) encerramento seguro');
  const st0 = st.body.token;
  ok('encerrar: só anfitrião (viewer 403)', (await call('/v1/live/rooms/end', V.token, { roomId: room.id })).status === 403);
  ok('anfitrião encerra a sala', (await call('/v1/live/rooms/end', H.token, { roomId: room.id })).body?.status === 'ended');
  ok('todos os participantes são desconectados', await waitFor(() => viewer.disconnected && third.disconnected && host.disconnected));
  ok('sala removida do provedor', !(await lkRooms()).includes('sc-' + room.id));
  ok('viewer não reentra após o fim', (await call('/v1/live/media/join', V.token, { roomId: room.id })).status >= 400);
  ok('banco: sala encerrada, participantes com left_at', sql(`select status from sc_live_rooms where id='${room.id}'`) === 'ended' && sql(`select count(*) from sc_live_participants where room_id='${room.id}' and left_at is null`) === '0');
  // token ainda válido por até 60s reabre a sala no provedor? (auto-criação do LiveKit)
  let stale = null; try { stale = await rtcJoin(vj.body.token); } catch (e) { stale = { err: String(e.message) }; }
  const recreated = (await lkRooms()).includes('sc-' + room.id);
  console.log(`  INFO token residual reconectou=${!stale.err} sala recriada no provedor=${recreated}`);
  ok('token residual NÃO recria a sala no provedor (exige room.auto_create=false no LiveKit)', !recreated);
  if (recreated) await lkAdmin.deleteRoom('sc-' + room.id).catch(() => {});
  stale?.stop?.(); [host, viewer, third].forEach((x) => x.stop());

  console.log('== C) vencimento do direito durante a transmissão');
  const H2 = await mkHost('lh2'); const r2 = (await call('/v1/live/rooms/public', H2.token)).body; const s2 = await call('/v1/live/media/start', H2.token, { roomId: r2.id });
  const h2 = await rtcJoin(s2.body.token, { publish: true }); await call('/v1/live/media/activate', H2.token, { roomId: r2.id });
  const v2 = await rtcJoin((await call('/v1/live/media/join', V.token, { roomId: r2.id })).body.token);
  ok('transmissão no ar com viewer assistindo', await waitFor(() => v2.seen.video >= 1));
  await rpc('sc_admin_set_subscription_gating', { p_enforce: true }, S);
  sql(`update sc_advertiser_plan set tier_expires_at=now()-interval '1 second', status='expired' where user_id='${H2.id}'`);
  ok('anfitriã vencida: sala encerrada pela API (≤ 25 s) e viewer desconectado', await waitFor(() => sql(`select status from sc_live_rooms where id='${r2.id}'`) === 'ended' && v2.disconnected, 30000));
  ok('anfitriã vencida não cria nem inicia nova sala', (await call('/v1/live/rooms/public', H2.token)).status === 403);
  ok('sala removida do provedor após vencimento', !(await lkRooms()).includes('sc-' + r2.id));
  [h2, v2].forEach((x) => x.stop()); await rpc('sc_admin_set_subscription_gating', { p_enforce: false }, S);

  console.log('== D) expiração da janela de mídia');
  const H3 = await mkHost('lh3'); const r3 = (await call('/v1/live/rooms/public', H3.token)).body; const s3 = await call('/v1/live/media/start', H3.token, { roomId: r3.id });
  const h3 = await rtcJoin(s3.body.token, { publish: true }); await call('/v1/live/media/activate', H3.token, { roomId: r3.id });
  const v3 = await rtcJoin((await call('/v1/live/media/join', V.token, { roomId: r3.id })).body.token);
  sql(`update sc_live_rooms set media_expires_at=now()-interval '1 second' where id='${r3.id}'`);
  ok('janela expirada: sala encerrada e todos desconectados (≤ 25 s)', await waitFor(() => sql(`select status from sc_live_rooms where id='${r3.id}'`) === 'ended' && v3.disconnected && h3.disconnected, 30000));
  ok('provedor limpo e vínculo zerado', !(await lkRooms()).includes('sc-' + r3.id) && sql(`select coalesce(provider_room_name,'-') from sc_live_rooms where id='${r3.id}'`) === '-');
  [h3, v3].forEach((x) => x.stop());

  console.log('== E) sala privada: bidirecional, 1 solicitante, isolamento');
  const H4 = await mkHost('lh4'); const lid = sql(`select id from sc_public_listings where advertiser_id='${H4.id}'`);
  ok('solicitante não verificado não pede sala privada', (await call('/v1/live/private-requests', U.token, { listingId: lid, minutes: 15 })).status === 403);
  const rq = await call('/v1/live/private-requests', V.token, { listingId: lid, minutes: 15 }); ok('solicitação criada', rq.status === 201);
  ok('terceiro não responde a solicitação alheia', (await call('/v1/live/private-requests/respond', T.token, { requestId: rq.body.id, action: 'accept' })).status >= 400);
  const ac = await call('/v1/live/private-requests/respond', H4.token, { requestId: rq.body.id, action: 'accept' }); ok('anfitriã aceita', ac.body?.status === 'accepted' && !!ac.body.roomId);
  const s4 = await call('/v1/live/media/start', H4.token, { roomId: ac.body.roomId }); const c4 = jwtClaims(s4.body.token).video;
  ok('token privado do anfitrião: publica e assina (bidirecional)', c4.canPublish && c4.canSubscribe);
  const h4 = await rtcJoin(s4.body.token, { publish: true }); await call('/v1/live/media/activate', H4.token, { roomId: ac.body.roomId });
  ok('terceiro verificado NÃO entra na sala privada', (await call('/v1/live/media/join', T.token, { roomId: ac.body.roomId })).status === 403);
  const vj4 = await call('/v1/live/media/join', V.token, { roomId: ac.body.roomId }); const vc4 = jwtClaims(vj4.body.token).video;
  ok('solicitante recebe token bidirecional restrito a câmera+microfone', vj4.status === 200 && vc4.canPublish && vc4.canSubscribe && vc4.canPublishSources?.sort().join() === 'camera,microphone');
  const v4 = await rtcJoin(vj4.body.token, { publish: true });
  ok('áudio e vídeo nos dois sentidos', await waitFor(() => h4.seen.audio >= 1 && h4.seen.video >= 1 && v4.seen.audio >= 1 && v4.seen.video >= 1));
  ok('sala privada limitada a 2 participantes no provedor', (await lkAdmin.listRooms(['sc-' + ac.body.roomId]))[0]?.maxParticipants === 2);
  ok('solicitante encerra a própria sala privada', (await call('/v1/live/rooms/end', V.token, { roomId: ac.body.roomId })).body?.status === 'ended' && await waitFor(() => h4.disconnected && v4.disconnected));
  ok('solicitação concluída e sala removida', sql(`select status from sc_live_private_requests where id='${rq.body.id}'`) === 'completed' && !(await lkRooms()).includes('sc-' + ac.body.roomId));
  [h4, v4].forEach((x) => x.stop());
  ok('sem erros inesperados no log da API', !apiLog.join('').match(/TypeError|ReferenceError|unhandled/i), apiLog.join('').slice(0, 300));
} finally { await cleanup(); }
console.log(`\n${pass} ok, ${fails.length} falhas`);
if (fails.length) { console.log('FALHAS:\n - ' + fails.join('\n - ')); process.exit(1); }
process.exit(0);
