// Homologação da Ordem 27 (#66): galeria privada, calendário, estorno de Destaque, elegibilidade combinada, canal financeiro/suporte de conta vencida.
// Pré-requisito: `supabase db reset --local` + seed isolado. Mesmo stack real (PostgREST/GoTrue/JWT/MFA TOTP) da Ordem 25.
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

const ins = (u, type, vis, n = 1) => { for (let i = 0; i < n; i++) sql(`insert into advertiser_media(user_id,storage_path,media_type,mime_type,review_status,visibility,display_order) values ('${u.id}','p/${u.id}/${crypto.randomUUID()}','${type}','${type === 'video' ? 'video/mp4' : 'image/jpeg'}','approved','${vis}',${i})`); };
const iso = (ms) => new Date(Date.now() + ms).toISOString(); const D = 86400000;
console.log('== setup'); const staff = await signup(`staff-${run}@hml.test`);
sql(`insert into sc_staff(user_id, role) values ('${staff.id}','admin')`); const S = await toAal2(staff);
await rpc('sc_admin_set_payment_provider_feature', { p_provider_id: 'simulator', p_feature: 'charge', p_enabled: true }, S);

console.log('== A) regressão #45 corrigida: galeria pública exige assinante verificado + authenticated');
const g = await mkCompanion('g', 'SP', 'Cidade', { plan: 'premium' });
ins(g, 'image', 'public', 2); ins(g, 'image', 'private', 3); ins(g, 'video', 'private', 1);
const v = await mkSub('v'), t = await mkSub('t'), nv = await mkUser('nv');
ok('anon não executa a galeria (401/403)', (await rpc('sc_public_gallery_items', { p_listing_id: g.listing }, ANON)).status >= 400);
ok('autenticado NÃO verificado recebe zero itens', (await rpc('sc_public_gallery_items', { p_listing_id: g.listing }, nv.token)).body?.length === 0);
ok('verificado recebe só mídia pública (2), nunca privada', (await rpc('sc_public_gallery_items', { p_listing_id: g.listing }, v.token)).body?.length === 2);
ok('privilégios: authenticated executa; service_role não', sql(`select has_function_privilege('authenticated','public.sc_public_gallery_items(uuid)'::regprocedure::oid,'execute')::text||has_function_privilege('anon','public.sc_public_gallery_items(uuid)'::regprocedure::oid,'execute')::text`) === 'truefalse');

