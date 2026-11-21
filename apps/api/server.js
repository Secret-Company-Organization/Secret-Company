import http from 'node:http';
import { createClient } from '@supabase/supabase-js';

// Independent service. Do not deploy without HTTPS, rate limits, and provider review.
// This phase deliberately does NOT mint media tokens or allow streaming.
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
const uuid = x => typeof x === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(x);
http.createServer(async (req,res) => {
 if (req.method === 'OPTIONS') { res.writeHead(204, { 'access-control-allow-origin': CORS_ORIGIN, 'access-control-allow-methods':'GET,POST,OPTIONS', 'access-control-allow-headers':'authorization,content-type', vary:'Origin' }); return res.end(); }
 if (req.headers.origin && req.headers.origin !== CORS_ORIGIN) return fail(res,403,'Origin not allowed');
 if (req.url === '/health' && req.method === 'GET') return send(res,200,{ok:true,mediaEnabled:false});
 const user = await userFrom(req);
 if (!user) return fail(res,401,'Authentication required');
 try {
  if (req.url === '/v1/live/eligibility' && req.method === 'GET') {
   return send(res,200,{identityVerified:await verified(user.id),canHost:await advertiserEligible(user.id),mediaEnabled:false});
  }
  if (req.url === '/v1/live/private-requests' && req.method === 'POST') {
   if (!(await verified(user.id))) return fail(res,403,'Adult identity verification required');
   const input = await body(req);
   if (!uuid(input.advertiserId) || !Number.isInteger(input.minutes) || input.minutes < 5 || input.minutes > 240 || input.advertiserId === user.id) return fail(res,400,'Invalid request');
   if (!(await advertiserEligible(input.advertiserId))) return fail(res,403,'Advertiser not eligible');
   const {data,error} = await db.from('sc_live_private_requests').insert({advertiser_id:input.advertiserId,viewer_id:user.id,requested_minutes:input.minutes}).select('id,status,created_at').single();
   if(error) throw error;
   return send(res,201,data);
  }
  if (req.url === '/v1/live/rooms/public' && req.method === 'POST') {
   if (!(await advertiserEligible(user.id))) return fail(res,403,'Advertiser not eligible');
   const {data,error} = await db.from('sc_live_rooms').insert({advertiser_id:user.id,mode:'public',status:'draft'}).select('id,mode,status').single();
   if(error?.code === '23505') return fail(res,409,'Existing active room');
   if(error) throw error;
   await db.from('sc_live_audit_events').insert({room_id:data.id,actor_id:user.id,event_type:'room_draft_created'});
   return send(res,201,{...data,mediaEnabled:false});
  }
  return fail(res,404,'Not found');
 } catch(e) {
  if(e.message === 'Payload too large') return fail(res,413,'Payload too large');
  if(e instanceof SyntaxError) return fail(res,400,'Invalid JSON');
  console.error('Secret Live API error',e.code || e.message);
  return fail(res,500,'Internal error');
 }
}).listen(Number(PORT),'0.0.0.0');
