// Worker exclusivo do frontend: secretcompany.site e www. Não atende api.secretcompany.site, não
// recebe webhooks e não guarda segredos. Só repassa leituras de arquivos estáticos ao Railway.
const UPSTREAM = 'https://secret-company-web-preview-1b8fc3ac.up.railway.app';
const APEX = 'secretcompany.site';
const WWW = 'www.secretcompany.site';

export default {
 async fetch(request) {
  const url = new URL(request.url);
  if (url.hostname !== APEX && url.hostname !== WWW) return new Response('Not found', { status: 404 });
  // Uma única origem canônica: a sessão do Supabase fica no localStorage, que é separado por origem.
  // O fragmento (#access_token=… da recuperação de senha) é mantido pelo navegador no redirecionamento.
  if (url.hostname === WWW || url.protocol !== 'https:') {
   return new Response(null, { status: 308, headers: { Location: `https://${APEX}${url.pathname}${url.search}` } });
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
   return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET, HEAD' } });
  }
  // O site é estático: cookies, Authorization e a query das páginas (que pode trazer token_hash) não
  // são necessários no servidor de origem, então não saem daqui. Em /assets/ a query é só a versão.
  const search = url.pathname.startsWith('/assets/') ? url.search : '';
  const headers = new Headers();
  for (const name of ['accept', 'accept-encoding', 'if-none-match', 'if-modified-since', 'range', 'if-range']) {
   const value = request.headers.get(name);
   if (value) headers.set(name, value);
  }
  let upstream;
  try {
   upstream = await fetch(UPSTREAM + url.pathname + search, {
    method: request.method, headers, redirect: 'manual',
    cf: { cacheTtl: 0 } // revalida sempre: um deploy no Railway aparece na hora no domínio
   });
  } catch {
   return new Response('Serviço temporariamente indisponível. Tente novamente.', {
    status: 502, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }
   });
  }
  const response = new Response(upstream.body, upstream);
  // O nginx monta Location absoluto com o próprio host (ex.: /assets -> /assets/).
  const location = response.headers.get('Location');
  if (location) {
   const target = new URL(location, UPSTREAM);
   if (target.hostname === new URL(UPSTREAM).hostname) {
    response.headers.set('Location', `https://${APEX}${target.pathname}${target.search}`);
   }
  }
  return response;
 }
};