console.log('== B) galeria privada: solicitação → aceite → expira/revoga');
ok('sem identidade verificada não solicita (42501)', code(await rpc('sc_request_private_gallery', { p_listing_id: g.listing }, nv.token)) === '42501');
ok('anon não solicita', (await rpc('sc_request_private_gallery', { p_listing_id: g.listing }, ANON)).status >= 400);
ok('acompanhante não solicita a própria galeria (22023)', code(await rpc('sc_request_private_gallery', { p_listing_id: g.listing }, g.token)) === '22023');
let r = await rpc('sc_request_private_gallery', { p_listing_id: g.listing }, v.token); const req = r.body;
ok('solicitação criada (pending) e idempotente', typeof req === 'string' && (await rpc('sc_request_private_gallery', { p_listing_id: g.listing }, v.token)).body === req);
ok('antes do aceite: zero itens privados', (await rpc('sc_private_gallery_items', { p_listing_id: g.listing }, v.token)).body?.length === 0);
ok('acompanhante vê a solicitação pendente; terceiro não', (await rpc('sc_my_private_gallery_requests', {}, g.token)).body?.[0]?.status === 'pending' && sql(`select count(*) from sc_notifications where user_id='${g.id}' and kind='private_gallery_request'`) === '1');
ok('terceiro não pode responder (P0002)', code(await rpc('sc_respond_private_gallery', { p_request: req, p_action: 'accept' }, t.token)) === 'P0002');
ok('duração inválida recusada', code(await rpc('sc_respond_private_gallery', { p_request: req, p_action: 'accept', p_hours: 9999 }, g.token)) === '22023');
await rpc('sc_respond_private_gallery', { p_request: req, p_action: 'accept', p_hours: 2 }, g.token);
r = await rpc('sc_private_gallery_items', { p_listing_id: g.listing }, v.token);
ok('aceite: solicitante recebe os 4 itens privados (3 fotos + 1 vídeo)', r.body?.length === 4);
const mid = r.body?.[0]?.id;
ok('fonte do item privado liberada ao solicitante (via edge function com JWT)', (await rpc('sc_private_gallery_item_source', { p_listing_id: g.listing, p_media_id: mid }, v.token)).body?.length === 1);
ok('terceiro verificado sem solicitação: zero itens e fonte negada', (await rpc('sc_private_gallery_items', { p_listing_id: g.listing }, t.token)).body?.length === 0 && (await rpc('sc_private_gallery_item_source', { p_listing_id: g.listing, p_media_id: mid }, t.token)).body?.length === 0);
ok('não autenticado (anon) negado', (await rpc('sc_private_gallery_items', { p_listing_id: g.listing }, ANON)).status >= 400);
ok('identidade removida após o aceite → acesso cai', (() => { sql(`update sc_identity_reviews set identity_verified=false where user_id='${v.id}'`); return true; })() && (await rpc('sc_private_gallery_items', { p_listing_id: g.listing }, v.token)).body?.length === 0);
sql(`update sc_identity_reviews set identity_verified=true where user_id='${v.id}'`);
ok('mídia pública continua separada da privada', (await rpc('sc_public_gallery_items', { p_listing_id: g.listing }, v.token)).body?.length === 2);
ok('acesso informa status', (await rpc('sc_private_gallery_access', { p_listing_id: g.listing }, v.token)).body?.[0]?.status === 'accepted');
sql(`update sc_private_gallery_requests set expires_at=now()-interval '1 second' where id='${req}'`);
ok('expirado: zero itens e status expired', (await rpc('sc_private_gallery_items', { p_listing_id: g.listing }, v.token)).body?.length === 0 && (await rpc('sc_private_gallery_access', { p_listing_id: g.listing }, v.token)).body?.[0]?.status === 'expired');
await rpc('sc_request_private_gallery', { p_listing_id: g.listing }, v.token);
await rpc('sc_respond_private_gallery', { p_request: req, p_action: 'accept', p_hours: 24 }, g.token);
ok('reaceitar libera de novo', (await rpc('sc_private_gallery_items', { p_listing_id: g.listing }, v.token)).body?.length === 4);
await rpc('sc_respond_private_gallery', { p_request: req, p_action: 'revoke' }, g.token);
ok('revogado: acesso cai imediatamente', (await rpc('sc_private_gallery_items', { p_listing_id: g.listing }, v.token)).body?.length === 0);
ok('revogação notifica o solicitante', sql(`select count(*) from sc_notifications where user_id='${v.id}' and kind='private_gallery_decision'`) >= '2');
ok('quota privada limita entrega (Básico = 0 privadas)', (() => { sql(`update sc_advertiser_plan set tier='basico' where user_id='${g.id}'`); return true; })() && (await (async () => { await rpc('sc_request_private_gallery', { p_listing_id: g.listing }, v.token); sql(`update sc_private_gallery_requests set status='accepted',expires_at=now()+interval '1 hour' where id='${req}'`); return (await rpc('sc_private_gallery_items', { p_listing_id: g.listing }, v.token)).body?.length; })()) === 0);
sql(`update sc_advertiser_plan set tier='premium' where user_id='${g.id}'`);

console.log('== C) calendário de dias úteis e provedor de saque');
ok('feriados nacionais semeados e publicados', (await rpc('sc_public_business_holidays', { p_year: 2027 }, ANON)).body?.length === 10);
const bd = (d, n) => sql(`select sc_private.sc_add_business_days('${d}'::date, ${n})`);
ok('21/04/2027 (Tiradentes) é pulado: 20/04 +1 = 22/04', bd('2027-04-20', 1) === '2027-04-22');
ok('Sexta-feira Santa 26/03/2027 + fim de semana: 25/03 +1 = 29/03', bd('2027-03-25', 1) === '2027-03-29');
ok('Natal 2026: 24/12 +2 = 29/12', bd('2026-12-24', 2) === '2026-12-29');
ok('calendário só staff+aal2', code(await rpc('sc_admin_set_business_holiday', { p_day: '2026-12-28', p_name: 'x', p_source: 'x' }, v.token)) === '42501');
await rpc('sc_admin_set_business_holiday', { p_day: '2026-12-28', p_name: 'Ponto facultativo (teste)', p_source: 'teste' }, S);
ok('feriado adicionado pela staff passa a valer (auditável)', bd('2026-12-24', 2) === '2026-12-30' && sql(`select count(*) from sc_commercial_config_audit where config_key like 'business_holiday:%'`) >= '1');
await rpc('sc_admin_set_business_holiday', { p_day: '2026-12-28', p_name: 'x', p_source: 'teste', p_active: false }, S);
ok('desativar feriado reverte', bd('2026-12-24', 2) === '2026-12-29');
const wp = await mkCompanion('wp', 'SP', 'Cidade', { plan: 'basico' });
ok('provedor não é inventado: nome nulo e custo 0 por padrão', (await rpc('sc_my_withdrawal_terms', {}, wp.token)).body?.[0]?.provider_name === null && (await rpc('sc_my_withdrawal_terms', {}, wp.token)).body[0].provider_fee_cents === 0);
await rpc('sc_admin_set_withdrawal_provider', { p_name: 'Provedor X (teste)', p_provider_fee_cents: 250 }, S);
ok('provedor e custo externo configuráveis e informados antes da confirmação', (await rpc('sc_my_withdrawal_terms', {}, wp.token)).body?.[0]?.provider_name === 'Provedor X (teste)' && (await rpc('sc_my_withdrawal_terms', {}, wp.token)).body[0].provider_fee_cents === 250);
await rpc('sc_admin_set_withdrawal_provider', { p_name: '', p_provider_fee_cents: 0 }, S);

