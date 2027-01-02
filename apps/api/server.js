import http from 'node:http';
import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { routePayments } from './payments-gateway.mjs';
import * as revantPay from './providers/revant_pay.mjs';
import { createEmailNotices } from './email-notices.mjs';
import { AccessToken, ParticipantInfo_State, RoomServiceClient, TrackSource, TwirpError } from 'livekit-server-sdk';

// Independent service. Do not deploy without HTTPS, rate limits, and provider review.
// Media runs only with a configured LiveKit project.
const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_PUBLISHABLE_KEY, PORT = '8080', CORS_ORIGIN } = process.env;
if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY || !CORS_ORIGIN) throw new Error('Missing server configuration');
// CORS_ORIGIN: uma ou mais origens exatas separadas por vírgula. Sem curinga e sem sufixo: uma
// entrada malformada impede a inicialização, em vez de liberar ou bloquear origens em silêncio.
const allowedOrigins = new Set(CORS_ORIGIN.split(',').map(value => value.trim()).filter(Boolean));
for (const value of allowedOrigins) {
 if (!/^https?:\/\//.test(value) || value.includes('*') || !URL.canParse(value) || new URL(value).origin !== value) throw new Error('Invalid CORS_ORIGIN entry');
}
if (!allowedOrigins.size) throw new Error('Missing server configuration');
// Devolve a origem de quem chamou somente quando ela está na lista; caso contrário, nenhum cabeçalho.
const corsHeaders = req => allowedOrigins.has(req.headers.origin) ? { 'access-control-allow-origin': req.headers.origin, vary: 'Origin' } : { vary: 'Origin' };
const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
// Per-request client scoped to the caller's own JWT (not the service role), so that database-side
// auth.uid()/RLS behave as that user, never as the server. SUPABASE_PUBLISHABLE_KEY is the
// anon/publishable project key — not a secret, safe to configure (it is already embedded
// client-side in index.html). Used only by RPCs that are written to run under auth.uid(); every
// other table operation in this file keeps using the service-role `db` client, same as before.
function userClient(token) {
 if (!SUPABASE_PUBLISHABLE_KEY) throw new Error('Missing SUPABASE_PUBLISHABLE_KEY configuration');
 return createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, { global: { headers: { Authorization: `Bearer ${token}` } }, auth: { persistSession: false, autoRefreshToken: false } });
}
const send = (res, status, value) => { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...corsHeaders(res.req) }); res.end(JSON.stringify(value)); };
const fail = (res, status, message) => send(res, status, { error: message });
async function userFrom(req) {
 const token = /^Bearer (.+)$/.exec(req.headers.authorization || '')?.[1];
 if (!token) return null;
 const { data, error } = await db.auth.getUser(token);
 return error ? null : data.user;
}
async function verified(id) {
 const { data, error } = await db.from('sc_identity_reviews').select('age_verified,identity_verified,verified_at').eq('user_id', id).maybeSingle();
 if (error) throw error;
 return Boolean(data?.age_verified && data?.identity_verified && data?.verified_at);
}
async function advertiserEligible(id) {
 if (!(await verified(id))) return false;
 // Ordem 25: sem assinatura/campanha/Destaque vigente a anfitriã não transmite em nenhuma modalidade
 // (criação, início, retomada, token de publicação e novas sessões pagas). Fail-closed em erro.
 const { data: enabled, error: enabledError } = await db.rpc('sc_live_host_enabled', { p_user: id });
 if (enabledError || enabled !== true) return false;
 const { data, error } = await db.from('advertiser_applications').select('status').eq('user_id', id).eq('status','approved').limit(1);
 if (error) throw error;
 return data.length > 0;
}
async function body(req) {
 let s = '';
 for await (const chunk of req) { s += chunk; if (s.length > 4096) throw new Error('Payload too large'); }
 return JSON.parse(s || '{}');
}
// Returns the exact body bytes as a Buffer — required for HMAC verification. Accumulating
// chunks as a JS string (`s += chunk`) would decode each chunk to UTF-8 independently before
// concatenation, corrupting any multi-byte character split across a chunk boundary and silently
// breaking signature verification on an otherwise-valid webhook. Buffer.concat avoids that.
async function rawBody(req) {
 const chunks = [];
 let total = 0;
 for await (const chunk of req) {
  total += chunk.length;
  if (total > 16384) throw new Error('Payload too large');
  chunks.push(chunk);
 }
 return Buffer.concat(chunks);
}
const uuid = x => typeof x === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(x);
const { LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET } = process.env;
const mediaEnabled = Boolean(LIVEKIT_URL?.startsWith('wss://') && LIVEKIT_API_KEY && LIVEKIT_API_SECRET);
const provider = mediaEnabled ? new RoomServiceClient(LIVEKIT_URL.replace(/^wss:/,'https:'),LIVEKIT_API_KEY,LIVEKIT_API_SECRET) : null;

