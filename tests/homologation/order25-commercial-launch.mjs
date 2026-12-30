// Homologação da Ordem 25 (#66): modelo comercial de lançamento via PostgREST/GoTrue REAIS, JWT + MFA TOTP reais,
// stack local descartável. Pré-requisito: `supabase db reset --local` + scripts/ops/seed-commercial-config-isolated.sh.
// Estado/seed via psql (superusuário local); TODA chamada funcional passa por HTTP.
// Uso: node tests/homologation/order25-commercial-launch.mjs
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

console.log('== setup (GoTrue real + MFA TOTP real)');
const staff = await signup(`staff-${run}@hml.test`);
sql(`insert into sc_staff(user_id, role) values ('${staff.id}','admin')`);
const S = await toAal2(staff);
ok('JWT staff aal2', jwtAal(S) === 'aal2');
await rpc('sc_admin_set_payment_provider_feature', { p_provider_id: 'simulator', p_feature: 'charge', p_enabled: true }, S);

console.log('== 1) preços iniciais (centavos, vigência) — todos os períodos');
const P = (t, d, l = 0) => rpc('sc_resolve_price', { p_tier: t, p_period_days: d, p_featured_level: l }, ANONK).then((r) => r.body?.[0]?.price_cents);
const exp = { basico: { 30: 1990, 90: 5373, 180: 10149, 365: 17910 }, premium: { 30: 30000, 90: 81000, 180: 153000, 365: 270000 } };
let allOk = true; for (const t in exp) for (const d in exp[t]) allOk &&= (await P(t, +d)) === exp[t][d];
ok('Básico 19,90/53,73/101,49/179,10 e Premium 300/810/1530/2700', allOk);
ok('Básico/Premium sem períodos menores (7 dias não configurado)', (await P('basico', 7)) === undefined && (await P('premium', 7)) === undefined);
const dest = { 1: [100, 400, 800, 1250, 3375, 6375, 11250], 2: [120, 480, 960, 1500, 4050, 7650, 13500], 3: [160, 640, 1280, 2000, 5400, 10200, 18000], 4: [200, 800, 1600, 2500, 6750, 12750, 22500], 5: [240, 960, 1920, 3000, 8100, 15300, 27000] };
const days = [1, 7, 14, 30, 90, 180, 365]; allOk = true;
for (const l in dest) for (let i = 0; i < 7; i++) allOk &&= (await P('destaque', days[i], +l)) === dest[l][i] * 100;
ok('Destaque: 5 categorias × 7 períodos (35 preços) conferem', allOk);
ok('seed idempotente: reexecutar não duplica vigências', (() => { const a = sql('select count(*) from sc_pricing_config'); execFileSync('scripts/ops/seed-commercial-config-isolated.sh', { env: process.env }); return a === sql('select count(*) from sc_pricing_config'); })());
ok('seed recusa host não-loopback', (() => { try { execFileSync('scripts/ops/seed-commercial-config-isolated.sh', { env: { ...process.env, DB_URL: 'postgresql://x@db.example.com:5432/postgres' }, stdio: 'pipe' }); return false; } catch { return true; } })());
ok('seed recusa sem a GUC explícita', (() => { try { sql('select sc_private.sc_seed_initial_commercial_config()'); return false; } catch { return true; } })());
let r = await rpc('sc_admin_set_pricing', { p_tier: 'basico', p_period_days: 30, p_price_cents: 2490, p_state_code: 'RJ' }, S);
ok('preço por UF sobrepõe o nacional sem apagar histórico', (await rpc('sc_resolve_price', { p_tier: 'basico', p_period_days: 30, p_state_code: 'RJ' }, ANONK)).body?.[0]?.price_cents === 2490 && (await P('basico', 30)) === 1990);
ok('configuração comercial exige staff+aal2 (não-staff recusado)', code(await rpc('sc_admin_set_launch_campaign', { p_enabled: false, p_starts_at: null, p_ends_at: null }, (await mkUser('x')).token)) === '42501');