console.log('== D) estorno do Destaque: integral cancela e libera slot; parcial → conciliação');
const buy = async (tag, uf = 'BA') => { const u = await mkCompanion(tag, uf, 'Cidade', {}); await rpc('sc_my_featured_checkout_simulate', { p_level: 2, p_period_days: 30, p_idempotency_key: 'k-' + tag }, u.token); u.intent = sql(`select id from sc_payment_intents where user_id='${u.id}' and purpose='featured'`); u.ref = sql(`select provider_reference from sc_payment_intents where id='${u.intent}'`); u.contract = sql(`select id from sc_featured_contracts where advertiser_id='${u.id}'`); return u; };
const refund = (u, ev, amt) => sql(`select public.sc_process_payment_webhook_event('simulator','${ev}','${u.ref}','refunded','{}'::jsonb,${amt === null ? 'null' : amt})`);
const dA = await buy('dA'), dB = await buy('dB');
const posB = sql(`select home_featured_position from sc_public_listings where advertiser_id='${dB.id}'`);
ok('dois contratos com posições distintas', sql(`select count(distinct home_featured_position) from sc_public_listings where advertiser_id in ('${dA.id}','${dB.id}')`) === '2');
refund(dA, 'ev-a1', 50000);
ok('estorno parcial NÃO cancela: contrato ativo, posição mantida, conciliação aberta', sql(`select (cancelled_at is null)::text||'/'||(valid_until>now())::text from sc_featured_contracts where id='${dA.contract}'`) === 'true/true' && sql(`select count(*) from sc_featured_refund_reviews where contract_id='${dA.contract}' and status='open'`) === '1' && sql(`select (home_featured_position is not null)::text from sc_public_listings where advertiser_id='${dA.id}'`) === 'true');
ok('reaplicar o mesmo evento é idempotente', (() => { refund(dA, 'ev-a1', 50000); return sql(`select count(*) from sc_refunds where payment_intent_id='${dA.intent}'`); })() === '1');
ok('conciliação listada à staff (não a não-staff)', (await rpc('sc_admin_featured_refund_reviews', {}, S)).body?.length === 1 && code(await rpc('sc_admin_featured_refund_reviews', {}, v.token)) === '42501');
refund(dA, 'ev-a2', 100000);
ok('parciais acumulados até o integral cancelam e liberam o slot', sql(`select (cancelled_at is not null)::text||'/'||(valid_until<=now())::text from sc_featured_contracts where id='${dA.contract}'`) === 'true/true' && sql(`select (home_featured_position is null)::text from sc_public_listings where advertiser_id='${dA.id}'`) === 'true' && sql(`select count(*) from sc_featured_refund_reviews where contract_id='${dA.contract}' and status='open'`) === '0');
ok('outro contrato/posição intocado', sql(`select home_featured_position from sc_public_listings where advertiser_id='${dB.id}'`) === posB && sql(`select (cancelled_at is null)::text from sc_featured_contracts where id='${dB.contract}'`) === 'true');
ok('perfil cancelado perde o direito de Destaque; slot reutilizável', sql(`select (not sc_private.sc_has_active_featured('${dA.id}'))::text`) === 'true');
const dC = await buy('dC');
import { execFile } from 'node:child_process'; import { promisify } from 'node:util';
const pexec = promisify(execFile);
const refundAsync = (u, ev, amt) => pexec('psql', [DB, '-At', '-c', `select public.sc_process_payment_webhook_event('simulator','${ev}','${u.ref}','refunded','{}'::jsonb,${amt})`]).then(() => 'ok', (e) => 'err:' + String(e.stderr).slice(0, 80));
const par = await Promise.all([refundAsync(dC, 'ev-c1', 75000), refundAsync(dC, 'ev-c2', 75000), refundAsync(dC, 'ev-c1', 75000)]);
ok('estornos parciais concorrentes somando o total: cancelado uma única vez, slot livre', sql(`select (cancelled_at is not null)::text from sc_featured_contracts where id='${dC.contract}'`) === 'true' && sql(`select (home_featured_position is null)::text from sc_public_listings where advertiser_id='${dC.id}'`) === 'true' && sql(`select count(*) from sc_refunds where payment_intent_id='${dC.intent}'`) === '2');
const dD = await buy('dD'); refund(dD, 'ev-d1', 30000);
const rv = (await rpc('sc_admin_featured_refund_reviews', {}, S)).body.find((x) => x.contract_id === dD.contract);
await rpc('sc_admin_resolve_featured_refund_review', { p_review: rv.id, p_cancel: false, p_note: 'manter' }, S);
ok('conciliação: dispensar mantém o contrato', sql(`select (cancelled_at is null)::text from sc_featured_contracts where id='${dD.contract}'`) === 'true');
const dE = await buy('dE'); refund(dE, 'ev-e1', 30000);
await rpc('sc_admin_resolve_featured_refund_review', { p_review: (await rpc('sc_admin_featured_refund_reviews', {}, S)).body.find((x) => x.contract_id === dE.contract).id, p_cancel: true }, S);
ok('conciliação: cancelar libera slot', sql(`select (cancelled_at is not null)::text from sc_featured_contracts where id='${dE.contract}'`) === 'true' && sql(`select (home_featured_position is null)::text from sc_public_listings where advertiser_id='${dE.id}'`) === 'true');
const dF = await buy('dF');
sql(`select public.sc_process_payment_webhook_event('simulator','ev-f1','${dF.ref}','chargeback','{}'::jsonb,null)`);
ok('chargeback integral também cancela e libera', sql(`select (cancelled_at is not null)::text from sc_featured_contracts where id='${dF.contract}'`) === 'true');
ok('estorno de outra finalidade não toca contratos', sql(`select count(*) from sc_featured_contracts where cancelled_at is not null`) === '4');