// --- ProntoID verification (issue #28) -------------------------------------------------------
// Off by default. Feature flag AND sandbox flag are both required so a stray env change cannot
// trigger real (billed) provider calls on its own — enabling real calls is a separate, later
// authorization, not part of this delivery. Neither flag nor the credentials below are used by
// verified()/advertiserEligible(): this pipeline does not feed any existing access gate yet.
const {
 PRONTOID_FEATURE_ENABLED, PRONTOID_SANDBOX,
 PRONTOID_AGE_API_URL, PRONTOID_AGE_API_KEY, PRONTOID_AGE_API_SECRET, PRONTOID_AGE_WEBHOOK_SECRET,
 PRONTOID_AGE_PLATFORM_ID, PRONTOID_AGE_MONTHLY_FREE_LIMIT,
 PRONTOID_KYC_API_URL, PRONTOID_KYC_API_KEY, PRONTOID_KYC_API_SECRET, PRONTOID_KYC_WEBHOOK_SECRET,
 PRONTOID_KYC_SIGNATURE_CONFIRMED, PRONTOID_KYC_MONTHLY_CAP, PRONTOID_TRIAL_EXPIRES_AT,
} = process.env;
const prontoidEnabled = PRONTOID_FEATURE_ENABLED === 'true' && PRONTOID_SANDBOX === 'true';
const looksLikeLiveKycKey = key => typeof key === 'string' && /^(pk|sk)_live_/.test(key);
if (prontoidEnabled && (looksLikeLiveKycKey(PRONTOID_KYC_API_KEY) || looksLikeLiveKycKey(PRONTOID_KYC_API_SECRET))) {
 throw new Error('PRONTOID_SANDBOX=true requires test-mode KYC credentials (pk_test_/sk_test_), not live keys');
}
// Documented free allowance is 100 age verifications/month (billed only on a completed, passed
// result — failed/abandoned attempts are not counted, per the provider's docs). KYC has no
// documented free tier at all, so its cap defaults to 0 (disabled) until Max sets an explicit
// value — "no automatic overage" applies to both services, not just the one with a free quota.
// These are the values apps/api is configured with; they are synced into the database's own
// protected config table (sc_prontoid_quota_config) before each session request, and it is that
// table — never a caller-supplied value — that sc_create_prontoid_session() actually enforces
// (see prontoidSyncQuotaConfig below and the integrator correction on #28/PR #33).
const prontoidAgeMonthlyFreeLimit = Number.isFinite(Number(PRONTOID_AGE_MONTHLY_FREE_LIMIT)) ? Number(PRONTOID_AGE_MONTHLY_FREE_LIMIT) : 100;
const prontoidKycMonthlyCap = Number.isFinite(Number(PRONTOID_KYC_MONTHLY_CAP)) ? Number(PRONTOID_KYC_MONTHLY_CAP) : 0;
// 14-day trial window (#28 follow-up): once PRONTOID_FEATURE_ENABLED is on, a configured,
// real expiration timestamp is required before any NEW verification session can be created —
// unset/unparsable is treated as already expired (fails closed), so the feature can never be
// left silently open-ended just because someone forgot to set a cutoff. No auto-renewal: this
// value is never advanced by code, only by Max editing the env var. Previously created results
// (sc_my_prontoid_status/sc_admin_prontoid_status) and the two webhook endpoints are never
// gated by this — only new session creation is blocked, so in-flight attempts can still resolve
// and the unrelated manual verification flow is entirely unaffected.
const prontoidTrialExpiresAtMs = PRONTOID_TRIAL_EXPIRES_AT ? Date.parse(PRONTOID_TRIAL_EXPIRES_AT) : NaN;
function prontoidTrialExpired() {
 return !(Number.isFinite(prontoidTrialExpiresAtMs) && Date.now() < prontoidTrialExpiresAtMs);
}
function verifyProntoSignature(secret, rawBodyBuffer, signatureHeader) {
 if (!secret || !signatureHeader || typeof signatureHeader !== 'string') return false;
 const expected = crypto.createHmac('sha256', secret).update(rawBodyBuffer).digest('hex');
 const expectedBuf = Buffer.from(expected, 'utf8');
 const givenBuf = Buffer.from(signatureHeader, 'utf8');
 if (expectedBuf.length !== givenBuf.length) return false;
 return crypto.timingSafeEqual(expectedBuf, givenBuf);
}
async function prontoidCreateAgeSession(clientReference, state) {
 if (!PRONTOID_AGE_API_KEY || !PRONTOID_AGE_API_SECRET) throw Object.assign(new Error('ProntoID age credentials not configured'), { status: 0 });
 const res = await fetch(PRONTOID_AGE_API_URL, {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'X-API-Key': PRONTOID_AGE_API_KEY, 'X-API-Secret': PRONTOID_AGE_API_SECRET },
  body: JSON.stringify({ client_reference: clientReference, state }),
 });
 const data = await res.json().catch(() => ({}));
 if (!res.ok || !data.success) throw Object.assign(new Error('ProntoID age session creation failed'), { status: res.status });
 return data;
}
async function prontoidCreateKycSession(clientReference, state) {
 if (!PRONTOID_KYC_API_KEY || !PRONTOID_KYC_API_SECRET) throw Object.assign(new Error('ProntoID KYC credentials not configured'), { status: 0 });
 const res = await fetch(PRONTOID_KYC_API_URL, {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'X-API-Key': PRONTOID_KYC_API_KEY, 'X-API-Secret': PRONTOID_KYC_API_SECRET },
  body: JSON.stringify({ client_reference: clientReference, state }),
 });
 const data = await res.json().catch(() => ({}));
 if (!res.ok || !data.success) throw Object.assign(new Error('ProntoID KYC session creation failed'), { status: res.status });
 return data;
}
// Writes the currently configured monthly cap into the database's own protected config table
// (RLS enabled, no grants to anon/authenticated — only this service-role write, never a caller,
// can set it), which sc_create_prontoid_session() reads and enforces itself. This is the fix for
// the integrator-flagged authorization bug: the cap used to be a plain RPC argument
// (p_monthly_cap), so any authenticated user could call the RPC directly with their own
// Supabase JWT and simply pass whatever limit they wanted, defeating it entirely. Idempotent;
// safe to call before every session reservation.
async function prontoidSyncQuotaConfig(kind, monthlyCap) {
 const { error } = await db.from('sc_prontoid_quota_config').upsert({ kind, monthly_cap: monthlyCap }, { onConflict: 'kind' });
 if (error) throw error;
}
async function createProntoidSession(res, user, kind) {
 // Fast path only: cap<=0 is a static config value (no DB read), so no concurrent request can
 // race it — safe to reject before ever touching the provider. The actual quota
 // *reservation* against concurrent and merely-pending attempts (not just confirmed approvals)
 // happens atomically inside sc_create_prontoid_session() itself, under a row lock, in the same
 // transaction as the pending-session insert (integrator correction: the previous "count
 // approved rows, then decide" check was two separate round trips — two concurrent requests
 // could both read "under cap" and both proceed, exceeding it).
 const cap = kind === 'subscriber_age' ? prontoidAgeMonthlyFreeLimit : prontoidKycMonthlyCap;
 if (cap <= 0) {
  return fail(res, 503, 'Limite mensal de verificações automáticas atingido. Tente novamente no próximo mês ou use a verificação manual.');
 }
 await prontoidSyncQuotaConfig(kind, cap);
 // Correction (#28, security review before activation, 27/12/2026): this now runs on the
 // service-role client `db`, not userClient(token). Previously it ran as the calling user's own
 // JWT (so auth.uid() would resolve inside the RPC) — but that meant any authenticated user could
 // call the RPC directly with their own JWT, outside apps/api entirely, and reserve a quota slot
 // without ever completing a real verification: enough, in a loop, to exhaust the whole platform's
 // monthly cap. The RPC now requires auth.role() = 'service_role' (a claim only the service role
 // key can produce) and takes the user id explicitly, since a service-role call carries no uid of
 // its own. `user` here is already validated by userFrom(req) before handleProntoid is reached.
 const { data, error } = await db.rpc('sc_create_prontoid_session', { p_kind: kind, p_user_id: user.id });
 if (error) {
  if (error.message?.includes('session already pending')) return fail(res, 409, 'Já existe uma verificação em andamento.');
  if (error.message?.includes('already verified')) return fail(res, 409, 'Verificação já concluída.');
  if (error.message?.includes('monthly quota reached')) return fail(res, 503, 'Limite mensal de verificações automáticas atingido. Tente novamente no próximo mês ou use a verificação manual.');
  if (error.code === '42501') return fail(res, 403, 'Not authorized');
  throw error;
 }
 const session = data[0];
 let providerResult;
 try {
  providerResult = kind === 'subscriber_age'
   ? await prontoidCreateAgeSession(session.client_reference, session.state)
   : await prontoidCreateKycSession(session.client_reference, session.state);
 } catch (providerError) {
  // Roll the reserved attempt back so it does not block a retry as a false "duplicate attempt".
  // This write stays on the service-role client: there is no RLS policy letting a user update
  // their own row directly, by design (see migration) — every write goes through here or a
  // security-definer function.
  await db.from('sc_prontoid_verifications').update({ status: 'expired', updated_at: new Date().toISOString() }).eq('id', session.id).eq('status', 'pending');
  console.error('ProntoID session creation failure', providerError.status || providerError.message);
  return fail(res, 502, 'Falha ao iniciar a verificação com o provedor.');
 }
 const providerToken = kind === 'subscriber_age' ? providerResult.verification_token : providerResult.request_id;
 const { error: updateError } = await db.from('sc_prontoid_verifications').update({ provider_token: providerToken }).eq('id', session.id).eq('status', 'pending');
 if (updateError) throw updateError;
 return send(res, 201, {
  id: session.id,
  kind,
  expiresAt: session.expires_at,
  // Age API docs are inconsistent about whether verification_url is returned; built here from
  // the documented redirect pattern as a fallback. Unconfirmed against a real sandbox response —
  // verify before wiring the frontend (see PR/issue notes).
  verificationUrl: providerResult.verification_url
   ?? (kind === 'subscriber_age' ? `https://verify.prontoid.com/api/open_platform_session.php?verification_token=${encodeURIComponent(providerResult.verification_token)}` : null),
 });
}
async function handleProntoidAgeWebhook(req, res) {
 if (!prontoidEnabled) return fail(res, 404, 'Not found');
 const raw = await rawBody(req);
 if (!verifyProntoSignature(PRONTOID_AGE_WEBHOOK_SECRET, raw, req.headers['x-pronto-signature'])) return fail(res, 401, 'Invalid signature');
 let payload;
 try { payload = JSON.parse(raw.toString('utf8')); } catch { return fail(res, 400, 'Invalid JSON'); }
 const obj = payload?.data?.object;
 const eventId = payload?.id;
 if (!eventId || !obj?.verification_token || !obj?.state) return fail(res, 400, 'Malformed payload');
 const { data: row, error } = await db.from('sc_prontoid_verifications')
  .select('id,status,state,expires_at')
  .eq('provider_token', obj.verification_token)
  .eq('kind', 'subscriber_age')
  .maybeSingle();
 if (error) throw error;
 // Unknown token or state mismatch: acknowledge without revealing which, never apply anything.
 if (!row || row.state !== obj.state) return send(res, 200, { ok: true });
 if (row.status !== 'pending') return send(res, 200, { ok: true });
 if (Date.parse(row.expires_at) <= Date.now()) {
  await db.from('sc_prontoid_verifications').update({ status: 'expired', updated_at: new Date().toISOString() }).eq('id', row.id).eq('status', 'pending');
  return send(res, 200, { ok: true });
 }
 // is_authentic is documented as "document + liveness checks passed" — the age API exposes no
 // separate liveness-only field, so this is the only real liveness evidence it gives us. Mapped
 // directly (never inferred beyond what the field already documents) into liveness_passed, which
 // the frontend requires to be true before it will show the age result as confirmed.
 const authenticityPassed = obj.is_authentic === true;
 const livenessPassed = authenticityPassed;
 // Defense in depth: only approve an event that actually matches our configured adult threshold
 // and (when we know it) our own platform. A mismatch here means something is misconfigured on
 // the provider side or the event does not really belong to this integration — never approve on it.
 const minimumAgeOk = obj.minimum_age === 18;
 const platformOk = !PRONTOID_AGE_PLATFORM_ID || obj.platform_id === PRONTOID_AGE_PLATFORM_ID;
 let nextStatus = 'inconclusive';
 if (payload.type === 'age_verification.succeeded' && obj.verification_status === 'complete' && obj.is_adult === true && authenticityPassed && minimumAgeOk && platformOk) nextStatus = 'approved';
 else if (payload.type === 'age_verification.failed' || obj.is_adult === false) nextStatus = 'rejected';
 const patch = {
  status: nextStatus,
  age_verified: nextStatus === 'approved',
  liveness_passed: livenessPassed,
  authenticity_passed: authenticityPassed,
  age_value: Number.isInteger(obj.age) ? obj.age : null,
  provider_event_id: eventId,
  completed_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
 };
 try {
  const { error: applyError } = await db.from('sc_prontoid_verifications')
   .update(patch)
   .eq('id', row.id).eq('status', 'pending');
  if (applyError) {
   if (applyError.code === '23505') return send(res, 200, { ok: true }); // same event applied concurrently
   throw applyError;
  }
 } catch (writeError) {
  // The age API does not retry a failed webhook delivery — if the write genuinely fails here,
  // there is no second chance from the provider. Per their own guidance ("record the payload
  // durably if the database write fails"), log enough to manually reconcile and still
  // acknowledge, since returning an error cannot trigger a retry that will never come. Never log
  // obj.verification_token (the provider's own correlation secret for this attempt) or any other
  // raw payload field — row.id is our own internal identifier and is already enough to look the
  // attempt up directly in sc_prontoid_verifications for reconciliation.
  console.error('PRONTOID_AGE_WEBHOOK_RECOVERY_NEEDED', JSON.stringify({ rowId: row.id, eventId, ...patch }));
  return send(res, 200, { ok: true });
 }
 return send(res, 200, { ok: true });
}
async function handleProntoidKycWebhook(req, res) {
 if (!prontoidEnabled) return fail(res, 404, 'Not found');
 // ProntoID's KYC docs do not document how the webhook signature is computed (unlike age
 // verification's documented X-Pronto-Signature scheme). Per the issue, never accept an
 // unauthenticated callback: this path stays hard-disabled until the scheme is confirmed with
 // the provider and that confirmation is recorded by setting this flag explicitly.
 if (PRONTOID_KYC_SIGNATURE_CONFIRMED !== 'true') return fail(res, 503, 'KYC webhook signature scheme not confirmed with provider yet.');
 const raw = await rawBody(req);
 if (!verifyProntoSignature(PRONTOID_KYC_WEBHOOK_SECRET, raw, req.headers['x-pronto-signature'])) return fail(res, 401, 'Invalid signature');
 let payload;
 try { payload = JSON.parse(raw.toString('utf8')); } catch { return fail(res, 400, 'Invalid JSON'); }
 const requestId = payload?.request_id;
 const state = payload?.state;
 if (!requestId || !state || !payload?.status) return fail(res, 400, 'Malformed payload');
 const { data: row, error } = await db.from('sc_prontoid_verifications')
  .select('id,status,state,expires_at')
  .eq('provider_token', requestId)
  .eq('kind', 'companion_kyc')
  .maybeSingle();
 if (error) throw error;
 if (!row || row.state !== state) return send(res, 200, { ok: true });
 if (row.status !== 'pending') return send(res, 200, { ok: true }); // terminal already — idempotent no-op, incl. provider retries
 if (payload.status === 'pending_review') return send(res, 200, { ok: true }); // not terminal; wait for a later delivery
 if (Date.parse(row.expires_at) <= Date.now()) {
  await db.from('sc_prontoid_verifications').update({ status: 'expired', updated_at: new Date().toISOString() }).eq('id', row.id).eq('status', 'pending');
  return send(res, 200, { ok: true });
 }
 const checks = payload.checks && typeof payload.checks === 'object' ? payload.checks : {};
 // Integrator correction: require all FOUR configured checks explicitly, not merely whichever
 // ones happen to be present. liveness_check/face_match are only sent on Premium+ tiers per the
 // provider's own service-tier table — a Basic-tier response simply omits them, and the previous
 // logic treated that omission as "nothing to fail", which could approve a KYC result with no
 // liveness or face-match evidence at all. Any missing or non-"passed" required check now blocks
 // approval outright.
 const REQUIRED_KYC_CHECKS = ['identity_verification', 'age_verification', 'liveness_check', 'face_match'];
 const allRequiredChecksPassed = REQUIRED_KYC_CHECKS.every(key => checks[key] === 'passed');
 const identityVerified = checks.identity_verification === 'passed';
 const ageVerified = 'age_verification' in checks ? checks.age_verification === 'passed' : null;
 const livenessPassed = 'liveness_check' in checks ? checks.liveness_check === 'passed' : null;
 const faceMatchPassed = 'face_match' in checks ? checks.face_match === 'passed' : null;
 let nextStatus = 'inconclusive';
 if (payload.status === 'approved' && allRequiredChecksPassed) nextStatus = 'approved';
 else if (payload.status === 'rejected') nextStatus = 'rejected';
 const { error: applyError } = await db.from('sc_prontoid_verifications')
  .update({
   status: nextStatus,
   identity_verified: identityVerified,
   age_verified: ageVerified,
   liveness_passed: livenessPassed,
   face_match_passed: faceMatchPassed,
   completed_at: new Date().toISOString(),
   updated_at: new Date().toISOString(),
  })
  .eq('id', row.id).eq('status', 'pending');
 if (applyError) throw applyError;
 return send(res, 200, { ok: true });
}
async function handleProntoid(req, res, user) {
 if (!prontoidEnabled) return fail(res, 503, 'Verificação ProntoID não habilitada.');
 const token = /^Bearer (.+)$/.exec(req.headers.authorization || '')?.[1];
 const isNewSessionRoute = (req.url === '/v1/verification/prontoid/age/session' || req.url === '/v1/verification/prontoid/kyc/session') && req.method === 'POST';
 // 14-day trial window: blocks only the creation of NEW sessions. Previously stored results
 // (the status route below) and both webhook endpoints — which only ever complete a session
 // reserved before the cutoff — are deliberately never gated by this check.
 if (isNewSessionRoute && prontoidTrialExpired()) return fail(res, 503, 'Período de teste do ProntoID expirado. Novas verificações automáticas estão bloqueadas; resultados anteriores e a verificação manual continuam disponíveis.');
 if (req.url === '/v1/verification/prontoid/age/session' && req.method === 'POST') return await createProntoidSession(res, user, 'subscriber_age');
 if (req.url === '/v1/verification/prontoid/kyc/session' && req.method === 'POST') return await createProntoidSession(res, user, 'companion_kyc');
 if (req.url === '/v1/verification/prontoid/status' && req.method === 'GET') {
  const { data, error } = await userClient(token).rpc('sc_my_prontoid_status');
  if (error) throw error;
  return send(res, 200, { statuses: data });
 }
 return fail(res, 404, 'Not found');
}
// --- end ProntoID verification ----------------------------------------------------------------