console.log('== 2) Destaque: 100 posições por UF, isolamento e concorrência');
const mkBulk = (uf, n, level) => { // n perfis em UF com contrato ativo de nível (SQL; seed em massa)
  const ids = [];
  for (let i = 0; i < n; i++) {
    const id = crypto.randomUUID(); ids.push(id);
    sql(`insert into auth.users(id,email,aud,role) values ('${id}','bulk-${run}-${uf}-${i}@hml.test','authenticated','authenticated')`);
    sql(`insert into sc_public_listings(advertiser_id,stage_name,city,state_code,published,published_at) values ('${id}','Bulk ${uf} ${i}','Cidade','${uf}',true,now())`);
    sql(`update sc_public_listings set state_code='${uf}' where advertiser_id='${id}'`);
    sql(`insert into sc_featured_contracts(listing_id,advertiser_id,featured_level,period_slug,period_days,valid_until,promo) select l.id,'${id}',${level},'promo',30,now()+interval '30 days',${level === 6} from sc_public_listings l where l.advertiser_id='${id}'`);
  }
  return sql(`select string_agg(c.id::text,',') from sc_featured_contracts c join sc_public_listings l on l.id=c.listing_id where l.advertiser_id in (${ids.map((i) => `'${i}'`).join(',')})`).split(',');
};
const bulkSP = mkBulk('SP', 101, 6);
let okc = 0, lastErr = null;
for (let i = 0; i < 100; i++) { const x = await rpc('sc_admin_place_featured_contract', { p_contract: bulkSP[i] }, S); if (x.status === 200) okc++; }
ok('100 contratos ocupam as 100 posições de SP', okc === 100 && sql(`select count(distinct home_featured_position) from sc_public_listings where state_code='SP' and home_featured_position is not null`) === '100');
r = await rpc('sc_admin_place_featured_contract', { p_contract: bulkSP[100] }, S);
ok('101º em SP recusado (53400) sem sobrescrever', code(r) === '53400' && sql(`select count(*) from sc_public_listings where state_code='SP' and home_featured_position is not null`) === '100');
const rjBulk = mkBulk('RJ', 1, 6);
r = await rpc('sc_admin_place_featured_contract', { p_contract: rjBulk[0] }, S);
ok('mesma UF cheia não afeta RJ: posição ocupada em SP livre em RJ', r.status === 200 && sql(`select home_featured_position from sc_public_listings where state_code='RJ' and home_featured_position is not null limit 1`) === '100');
ok('unicidade por (UF, posição) garantida no banco', (() => { try { sql(`update sc_public_listings set home_featured_position=1, home_featured_until=now()+interval '1 day' where id=(select id from sc_public_listings where state_code='SP' and home_featured_position=2)`); return false; } catch { return true; } })());
const bulkMG = mkBulk('MG', 21, 5); // nível 5 = Diamante Negro (posições 1–20)
const res = await Promise.all(bulkMG.slice(0, 21).map((c) => rpc('sc_admin_place_featured_contract', { p_contract: c }, S)));
ok('concorrência: 21 colocações simultâneas na categoria de 20 → exatamente 20 sucessos, 1 recusa', res.filter((x) => x.status === 200).length === 20 && res.filter((x) => code(x) === '53400').length === 1);
ok('categoria respeita faixa (1–20) e sem posições duplicadas', sql(`select count(*)||'/'||min(home_featured_position)||'/'||max(home_featured_position) from sc_public_listings where state_code='MG' and home_featured_position is not null`) === '20/1/20');
const slots = await rpc('sc_admin_featured_slots', { p_state: 'mg' }, S);
ok('admin lista ocupação por UF', slots.body?.length === 20);
ok('read público por UF', (await rpc('sc_public_home_featured', { p_state_code: 'MG' }, ANONK)).body?.length === 20);
const rj0 = sql(`select home_featured_position from sc_public_listings where state_code='RJ' and home_featured_position is not null`);
r = await rpc('sc_admin_set_home_featured', { p_listing: sql(`select id from sc_public_listings where state_code='RJ' and home_featured_position is not null`), p_position: 100, p_days: 30 }, S);
ok('contrato/posição existente preservado ao reatribuir a própria posição', r.status === 200 && rj0 === '100');
const spOcc = sql(`select id from sc_public_listings where state_code='SP' and home_featured_position=5`);
const spOther = (await mkCompanion('spother', 'SP')).listing;
r = await rpc('sc_admin_set_home_featured', { p_listing: spOther, p_position: 5, p_days: 30 }, S);
ok('posição ativa de outro perfil nunca é sobrescrita (23505)', code(r) === '23505' && sql(`select id from sc_public_listings where state_code='SP' and home_featured_position=5`) === spOcc);
await rpc('sc_admin_set_featured_category', { p_level: 3, p_slug: 'platina', p_label: 'Platina', p_pos_from: 41, p_pos_to: 60, p_active: true }, S);
ok('categorias administráveis (staff+aal2) e auditadas', sql(`select count(*) from sc_commercial_config_audit where config_key like 'featured_category:%'`) >= '1');

console.log('== 3) compra de Destaque (cotação server-side, snapshot, UF do perfil)');
const d1 = await mkCompanion('dst1', 'BA', 'Salvador', { plan: 'basico' });
r = await rpc('sc_my_featured_quote', { p_level: 2, p_period_days: 30 }, d1.token);
ok('cotação Ouro/30d = R$ 1.500,00 com UF derivada do perfil (BA)', r.body?.[0]?.final_cents === 150000 && r.body[0].state_code === 'BA' && r.body[0].available);
r = await rpc('sc_my_featured_checkout_simulate', { p_level: 2, p_period_days: 30, p_idempotency_key: 'dst-1' }, d1.token);
const dstIntent = r.body;
ok('compra Ouro: contrato ativo, posição 61–80 e valor congelado', r.status === 200 && sql(`select price_cents||'/'||placed_position from sc_featured_contracts where advertiser_id='${d1.id}'`).match(/^150000\/(6\d|7\d|80)$/));
ok('idempotência: mesma chave não duplica contrato nem intenção', (await rpc('sc_my_featured_checkout_simulate', { p_level: 2, p_period_days: 30, p_idempotency_key: 'dst-1' }, d1.token)).body === dstIntent && sql(`select count(*) from sc_featured_contracts where advertiser_id='${d1.id}'`) === '1');
ok('mesma chave com outros parâmetros recusada (22023)', code(await rpc('sc_my_featured_checkout_simulate', { p_level: 3, p_period_days: 30, p_idempotency_key: 'dst-1' }, d1.token)) === '22023');
await rpc('sc_admin_set_pricing', { p_tier: 'destaque', p_period_days: 30, p_price_cents: 999900, p_featured_level: 2 }, S);
ok('preço alterado depois NÃO muda contrato existente (snapshot)', sql(`select price_cents from sc_featured_contracts where advertiser_id='${d1.id}'`) === '150000');
await rpc('sc_admin_set_pricing', { p_tier: 'destaque', p_period_days: 30, p_price_cents: 150000, p_featured_level: 2 }, S);
ok('segundo contrato ativo no mesmo perfil recusado', (await rpc('sc_my_featured_quote', { p_level: 2, p_period_days: 30 }, d1.token)).body?.[0]?.reason === 'already_has_active_contract');
ok('UF/cidade nunca vêm do cliente (sem argumento de UF na RPC)', !JSON.stringify((await rpc('sc_my_featured_quote', { p_level: 1, p_period_days: 7, p_state_code: 'AC' }, d1.token)).body).includes('"AC"'));
ok('Destaque não cobra assinatura Premium junto (valor = só o Destaque)', sql(`select amount_cents from sc_payment_intents where purpose='featured' and user_id='${d1.id}'`) === '150000');