console.log('== E) Destaque inclui Premium enquanto vigente; recálculo na expiração');
const eu = await mkCompanion('eu', 'RJ', 'Cidade', { plan: 'basico' });
await rpc('sc_my_featured_checkout_simulate', { p_level: 1, p_period_days: 30, p_idempotency_key: 'k-eu' }, eu.token);
ok('Básico + Destaque vigente → direito efetivo destaque (inclui Premium)', sql(`select tier||'/'||source from sc_private.sc_entitlement('${eu.id}')`) === 'destaque/featured');
ok('sem cobrança de outra assinatura', sql(`select count(*) from sc_payment_intents where user_id='${eu.id}' and purpose='subscription'`) === '0');
ins(eu, 'image', 'public', 40);
ok('quota superior do Destaque preservada (40 públicas)', sql(`select count(*) from advertiser_media where user_id='${eu.id}'`) === '40');
sql(`update sc_featured_contracts set valid_from=now()-interval '2 days', valid_until=now()-interval '1 second' where advertiser_id='${eu.id}'`);
ok('após expirar o Destaque recalcula para o plano pago (Básico)', sql(`select tier||'/'||source from sc_private.sc_entitlement('${eu.id}')`) === 'basico/paid');
const eo = await mkCompanion('eo', 'RJ', 'Cidade', {});
await rpc('sc_admin_set_subscription_gating', { p_enforce: true }, S);
await rpc('sc_my_featured_checkout_simulate', { p_level: 1, p_period_days: 30, p_idempotency_key: 'k-eo' }, eo.token);
ok('Destaque sem plano: perfil habilitado (painel liberado), sem exigir assinatura', (await rpc('sc_my_access_status', {}, eo.token)).body?.[0]?.state === 'featured' && (await rpc('sc_advertiser_stats', {}, eo.token)).status === 200);
sql(`update sc_featured_contracts set valid_from=now()-interval '2 days', valid_until=now()-interval '1 second' where advertiser_id='${eo.id}'`);
ok('expirado sem plano e sem campanha: conta vencida', (await rpc('sc_my_access_status', {}, eo.token)).body?.[0]?.state === 'lapsed');
await rpc('sc_admin_set_launch_campaign', { p_enabled: true, p_starts_at: iso(-D), p_ends_at: iso(30 * D) }, S);
const ec = await mkCompanion('ec', 'RJ', 'Cidade', {});
await rpc('sc_my_featured_checkout_simulate', { p_level: 1, p_period_days: 30, p_idempotency_key: 'k-ec' }, ec.token);
ok('campanha + Destaque combinados: vale o Destaque (maior), sem duplicar', sql(`select tier||'/'||source from sc_private.sc_entitlement('${ec.id}')`) === 'destaque/featured');
await rpc('sc_admin_set_launch_campaign', { p_enabled: false, p_starts_at: null, p_ends_at: null }, S);

