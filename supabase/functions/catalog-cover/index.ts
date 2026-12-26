import { createClient } from 'npm:@supabase/supabase-js@2.57.0';

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
 auth: { persistSession: false, autoRefreshToken: false }
});
const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
const unavailable = () => new Response('Cover unavailable', { status: 404, headers });
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

Deno.serve(async (request) => {
 if (request.method !== 'GET') return new Response(null, { status: 405, headers: { ...headers, Allow: 'GET' } });
 const id = new URL(request.url).searchParams.get('listing');
 if (!id || !uuid.test(id)) return unavailable();
 const { data: source, error } = await db.rpc('sc_public_cover_source', { p_listing_id: id }).maybeSingle();
 if (error) {
  console.error('Cover lookup failed', error.code);
  return new Response(null, { status: 503, headers });
 }
 if (!source) return unavailable();
 const { data: photo, error: downloadError } = await db.storage.from('advertiser-gallery-private').download(source.storage_path);
 if (downloadError || !photo || photo.type.split(';')[0] !== source.mime_type || photo.size > 5 * 1024 * 1024) return unavailable();
 return new Response(photo, { headers: { ...headers, 'Content-Type': source.mime_type } });
});