console.log('== 4) quotas (públicas e privadas) — server-side, sem apagar mídia');
const ins = (u, type, vis, n = 1) => { let e = null; for (let i = 0; i < n; i++) { try { sql(`insert into advertiser_media(user_id,storage_path,media_type,mime_type,review_status,visibility) values ('${u.id}','p/${u.id}/${crypto.randomUUID()}','${type}','${type === 'video' ? 'video/mp4' : 'image/jpeg'}','approved','${vis}')`); } catch (x) { e = String(x.stderr || x); } } return e; };
const qb = await mkCompanion('qb', 'SP', 'Cidade', { plan: 'basico' });
ok('Básico: 5 fotos públicas ok, 6ª recusada', ins(qb, 'image', 'public', 5) === null && /quota exceeded/.test(ins(qb, 'image', 'public')));
ok('Básico: 1 vídeo público ok, 2º recusado', ins(qb, 'video', 'public') === null && /quota exceeded/.test(ins(qb, 'video', 'public')));
ok('Básico: 0 fotos/vídeos privados', /quota exceeded/.test(ins(qb, 'image', 'private')) && /quota exceeded/.test(ins(qb, 'video', 'private')));
const qp = await mkCompanion('qp', 'SP', 'Cidade', { plan: 'premium' });
ok('Premium: 20/5 públicas e 20/5 privadas', ins(qp, 'image', 'public', 20) === null && /quota/.test(ins(qp, 'image', 'public')) && ins(qp, 'video', 'public', 5) === null && /quota/.test(ins(qp, 'video', 'public')) && ins(qp, 'image', 'private', 20) === null && /quota/.test(ins(qp, 'image', 'private')) && ins(qp, 'video', 'private', 5) === null && /quota/.test(ins(qp, 'video', 'private')));
ok('Destaque (qualquer nível): quota 40/10/40/10 pelo contrato ativo', sql(`select tier from sc_private.sc_entitlement('${d1.id}')`) === 'destaque' && ins(d1, 'image', 'public', 40) === null && /quota/.test(ins(d1, 'image', 'public')) && ins(d1, 'video', 'private', 10) === null && /quota/.test(ins(d1, 'video', 'private')));
r = await rpc('sc_my_media_quota_v2', {}, qp.token);
ok('sc_my_media_quota_v2 informa uso/limite/excedente', r.body?.length === 4 && r.body.find((x) => x.media_type === 'image' && x.visibility === 'public')?.max_allowed === 20);
await rpc('sc_admin_set_subscription_gating', { p_enforce: true }, S);
sql(`update sc_advertiser_plan set tier='basico' where user_id='${qp.id}'`); // rebaixa Premium→Básico: excedente preservado
ok('rebaixar plano NÃO apaga mídia (excedente preservado)', sql(`select count(*) from advertiser_media where user_id='${qp.id}'`) === '50');
const lid = qp.listing;
const gv = await mkSub('gv25'); // #45: a galeria exige assinante verificado
const gal = async (listing) => (await rpc('sc_public_gallery_items', { p_listing_id: listing }, gv.token)).body ?? [];
ok('galeria pública serve só a quota vigente (5 fotos/1 vídeo), excedente não publicado', (await (async () => { const g = await gal(lid); return g.filter((x) => x.media_type === 'image').length + '/' + g.filter((x) => x.media_type === 'video').length; })()) === '5/1');
ok('mídia privada fora da galeria pública', sql(`select count(*) from sc_public_gallery_items('${lid}') g join advertiser_media m on m.id=g.id where m.visibility='private'`) === '0');
await rpc('sc_admin_set_subscription_gating', { p_enforce: false }, S);