// --- Revant Pay checkout (issue #66, Ordem 34) --------------------------------------------------
// Fecha a lacuna encontrada na Ordem 33: sc_my_checkout_simulate só cria intenção 'simulator'
// (sucesso imediato); sc_admin_create_payment_intent exige staff+MFA, inacessível pela
// service-role key usada por `db`. sc_my_checkout_create_charge (Ordem 34) é a RPC de
// autoatendimento para provedor real — roda sob o JWT do próprio assinante (userClient(token)),
// nunca sob `db`, exatamente como sc_my_prontoid_status acima. A chave real nunca é lida por
// revant_pay.mjs: só aqui, de process.env, no mesmo padrão já usado para
// SUPABASE_SERVICE_ROLE_KEY. Nenhuma das três rotas abaixo depende de REAL_OPERATIONS_BLOCKED —
// a segurança vem inteira dos três interruptores de banco (suspensão de emergência, operating_mode
// 'production' e sc_payment_provider_features.charge/query), todos desligados por padrão e
// inalterados por esta entrega (ver o comentário no topo da migration 20261231220000).
const { REVANT_PAY_API_KEY, REVANT_PAY_WEBHOOK_SECRET, REVANT_PAY_WEBHOOK_URL } = process.env;
// Mapeia o errcode da RPC para um status HTTP: 42501 (sem auth.uid()) é sempre inesperado aqui
// porque já exigimos um Bearer válido antes de chamar — tratado como 401 por segurança; 55000 é
// sempre uma regra de disponibilidade (provedor/modo/feature desligado), nunca um erro do
// cliente — 503; o resto (22023, formato inválido) é erro de entrada do próprio cliente — 400.
function revantPayRpcErrorStatus(error) {
  if (!error) return 500;
  if (error.code === '42501') return 401;
  if (error.code === '55000') return 503;
  if (error.code === '22023') return 400;
  return 500;
}
// Emissão no provedor, comum a assinatura, recarga e Destaque. O meio é travado no banco antes da chamada, e
// uma intenção que já tem cobrança (ou página de cartão) devolve a mesma, sem chamar a Revant Pay de novo.
// Nome, e-mail, CPF e telefone só passam daqui para a Revant Pay; nunca são gravados nem logados.
const CHECKOUT_METHODS = ['pix', 'boleto', 'card'];
const CARD_SESSION_MINUTES = 60;
async function issueRevantPayCharge(req, res, intent, input, description) {
  const method = input.method === undefined ? 'pix' : input.method;
  if (!CHECKOUT_METHODS.includes(method)) return fail(res, 400, 'invalid payment method');
  const { error: methodError } = await db.rpc('sc_claim_checkout_method', { p_intent_id: intent.id, p_method: method });
  if (methodError) return fail(res, revantPayRpcErrorStatus(methodError), methodError.message);
  const issued = intent.metadata?.provider_charge;
  if (issued && (intent.provider_reference || intent.metadata.checkout_session_id)) {
    return send(res, 200, { intentId: intent.id, status: intent.status, method, ...issued });
  }
  if (intent.status !== 'pending') return send(res, 200, { intentId: intent.id, status: intent.status, method });
  if (!REVANT_PAY_API_KEY) return fail(res, 503, 'Revant Pay API key not configured');

  const { customerName, customerEmail, customerCpf, customerPhone } = input;
  const params = {
    amountCents: intent.amount_cents, description, customerName, customerEmail, customerCpf, customerPhone,
    externalId: intent.id, webhookUrl: REVANT_PAY_WEBHOOK_URL || undefined, idempotencyKey: intent.id,
  };
  // Erro com .status veio do provedor; sem .status é dado inválido recusado antes da chamada.
  const refused = e => fail(res, e.status ? (e.status < 500 ? 400 : 502) : 400, e.message || 'revant_pay charge creation failed');

  if (method === 'card') {
    const expiresAt = new Date(Date.now() + CARD_SESSION_MINUTES * 60_000).toISOString();
    const returnUrl = allowedOrigins.has(req.headers.origin) && req.headers.origin.startsWith('https://') ? req.headers.origin + '/' : 'https://secretcompany.site/';
    let session;
    try {
      session = await revantPay.createCheckoutSession(REVANT_PAY_API_KEY, { ...params, productName: description, returnUrl, expiresInMinutes: CARD_SESSION_MINUTES });
    } catch (e) { return refused(e); }
    if (!session.sessionId || !session.checkoutUrl) return fail(res, 502, 'revant_pay did not return a checkout page');
    const { error } = await db.rpc('sc_attach_checkout_session', { p_intent_id: intent.id, p_session_id: String(session.sessionId), p_url: session.checkoutUrl, p_expires_at: expiresAt });
    if (error) {
      console.error('REVANT_PAY_ATTACH_SESSION_FAILED', JSON.stringify({ intentId: intent.id, code: error.code }));
      return fail(res, 500, 'failed to persist the checkout session');
    }
    return send(res, 201, { intentId: intent.id, status: 'pending', method, checkoutUrl: session.checkoutUrl, expiresAt });
  }

  let charge;
  try {
    charge = await (method === 'boleto' ? revantPay.createBoleto : revantPay.createCharge)(REVANT_PAY_API_KEY, params);
  } catch (e) { return refused(e); }
  if (!charge.providerReference) return fail(res, 502, 'revant_pay did not return a charge id');
  // O external_id devolvido, quando vier, precisa ser o id desta intenção: nunca grava a referência de outra cobrança.
  if (charge.externalId != null && charge.externalId !== intent.id) {
    console.error('REVANT_PAY_EXTERNAL_ID_MISMATCH', JSON.stringify({ intentId: intent.id, got: charge.externalId }));
    await paymentIncident('charge_inconsistent', charge.providerReference, 'succeeded', { message: 'external_id divergente na criação da cobrança' });
    return fail(res, 502, 'revant_pay returned an inconsistent external_id');
  }
  const view = method === 'boleto'
    ? { boletoUrl: charge.boletoUrl, boletoBarcode: charge.boletoBarcode, expiresAt: charge.boletoDueAt }
    : { qrCode: charge.qrCode, qrCodeImageDataUri: charge.qrCodeImageDataUri, expiresAt: charge.expiresAt };
  const { error: attachError } = await db.rpc('sc_checkout_attach_provider_reference', {
    p_intent_id: intent.id, p_provider: 'revant_pay', p_provider_reference: charge.providerReference, p_extra_metadata: { provider_charge: view },
  });
  if (attachError) {
    console.error('REVANT_PAY_ATTACH_REFERENCE_FAILED', JSON.stringify({ intentId: intent.id, code: attachError.code }));
    await paymentIncident('charge_inconsistent', charge.providerReference, 'succeeded', attachError);
    return fail(res, 500, 'failed to persist the real charge reference');
  }
  return send(res, 201, { intentId: intent.id, status: 'pending', method, ...view });
}
async function handleRevantPayCreateCharge(req, res, token) {
  const input = await body(req);
  const { purpose, idempotencyKey, amountCents, tier, periodDays, packageSlug, discountCode } = input;
  if (typeof idempotencyKey !== 'string' || !idempotencyKey.trim()) return fail(res, 400, 'idempotencyKey is required');
  if (typeof purpose !== 'string') return fail(res, 400, 'purpose is required');

  const { data, error } = await userClient(token).rpc('sc_my_checkout_create_charge', {
    p_provider: 'revant_pay', p_idempotency_key: idempotencyKey, p_purpose: purpose,
    p_amount_cents: Number.isInteger(amountCents) ? amountCents : null,
    p_tier: typeof tier === 'string' ? tier : null,
    p_period_days: Number.isInteger(periodDays) ? periodDays : null,
    p_package_slug: typeof packageSlug === 'string' ? packageSlug : null,
    p_discount_code: typeof discountCode === 'string' ? discountCode : null,
  });
  if (error) return fail(res, revantPayRpcErrorStatus(error), error.message);
  const intent = Array.isArray(data) ? data[0] : data;
  if (!intent) return fail(res, 500, 'checkout did not return an intent');

  return await issueRevantPayCharge(req, res, intent, input, `Secret Company — ${intent.purpose}`);
}
// Ordem 35 (#66) — equivalente de handleRevantPayCreateCharge acima, mas para Destaques por UF
// (purpose='featured'), chamando sc_my_featured_checkout_create_charge em vez de
// sc_my_checkout_create_charge. handleRevantPayChargeStatus logo abaixo já é genérico por
// propósito (só filtra por id+provider) e funciona sem nenhuma mudança para consultar/reconciliar
// uma intenção de Destaque — reaproveitado tal como está.
async function handleRevantPayFeaturedCreateCharge(req, res, token) {
  const input = await body(req);
  const { idempotencyKey, level, periodDays, promo } = input;
  if (typeof idempotencyKey !== 'string' || !idempotencyKey.trim()) return fail(res, 400, 'idempotencyKey is required');
  if (!Number.isInteger(level)) return fail(res, 400, 'level is required');
  if (!Number.isInteger(periodDays)) return fail(res, 400, 'periodDays is required');

  const { data, error } = await userClient(token).rpc('sc_my_featured_checkout_create_charge', {
    p_provider: 'revant_pay', p_idempotency_key: idempotencyKey,
    p_level: level, p_period_days: periodDays, p_promo: promo === true,
  });
  if (error) return fail(res, revantPayRpcErrorStatus(error), error.message);
  const intent = Array.isArray(data) ? data[0] : data;
  if (!intent) return fail(res, 500, 'checkout did not return an intent');

  return await issueRevantPayCharge(req, res, intent, input, `Secret Company — destaque ${intent.metadata?.state_code || ''}`.trim());
}
// Consulta de contingência (#66). O banco decide quem pode consultar e quando (feature 'query',
// suspensão, 20 s por cobrança, 40/min no total): vale entre abas, usuários e réplicas da API.
const REVANT_PAY_REMOTE_STATUS = { approved: 'succeeded', failed: 'failed', expired: 'failed', cancelled: 'failed', refunded: 'refunded', charged_back: 'chargeback' };
let revantPayQueryPausedUntil = 0;
// A recusa desfaz a transação no banco; o incidente é gravado à parte para aparecer nos alertas do
// painel. Sem payload nem dado pessoal, e uma falha aqui nunca muda a resposta.
async function paymentIncident(kind, reference, status, error) {
  try {
    const { error: failed } = await db.rpc('sc_log_payment_incident', {
      p_kind: kind, p_provider_reference: reference || '', p_event_status: status || '', p_code: error.code || null, p_message: error.message,
    });
    if (failed) console.error('PAYMENT_INCIDENT_FAILED', failed.code);
  } catch { console.error('PAYMENT_INCIDENT_FAILED'); }
}
async function queryRevantPayCharge(reference, options) {
  try {
    const remote = await revantPay.getChargeStatus(REVANT_PAY_API_KEY, reference, options);
    if (remote.providerReference !== reference) throw new Error('charge_id mismatch');
    return remote;
  } catch (e) {
    // 429 e 5xx pedem recuo; a pausa vale para todas as consultas deste processo.
    if (e.status === 429 || e.status >= 500) revantPayQueryPausedUntil = Date.now() + 60_000;
    throw e;
  }
}
// Taxa e líquido para o relatório contábil. Uma falha aqui nunca afeta a confirmação.
async function recordRevantPayFee(reference, { feeCents, netAmountCents, method }) {
  if (feeCents == null) return;
  const { error } = await db.rpc('sc_record_payment_fee', { p_provider_reference: reference, p_fee_cents: feeCents, p_net_cents: netAmountCents, p_method: method });
  if (error) console.error('PAYMENT_FEE_FAILED', error.code);
}
async function applyRevantPayCharge(reference, remote) {
  const mapped = Object.hasOwn(REVANT_PAY_REMOTE_STATUS, remote.status ?? '') ? REVANT_PAY_REMOTE_STATUS[remote.status] : null;
  if (!mapped) return { applied: false };
  // O valor e o external_id são os que o provedor informou; o banco recusa sucesso sem valor exato.
  const { error } = await db.rpc('sc_process_payment_webhook_event', {
    p_provider: 'revant_pay', p_provider_event_id: `reconcile:${reference}:${remote.status}`,
    p_provider_reference: reference, p_new_status: mapped,
    p_payload: { reconciled: true, remote_status: remote.status },
    p_amount_cents: remote.amountCents, p_external_id: remote.externalId,
  });
  if (error) await paymentIncident('reconcile_rejected', reference, mapped, error);
  else if (mapped === 'succeeded') await recordRevantPayFee(reference, remote);
  return { applied: !error, error };
}
// Cartão: a cobrança nasce na página da Revant Pay; a sessão consultada informa qual é.
async function sessionCharge(row) {
  try {
    const session = await revantPay.getCheckoutSession(REVANT_PAY_API_KEY, row.session_id, { timeoutMs: 8000 });
    return session.chargeId == null ? null : String(session.chargeId);
  } catch (e) {
    if (e.status === 429 || e.status >= 500) revantPayQueryPausedUntil = Date.now() + 60_000;
    throw e;
  }
}
// Sem intentId, varre até 3 pendências vencidas (quem fechou a aba antes da confirmação).
async function reconcileRevantPay(intentId = null) {
  if (!REVANT_PAY_API_KEY || Date.now() < revantPayQueryPausedUntil) return;
  try {
    const { data, error } = await db.rpc('sc_claim_payment_reconciliation', { p_intent_id: intentId, p_limit: intentId ? 1 : 3 });
    if (error) throw error;
    for (const row of data || []) {
      try {
        // 8 s: a tela desiste em 15 s, e a reserva de 20 s no banco precisa durar mais que a chamada.
        const reference = row.provider_reference || await sessionCharge(row);
        if (!reference) continue;
        const remote = await queryRevantPayCharge(reference, { timeoutMs: 8000 });
        if (row.refunding && remote.status === 'approved') { await db.rpc('sc_refund_still_approved', { p_intent_id: row.intent_id }); continue; }
        // Cobrança achada pela sessão que nós criamos: o vínculo com a intenção já é conhecido.
        if (!row.provider_reference) {
          if (!['approved', 'refunded', 'charged_back'].includes(remote.status)) continue;
          remote.externalId ??= row.intent_id;
          if (remote.externalId !== row.intent_id) { await paymentIncident('charge_inconsistent', reference, 'succeeded', { message: 'external_id divergente na sessão de cartão' }); continue; }
        }
        const { error: rejected } = await applyRevantPayCharge(reference, remote);
        if (rejected) console.error('REVANT_PAY_RECONCILE_REJECTED', JSON.stringify({ intentId: row.intent_id, code: rejected.code, message: rejected.message }));
      } catch (e) {
        console.error('REVANT_PAY_RECONCILE_FAILED', JSON.stringify({ intentId: row.intent_id, message: e.message }));
        if (Date.now() < revantPayQueryPausedUntil) return;
      }
    }
  } catch (e) {
    console.error('REVANT_PAY_RECONCILE_FAILED', JSON.stringify({ intentId, message: e.message }));
  }
}
// Webhook assinado de uma cobrança cuja referência não chegou a ser gravada. O webhook não traz
// external_id (não documentado), mas a consulta traz. Prazo curto: a Revant Pay espera até 10 s.
async function recoverRevantPayOrphan(reference) {
  if (!REVANT_PAY_API_KEY || Date.now() < revantPayQueryPausedUntil) return false;
  const { data: feature } = await db.from('sc_payment_provider_features')
    .select('enabled').eq('provider_id', 'revant_pay').eq('feature', 'query').maybeSingle();
  if (!feature?.enabled) return false;
  try {
    const remote = await queryRevantPayCharge(reference, { timeoutMs: 6000 });
    return Boolean(remote.externalId) && (await applyRevantPayCharge(reference, remote)).applied;
  } catch (e) {
    console.error('REVANT_PAY_ORPHAN_FAILED', JSON.stringify({ message: e.message }));
    return false;
  }
}
const revantPayIntentFields = 'id,status,amount_cents,currency,provider,provider_reference,purpose';
async function handleRevantPayChargeStatus(req, res, token, intentId) {
  if (!uuid(intentId)) return fail(res, 400, 'Invalid id');
  const client = userClient(token);
  const { data: intent, error } = await client.from('sc_payment_intents')
    .select(revantPayIntentFields).eq('id', intentId).eq('provider', 'revant_pay').maybeSingle();
  if (error) throw error;
  if (!intent) return fail(res, 404, 'Not found');
  // Consulta de contingência: só sai se sc_claim_payment_reconciliation reservar esta cobrança. Uma
  // falha aqui nunca derruba a resposta, que traz sempre o estado gravado no banco.
  if (intent.status === 'pending') await reconcileRevantPay(intent.id);
  // Complemento da Ordem 35 (item 3: "retornar o estado efetivamente persistido no banco após a
  // conciliação"): relê a intenção do banco depois da tentativa de reconciliação acima — sucesso,
  // recusa (valor/moeda/external_id divergente) ou nem tentada — em vez de devolver um status
  // calculado localmente, que poderia já estar desatualizado frente ao que um webhook concorrente
  // (ou a própria reconciliação) realmente gravou.
  const { data: freshIntent, error: rereadError } = await client.from('sc_payment_intents')
    .select(revantPayIntentFields).eq('id', intentId).eq('provider', 'revant_pay').maybeSingle();
  if (rereadError) throw rereadError;
  const finalIntent = freshIntent || intent;
  send(res, 200, { id: finalIntent.id, status: finalIntent.status, amountCents: finalIntent.amount_cents, currency: finalIntent.currency, purpose: finalIntent.purpose });
  void reconcileRevantPay();
}
// Webhook — autenticado pela assinatura HMAC da Revant Pay, nunca por sessão Bearer (mesmo
// princípio dos dois webhooks do ProntoID acima). Sem REVANT_PAY_WEBHOOK_SECRET configurado,
// verifyWebhookSignature sempre devolve false (nunca "verificado" por omissão).
async function handleRevantPayWebhook(req, res) {
  const raw = await rawBody(req);
  const rawText = raw.toString('utf8');
  if (!revantPay.verifyWebhookSignature({ rawBody: rawText, headers: req.headers, secret: REVANT_PAY_WEBHOOK_SECRET })) {
    return fail(res, 401, 'Invalid signature');
  }
  let json;
  try { json = JSON.parse(rawText || '{}'); } catch { return fail(res, 400, 'Invalid JSON'); }
  // Revant Pay's official webhook test emits webhook.test (observed 02/01/2027).
  // Acknowledge only after HMAC verification; never pass a diagnostic event to financial RPCs.
  if (json?.event === 'webhook.test') return send(res, 200, { received: true });
  const event = revantPay.parseWebhookEvent(json);
  if (!event.providerEventId || !event.providerReference || !event.newStatus) {
    return fail(res, 400, 'Unrecognized webhook event');
  }
  const { error } = await db.rpc('sc_process_payment_webhook_event', {
    p_provider: 'revant_pay', p_provider_event_id: event.providerEventId,
    p_provider_reference: event.providerReference, p_new_status: event.newStatus,
    p_payload: webhookRecord(json), p_amount_cents: event.amountCents, p_external_id: event.externalId,
  });
  const unknown = error?.message === 'unknown payment intent for webhook reference';
  // Recusa ou vencimento de cobrança desconhecida não muda nada aqui: tentativa de cartão na página hospedada.
  if (error && !(unknown && (await recoverRevantPayOrphan(event.providerReference) || event.newStatus === 'failed'))) {
    console.error('REVANT_PAY_WEBHOOK_FAILED', JSON.stringify({ code: error.code, message: error.message }));
    await paymentIncident('webhook_rejected', event.providerReference, event.newStatus, error);
    return fail(res, 500, 'Failed to process webhook event');
  }
  if (!error && event.newStatus === 'succeeded') await recordRevantPayFee(event.providerReference, event);
  send(res, 200, { received: true });
  void reconcileRevantPay();
}
// O evento guardado não leva nome, e-mail nem documento do pagador.
const webhookRecord = ({ event, data = {} }) => ({ event, data: Object.fromEntries(['charge_id', 'external_id', 'status', 'amount', 'method', 'fee', 'net_amount'].filter(key => data?.[key] !== undefined).map(key => [key, data[key]])) });

