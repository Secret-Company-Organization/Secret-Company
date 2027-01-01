// Homologação da Revant Pay (#66, Ordem 33) — a ÚNICA chamada de rede real desta ordem, e só a
// esta: GET /v1/health. Não cria, consulta, reembolsa nem cancela nenhuma cobrança; não move
// nenhum valor. Existe fora do "contrato universal" de apps/api/providers/revant_pay.mjs de
// propósito — esse contrato continua 100% bloqueado (callBlocked, sem exceção), exatamente como
// SushiPay e GGPix. Este script nunca é importado pelo servidor; existe só para ser executado à
// mão, uma vez, por quem tem a REVANT_PAY_API_KEY real (ela já está no Railway, secret-live-api).
//
// Este agente não deve manusear a chave — mesma regra já aplicada à SUPABASE_SERVICE_ROLE_KEY na
// Ordem 26. A chave nunca é escrita em nenhum arquivo, nunca é logada, nunca sai deste processo
// além da própria chamada HTTPS à Revant Pay.
//
// Uso (PowerShell, só no terminal de quem tem a chave — nunca cole a chave num arquivo ou chat):
//   $env:REVANT_PAY_API_KEY = Read-Host -AsSecureString "Cole a REVANT_PAY_API_KEY" | ConvertFrom-SecureString -AsPlainText
//   node scripts/ops/revant-pay-health-check.mjs
// Uso (bash):
//   read -rsp "Cole a REVANT_PAY_API_KEY: " REVANT_PAY_API_KEY && export REVANT_PAY_API_KEY && echo
//   node scripts/ops/revant-pay-health-check.mjs
//
// Observação sobre a Ordem: o pedido diz "validar a autenticação pelo endpoint /status". A API
// pública da Revant Pay não documenta nenhuma rota /status (isso é só uma página HTML de status
// do serviço, https://revantpay.com/status, sem relação com autenticação). A rota real e
// documentada para validar a chave é GET /v1/health ("Valida a API key e retorna o status da
// API") — é essa que este script chama, sem inventar nenhuma outra.
import { baseUrl, verifyWebhookSignature } from '../../apps/api/providers/revant_pay.mjs';
import { hmacSha256Hex } from '../../apps/api/providers/contract.mjs';

const apiKey = process.env.REVANT_PAY_API_KEY;
if (!apiKey) {
  console.error('REVANT_PAY_API_KEY não está definida neste terminal. Nada foi chamado.');
  process.exit(1);
}
if (!/^rpay_live_/.test(apiKey) && !/^rpay_test_/.test(apiKey)) {
  // Confirmado na doc: chaves de TESTE (rpay_test_) não autenticam a API REST pública — não há
  // sandbox REST confirmado. Isto é só um aviso (o formato pode ter mudado); nunca bloqueia a
  // chamada, e nunca imprime a chave.
  console.warn('Aviso: a chave não começa com "rpay_live_" nem "rpay_test_" — formato inesperado pela documentação lida em 31/12/2026, seguindo mesmo assim.');
}

const started = Date.now();
let response;
try {
  response = await fetch(`${baseUrl}/health`, {
    method: 'GET',
    headers: { 'x-api-key': apiKey },
    signal: AbortSignal.timeout(15_000),
  });
} catch (e) {
  console.error(`Falha de rede ao chamar GET ${baseUrl}/health:`, e.message);
  process.exit(1);
}
const elapsedMs = Date.now() - started;
const version = response.headers.get('x-revantpay-version');
const rateLimitRemaining = response.headers.get('x-ratelimit-remaining');
let bodyText = '';
try { bodyText = await response.text(); } catch { /* sem corpo ou não-texto — segue sem ele */ }

console.log(`GET ${baseUrl}/health -> HTTP ${response.status} em ${elapsedMs}ms`);
if (version) console.log(`x-revantpay-version: ${version}`);
if (rateLimitRemaining) console.log(`x-ratelimit-remaining: ${rateLimitRemaining}`);
// Corpo impresso só se for curto e não parecer conter a própria chave de volta (defesa extra,
// nunca confiar só na API para não ecoar segredo).
if (bodyText && bodyText.length < 500 && !bodyText.includes(apiKey)) {
  console.log('corpo da resposta:', bodyText);
}

if (response.status === 200) {
  console.log('\nResultado: autenticação válida (HTTP 200). Nenhuma cobrança foi criada ou consultada.');
} else if (response.status === 401) {
  console.log('\nResultado: chave ausente, inválida ou revogada (HTTP 401, documentado). Gere uma nova em https://revantpay.com/api-keys.');
} else if (response.status === 403) {
  console.log('\nResultado: chave sem permissão, conta bloqueada ou KYC não aprovado (HTTP 403, documentado). Conclua o KYC ou fale com o suporte da Revant Pay.');
} else if (response.status === 429) {
  console.log('\nResultado: rate limit excedido (HTTP 429, documentado — 100 req/min por padrão). Tente novamente em alguns segundos.');
} else {
  console.log(`\nResultado: HTTP ${response.status} não documentado para este endpoint como sucesso — não presuma que a chave é válida.`);
}

// Auto-teste local de assinatura (sem rede, sem criar nem receber nenhum webhook real): só
// confirma que REVANT_PAY_WEBHOOK_SECRET, se já configurada neste terminal, produz uma assinatura
// que a nossa própria verifyWebhookSignature aceita — útil para homologar o HMAC antes mesmo de
// existir um endpoint público para receber webhooks de verdade.
const webhookSecret = process.env.REVANT_PAY_WEBHOOK_SECRET;
if (webhookSecret) {
  const sampleRawBody = JSON.stringify({ event: 'charge.paid', timestamp: new Date().toISOString(), data: { charge_id: 'selftest', amount: 19.9 } });
  const t = String(Math.floor(Date.now() / 1000));
  const signature = hmacSha256Hex(webhookSecret, `${t}.${sampleRawBody}`);
  const ok = verifyWebhookSignature({ rawBody: sampleRawBody, headers: { 'x-revantpay-signature': `t=${t},v1=${signature}` }, secret: webhookSecret });
  console.log(`\nAuto-teste de assinatura HMAC (local, sem rede): ${ok ? 'OK — a verificação aceita uma assinatura própria com este segredo.' : 'FALHOU — revisar verifyWebhookSignature.'}`);
} else {
  console.log('\nREVANT_PAY_WEBHOOK_SECRET não definida neste terminal — pulando o auto-teste de assinatura (opcional).');
}