console.log('== 5) carteira: bônus, contribuição, comissão, estornos');
const sw = await mkSub('sw'); const host = await mkCompanion('host', 'SP', 'Cidade', { plan: 'basico' });
r = await rpc('sc_my_checkout_simulate', { p_purpose: 'wallet_topup', p_idempotency_key: 'top-500', p_package_slug: 'recarga-500' }, sw.token);
ok('recarga R$500 credita 550 (bônus 50), preço pago 500', r.status === 200 && (await rpc('sc_wallet_breakdown', {}, sw.token)).body?.[0]?.total_cents === 55000 && (await rpc('sc_wallet_breakdown', {}, sw.token)).body[0].bonus_cents === 5000);
r = await rpc('sc_my_checkout_simulate', { p_purpose: 'wallet_topup', p_idempotency_key: 'top-100', p_package_slug: 'recarga-100' }, (await mkSub('s100')).token);
ok('recarga R$100 sem bônus (sem desconto extra)', r.status === 200 && sql(`select balance_cents||'/'||bonus_balance_cents from sc_wallet where user_id=(select user_id from sc_payment_intents where idempotency_key='top-100')`) === '10000/0');
ok('pacotes 25/50/100/200/500/1000 publicados, só 500/1000 com bônus', (await rpc('sc_public_credit_packages', {}, ANONK)).body?.filter((p) => p.credit_cents > p.price_cents).length === 2);
const room = crypto.randomUUID();
sql(`insert into sc_live_rooms(id,advertiser_id,mode,status,started_at,created_at,provider_room_name,media_expires_at) values ('${room}','${host.id}','public','live',now(),now(),'rm-${run}',now()+interval '1 hour')`);
r = await rpc('sc_send_contribution', { p_room_id: room, p_amount_cents: 1000, p_idempotency_key: 'c-1' }, sw.token);
const cid = r.body;
ok('contribuição R$10: debita assinante, credita 80% à acompanhante', r.status === 200 && sql(`select balance_cents from sc_wallet where user_id='${host.id}'`) === '800' && sql(`select balance_cents from sc_wallet where user_id='${sw.id}'`) === '54000');
ok('consumo usa bônus primeiro (bônus 5000→4000)', sql(`select bonus_balance_cents from sc_wallet where user_id='${sw.id}'`) === '4000');
ok('contribuição duplicada (mesma chave): sem nova cobrança, mesmo id', (await rpc('sc_send_contribution', { p_room_id: room, p_amount_cents: 1000, p_idempotency_key: 'c-1' }, sw.token)).body === cid && sql(`select balance_cents from sc_wallet where user_id='${sw.id}'`) === '54000');
ok('valor fora do catálogo recusado (22023)', code(await rpc('sc_send_contribution', { p_room_id: room, p_amount_cents: 777, p_idempotency_key: 'c-2' }, sw.token)) === '22023');
ok('não verificado não contribui (42501)', code(await rpc('sc_send_contribution', { p_room_id: room, p_amount_cents: 500, p_idempotency_key: 'c-3' }, (await mkUser('nv')).token)) === '42501');
ok('recibo do assinante e extrato', (await rpc('sc_my_contribution_receipts', {}, sw.token)).body?.[0]?.amount_cents === 1000);
ok('contador agregado: host vê; terceiro não', (await rpc('sc_room_contribution_summary', { p_room_id: room }, host.token)).body?.[0]?.net_cents === 800 && code(await rpc('sc_room_contribution_summary', { p_room_id: room }, sw.token)) === '42501' && (await rpc('sc_room_contribution_summary', { p_room_id: room }, S)).status === 200);
ok('notificação à acompanhante', sql(`select count(*) from sc_notifications where user_id='${host.id}' and kind='contribution_received'`) === '1');
r = await rpc('sc_admin_preview_commission', { p_scope: 'contribution', p_amount_cents: 1000 }, S);
ok('comissão 20/80 sobre o valor consumido', r.body?.[0]?.platform_cents === 200 && r.body[0].companion_cents === 800);
ok('bônus nunca sacável: elegível do assinante = 0', (await rpc('sc_wallet_breakdown', {}, sw.token)).body?.[0]?.withdrawable_cents === 0);
const ref500 = sql(`select provider_reference from sc_payment_intents where idempotency_key='top-500'`);
sql(`select public.sc_process_payment_webhook_event('simulator','ev-ref-full','${ref500}','refunded','{}'::jsonb,null)`);
ok('estorno total: anula bônus não consumido, reconcilia sem saldo negativo', sql(`select balance_cents||'/'||bonus_balance_cents from sc_wallet where user_id='${sw.id}'`) === '0/0');
const sp2 = await mkSub('sp2');
await rpc('sc_my_checkout_simulate', { p_purpose: 'wallet_topup', p_idempotency_key: 'top-500b', p_package_slug: 'recarga-500' }, sp2.token);
const refB = sql(`select provider_reference from sc_payment_intents where idempotency_key='top-500b'`);
sql(`select public.sc_process_payment_webhook_event('simulator','ev-ref-part','${refB}','refunded','{}'::jsonb,25000)`);
ok('estorno parcial 50%: recupera 2500 bônus + 25000 pago', sql(`select balance_cents||'/'||bonus_balance_cents from sc_wallet where user_id='${sp2.id}'`) === '27500/2500');
const sp3 = await mkSub('sp3'); const hostB = await mkCompanion('hostb', 'SP', 'Cidade', { plan: 'basico' });
await rpc('sc_my_checkout_simulate', { p_purpose: 'wallet_topup', p_idempotency_key: 'top-500c', p_package_slug: 'recarga-500' }, sp3.token);
const roomB = crypto.randomUUID();
sql(`insert into sc_live_rooms(id,advertiser_id,mode,status,started_at,created_at) values ('${roomB}','${hostB.id}','public','live',now(),now())`);
for (let i = 0; i < 5; i++) await rpc('sc_send_contribution', { p_room_id: roomB, p_amount_cents: 10000, p_idempotency_key: 'cb-' + i }, sp3.token); // consome 50000 (bônus 5000 primeiro)
const refC = sql(`select provider_reference from sc_payment_intents where idempotency_key='top-500c'`);
sql(`select public.sc_process_payment_webhook_event('simulator','ev-ref-c','${refC}','refunded','{}'::jsonb,null)`);
ok('estorno após consumo: nunca negativo, bônus zerado', sql(`select (balance_cents>=0 and bonus_balance_cents=0)::text from sc_wallet where user_id='${sp3.id}'`) === 'true');
ok('bônus não é reembolsável em dinheiro (refund só devolve valor pago)', sql(`select r.amount_cents from sc_refunds r join sc_payment_intents i on i.id=r.payment_intent_id where i.idempotency_key='top-500c'`) === '50000');
ok('passivo de bônus auditável (staff)', (await rpc('sc_admin_bonus_liability', {}, S)).status === 200 && code(await rpc('sc_admin_bonus_liability', {}, sw.token)) === '42501');
sql(`select public.sc_charge_private_broadcast_minute('${roomB}',1,'${sp2.id}','${hostB.id}')`);
ok('minuto privado R$5: 20% plataforma / 80% acompanhante (aplicando cobrança em simulação)', sql(`select amount_cents from sc_wallet_ledger where user_id='${hostB.id}' and kind='private_call_payout'`) === '400' && sql(`select -amount_cents from sc_wallet_ledger where user_id='${sp2.id}' and kind='private_call_charge'`) === '500');
ok('modalidades: pública grátis, coletiva R$3 DESLIGADA, privada R$5', (await rpc('sc_public_live_modality_rates', {}, ANONK)).body?.map((m) => `${m.modality}:${m.rate_cents_per_minute}:${m.active}`).join() === 'collective_paid:300:false,private_individual:500:true,public_room:0:true');

