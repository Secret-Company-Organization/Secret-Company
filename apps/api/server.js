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
const coverTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);
async function sendListingCover(res, id) {
 if(!uuid(id))return fail(res,404,'Cover unavailable');
 const {data:listing,error:listingError}=await db.from('sc_public_listings')
  .select('advertiser_id,cover_storage_path').eq('id',id).eq('published',true).maybeSingle();
 if(listingError)throw listingError;
 if(!listing?.cover_storage_path)return fail(res,404,'Cover unavailable');
 const {data:media,error:mediaError}=await db.from('advertiser_media')
  .select('mime_type').eq('user_id',listing.advertiser_id).eq('storage_path',listing.cover_storage_path)
  .eq('review_status','approved').eq('is_cover',true).maybeSingle();
 if(mediaError)throw mediaError;
 if(!coverTypes.has(media?.mime_type))return fail(res,404,'Cover unavailable');
 const {data:photo,error}=await db.storage.from('advertiser-gallery-private').download(listing.cover_storage_path);
 if(error||!photo||photo.type.split(';')[0]!==media.mime_type||photo.size>5*1024*1024)return fail(res,404,'Cover unavailable');
 const bytes=Buffer.from(await photo.arrayBuffer());
 res.writeHead(200,{
  'content-type':media.mime_type,
  'content-length':bytes.length,
  'cache-control':'no-store',
  'x-content-type-options':'nosniff'
 });
 res.end(bytes);
}
http.createServer(async (req,res) => {
 if (req.method === 'OPTIONS') { res.writeHead(204, { 'access-control-allow-origin': CORS_ORIGIN, 'access-control-allow-methods':'GET,POST,OPTIONS', 'access-control-allow-headers':'authorization,content-type', vary:'Origin' }); return res.end(); }
 if (req.headers.origin && req.headers.origin !== CORS_ORIGIN) return fail(res,403,'Origin not allowed');
 if (req.url === '/health' && req.method === 'GET') return send(res,200,{ok:true,mediaEnabled:false});
 try {
  const cover=req.method==='GET'&&req.url.match(/^\/v1\/catalog\/covers\/([^/]+)$/);
  if(cover)return await sendListingCover(res,cover[1]);
  const user = await userFrom(req);
  if (!user) return fail(res,401,'Authentication required');
  if (req.url === '/v1/live/eligibility' && req.method === 'GET') {
   return send(res,200,{identityVerified:await verified(user.id),canHost:await advertiserEligible(user.id),mediaEnabled:false});
  }
  if (req.url === '/v1/live/private-requests' && req.method === 'POST') {
   if (!(await verified(user.id))) return fail(res,403,'Adult identity verification required');
   const input = await body(req);
   if (!uuid(input.listingId) || !Number.isInteger(input.minutes) || ![15,30,60].includes(input.minutes)) return fail(res,400,'Invalid listing or duration');
   // Only a currently published listing may receive a request from the public catalog.
   const {data:listing,error:listingError}=await db.from('sc_public_listings').select('advertiser_id').eq('id',input.listingId).eq('published',true).maybeSingle();
   if(listingError) throw listingError;
   if(!listing || listing.advertiser_id===user.id) return fail(res,404,'Listing unavailable');
   if (!(await advertiserEligible(listing.advertiser_id))) return fail(res,403,'Advertiser not eligible');
   const {data,error} = await db.from('sc_live_private_requests').insert({advertiser_id:listing.advertiser_id,viewer_id:user.id,requested_minutes:input.minutes}).select('id,status,created_at').single();
   if(error) throw error;
   return send(res,201,data);
  }
  if (req.url === '/v1/live/rooms/public' && req.method === 'POST') {
   if (!(await advertiserEligible(user.id))) return fail(res,403,'Advertiser not eligible');
   const {data,error} = await db.from('sc_live_rooms').insert({advertiser_id:user.id,mode:'public',status:'draft'}).select('id,mode,status').single();
   if(error?.code === '23505') return fail(res,409,'Existing open room');
   if(error) throw error;
   await db.from('sc_live_audit_events').insert({room_id:data.id,actor_id:user.id,event_type:'room_draft_created'});
   return send(res,201,{...data,mediaEnabled:false});
  }
  if (req.url === '/v1/live/private-requests/inbox' && req.method === 'GET') {
   const {data,error}=await db.from('sc_live_private_requests').select('id,viewer_id,status,requested_minutes,created_at,room_id').eq('advertiser_id',user.id).order('created_at',{ascending:false}).limit(30);
   if(error) throw error;
   return send(res,200,{requests:data});
  }
  if (req.url === '/v1/live/private-requests/mine' && req.method === 'GET') {
   const {data,error}=await db.from('sc_live_private_requests').select('id,advertiser_id,status,requested_minutes,created_at,room_id').eq('viewer_id',user.id).order('created_at',{ascending:false}).limit(30);
   if(error) throw error;
   return send(res,200,{requests:data});
  }
  if (req.url === '/v1/live/private-requests/respond' && req.method === 'POST') {
   const input=await body(req);
   if(!uuid(input.requestId)||!['accept','decline','cancel'].includes(input.action)) return fail(res,400,'Invalid action');
   if(input.action==='accept' && !(await advertiserEligible(user.id))) return fail(res,403,'Advertiser not eligible');
   const {data,error}=await db.rpc('sc_live_transition_request',{p_request_id:input.requestId,p_actor:user.id,p_action:input.action});
   if(error) {
    if(error.code==='23505') return fail(res,409,'Existing active room or accepted request');
    if(error.message.includes('not available')||error.message.includes('not authorized')||error.message.includes('eligibility failed')) return fail(res,409,'Request unavailable or ineligible');
    throw error;
   }
   const result=data?.[0];
   if(result?.room_id) await db.from('sc_live_audit_events').insert({room_id:result.room_id,actor_id:user.id,event_type:'private_request_accepted'});
   return send(res,200,{requestId:result.request_id,status:result.request_status,roomId:result.room_id,mediaEnabled:false});
  }
  if (req.url === '/v1/live/rooms/mine' && req.method === 'GET') {
   const {data,error}=await db.from('sc_live_rooms').select('id,mode,status,created_at,started_at,ended_at').eq('advertiser_id',user.id).order('created_at',{ascending:false}).limit(30);
   if(error) throw error;
   return send(res,200,{rooms:data});
  }
  if (req.url === '/v1/live/rooms/end' && req.method === 'POST') {
   const input=await body(req);
   if(!uuid(input.roomId)) return fail(res,400,'Invalid room');
   const {data:room,error:readError}=await db.from('sc_live_rooms').select('id,advertiser_id,mode,status').eq('id',input.roomId).maybeSingle();
   if(readError) throw readError;
   if(!room) return fail(res,404,'Room not found');
   let allowed=room.advertiser_id===user.id;
   if(!allowed && room.mode==='private'){
    const {data:participation,error:participantError}=await db.from('sc_live_private_requests').select('id').eq('room_id',room.id).eq('viewer_id',user.id).eq('status','accepted').limit(1);
    if(participantError) throw participantError;
    allowed=participation.length>0;
   }
   if(!allowed) return fail(res,403,'Not authorized');
   if(!['draft','scheduled'].includes(room.status)) return fail(res,409,'Room cannot be ended through this endpoint');
   const {data,error}=await db.from('sc_live_rooms').update({status:'ended',ended_at:new Date().toISOString(),started_at:new Date().toISOString()}).eq('id',room.id).in('status',['draft','scheduled']).select('id,status').maybeSingle();
   if(error) throw error;
   if(!data) return fail(res,409,'Room already changed');
   if(room.mode==='private') await db.from('sc_live_private_requests').update({status:'completed'}).eq('room_id',room.id).eq('status','accepted');
   await db.from('sc_live_audit_events').insert({room_id:room.id,actor_id:user.id,event_type:'room_closed_without_media'});
   return send(res,200,{...data,mediaEnabled:false});
  }
  return fail(res,404,'Not found');
 } catch(e) {
  if(e.message === 'Payload too large') return fail(res,413,'Payload too large');
  if(e instanceof SyntaxError) return fail(res,400,'Invalid JSON');
  console.error('Secret Live API error',e.code || e.message);
  return fail(res,500,'Internal error');
 }
}).listen(Number(PORT),'0.0.0.0');
