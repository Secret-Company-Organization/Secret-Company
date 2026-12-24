import { createClient } from 'npm:@supabase/supabase-js@2.57.0';

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
 auth: { persistSession: false, autoRefreshToken: false }
});
// Only the site's own origin may read this JSON over fetch(); media bytes (img/video src)
// render cross-origin regardless, same as catalog-cover today, so they need no CORS header.
const allowedOrigins = new Set(['https://secret-company-web-preview-1b8fc3ac.up.railway.app']);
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
   headers: { ...headers, 'Access-Control-Allow-Methods': 'GET, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' }
  });
 }
 if (request.method !== 'GET') return new Response(null, { status: 405, headers: { ...headers, Allow: 'GET, OPTIONS' } });
 const params = new URL(request.url).searchParams;
 const listing = params.get('listing');
 if (!listing || !uuid.test(listing)) return unavailable();
 const media = params.get('media');

 if (!media) {
  const { data: items, error } = await db.rpc('sc_public_gallery_items', { p_listing_id: listing });
  if (error) {
   console.error('Gallery listing failed', error.code);
   return new Response(null, { status: 503, headers });
  }
  const body = JSON.stringify((items ?? []).map((item: Record<string, unknown>) => ({
   id: item.id,
   mediaType: item.media_type,
   mimeType: item.mime_type,
   isCover: item.is_cover
  })));
  return new Response(body, { headers: { ...headers, 'Content-Type': 'application/json' } });
 }

 if (!uuid.test(media)) return unavailable();
 const { data: source, error } = await db
  .rpc('sc_public_gallery_item_source', { p_listing_id: listing, p_media_id: media })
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