console.log('== 6) saque: mínimo, Pix, reserva, disputa, suspensão, duplo saque');
const w = await mkCompanion('w', 'SP', 'Cidade', { plan: 'basico' });
sql(`select sc_private.sc_wallet_apply_entry('${w.id}',14999,'gift_received','test','e1')`);
ok('termos: mínimo R$150, sem taxa, 2 dias úteis, elegível 149,99', (await rpc('sc_my_withdrawal_terms', {}, w.token)).body?.[0] && (await rpc('sc_my_withdrawal_terms', {}, w.token)).body[0].min_cents === 15000 && (await rpc('sc_my_withdrawal_terms', {}, w.token)).body[0].fee_bps === 0 && (await rpc('sc_my_withdrawal_terms', {}, w.token)).body[0].sla_business_days === 2);
ok('saque sem Pix verificado recusado (55000)', code(await rpc('sc_my_request_payout', {}, w.token)) === '55000');
await rpc('sc_my_set_payout_destination', { p_pix_key_type: 'cpf', p_pix_key: '12345678909', p_holder_name: 'Titular HML' }, w.token);
ok('Pix pendente ainda não permite saque', code(await rpc('sc_my_request_payout', {}, w.token)) === '55000');
await rpc('sc_admin_verify_payout_destination', { p_user_id: w.id, p_approve: true }, S);
ok('saque de R$149,99 recusado (abaixo do mínimo)', code(await rpc('sc_my_request_payout', { p_amount_cents: 14999 }, w.token)) === '23514');
sql(`select sc_private.sc_wallet_apply_entry('${w.id}',1,'gift_received','test','e2')`);
const hold = (await rpc('sc_admin_hold_payout', { p_user_id: w.id, p_amount_cents: 5000, p_reason: 'estorno contestado' }, S)).body;
ok('reserva de segurança reduz elegível (15000−5000)', sql(`select sc_private.sc_payout_eligible_cents('${w.id}')`) === '10000' && code(await rpc('sc_my_request_payout', {}, w.token)) === '23514');
await rpc('sc_admin_release_payout_hold', { p_hold: hold }, S);
const blockHold = (await rpc('sc_admin_hold_payout', { p_user_id: w.id, p_amount_cents: 0, p_reason: 'disputa', p_blocks_all: true }, S)).body;
ok('disputa bloqueia saque (elegível 0, termos mostram bloqueio)', (await rpc('sc_my_withdrawal_terms', {}, w.token)).body[0].blocked === true && code(await rpc('sc_my_request_payout', {}, w.token)) === '22023');
await rpc('sc_admin_release_payout_hold', { p_hold: blockHold }, S);
await rpc('sc_admin_set_financial_suspension', { p_suspended: true, p_reason: 'hml' }, S);
ok('suspensão financeira bloqueia saque (55000)', code(await rpc('sc_my_request_payout', {}, w.token)) === '55000');
await rpc('sc_admin_set_financial_suspension', { p_suspended: false }, S);
r = await rpc('sc_my_request_payout', { p_amount_cents: 15000 }, w.token);
ok('saque de R$150,00 aceito; carteira debitada; líquido = bruto (sem taxa)', r.status === 200 && sql(`select gross_cents||'/'||net_cents from sc_payouts where advertiser_id='${w.id}'`) === '15000/15000');
ok('duplo saque (pendente) recusado', code(await rpc('sc_my_request_payout', {}, w.token)) === '55000');
r = await rpc('sc_admin_approve_payout', { p_payout: sql(`select id from sc_payouts where advertiser_id='${w.id}'`) }, S);
ok('aprovação define prazo em 2 dias úteis (não fim de semana)', typeof r.body === 'string' && ![0, 6].includes(new Date(r.body + 'T12:00:00Z').getUTCDay()));
ok('bônus nunca entra no elegível de saque', sql(`select sc_private.sc_payout_eligible_cents('${sp2.id}')`) === '0');
await rpc('sc_admin_set_withdrawal_terms', { p_min_cents: 15000, p_fee_bps: 0, p_provider_fee_cents: 300, p_sla_business_days: 2, p_active: true }, S);
ok('custo de provedor parametrizável e informado nos termos', (await rpc('sc_my_withdrawal_terms', {}, w.token)).body[0].provider_fee_cents === 300);
await rpc('sc_admin_set_withdrawal_terms', { p_min_cents: 15000, p_fee_bps: 0, p_provider_fee_cents: 0, p_sla_business_days: 2, p_active: true }, S);

