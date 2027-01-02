import { createClient } from 'npm:@supabase/supabase-js@2.57.0';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
// Anon-level project key — not a secret, same one already embedded client-side in index.html and
// used by apps/api/server.js's userClient(). Read from SUPABASE_ANON_KEY, which the Supabase Edge
// Runtime injects automatically into every function (same mechanism that already provides
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY above, confirmed live for this exact function) — no
// new project secret needs to be configured before deploy. Needed here so the gallery-items and
// gallery-item-source RPCs run as the real caller (auth.uid()/sc_is_verified_subscriber() must see
// the browser's own JWT), never as the service role. Storage download below is unaffected and
// keeps using the service-role client, same as before.
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!;
const db = createClient(SUPABASE_URL, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
 auth: { persistSession: false, autoRefreshToken: false }
});
// Only the site's own origins may read this JSON over fetch(); media bytes (img/video src)
// render cross-origin regardless, same as catalog-cover today, so they need no CORS header.
const allowedOrigins = new Set([
 'https://secretcompany.site',
 'https://www.secretcompany.site',
 'https://secret-company-web-preview-1b8fc3ac.up.railway.app'
]);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const maxBytes = (mediaType: string) => (mediaType === 'video' ? 100 * 1024 * 1024 : 5 * 1024 * 1024);

Deno.serve(async (request) => {
 const origin = request.headers.get('Origin');
 const allowOrigin = origin && allowedOrigins.has(origin) ? origin : undefined;
 const headers: Record<string, string> = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', Vary: 'Origin' };
 if (allowOrigin) headers['Access-Control-Allow-Origin'] = allowOrigin;
 const unavailable = () => new Response('Gallery item unavailable', { status: 404, headers });

 if (request.method === 'OPTIONS') {
  return new Response(null, {
   status: 204,
   headers: { ...headers, 'Access-Control-Allow-Methods': 'GET, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, Authorization' }
  });
 }
 if (request.method !== 'GET') return new Response(null, { status: 405, headers: { ...headers, Allow: 'GET, OPTIONS' } });
 // Gallery media (beyond the single public cover handled by catalog-cover) is restricted to
 // identity/age-verified subscribers (sc_is_verified_subscriber(), enforced inside the two RPCs
 // below) — a caller with no Authorization header can never be one, so reject before any lookup.
 const authHeader = request.headers.get('Authorization');
 if (!authHeader) return new Response(null, { status: 401, headers });
 const userDb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  global: { headers: { Authorization: authHeader } },
  auth: { persistSession: false, autoRefreshToken: false }
 });
 const params = new URL(request.url).searchParams;
 const listing = params.get('listing');
 if (!listing || !uuid.test(listing)) return unavailable();
 const media = params.get('media');
 // scope=private: galeria privada (assinante verificado + solicitação aceita, não expirada nem revogada). Cada requisição
 // reavalia a autorização com o JWT de quem navega; não há URL durável (revogação/expiração valem na hora).
 const priv = params.get('scope') === 'private';
 const itemsRpc = priv ? 'sc_private_gallery_items' : 'sc_public_gallery_items';
 const sourceRpc = priv ? 'sc_private_gallery_item_source' : 'sc_public_gallery_item_source';

 if (!media) {
  const { data: items, error } = await userDb.rpc(itemsRpc, { p_listing_id: listing });
  if (error) {
   console.error('Gallery listing failed', error.code);
   return new Response(null, { status: 503, headers });
  }
  const body = JSON.stringify((items ?? []).map((item: Record<string, unknown>) => ({
   id: item.id,
   mediaType: item.media_type,
   mimeType: item.mime_type,
   isCover: item.is_cover ?? false
  })));
  return new Response(body, { headers: { ...headers, 'Content-Type': 'application/json' } });
 }

 if (!uuid.test(media)) return unavailable();
 const { data: source, error } = await userDb
  .rpc(sourceRpc, { p_listing_id: listing, p_media_id: media })
  .maybeSingle();
 if (error) {
  console.error('Gallery item lookup failed', error.code);
  return new Response(null, { status: 503, headers });
 }
 if (!source) return unavailable();
 const { data: file, error: downloadError } = await db.storage.from('advertiser-gallery-private').download(source.storage_path);
 if (
  downloadError || !file ||
  file.type.split(';')[0] !== source.mime_type ||
  file.size > maxBytes(source.media_type)
 ) return unavailable();
 return new Response(file, { headers: { ...headers, 'Content-Type': source.mime_type } });
});