// --- Operações da equipe: estorno, saque e conta no provedor ------------------------------------
// Quem autoriza é o banco, sob o JWT de quem pediu: equipe com MFA, sistema ativo em produção e a feature
// ligada. Só depois dessa reserva gravada a API chama o provedor, e o pedido nunca é repetido sozinho.
// Resposta 4xx = recusado, nada saiu. Sem resposta, 5xx, 408 ou 409 = incerto: consulta antes de qualquer reenvio.
const definiteRefusal = e => e.status >= 400 && e.status < 500 && ![408, 409].includes(e.status);
async function handleAdminRefund(req, res, token) {
  if (!REVANT_PAY_API_KEY) return fail(res, 503, 'Revant Pay API key not configured');
  const { intentId, reason } = await body(req);
  if (!uuid(intentId) || typeof reason !== 'string') return fail(res, 400, 'intentId and reason are required');
  const { data, error } = await userClient(token).rpc('sc_admin_request_refund', { p_intent_id: intentId, p_reason: reason });
  if (error) return adminFail(res, error);
  const [refund] = data;
  let status = 'submitted', message = null;
  try { await revantPay.createRefund(REVANT_PAY_API_KEY, refund.provider_reference, { idempotencyKey: refund.refund_id }); }
  catch (e) {
    status = definiteRefusal(e) ? 'rejected' : 'uncertain';
    message = e.status ? `HTTP ${e.status}: ${e.message}` : 'sem resposta do provedor';
  }
  const { error: failed } = await db.rpc('sc_record_refund_result', { p_refund_id: refund.refund_id, p_status: status, p_message: message });
  if (failed) { console.error('REFUND_RECORD_FAILED', failed.code); status = 'uncertain'; }
  return send(res, 200, { status });
}
async function settlePayout(payoutId, status, payout = {}, message = null) {
  const { error } = await db.rpc('sc_settle_payout_transfer', {
    p_payout: payoutId, p_status: status, p_provider_reference: payout.providerReference == null ? null : String(payout.providerReference),
    p_provider_status: payout.providerStatus ?? null, p_message: message,
  });
  if (error) console.error('PAYOUT_SETTLE_FAILED', JSON.stringify({ payoutId, code: error.code }));
  return !error;
}
// Valor ou identificador divergente nunca encerra o repasse: fica em acompanhamento, com alerta para a equipe.
const payoutOutcome = (payout, payoutId, cents) => {
  if ((payout.externalId != null && payout.externalId !== payoutId) || (payout.amountCents != null && payout.amountCents !== cents)) return ['uncertain', 'resposta do provedor com valor ou identificador divergente'];
  return [payout.outcome ?? (payout.providerReference == null ? 'uncertain' : 'submitted'), null];
};
async function handleAdminPayout(req, res, token) {
  if (!REVANT_PAY_API_KEY) return fail(res, 503, 'Revant Pay API key not configured');
  const { payoutId } = await body(req);
  if (!uuid(payoutId)) return fail(res, 400, 'payoutId is required');
  const { data, error } = await userClient(token).rpc('sc_admin_begin_payout_transfer', { p_payout: payoutId });
  if (error) return adminFail(res, error);
  const [order] = data, cents = Number(order.amount_cents);
  let status, message, payout = {};
  try {
    payout = await revantPay.createTransfer(REVANT_PAY_API_KEY, { amountCents: cents, pixKey: order.pix_key, pixKeyType: order.pix_key_type, externalId: payoutId, idempotencyKey: payoutId });
    [status, message] = payoutOutcome(payout, payoutId, cents);
  } catch (e) {
    status = e.status === undefined && e.name === 'Error' && e.message.startsWith('revant_pay:') ? 'rejected' : definiteRefusal(e) ? 'rejected' : 'uncertain';
    message = e.status ? `HTTP ${e.status}: ${e.message}` : status === 'rejected' ? e.message : 'sem resposta do provedor';
  }
  if (!await settlePayout(payoutId, status, payout, message)) status = 'uncertain';
  return send(res, 200, { status });
}
// Acompanha as transferências em andamento. Sem referência gravada, procura pelo nosso identificador na lista.
async function reconcilePayouts() {
  if (!REVANT_PAY_API_KEY || Date.now() < revantPayQueryPausedUntil) return;
  const { data, error } = await db.rpc('sc_claim_payout_checks', { p_limit: 3 });
  if (error) return console.error('PAYOUT_CLAIM_FAILED', error.code);
  for (const row of data || []) {
    try {
      const payout = row.provider_reference
        ? await revantPay.getPayout(REVANT_PAY_API_KEY, row.provider_reference, { timeoutMs: 8000 })
        : (await revantPay.listPayouts(REVANT_PAY_API_KEY, { timeoutMs: 8000 })).find(item => item.externalId === row.payout_id);
      if (!payout) { await settlePayout(row.payout_id, 'uncertain', {}, 'transferência não localizada no provedor'); continue; }
      if (row.provider_reference) payout.providerReference = row.provider_reference;
      const [status, message] = payoutOutcome(payout, row.payout_id, Number(row.amount_cents));
      await settlePayout(row.payout_id, status, payout, message);
    } catch (e) {
      if (e.status === 429 || e.status >= 500) revantPayQueryPausedUntil = Date.now() + 60_000;
      console.error('PAYOUT_CHECK_FAILED', JSON.stringify({ payoutId: row.payout_id, message: e.message }));
      if (Date.now() < revantPayQueryPausedUntil) return;
    }
  }
}
async function handleAdminBalance(res, token) {
  const { error } = await userClient(token).rpc('sc_admin_operating_mode');
  if (error) return adminFail(res, error);
  if (!REVANT_PAY_API_KEY) return fail(res, 503, 'Revant Pay API key not configured');
  const [balance, statement] = await Promise.allSettled([revantPay.getBalance(REVANT_PAY_API_KEY), revantPay.getStatement(REVANT_PAY_API_KEY)]);
  return send(res, 200, { balance: balance.value ?? null, statement: statement.value ?? null });
}
const adminFail = (res, error) => send(res, { 42501: 403, 55000: 409, 22023: 400, 23514: 409 }[error.code] ?? 500, { error: error.message, code: error.code });
// --- end Revant Pay checkout --------------------------------------------------------------------
const roomFields='id,advertiser_id,mode,status,provider_room_name,media_expires_at,rate_cents_per_minute';
const activeRoomStates=['draft','scheduled','live'];
const withMediaRoom=async(id)=>{
 const {data,error}=await db.from('sc_live_rooms').select(roomFields).eq('id',id).maybeSingle();
 if(error)throw error;
 return data;
};
async function audit(roomId,actor,event){
 const {error}=await db.from('sc_live_audit_events').insert({room_id:roomId,actor_id:actor,event_type:event});
 if(error)console.error('Secret Live audit failure',error.code);
}
// sc_live_participants existed since the original schema (migration 20261121070157) but nothing
// ever wrote to it — issue #66 audit finding. Tracked best-effort alongside token minting: never
// blocks or fails the media flow itself (same fire-and-forget pattern as audit() above), since
// this is bookkeeping for moderation/stats, not an authorization gate.
async function touchParticipant(roomId,userId,role){
 const {error}=await db.from('sc_live_participants').upsert({room_id:roomId,user_id:userId,role,joined_at:new Date().toISOString(),left_at:null},{onConflict:'room_id,user_id'});
 if(error)console.error('Secret Live participant tracking failure',error.code);
}
async function mintAndTrack(room,userId,host){
 const token=await mintRoomToken(room,userId,host);
 await touchParticipant(room.id,userId,host?'host':'viewer');
 return token;
}
async function acceptedRequest(roomId){
 const {data,error}=await db.from('sc_live_private_requests').select('viewer_id,requested_minutes').eq('room_id',roomId).eq('status','accepted').maybeSingle();
 if(error)throw error;
 return data;
}
function onAir(room){
 return room.status==='live'&&room.media_expires_at&&Date.parse(room.media_expires_at)>Date.now();
}
async function mintRoomToken(room,userId,host){
 // Public rooms stay one-way (host publishes, public viewers only subscribe; the host never
 // receives a public viewer's camera/mic). Private rooms are the one exception: by the time this
 // runs, the caller has already confirmed the identity is either the room's own advertiser_id or
 // the single viewer_id with an 'accepted' sc_live_private_requests row for this room (see
 // handleMedia), so both of those two parties — and no one else — publish and subscribe to each
 // other. Track sources stay restricted to camera+microphone either way; no new source is granted.
 const bidirectional=room.mode==='private';
 const canPublish=host||bidirectional;
 const canSubscribe=!host||bidirectional;
 const token=new AccessToken(LIVEKIT_API_KEY,LIVEKIT_API_SECRET,{identity:userId,ttl:'60s'});
 token.addGrant({room:room.provider_room_name,roomJoin:true,canSubscribe,canPublish,
  canPublishData:true,...(canPublish?{canPublishSources:[TrackSource.CAMERA,TrackSource.MICROPHONE]}:{})});
 return {url:LIVEKIT_URL,token:await token.toJwt(),expiresAt:room.media_expires_at};
}
async function deleteProviderRoom(name){
 if(!name||!provider)return;
 try{await provider.deleteRoom(name)}
 catch(error){if(!(error instanceof TwirpError&&error.status===404))throw error}
}
async function disconnectEndedRoom(room){
 await deleteProviderRoom(room.provider_room_name);
 if(room.mode==='private'){
  const {error}=await db.from('sc_live_private_requests').update({status:'completed'}).eq('room_id',room.id).eq('status','accepted');
  if(error)throw error;
 }
 const {error:participantError}=await db.from('sc_live_participants').update({left_at:new Date().toISOString()}).eq('room_id',room.id).is('left_at',null);
 if(participantError)console.error('Secret Live participant tracking failure',participantError.code);
}
async function endRoom(room,actor){
 const now=new Date().toISOString();
 const {data,error}=await db.from('sc_live_rooms').update({status:'ended',ended_at:now,
  ...(['draft','scheduled'].includes(room.status)?{started_at:now}:{})})
  .eq('id',room.id).eq('status',room.status).select(roomFields).maybeSingle();
 if(error)throw error;
 if(!data)return false;
 await audit(room.id,actor,'room_ended');
 await disconnectEndedRoom(data);
 return true;
}