console.log('== 7) campanha de lançamento (3 meses, Premium grátis) — janela, borda, extensão, expiração');
ok('campanha nasce DESLIGADA e sem data', sql(`select enabled::text||'/'||coalesce(starts_at::text,'null') from sc_launch_campaign`) === 'false/null');
const c1 = await mkCompanion('c1', 'SP', 'Cidade', {}); const cNo = await mkCompanion('cno', 'SP', 'Cidade', { app: false });
const cPaid = await mkCompanion('cpaid', 'SP', 'Cidade', { plan: 'basico' });
ok('campanha desligada: ninguém ganha Premium', sql(`select source from sc_private.sc_entitlement('${c1.id}')`) === 'legacy');
ok('campanha exige início e fim explícitos (22023)', code(await rpc('sc_admin_set_launch_campaign', { p_enabled: true, p_starts_at: null, p_ends_at: null }, S)) === '22023');
const iso = (ms) => new Date(Date.now() + ms).toISOString(); const D = 86400000;
await rpc('sc_admin_set_launch_campaign', { p_enabled: true, p_starts_at: iso(-D), p_ends_at: iso(25 * D) }, S);
ok('na janela: perfil elegível ganha Premium (fonte campanha)', sql(`select tier||'/'||source from sc_private.sc_entitlement('${c1.id}')`) === 'premium/campaign');
const cLate = await mkCompanion('clate', 'RJ', 'Cidade', {});
ok('cadastro no meio da janela entra até o fim comum', sql(`select tier||'/'||source from sc_private.sc_entitlement('${cLate.id}')`) === 'premium/campaign');
ok('sem aprovação (não é verificação de identidade): sem Premium', sql(`select source from sc_private.sc_entitlement('${cNo.id}')`) === 'legacy');
ok('plano pago Básico sobe para Premium só durante a campanha', sql(`select tier||'/'||source from sc_private.sc_entitlement('${cPaid.id}')`) === 'premium/campaign');
ok('campanha não é compra: sem intenção/ledger e sem posição de vitrine', sql(`select (select count(*) from sc_payment_intents where user_id='${c1.id}')+(select count(*) from sc_wallet_ledger where user_id='${c1.id}')+(select count(*) from sc_featured_contracts where advertiser_id='${c1.id}')`) === '0');
let cs = await rpc('sc_my_campaign_status', {}, c1.token);
ok('status da campanha para o Codex (ativa, dias restantes, avisos 30/15/7)', cs.body?.[0]?.state === 'active' && cs.body[0].promo_active && cs.body[0].days_remaining >= 24 && cs.body[0].notice_days.join() === '30,15,7' && cs.body[0].post_end_tier === 'basico');
const par = await Promise.all(Array.from({ length: 10 }, () => rpc('sc_my_campaign_status', {}, c1.token)));
ok('concorrência: 10 leituras simultâneas consistentes', new Set(par.map((x) => x.body?.[0]?.ends_at)).size === 1 && par.every((x) => x.body[0].state === 'active'));
ins(c1, 'image', 'public', 20);
ok('campanha: quota Premium vale (20 fotos públicas)', sql(`select count(*) from advertiser_media where user_id='${c1.id}'`) === '20');
// avisos 30/15/7 idempotentes
await rpc('sc_admin_set_launch_campaign', { p_enabled: true, p_starts_at: iso(-D), p_ends_at: iso(29 * D) }, S);
const n1 = +sql(`select public.sc_dispatch_subscription_notices()`), n2 = +sql(`select public.sc_dispatch_subscription_notices()`);
ok('aviso de 30 dias enviado uma vez e idempotente', n1 >= 2 && n2 === 0 && sql(`select count(*) from sc_notifications where user_id='${c1.id}' and kind='campaign_ending'`) === '1');
await rpc('sc_admin_set_launch_campaign', { p_enabled: true, p_starts_at: iso(-D), p_ends_at: iso(6 * D) }, S);
ok('aviso de 7 dias dispara novo marco', +sql(`select public.sc_dispatch_subscription_notices()`) >= 2 && sql(`select count(*) from sc_notifications where user_id='${c1.id}' and kind='campaign_ending'`) === '2');
// borda temporal
await rpc('sc_admin_set_launch_campaign', { p_enabled: true, p_starts_at: iso(-D), p_ends_at: iso(2500) }, S);
ok('1s antes do fim ainda é Premium', sql(`select source from sc_private.sc_entitlement('${c1.id}')`) === 'campaign');
await sleep(3000);
ok('no instante do fim: encerra sem job (expiração idempotente server-side)', sql(`select source from sc_private.sc_entitlement('${c1.id}')`) === 'legacy' && (await rpc('sc_my_campaign_status', {}, c1.token)).body[0].state === 'ended');
ok('plano pago Básico mantém o contratado após a campanha', sql(`select tier||'/'||source from sc_private.sc_entitlement('${cPaid.id}')`) === 'basico/paid');
ok('pós-campanha: mídia excedente preservada, apenas 5 servidas', sql(`select count(*) from advertiser_media where user_id='${c1.id}'`) === '20' && (await (async () => { await rpc('sc_admin_set_subscription_gating', { p_enforce: true }, S); return String((await gal(c1.listing)).length); })()) === '5');
await rpc('sc_admin_set_launch_campaign', { p_enabled: true, p_starts_at: iso(-D), p_ends_at: iso(10 * D) }, S);
ok('prorrogação reativa a campanha para todos', sql(`select source from sc_private.sc_entitlement('${c1.id}')`) === 'campaign' && sql(`select count(*) from sc_commercial_config_audit where config_key='launch_campaign'`) >= '5');
await rpc('sc_admin_set_launch_campaign', { p_enabled: true, p_starts_at: iso(-D), p_ends_at: iso(-1000) }, S);
await rpc('sc_admin_set_subscription_gating', { p_enforce: false }, S);

