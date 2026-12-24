import http from 'node:http';
import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { AccessToken, RoomServiceClient, TrackSource, TwirpError } from 'livekit-server-sdk';

// Independent service. Do not deploy without HTTPS, rate limits, and provider review.
// Media runs only with a configured LiveKit project.
const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, PORT = '8080', CORS_ORIGIN } = process.env;
if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY || !CORS_ORIGIN) throw new Error('Missing server configuration');
const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const send = (res, status, value) => { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'access-control-allow-origin': CORS_ORIGIN, vary: 'Origin' }); res.end(JSON.stringify(value)); };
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
 const { data, error } = await db.from('advertiser_applications').select('status').eq('user_id', id).eq('status','approved').limit(1);
 if (error) throw error;
 return data.length > 0;
}
async function body(req) {
 let s = '';
 for await (const chunk of req) { s += chunk; if (s.length > 4096) throw new Error('Payload too large'); }
 return JSON.parse(s || '{}');
}
async function rawBody(req) {
 let s = '';
 for await (const chunk of req) { s += chunk; if (s.length > 16384) throw new Error('Payload too large'); }
 return s;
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
 PRONTOID_KYC_API_URL, PRONTOID_KYC_API_KEY, PRONTOID_KYC_API_SECRET, PRONTOID_KYC_WEBHOOK_SECRET,
 PRONTOID_KYC_SIGNATURE_CONFIRMED,
} = process.env;
const prontoidEnabled = PRONTOID_FEATURE_ENABLED === 'true' && PRONTOID_SANDBOX === 'true';
const looksLikeLiveKycKey = key => typeof key === 'string' && /^(pk|sk)_live_/.test(key);
if (prontoidEnabled && (looksLikeLiveKycKey(PRONTOID_KYC_API_KEY) || looksLikeLiveKycKey(PRONTOID_KYC_API_SECRET))) {
 throw new Error('PRONTOID_SANDBOX=true requires test-mode KYC credentials (pk_test_/sk_test_), not live keys');
}
function verifyProntoSignature(secret, rawBodyText, signatureHeader) {
 if (!secret || !signatureHeader || typeof signatureHeader !== 'string') return false;
 const expected = crypto.createHmac('sha256', secret).update(rawBodyText, 'utf8').digest('hex');
 const expectedBuf = Buffer.from(expected, 'utf8');
 const givenBuf = Buffer.from(signatureHeader, 'utf8');
 if (expectedBuf.length !== givenBuf.length) return false;
 return crypto.timingSafeEqual(expectedBuf, givenBuf);
}
async function prontoidCreateAgeSession(clientReference, state) {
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
 const res = await fetch(PRONTOID_KYC_API_URL, {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'X-API-Key': PRONTOID_KYC_API_KEY, 'X-API-Secret': PRONTOID_KYC_API_SECRET },
  body: JSON.stringify({ client_reference: clientReference, state }),
 });
 const data = await res.json().catch(() => ({}));
 if (!res.ok || !data.success) throw Object.assign(new Error('ProntoID KYC session creation failed'), { status: res.status });
 return data;
}
async function createProntoidSession(res, user, kind) {
 const { data, error } = await db.rpc('sc_create_prontoid_session', { p_kind: kind });
 if (error) {
  if (error.message?.includes('session already pending')) return fail(res, 409, 'Já existe uma verificação em andamento.');
  if (error.message?.includes('already verified')) return fail(res, 409, 'Verificação já concluída.');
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
 try { payload = JSON.parse(raw); } catch { return fail(res, 400, 'Invalid JSON'); }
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
 let nextStatus = 'inconclusive';
 const authenticityPassed = obj.is_authentic === true;
 if (payload.type === 'age_verification.succeeded' && obj.verification_status === 'complete' && obj.is_adult === true && authenticityPassed) nextStatus = 'approved';
 else if (payload.type === 'age_verification.failed' || obj.is_adult === false) nextStatus = 'rejected';
 const { error: applyError } = await db.from('sc_prontoid_verifications')
  .update({
   status: nextStatus,
   age_verified: nextStatus === 'approved',
   authenticity_passed: authenticityPassed,
   age_value: Number.isInteger(obj.age) ? obj.age : null,
   provider_event_id: eventId,
   completed_at: new Date().toISOString(),
   updated_at: new Date().toISOString(),
  })
  .eq('id', row.id).eq('status', 'pending');
 if (applyError) {
  if (applyError.code === '23505') return send(res, 200, { ok: true }); // same event applied concurrently
  throw applyError;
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
 try { payload = JSON.parse(raw); } catch { return fail(res, 400, 'Invalid JSON'); }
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
 const allPresentChecksPassed = Object.values(checks).every(value => value === 'passed');
 const identityVerified = checks.identity_verification === 'passed';
 const ageVerified = 'age_verification' in checks ? checks.age_verification === 'passed' : null;
 const livenessPassed = 'liveness_check' in checks ? checks.liveness_check === 'passed' : null;
 const faceMatchPassed = 'face_match' in checks ? checks.face_match === 'passed' : null;
 let nextStatus = 'inconclusive';
 if (payload.status === 'approved' && identityVerified && allPresentChecksPassed) nextStatus = 'approved';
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
 if (req.url === '/v1/verification/prontoid/age/session' && req.method === 'POST') return await createProntoidSession(res, user, 'subscriber_age');
 if (req.url === '/v1/verification/prontoid/kyc/session' && req.method === 'POST') return await createProntoidSession(res, user, 'companion_kyc');
 if (req.url === '/v1/verification/prontoid/status' && req.method === 'GET') {
  const { data, error } = await db.rpc('sc_my_prontoid_status');
  if (error) throw error;
  return send(res, 200, { statuses: data });
 }
 return fail(res, 404, 'Not found');
}
// --- end ProntoID verification ----------------------------------------------------------------
const roomFields='id,advertiser_id,mode,status,provider_room_name,media_expires_at';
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
async function acceptedRequest(roomId){
 const {data,error}=await db.from('sc_live_private_requests').select('viewer_id,requested_minutes').eq('room_id',roomId).eq('status','accepted').maybeSingle();
 if(error)throw error;
 return data;
}
function onAir(room){
 return room.status==='live'&&room.media_expires_at&&Date.parse(room.media_expires_at)>Date.now();
}
async function mintRoomToken(room,userId,host){
 const token=new AccessToken(LIVEKIT_API_KEY,LIVEKIT_API_SECRET,{identity:userId,ttl:'60s'});
 token.addGrant({room:room.provider_room_name,roomJoin:true,canSubscribe:!host,canPublish:host,
  canPublishData:true,...(host?{canPublishSources:[TrackSource.CAMERA,TrackSource.MICROPHONE]}:{})});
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

async function publicLiveRooms(){
  const {data,error}=await db.from('sc_live_rooms').select('id,advertiser_id').eq('mode','public').eq('status','live')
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
   return listing?[{id:row.id,listingId:listing.id,advertiserId:row.advertiser_id,name:listing.stage_name,city:listing.city,endedAt:row.ended_at??null}]:[];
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
 const publicFields=({listingId,name,city,endedAt})=>({listingId,name,city,endedAt});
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
 const {roomId}=await body(req);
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
  return send(res,200,await mintRoomToken(room,user.id,false));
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
  const participants=await provider.listParticipants(room.provider_room_name);
  if(!participants.some(participant=>participant.identity===user.id&&participant.tracks.some(track=>track.source===TrackSource.CAMERA)))return fail(res,409,'Publish camera before going live');
  const now=Date.now(),minutes=privateRequest?.requested_minutes??60;
  const {data,error}=await db.from('sc_live_rooms').update({status:'live',started_at:new Date(now).toISOString(),media_expires_at:new Date(now+minutes*60000).toISOString()})
   .eq('id',room.id).eq('status',room.status).eq('provider_room_name',room.provider_room_name)
   .gt('media_expires_at',new Date(now).toISOString()).select('id').maybeSingle();
  if(error)throw error;
  if(!data)return fail(res,409,'Room already changed');
  await audit(room.id,user.id,'media_live');
  return send(res,200,{status:'live'});
 }
 if(onAir(room))return send(res,200,await mintRoomToken(room,user.id,true));
 if(room.status==='live')return fail(res,409,'Room expired');
 if(room.provider_room_name){
  if(Date.parse(room.media_expires_at)<=Date.now())return fail(res,409,'Room expired');
  return send(res,200,await mintRoomToken(room,user.id,true));
 }
 const name='sc-'+room.id;
 await provider.createRoom({name,emptyTimeout:60,departureTimeout:20,maxParticipants:room.mode==='private'?2:50});
 const {data,error}=await db.from('sc_live_rooms').update({provider_room_name:name,media_expires_at:new Date(Date.now()+120000).toISOString()})
  .eq('id',room.id).eq('status',room.status).is('provider_room_name',null).select(roomFields).maybeSingle();
 if(error)throw error;
 if(!data){
  const current=await withMediaRoom(room.id);
  if(current?.provider_room_name===name&&activeRoomStates.includes(current.status)&&Date.parse(current.media_expires_at)>Date.now())return send(res,200,await mintRoomToken(current,user.id,true));
  await deleteProviderRoom(name);
  return fail(res,409,'Room already changed');
 }
 await audit(room.id,user.id,'media_prepared');
 return send(res,200,await mintRoomToken(data,user.id,true));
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
if(mediaEnabled)setInterval(()=>expireMediaRooms().catch(error=>console.error('Secret Live expiration',error.code||error.name)),15000).unref();

http.createServer(async (req,res) => {
 if (req.method === 'OPTIONS') { res.writeHead(204, { 'access-control-allow-origin': CORS_ORIGIN, 'access-control-allow-methods':'GET,POST,OPTIONS', 'access-control-allow-headers':'authorization,content-type', vary:'Origin' }); return res.end(); }
 if (req.headers.origin && req.headers.origin !== CORS_ORIGIN) return fail(res,403,'Origin not allowed');
 if (req.url === '/health' && req.method === 'GET') return send(res,200,{ok:true,mediaEnabled});
 try {
  if(req.url==='/v1/live/public-directory'&&req.method==='GET')return send(res,200,await publicLiveDirectory());
  if(req.url==='/v1/live/public-availability'&&req.method==='GET'){
   const rooms=mediaEnabled?await publicLiveRooms():[];
   return send(res,200,{listingIds:rooms.map(room=>room.listingId)});
  }
  // Webhooks are authenticated by provider signature, never by a Bearer session.
  if (req.url === '/v1/verification/prontoid/age/webhook' && req.method === 'POST') return await handleProntoidAgeWebhook(req,res);
  if (req.url === '/v1/verification/prontoid/kyc/webhook' && req.method === 'POST') return await handleProntoidKycWebhook(req,res);
  const user = await userFrom(req);
  if (!user) return fail(res,401,'Authentication required');
  if(req.url.startsWith('/v1/live/media/'))return await handleMedia(req,res,user);
  if(req.url.startsWith('/v1/verification/prontoid/'))return await handleProntoid(req,res,user);
  if (req.url === '/v1/live/eligibility' && req.method === 'GET') {
   return send(res,200,{identityVerified:await verified(user.id),canHost:await advertiserEligible(user.id),mediaEnabled});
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
   const {data,error} = await db.from('sc_live_private_requests').insert({advertiser_id:listing.advertiser_id,viewer_id:user.id,requested_minutes:minutes}).select('id,status,created_at').single();
   if(error) throw error;
   return send(res,201,data);
  }
  if (req.url === '/v1/live/rooms/public' && req.method === 'POST') {
   if (!(await advertiserEligible(user.id))) return fail(res,403,'Advertiser not eligible');
   const {data,error} = await db.from('sc_live_rooms').insert({advertiser_id:user.id,mode:'public',status:'draft'}).select('id,mode,status').single();
   if(error?.code === '23505') return fail(res,409,'Existing open room');
   if(error) throw error;
   await db.from('sc_live_audit_events').insert({room_id:data.id,actor_id:user.id,event_type:'room_draft_created'});
   return send(res,201,{...data,mediaEnabled});
  }
  if (req.url === '/v1/live/private-requests/inbox' && req.method === 'GET') {
   const {data,error}=await db.from('sc_live_private_requests').select('id,viewer_id,status,requested_minutes,created_at,room_id').eq('advertiser_id',user.id).order('created_at',{ascending:false}).limit(30);
   if(error) throw error;
   return send(res,200,{requests:data});
  }
  if (req.url === '/v1/live/private-requests/mine' && req.method === 'GET') {
   const {data,error}=await db.from('sc_live_private_requests').select('id,advertiser_id,status,requested_minutes,created_at,room_id').eq('viewer_id',user.id).order('created_at',{ascending:false}).limit(30);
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
   const {data,error}=await db.from('sc_live_rooms').select('id,mode,status,created_at,started_at,ended_at,media_expires_at').eq('advertiser_id',user.id).order('created_at',{ascending:false}).limit(30);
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
  return fail(res,404,'Not found');
 } catch(e) {
  if(e.message === 'Payload too large') return fail(res,413,'Payload too large');
  if(e instanceof SyntaxError) return fail(res,400,'Invalid JSON');
  console.error('Secret Live API error',e.code || e.message);
  return fail(res,500,'Internal error');
 }
}).listen(Number(PORT),'0.0.0.0');