// Tarifas vigentes das salas pagas; 0 = modalidade desligada.
async function liveRates(){
 const {data,error}=await db.from('sc_live_modality_rates').select('modality,rate_cents_per_minute,active');
 if(error)throw error;
 const rate=modality=>{const row=data.find(item=>item.modality===modality);return row?.active?row.rate_cents_per_minute:0};
 return {collective:rate('collective_paid'),private:rate('private_individual')};
}
const reais=cents=>'R$ '+(cents/100).toFixed(2).replace('.',',');
// Sala paga: exige o aceite do preço exato e saldo para o primeiro minuto. Não cobra: a cobrança só
// começa quando o servidor de mídia confirma a conexão (superviseRooms).
async function paidEntryProblem(room,userId,input){
 if(!room.rate_cents_per_minute)return null;
 if(input.acceptRateCents!==room.rate_cents_per_minute)return [409,'Esta sala custa '+reais(room.rate_cents_per_minute)+' por minuto. Atualize a página e confirme o valor para entrar.'];
 const [{data:session,error:sessionError},{data:wallet,error:walletError}]=await Promise.all([
  db.from('sc_live_billing_sessions').select('paid_until').eq('room_id',room.id).eq('viewer_id',userId).maybeSingle(),
  db.from('sc_wallet').select('balance_cents').eq('user_id',userId).maybeSingle()]);
 if(sessionError||walletError)throw sessionError||walletError;
 if(Date.parse(session?.paid_until)>Date.now()||(wallet?.balance_cents??0)>=room.rate_cents_per_minute)return null;
 return [402,'Saldo insuficiente. Esta sala custa '+reais(room.rate_cents_per_minute)+' por minuto. Adicione créditos à carteira.'];
}
async function publicLiveRooms(){
  const {data,error}=await db.from('sc_live_rooms').select('id,advertiser_id,rate_cents_per_minute').eq('mode','public').eq('status','live')
   .gt('media_expires_at',new Date().toISOString()).order('started_at',{ascending:false}).limit(30);
  if(error)throw error;
  return enrichPublicRooms(data);
}
async function enrichPublicRooms(data){
  if(!data.length)return [];
  const listings=await db.from('sc_public_listings').select('id,advertiser_id,stage_name,city').eq('published',true).in('advertiser_id',data.map(row=>row.advertiser_id));
  if(listings.error)throw listings.error;
  const byOwner=new Map(listings.data.map(row=>[row.advertiser_id,row]));
  return data.flatMap(row=>{
   const listing=byOwner.get(row.advertiser_id);
   return listing?[{id:row.id,listingId:listing.id,advertiserId:row.advertiser_id,name:listing.stage_name,city:listing.city,endedAt:row.ended_at??null,rateCents:row.rate_cents_per_minute??0}]:[];
  });
}
async function publicLiveDirectory(){
 const active=mediaEnabled?await publicLiveRooms():[];
 const {data,error}=await db.from('sc_live_rooms').select('id,advertiser_id,ended_at')
  .eq('mode','public').eq('status','ended').not('ended_at','is',null)
  .order('ended_at',{ascending:false}).limit(120);
 if(error)throw error;
 const seen=new Set(active.map(room=>room.advertiserId));
 const recent=[];
 for(const room of await enrichPublicRooms(data)){
  if(seen.has(room.advertiserId))continue;
  seen.add(room.advertiserId);
  recent.push(room);
  if(recent.length===12)break;
 }
 const publicFields=({listingId,name,city,endedAt,rateCents})=>({listingId,name,city,endedAt,rateCents});
 return {active:active.map(publicFields),recent:recent.map(publicFields)};
}
async function handleMedia(req,res,user){
 if(req.url==='/v1/live/media/public'&&req.method==='GET'){
  if(!mediaEnabled)return send(res,200,{rooms:[]});
  if(!(await verified(user.id)))return fail(res,403,'Identity verification required');
  return send(res,200,{rooms:await publicLiveRooms()});
 }
 if(req.method!=='POST'||!['/v1/live/media/start','/v1/live/media/activate','/v1/live/media/join'].includes(req.url))return fail(res,404,'Not found');
 if(!mediaEnabled)return fail(res,503,'Provedor de transmissão ainda não configurado.');
 const input=await body(req),{roomId}=input;
 if(!uuid(roomId))return fail(res,400,'Invalid room');
 const room=await withMediaRoom(roomId);
 if(!room||!activeRoomStates.includes(room.status))return fail(res,404,'Room unavailable');
 const host=room.advertiser_id===user.id;
 if(!(await advertiserEligible(room.advertiser_id)))return fail(res,403,'Host not eligible');
 const privateRequest=room.mode==='private'?await acceptedRequest(room.id):null;
 if(room.mode==='private'&&!privateRequest)return fail(res,404,'Room unavailable');

 if(req.url==='/v1/live/media/join'){
  if(!onAir(room)||!room.provider_room_name||host)return fail(res,403,'Room unavailable');
  if(room.mode==='private'&&privateRequest.viewer_id!==user.id)return fail(res,403,'Not a participant');
  if(!(await verified(user.id)))return fail(res,403,'Identity verification required');
  if(room.mode==='public'){
   const {data,error}=await db.from('sc_public_listings').select('id').eq('advertiser_id',room.advertiser_id).eq('published',true).maybeSingle();
   if(error)throw error;
   if(!data)return fail(res,404,'Room unavailable');
  }
  const problem=await paidEntryProblem(room,user.id,input);
  if(problem)return fail(res,...problem);
  return send(res,200,{...await mintAndTrack(room,user.id,false),rateCents:room.rate_cents_per_minute});
 }
 if(!host)return fail(res,403,'Only the host may publish media');
 if(room.mode==='private'&&!(await verified(privateRequest.viewer_id)))return fail(res,403,'Viewer not eligible');
 if(room.mode==='public'){
  const {data,error}=await db.from('sc_public_listings').select('id').eq('advertiser_id',user.id).eq('published',true).maybeSingle();
  if(error)throw error;
  if(!data)return fail(res,403,'A published listing is required');
 }
 if(req.url==='/v1/live/media/activate'){
  if(!room.provider_room_name||Date.parse(room.media_expires_at)<=Date.now())return fail(res,409,'Room expired');
  if(onAir(room))return send(res,200,{status:'live'});
  // O servidor de mídia leva um instante para listar a câmera recém-publicada.
  const cameraPublished=async()=>(await listRoomParticipants(room.provider_room_name)).some(participant=>participant.identity===user.id&&participant.tracks.some(track=>track.source===TrackSource.CAMERA));
  let published=await cameraPublished();
  for(let attempt=0;!published&&attempt<8;attempt++){await new Promise(resolve=>setTimeout(resolve,400));published=await cameraPublished()}
  if(!published)return fail(res,409,'Publish camera before going live');
  const now=Date.now(),minutes=privateRequest?.requested_minutes??60;
  const {data,error}=await db.from('sc_live_rooms').update({status:'live',started_at:new Date(now).toISOString(),media_expires_at:new Date(now+minutes*60000).toISOString()})
   .eq('id',room.id).eq('status',room.status).eq('provider_room_name',room.provider_room_name)
   .gt('media_expires_at',new Date(now).toISOString()).select('id').maybeSingle();
  if(error)throw error;
  if(!data)return fail(res,409,'Room already changed');
  await audit(room.id,user.id,'media_live');
  return send(res,200,{status:'live'});
 }
 if(onAir(room))return send(res,200,await mintAndTrack(room,user.id,true));
 if(room.status==='live')return fail(res,409,'Room expired');
 if(room.provider_room_name){
  if(Date.parse(room.media_expires_at)<=Date.now())return fail(res,409,'Room expired');
  return send(res,200,await mintAndTrack(room,user.id,true));
 }
 const name='sc-'+room.id;
 await provider.createRoom({name,emptyTimeout:60,departureTimeout:20,maxParticipants:room.mode==='private'?2:50});
 const {data,error}=await db.from('sc_live_rooms').update({provider_room_name:name,media_expires_at:new Date(Date.now()+120000).toISOString()})
  .eq('id',room.id).eq('status',room.status).is('provider_room_name',null).select(roomFields).maybeSingle();
 if(error)throw error;
 if(!data){
  const current=await withMediaRoom(room.id);
  if(current?.provider_room_name===name&&activeRoomStates.includes(current.status)&&Date.parse(current.media_expires_at)>Date.now())return send(res,200,await mintAndTrack(current,user.id,true));
  await deleteProviderRoom(name);
  return fail(res,409,'Room already changed');
 }
 await audit(room.id,user.id,'media_prepared');
 return send(res,200,await mintAndTrack(data,user.id,true));
}