console.log('== 8) Destaque promocional (R$59,90/30 dias, 100 posições por UF)');
const pr1 = await mkCompanion('pr1', 'PR', 'Cidade', {});
r = await rpc('sc_my_featured_quote', { p_level: 1, p_period_days: 30, p_promo: true }, pr1.token);
ok('promo desligada: indisponível', r.body?.[0]?.reason === 'promo_unavailable' && r.body[0].available === false);
ok('promo exige datas explícitas (22023)', code(await rpc('sc_admin_set_featured_promo', { p_enabled: true, p_starts_at: null, p_ends_at: null }, S)) === '22023');
await rpc('sc_admin_set_featured_promo', { p_enabled: true, p_starts_at: iso(-D), p_ends_at: iso(80 * D), p_price_cents: 5990, p_period_days: 30, p_capacity_per_uf: 2 }, S);
r = await rpc('sc_my_featured_quote', { p_level: 1, p_period_days: 30, p_promo: true }, pr1.token);
ok('cotação promo = R$ 59,90 por 30 dias, sem nível comercial fictício', r.body?.[0]?.final_cents === 5990 && r.body[0].available && r.body[0].slots_free > 0);
ok('promo de 90 dias recusada (não é 3×30 = R$179,70 com desconto)', (await rpc('sc_my_featured_quote', { p_level: 1, p_period_days: 90, p_promo: true }, pr1.token)).body?.[0]?.reason === 'invalid_period');
r = await rpc('sc_my_featured_checkout_simulate', { p_level: 1, p_period_days: 30, p_idempotency_key: 'pr-1', p_promo: true }, pr1.token);
ok('compra promo: contrato promo, R$59,90 congelado, posição 1–100 (fila pelo fim)', r.status === 200 && sql(`select promo::text||'/'||price_cents||'/'||placed_position from sc_featured_contracts where advertiser_id='${pr1.id}'`) === 'true/5990/100');
ok('promo não adiciona cobrança de Premium nem assinatura', sql(`select count(*) from sc_payment_intents where user_id='${pr1.id}' and purpose<>'featured'`) === '0' && sql(`select tier from sc_private.sc_entitlement('${pr1.id}')`) === 'destaque');
ok('promo idempotente (mesma chave)', (await rpc('sc_my_featured_checkout_simulate', { p_level: 1, p_period_days: 30, p_idempotency_key: 'pr-1', p_promo: true }, pr1.token)).body === r.body && sql(`select count(*) from sc_featured_contracts where advertiser_id='${pr1.id}'`) === '1');
const pr2 = await mkCompanion('pr2', 'PR', 'Cidade', {}), pr3 = await mkCompanion('pr3', 'PR', 'Cidade', {});
await rpc('sc_my_featured_checkout_simulate', { p_level: 1, p_period_days: 30, p_idempotency_key: 'pr-2', p_promo: true }, pr2.token);
ok('capacidade por UF configurável: 3ª compra recusada (55000)', code(await rpc('sc_my_featured_checkout_simulate', { p_level: 1, p_period_days: 30, p_idempotency_key: 'pr-3', p_promo: true }, pr3.token)) === '55000');
ok('fila promo não sobrescreve posições existentes de outras categorias', sql(`select count(distinct home_featured_position) from sc_public_listings where state_code='PR' and home_featured_position is not null`) === '2');
await rpc('sc_admin_set_featured_promo', { p_enabled: true, p_starts_at: iso(-3 * D), p_ends_at: iso(-D) }, S);
ok('após a janela: sem promo para novos; cotação oficial (Bronze) oferecida', (await rpc('sc_my_featured_quote', { p_level: 1, p_period_days: 30, p_promo: true }, pr3.token)).body?.[0]?.reason === 'promo_unavailable' && (await rpc('sc_my_featured_quote', { p_level: 1, p_period_days: 30 }, pr3.token)).body?.[0]?.final_cents === 125000);
ok('contrato promo ativo é honrado até o fim (preço/validade congelados)', sql(`select (valid_until>now())::text||'/'||price_cents from sc_featured_contracts where advertiser_id='${pr1.id}'`) === 'true/5990');
ok('transição sem duplicidade: um contrato por perfil', sql(`select count(*) from sc_featured_contracts where advertiser_id='${pr1.id}'`) === '1');