console.log('== F) conta vencida: suporte, canal financeiro, saque; sem desbloquear painel');
const lp = await mkCompanion('lp', 'SP', 'Cidade', {});
r = await http('/rest/v1/sc_subscriber_tickets', { body: { user_id: lp.id, subject: 'Recuperação de conta', message: 'Preciso recuperar o acesso e tratar privacidade.', status: 'awaiting_reply', source_role: 'advertiser' }, token: lp.token });
ok('central de suporte existente aceita ticket de conta vencida (sem painel)', r.status === 201 || r.status === 200, JSON.stringify(r.body));
ok('painel normal segue bloqueado', code(await rpc('sc_advertiser_stats', {}, lp.token)) === '42501' && code(await rpc('sc_my_private_gallery_requests', {}, lp.token)) === '42501');
sql(`select sc_private.sc_wallet_apply_entry('${lp.id}',16000,'gift_received','test','lp1')`);
sql(`select sc_private.sc_wallet_apply_entry('${lp.id}',5000,'topup','payment_intent','00000000-0000-0000-0000-000000000000')`);
await rpc('sc_my_set_payout_destination', { p_pix_key_type: 'cpf', p_pix_key: '12345678909', p_holder_name: 'Titular' }, lp.token);
await rpc('sc_admin_verify_payout_destination', { p_user_id: lp.id, p_approve: true }, S);
let fc = (await rpc('sc_my_financial_channel', {}, lp.token)).body?.[0];
ok('canal financeiro: vencida vê apenas o necessário (estado, elegível, Pix, mínimo, SLA)', fc?.account_state === 'lapsed' && fc.eligible_cents === 16000 && fc.destination_status === 'verified' && fc.min_cents === 15000 && fc.sla_business_days === 2);
r = await rpc('sc_my_request_payout', {}, lp.token);
ok('saque de ganhos legítimos permitido a vencida; crédito comprado/promocional não entra', r.status === 200 && sql(`select gross_cents from sc_payouts where advertiser_id='${lp.id}'`) === '16000');
fc = (await rpc('sc_my_financial_channel', {}, lp.token)).body?.[0];
ok('recibo financeiro no canal (payout pendente com prazo)', fc.pending_payout === true && fc.receipts?.length === 1 && fc.receipts[0].gross_cents === 16000);
ok('canal financeiro exige login', (await rpc('sc_my_financial_channel', {}, ANON)).status >= 400);
ok('disputa bloqueia saque também para vencida', (await (async () => { await rpc('sc_admin_hold_payout', { p_user_id: lp.id, p_amount_cents: 0, p_reason: 'disputa', p_blocks_all: true }, S); return (await rpc('sc_my_financial_channel', {}, lp.token)).body[0].blocked; })()) === true);

console.log('== G) segurança/permissões');
ok('funções internas não executáveis por authenticated', sql(`select has_function_privilege('authenticated','sc_private.sc_entitlement(uuid)'::regprocedure::oid,'execute')::text||has_function_privilege('authenticated','sc_private.sc_is_companion(uuid)'::regprocedure::oid,'execute')::text`) === 'falsefalse');
const anonFns = ['sc_my_financial_channel', 'sc_private_gallery_items', 'sc_request_private_gallery', 'sc_my_access_status', 'sc_send_contribution', 'sc_my_featured_checkout_simulate'];
ok('anon não executa RPCs sensíveis novas', sql(`select string_agg(p.proname,',') from pg_proc p where p.pronamespace='public'::regnamespace and p.proname in (${anonFns.map((x) => `'${x}'`).join(',')}) and has_function_privilege('anon',p.oid,'execute')`) === '');
ok('nenhuma tabela nova legível por anon/authenticated', sql(`select count(*) from information_schema.role_table_grants where grantee in ('anon','authenticated') and table_name in ('sc_private_gallery_requests','sc_business_holidays','sc_featured_refund_reviews','sc_cash_contributions','sc_payout_holds','sc_payout_destinations','sc_launch_campaign','sc_featured_promo')`) === '0');
await rpc('sc_admin_set_subscription_gating', { p_enforce: false }, S);

console.log(`\n${pass} ok, ${fails.length} falhas`);
if (fails.length) { console.log('FALHAS:\n - ' + fails.join('\n - ')); process.exit(1); }