let sweeping=false;
async function expireMediaRooms(){
 if(sweeping)return;
 sweeping=true;
 try{
  const {data,error}=await db.from('sc_live_rooms').select(roomFields).not('provider_room_name','is',null).not('media_expires_at','is',null)
   .lte('media_expires_at',new Date().toISOString()).order('media_expires_at').limit(20);
  if(error)throw error;
  for(const room of data){
   try{
    if(activeRoomStates.includes(room.status)){
     if(!(await endRoom(room,room.advertiser_id)))continue;
    }else await disconnectEndedRoom(room);
    const {error:cleanupError}=await db.from('sc_live_rooms').update({provider_room_name:null,media_expires_at:null})
     .eq('id',room.id).in('status',['ended','blocked','paused']);
    if(cleanupError)throw cleanupError;
   }catch(error){console.error('Secret Live cleanup failure',error.code||error.status||error.name)}
  }
 }finally{sweeping=false}
}
// Ordem 25: direito expirado durante a transmissão → encerra com segurança (cobrança para pois
// sc_charge_private_broadcast_minute recusa anfitriã sem direito; ledger legítimo permanece).
async function endLapsedHostRooms(){
 const {data,error}=await db.rpc('sc_live_lapsed_active_rooms');
 if(error)throw error;
 for(const row of data||[]){
  try{
   const {data:room,error:roomError}=await db.from('sc_live_rooms').select(roomFields).eq('id',row.id).maybeSingle();
   if(roomError)throw roomError;
   if(room&&activeRoomStates.includes(room.status))await endRoom(room,room.advertiser_id);
   else if(room&&room.status==='paused')await db.from('sc_live_rooms').update({status:'ended',ended_at:new Date().toISOString()}).eq('id',room.id).eq('status','paused');
  }catch(error){console.error('Secret Live lapsed-host end failure',error.code||error.status||error.name)}
 }
}
// Supervisão das salas no ar, a partir de quem o servidor de mídia diz estar conectado (nunca do navegador):
// cobra o minuto de cada espectador, retira quem ficou sem saldo e encerra a sala sem anfitriã.
const numberFromEnv=(name,fallback)=>Number(process.env[name])||fallback;
const LIVE_TICK_MS=numberFromEnv('LIVE_TICK_MS',5000),HOST_GRACE_MS=numberFromEnv('LIVE_HOST_GRACE_MS',60000),BILLING_GRACE_MS=numberFromEnv('LIVE_BILLING_GRACE_MS',60000);
const hostAbsentSince=new Map(),billingFailedSince=new Map();
const overdue=(map,key,grace)=>{if(!map.has(key))map.set(key,Date.now());return Date.now()-map.get(key)>=grace};
async function listRoomParticipants(name){
 try{return await provider.listParticipants(name)}
 catch(error){if(error instanceof TwirpError&&error.status===404)return [];throw error}
}
async function removeViewer(room,identity){
 try{await provider.removeParticipant(room.provider_room_name,identity)}
 catch(error){if(!(error instanceof TwirpError&&error.status===404))throw error}
}
async function billViewer(room,viewerId){
 const key=room.id+':'+viewerId;
 const {data,error}=await db.rpc('sc_live_bill_viewer',{p_room:room.id,p_viewer:viewerId});
 const status=error?'error':data?.[0]?.status;
 if(status==='charged'||status==='paid'||status==='free'){billingFailedSince.delete(key);return}
 if(status==='error'){
  // Falha passageira não derruba ninguém; persistente encerra, para não transmitir sem cobrar.
  console.error('Secret Live billing failure',error.code);
  if(!overdue(billingFailedSince,key,BILLING_GRACE_MS))return;
 }
 billingFailedSince.delete(key);
 if(status==='closed')return;
 await audit(room.id,viewerId,'billing_stopped_'+status);
 if(room.mode==='private'||status==='suspended')await endRoom(room,room.advertiser_id);
 else await removeViewer(room,viewerId);
}
async function superviseRoom(room){
 const participants=(await listRoomParticipants(room.provider_room_name)).filter(item=>item.state!==ParticipantInfo_State.DISCONNECTED);
 const host=participants.find(item=>item.identity===room.advertiser_id);
 if(!host){
  if(overdue(hostAbsentSince,room.id,HOST_GRACE_MS)){
   hostAbsentSince.delete(room.id);
   if(await endRoom(room,room.advertiser_id))await audit(room.id,room.advertiser_id,'host_absent');
  }
  return;
 }
 hostAbsentSince.delete(room.id);
 // Sem câmera nem microfone abertos não há transmissão a cobrar.
 if(!room.rate_cents_per_minute||!host.tracks.some(track=>!track.muted))return;
 const viewers=participants.filter(item=>item.identity!==room.advertiser_id&&item.state===ParticipantInfo_State.ACTIVE&&uuid(item.identity));
 const results=await Promise.allSettled(viewers.map(item=>billViewer(room,item.identity)));
 for(const result of results)if(result.status==='rejected')console.error('Secret Live billing enforcement failure',result.reason?.code||result.reason?.status||result.reason?.name);
}
const dispatchEmails=createEmailNotices({db,apiKey:process.env.EMAIL_API_KEY,from:process.env.EMAIL_FROM,provider:process.env.EMAIL_PROVIDER||'resend',siteUrl:process.env.SITE_URL||'https://secretcompany.site'});
if(dispatchEmails)setInterval(()=>dispatchEmails().catch(error=>console.error('email notices',error.code||error.name)),60000).unref();
let supervising=false;
async function superviseRooms(){
 if(supervising)return;
 supervising=true;
 try{
  const {data,error}=await db.from('sc_live_rooms').select(roomFields).eq('status','live').not('provider_room_name','is',null)
   .gt('media_expires_at',new Date().toISOString()).limit(200);
  if(error)throw error;
  const open=new Set(data.map(room=>room.id));
  for(const key of hostAbsentSince.keys())if(!open.has(key))hostAbsentSince.delete(key);
  for(const key of billingFailedSince.keys())if(!open.has(key.slice(0,36)))billingFailedSince.delete(key);
  const results=await Promise.allSettled(data.map(superviseRoom));
  for(const result of results)if(result.status==='rejected')console.error('Secret Live supervision failure',result.reason?.code||result.reason?.status||result.reason?.name);
 }finally{supervising=false}
}
// Um acesso ainda válido pode recriar no servidor de mídia uma sala já encerrada aqui: ela é removida.
let mediaServerSeen=false;
async function removeEndedProviderRooms(){
 const rooms=await provider.listRooms();
 if(!mediaServerSeen){mediaServerSeen=true;console.log('Secret Live media server reachable')}
 const ids=rooms.map(room=>room.name).filter(name=>name.startsWith('sc-')&&uuid(name.slice(3))).map(name=>name.slice(3));
 if(!ids.length)return;
 const {data,error}=await db.from('sc_live_rooms').select('id').in('id',ids).in('status',['ended','blocked']);
 if(error)throw error;
 for(const room of data)await deleteProviderRoom('sc-'+room.id);
}
if(mediaEnabled)setInterval(()=>superviseRooms().catch(error=>console.error('Secret Live supervision',error.code||error.name)),LIVE_TICK_MS).unref();
if(mediaEnabled)setInterval(()=>removeEndedProviderRooms().catch(error=>console.error('Secret Live ended rooms',error.code||error.status||error.name)),15000).unref();
if(mediaEnabled)setInterval(()=>endLapsedHostRooms().catch(error=>console.error('Secret Live lapsed sweep',error.code||error.name)),15000).unref();
if(mediaEnabled)setInterval(()=>db.rpc('sc_dispatch_subscription_notices').then(({error})=>{if(error)console.error('notice dispatch',error.code)}),3600000).unref();
if(mediaEnabled)setInterval(()=>expireMediaRooms().catch(error=>console.error('Secret Live expiration',error.code||error.name)),15000).unref();