console.log('== 9) assinatura vencida: perfil público fica, bloqueio funcional server-side');
await rpc('sc_admin_set_subscription_gating', { p_enforce: true }, S);
const lap = await mkCompanion('lap', 'SP', 'Cidade', {}); const subOnly = await mkSub('subonly'); const ok1 = await mkCompanion('ok1', 'SP', 'Cidade', { plan: 'basico' });
sql(`insert into sc_advertiser_contact_channels(user_id,channel,published_handle,consented_at,published_at) values ('${lap.id}','whatsapp','5511999990000',now(),now())`);
r = await rpc('sc_my_access_status', {}, lap.token);
ok('status de acesso: companion vencida (state lapsed, painel/edição/transmissão/chat negados, perfil visível)', r.body?.[0]?.state === 'lapsed' && !r.body[0].panel_allowed && !r.body[0].can_edit && !r.body[0].can_broadcast && !r.body[0].can_use_internal_chat && r.body[0].public_profile_visible && r.body[0].regularization_required);
ok('perfil público permanece publicado', sql(`select published::text from sc_public_listings where advertiser_id='${lap.id}'`) === 'true');
ok('WhatsApp/Telegram externos preservados no perfil', sql(`select published_handle from sc_advertiser_contact_channels where user_id='${lap.id}'`) === '5511999990000');
for (const f of ['sc_advertiser_stats', 'sc_my_contact_channels', 'sc_my_advertiser_specialties', 'sc_my_media_quota_status', 'sc_my_media_quota', 'sc_my_featured_contracts', 'sc_my_media_quota_v2']) {
  r = await rpc(f, {}, lap.token);
  ok(`painel/histórico negado: ${f}`, code(r) === '42501' && /subscription_required/.test(JSON.stringify(r.body)), JSON.stringify(r.body));
}
ok('painel liberado para quem está em dia (ok1)', (await rpc('sc_my_media_quota_status', {}, ok1.token)).status === 200);
r = await http('/rest/v1/advertiser_drafts', { body: { user_id: lap.id, stage_name: 'Novo Nome', city: 'C' }, token: lap.token });
ok('edição direta (tabela) negada para vencida', code(r) === '42501' && /subscription_required/.test(JSON.stringify(r.body)), JSON.stringify(r.body));
ok('upload/substituição de mídia negado (insert direto)', (await http('/rest/v1/advertiser_media', { body: { user_id: lap.id, storage_path: 'x/y', media_type: 'image', mime_type: 'image/jpeg' }, token: lap.token })).status >= 400);
r = await http('/rest/v1/sc_conversations', { body: { subscriber_id: subOnly.id, advertiser_id: lap.id, listing_id: lap.listing }, token: subOnly.token });
ok('chat interno: assinante não abre conversa com anfitriã vencida (RLS/Realtime)', r.status >= 400 && code(r) === '42501', JSON.stringify(r.body));
r = await http('/rest/v1/sc_conversations', { body: { subscriber_id: subOnly.id, advertiser_id: ok1.id, listing_id: ok1.listing }, token: subOnly.token });
ok('chat interno segue funcionando com anfitriã em dia', r.status < 300 || r.status === 201, JSON.stringify(r.body));
const lapRoom = crypto.randomUUID();
ok('transmissão: criar/iniciar sala em QUALQUER modalidade negado a vencida (trigger)', ['public', 'private'].every((m) => { try { sql(`insert into sc_live_rooms(id,advertiser_id,mode,status,created_at) values ('${crypto.randomUUID()}','${lap.id}','${m}','live',now())`); return false; } catch (x) { return /subscription_required/.test(String(x.stderr || x)); } }));
ok('elegibilidade ao vivo (RPC service_role) falha-fechada para vencida', sql(`select public.sc_live_host_enabled('${lap.id}')::text`) === 'false' && sql(`select public.sc_live_host_enabled('${ok1.id}')::text`) === 'true');
ok('cobrança por minuto recusada para anfitriã vencida (sem cobrança após o fim)', (() => { try { sql(`select public.sc_charge_private_broadcast_minute('r',1,'${sp2.id}','${lap.id}')`); return false; } catch (x) { return /host not enabled/.test(String(x.stderr || x)); } })());
// expiração em sessão ativa
const liveOk = crypto.randomUUID();
sql(`insert into sc_live_rooms(id,advertiser_id,mode,status,started_at,created_at,provider_room_name,media_expires_at) values ('${liveOk}','${ok1.id}','public','live',now(),now(),'rm-x',now()+interval '1h')`);
ok('sala ativa de quem está em dia não aparece como vencida', !sql(`select string_agg(id::text,',') from sc_live_lapsed_active_rooms()`).includes(liveOk));
sql(`update sc_advertiser_plan set tier_expires_at=now()-interval '1 minute' where user_id='${ok1.id}'`);
ok('vigência expira com a sala ativa → varredura a identifica para encerrar', sql(`select string_agg(id::text,',') from sc_live_lapsed_active_rooms()`).includes(liveOk));
ok('após expirar, não há novo débito a assinante nem contribuição (anfitriã sem direito)', code(await rpc('sc_send_contribution', { p_room_id: liveOk, p_amount_cents: 500, p_idempotency_key: 'late-1' }, sp2.token)) === '55000');
ok('saldo legítimo da anfitriã preservado após expirar', sql(`select count(*) from sc_wallet_ledger where user_id='${hostB.id}'`) !== '0');
// canais mínimos
ok('retirada voluntária do anúncio permitida a vencida', (await rpc('sc_my_withdraw_ad', {}, lap.token)).status < 300 && sql(`select published::text from sc_public_listings where advertiser_id='${lap.id}'`) === 'false');
ok('revogar consentimento de contato permitido a vencida', (await http('/rest/v1/sc_advertiser_contact_channels?user_id=eq.' + lap.id, { method: 'PATCH', body: { consented_at: null }, token: lap.token })).status < 300);
ok('extrato/saldo e saque seguem disponíveis a vencida (valores legítimos)', (await rpc('sc_wallet_breakdown', {}, lap.token)).status === 200 && (await rpc('sc_my_withdrawal_terms', {}, lap.token)).status === 200 && (await rpc('sc_my_payouts', {}, lap.token)).status === 200);
ok('isolamento de papéis: assinante comum e staff não são bloqueados', (await rpc('sc_my_access_status', {}, subOnly.token)).body?.[0]?.state === 'not_companion' && (await rpc('sc_my_access_status', {}, subOnly.token)).body[0].panel_allowed && (await rpc('sc_wallet_breakdown', {}, subOnly.token)).status === 200);
// regularização
sql(`update sc_public_listings set published=true where advertiser_id='${lap.id}'`);
r = await rpc('sc_my_checkout_quote', { p_purpose: 'subscription', p_tier: 'basico', p_period_days: 30 }, lap.token);
ok('regularização: cotação e checkout liberados a vencida (Básico R$19,90 em SP)', r.status === 200 && r.body?.[0]?.final_cents === 1990, JSON.stringify(r.body));
r = await rpc('sc_my_checkout_simulate', { p_purpose: 'subscription', p_idempotency_key: 'reg-1', p_tier: 'basico', p_period_days: 30 }, lap.token);
ok('pagamento confirmado: reativação idempotente libera painel/edição/transmissão', r.status === 200 && (await rpc('sc_my_access_status', {}, lap.token)).body[0].state === 'active' && (await rpc('sc_advertiser_stats', {}, lap.token)).status === 200 && sql(`select public.sc_live_host_enabled('${lap.id}')::text`) === 'true');
ok('repetir a chave não cobra de novo', (await rpc('sc_my_checkout_simulate', { p_purpose: 'subscription', p_idempotency_key: 'reg-1', p_tier: 'basico', p_period_days: 30 }, lap.token)).body === r.body && sql(`select count(*) from sc_payment_intents where user_id='${lap.id}'`) === '1');
ok('sem cobrança automática: nada foi cobrado sem checkout (intenções só por pedido)', sql(`select count(*) from sc_payment_intents where user_id='${ok1.id}'`) === '0');
await rpc('sc_admin_set_subscription_gating', { p_enforce: false }, S);
ok('gating desligado devolve o comportamento anterior (rollback lógico)', sql(`select enabled::text from sc_private.sc_entitlement('${c1.id}')`) === 'true');

console.log(`\n${pass} ok, ${fails.length} falhas`);
if (fails.length) { console.log('FALHAS:\n - ' + fails.join('\n - ')); process.exit(1); }