let lastHealthSweep = 0;
const HEALTH_SWEEP_MS = Number(process.env.HEALTH_SWEEP_MS) || 10_000;
http.createServer(async (req,res) => {
 if (req.method === 'OPTIONS') { res.writeHead(204, { ...corsHeaders(req), 'access-control-allow-methods':'GET,POST,OPTIONS', 'access-control-allow-headers':'authorization,content-type' }); return res.end(); }
 if (req.headers.origin && !allowedOrigins.has(req.headers.origin)) return fail(res,403,'Origin not allowed');
 if (req.url === '/health' && req.method === 'GET') {
  send(res,200,{ok:true,mediaEnabled});
  // O agendador do banco chama esta rota só quando há pendência vencida. Chamadas de terceiros não
  // ampliam nada: no máximo uma varredura a cada 10 s, e a reserva do banco limita as consultas.
  if (Date.now() - lastHealthSweep > HEALTH_SWEEP_MS) { lastHealthSweep = Date.now(); void reconcileRevantPay(); void reconcilePayouts(); }
  return;
 }
 try {
  if(req.url==='/v1/live/public-directory'&&req.method==='GET')return send(res,200,await publicLiveDirectory());
  if(req.url==='/v1/live/public-availability'&&req.method==='GET'){
   const rooms=mediaEnabled?await publicLiveRooms():[];
   return send(res,200,{listingIds:rooms.map(room=>room.listingId)});
  }
  // Revant Pay (Ordem 34): intercepta ANTES de routePayments, que continua respondendo 503 para
  // todo o resto (SushiPay, GGPix, e qualquer rota revant_pay fora destas três exatas) —
  // intocado, ver payments-gateway.mjs. Webhook primeiro, pela mesma razão do ProntoID abaixo:
  // autenticado por assinatura, nunca por Bearer.
  if (req.url === '/v1/payments/webhooks/revant_pay' && req.method === 'POST') return await handleRevantPayWebhook(req, res);
  const revantChargeStatusMatch = /^\/v1\/payments\/charges\/revant_pay\/([^/]+)$/.exec(req.url || '');
  if (req.url === '/v1/payments/charges/revant_pay' && req.method === 'POST') {
   const bearer = /^Bearer (.+)$/.exec(req.headers.authorization || '')?.[1];
   if (!bearer) return fail(res, 401, 'Authentication required');
   return await handleRevantPayCreateCharge(req, res, bearer);
  }
  if (revantChargeStatusMatch && req.method === 'GET') {
   const bearer = /^Bearer (.+)$/.exec(req.headers.authorization || '')?.[1];
   if (!bearer) return fail(res, 401, 'Authentication required');
   return await handleRevantPayChargeStatus(req, res, bearer, revantChargeStatusMatch[1]);
  }
  // Ordem 35 (#66): Destaques por UF — mesma cobrança/consulta Pix acima, rota dedicada só para a
  // criação (purpose='featured' exige level/periodDays/promo, não tier/pacote/valor); a consulta
  // reaproveita a rota GET acima tal como está, porque ela já é genérica por propósito.
  if (req.url === '/v1/payments/featured/revant_pay' && req.method === 'POST') {
   const bearer = /^Bearer (.+)$/.exec(req.headers.authorization || '')?.[1];
   if (!bearer) return fail(res, 401, 'Authentication required');
   return await handleRevantPayFeaturedCreateCharge(req, res, bearer);
  }
  if (/^\/v1\/payments\/admin\/(refund|payout|balance)$/.test(req.url || '')) {
   const bearer = /^Bearer (.+)$/.exec(req.headers.authorization || '')?.[1];
   if (!bearer) return fail(res, 401, 'Authentication required');
   if (req.url.endsWith('/balance') && req.method === 'GET') return await handleAdminBalance(res, bearer);
   if (req.url.endsWith('/refund') && req.method === 'POST') return await handleAdminRefund(req, res, bearer);
   if (req.url.endsWith('/payout') && req.method === 'POST') return await handleAdminPayout(req, res, bearer);
  }
  const payRoute = routePayments(req.method, req.url);
  if (payRoute) return send(res, payRoute.status, payRoute.body);
  // Webhooks are authenticated by provider signature, never by a Bearer session.
  if (req.url === '/v1/verification/prontoid/age/webhook' && req.method === 'POST') return await handleProntoidAgeWebhook(req,res);
  if (req.url === '/v1/verification/prontoid/kyc/webhook' && req.method === 'POST') return await handleProntoidKycWebhook(req,res);
  const user = await userFrom(req);
  if (!user) return fail(res,401,'Authentication required');
  if(req.url.startsWith('/v1/live/media/'))return await handleMedia(req,res,user);
  if(req.url.startsWith('/v1/verification/prontoid/'))return await handleProntoid(req,res,user);
  if (req.url === '/v1/live/eligibility' && req.method === 'GET') {
   return send(res,200,{identityVerified:await verified(user.id),canHost:await advertiserEligible(user.id),mediaEnabled,rates:await liveRates()});
  }
  if (req.url === '/v1/live/private-requests' && req.method === 'POST') {
   if (!(await verified(user.id))) return fail(res,403,'Adult identity verification required');
   const input = await body(req);
   if(!uuid(input.listingId))return fail(res,400,'Abra um anúncio publicado para solicitar uma sala privada.');
   const minutes=input.minutes===undefined?60:input.minutes;
   if(![15,30,45,60].includes(minutes))return fail(res,400,'Selecione uma duração válida.');
   // Only a currently published listing may receive a request from the public catalog.
   const {data:listing,error:listingError}=await db.from('sc_public_listings').select('advertiser_id').eq('id',input.listingId).eq('published',true).maybeSingle();
   if(listingError) throw listingError;
   if(!listing)return fail(res,404,'Este anúncio não está mais publicado. Abra novamente o perfil pela vitrine.');
   if(listing.advertiser_id===user.id)return fail(res,409,'Use outra conta verificada para solicitar uma sala privada neste perfil.');
   if (!(await advertiserEligible(listing.advertiser_id))) return fail(res,403,'Advertiser not eligible');
   const {private:rate}=await liveRates();
   if(rate&&input.acceptRateCents!==rate)return fail(res,409,'A sala privada custa '+reais(rate)+' por minuto. Atualize a página e confirme o valor para solicitar.');
   if(rate){
    const {data:wallet,error:walletError}=await db.from('sc_wallet').select('balance_cents').eq('user_id',user.id).maybeSingle();
    if(walletError)throw walletError;
    if((wallet?.balance_cents??0)<rate)return fail(res,402,'Saldo insuficiente. A sala privada custa '+reais(rate)+' por minuto. Adicione créditos à carteira.');
   }
   const {data,error} = await db.from('sc_live_private_requests').insert({advertiser_id:listing.advertiser_id,viewer_id:user.id,requested_minutes:minutes,rate_cents_per_minute:rate}).select('id,status,created_at').single();
   if(error) throw error;
   return send(res,201,data);
  }
  if (req.url === '/v1/live/rooms/public' && req.method === 'POST') {
   if (!(await advertiserEligible(user.id))) return fail(res,403,'Advertiser not eligible');
   const {paid}=await body(req);
   // O banco define o preço da coletiva; sem tarifa ligada, a criação é recusada (55000).
   const {data,error} = await db.from('sc_live_rooms').insert({advertiser_id:user.id,mode:'public',status:'draft',billing_modality:paid===true?'collective_paid':'free'}).select('id,mode,status,rate_cents_per_minute').single();
   if(error?.code === '55000') return fail(res,409,'A sala coletiva paga está desativada no momento.');
   if(error?.code === '23505') return fail(res,409,'Existing open room');
   if(error) throw error;
   await db.from('sc_live_audit_events').insert({room_id:data.id,actor_id:user.id,event_type:'room_draft_created'});
   return send(res,201,{...data,mediaEnabled});
  }
  if (req.url === '/v1/live/private-requests/inbox' && req.method === 'GET') {
   const {data,error}=await db.from('sc_live_private_requests').select('id,viewer_id,status,requested_minutes,created_at,room_id,rate_cents_per_minute').eq('advertiser_id',user.id).order('created_at',{ascending:false}).limit(30);
   if(error) throw error;
   return send(res,200,{requests:data});
  }
  if (req.url === '/v1/live/private-requests/mine' && req.method === 'GET') {
   const {data,error}=await db.from('sc_live_private_requests').select('id,advertiser_id,status,requested_minutes,created_at,room_id,rate_cents_per_minute').eq('viewer_id',user.id).order('created_at',{ascending:false}).limit(30);
   if(error) throw error;
   const ids=data.filter(request=>request.status==='accepted'&&request.room_id).map(request=>request.room_id);
   const liveIds=new Set();
   if(ids.length){
    const {data:rooms,error:roomError}=await db.from('sc_live_rooms').select('id,status,media_expires_at').in('id',ids).eq('mode','private');
    if(roomError)throw roomError;
    for(const room of rooms)if(onAir(room))liveIds.add(room.id);
   }
   return send(res,200,{requests:data.map(request=>({...request,room_live:liveIds.has(request.room_id)}))});
  }
  if (req.url === '/v1/live/private-requests/respond' && req.method === 'POST') {
   const input=await body(req);
   if(!uuid(input.requestId)||!['accept','decline','cancel'].includes(input.action)) return fail(res,400,'Invalid action');
   if(input.action==='accept' && !(await advertiserEligible(user.id))) return fail(res,403,'Advertiser not eligible');
   const {data,error}=await db.rpc('sc_live_transition_request',{p_request_id:input.requestId,p_actor:user.id,p_action:input.action});
   if(error) {
    if(error.code==='23505') return fail(res,409,'Já existe uma sala aberta. Encerre a sala atual antes de aceitar a solicitação privada.');
    if(error.message.includes('not available')||error.message.includes('not authorized')||error.message.includes('eligibility failed')) return fail(res,409,'Request unavailable or ineligible');
    throw error;
   }
   const result=data?.[0];
   if(result?.room_id) await db.from('sc_live_audit_events').insert({room_id:result.room_id,actor_id:user.id,event_type:'private_request_accepted'});
   return send(res,200,{requestId:result.request_id,status:result.request_status,roomId:result.room_id,mediaEnabled});
  }
  if (req.url === '/v1/live/rooms/mine' && req.method === 'GET') {
   const {data,error}=await db.from('sc_live_rooms').select('id,mode,status,created_at,started_at,ended_at,media_expires_at,rate_cents_per_minute').eq('advertiser_id',user.id).order('created_at',{ascending:false}).limit(30);
   if(error) throw error;
   return send(res,200,{rooms:data});
  }
  if (req.url === '/v1/live/rooms/end' && req.method === 'POST') {
   const input=await body(req);
   if(!uuid(input.roomId)) return fail(res,400,'Invalid room');
   const room=await withMediaRoom(input.roomId);
   if(!room)return fail(res,404,'Room not found');
   const participant=room.mode==='private'?await acceptedRequest(room.id):null;
   if(room.advertiser_id!==user.id&&participant?.viewer_id!==user.id)return fail(res,403,'Not authorized');
   if(room.status==='ended'&&room.advertiser_id===user.id){
    await disconnectEndedRoom(room);
    return send(res,200,{id:room.id,status:'ended',mediaEnabled});
   }
   if(!activeRoomStates.includes(room.status)||!(await endRoom(room,user.id)))return fail(res,409,'Room already changed');
   return send(res,200,{id:room.id,status:'ended',mediaEnabled});
  }
  if (req.url === '/v1/live/reports' && req.method === 'POST') {
   const input=await body(req);
   if(!uuid(input.roomId))return fail(res,400,'Invalid room');
   const reason=typeof input.reason==='string'?input.reason.trim():'';
   if(reason.length<5||reason.length>500)return fail(res,400,'Reason must be 5-500 characters');
   const room=await withMediaRoom(input.roomId);
   if(!room)return fail(res,404,'Room not found');
   if(room.advertiser_id!==user.id){
    const {data:participant,error:participantError}=await db.from('sc_live_participants').select('user_id').eq('room_id',room.id).eq('user_id',user.id).maybeSingle();
    if(participantError)throw participantError;
    if(!participant)return fail(res,403,'Only room participants may report this room');
   }
   const {data,error}=await db.from('sc_live_reports').insert({room_id:room.id,reporter_id:user.id,reason}).select('id,status,created_at').single();
   if(error)throw error;
   await audit(room.id,user.id,'room_reported');
   return send(res,201,data);
  }
  return fail(res,404,'Not found');
 } catch(e) {
  if(e.message === 'Payload too large') return fail(res,413,'Payload too large');
  if(e instanceof SyntaxError) return fail(res,400,'Invalid JSON');
  console.error('Secret Live API error',e.code || e.message);
  return fail(res,500,'Internal error');
 }
}).listen(Number(PORT),'0.0.0.0');
