import { callBlocked, hmacSha256Hex, constantTimeHexEqual, WEBHOOK_TIMESTAMP_TOLERANCE_SECONDS } from './contract.mjs';

// Revant Pay (#66, Ordem 33/34) — Max escolheu este provedor e registrou REVANT_PAY_API_KEY no
// Railway (secret-live-api, deploy SUCCESS). Documentação pública localizada e lida verbatim em
// 31/12/2026: https://www.revantpay.com/openapi.json (OpenAPI 3.1 oficial) e
// https://revantpay.com/llms-full.txt (guia de integração oficial, mesmos endpoints/campos do
// OpenAPI — nenhuma divergência entre as duas fontes, exceto a observada abaixo).
//
// Ordem 34 — diferente de sushipay.mjs/ggpix.mjs (que continuam 100% bloqueados por
// callBlocked(), intocados nesta ordem): createCharge/getChargeStatus/createRefund AGORA fazem a
// chamada de rede real (fetch), porque a Ordem 34 pede explicitamente "implementar as rotas reais
// de criação, consulta e confirmação". O que mantém isto seguro não é mais um bloqueio dentro do
// adaptador, e sim os TRÊS interruptores de banco já existentes e deliberadamente desligados
// (ver supabase/migrations/20261231220000_order34_revant_pay_self_checkout.sql):
// sc_private.sc_require_financial_system_active() (suspensão de emergência), operating_mode
// (nasce 'simulation', só muda para 'production' com staff+MFA+confirmação+ledger limpo — Ordem
// 22) e sc_payment_provider_features.charge (nasce false — Ordem 15). Sem os três ligados,
// nenhuma rota de server.js chega a invocar estas funções. createTransfer (saque) continua
// chamando callBlocked(): fora do escopo de "criação/consulta/confirmação de Pix" da Ordem 34, e
// a Ordem 33 já havia decidido não habilitar saque real sem validar esse contrato à parte.
// Nenhuma credencial é lida por este arquivo: a API key é sempre recebida como argumento
// explícito (apiKey), nunca de process.env — quem a lê do ambiente é server.js, no mesmo padrão
// já usado para SUPABASE_SERVICE_ROLE_KEY — mantendo este adaptador puro e testável sem segredo
// real (os testes isolados usam fetch simulado, nunca uma chave de verdade).
//
// Particularidade confirmada desta API (diferente de SushiPay/GGPix): todo `amount` é em REAIS
// (decimal), nunca em centavos ("Valores (amount) sempre em REAIS (decimal), nunca em centavos" —
// OpenAPI info.description; reforçado como regra #2 do llms-full.txt). Este adaptador converte
// nos dois sentidos para manter o vocabulário em centavos (amountCents) usado pelo resto do
// backend (sc_payment_intents.amount_cents), evitando propagar a unidade errada para o banco.
export const code = 'revant_pay';
export const baseUrl = 'https://api.revantpay.com/v1';
export const capabilities = Object.freeze({
  charge: true, query: true, webhook: true, refund: true,
  split: false, // confirmado NÃO disponível na API pública (FAQ: "Não. A API pública não oferece
                // rotas para criar subcontas ou dividir automaticamente uma cobrança") — negativo
                // comprovado, não "não comprovado".
  transfer: true, // saque via Pix documentado, mas só aceito quando `allow_withdrawals=true` na
                   // API key (desligado por padrão em chaves novas — confirmado na doc).
  sandbox: false, // confirmado NÃO existir sandbox REST público: "O painel /sandbox é um
                   // simulador interno e suas chaves rpay_test_ não autenticam chamadas da API
                   // REST pública."
});

const centsToReais = (cents) => Math.round(cents) / 100;
const reaisToCents = (reais) => Math.round(Number(reais) * 100);

// Mínimo documentado para PIX: confirmado em DOIS lugares independentes — "Regras de negócio"
// (llms-full.txt §3: "Valor mínimo: PIX R$ 3,00") e o schema OpenAPI (`PixChargeRequest.amount.
// minimum: 3`). A tabela de campos da própria seção 4 do llms-full.txt diz "reais, >= 5" para o
// mesmo campo — uma inconsistência interna da documentação do fornecedor entre duas seções.
// Usamos o valor confirmado em dois lugares (3) em vez do valor isolado (5), e registramos a
// divergência aqui em vez de escondê-la.
const MIN_PIX_CENTS = 300;
// Acima de R$ 1.000,00 o CPF do cliente é obrigatório (confirmado, llms-full.txt §3/§4).
const CPF_REQUIRED_ABOVE_CENTS = 100_000;

// POST /v1/charges/pix (alias documentado: POST /v1/charges) — confirmado no OpenAPI e no guia.
export function buildChargeRequest({
  amountCents, description, customerName, customerEmail, customerCpf, customerPhone,
  externalId, couponCode, webhookUrl, idempotencyKey,
}) {
  if (!Number.isInteger(amountCents) || amountCents < MIN_PIX_CENTS) {
    throw new Error(`revant_pay: amountCents deve ser inteiro >= ${MIN_PIX_CENTS} (centavos, equivalente a R$ ${centsToReais(MIN_PIX_CENTS).toFixed(2)})`);
  }
  if (amountCents > CPF_REQUIRED_ABOVE_CENTS && !customerCpf) {
    throw new Error('revant_pay: customerCpf é obrigatório para PIX acima de R$ 1.000,00');
  }
  const headers = { 'content-type': 'application/json' };
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
  return {
    method: 'POST',
    path: '/charges/pix',
    headers,
    body: {
      amount: centsToReais(amountCents),
      description,
      customer_name: customerName,
      customer_email: customerEmail,
      customer_cpf: customerCpf,
      customer_phone: customerPhone,
      external_id: externalId,
      coupon_code: couponCode,
      webhook_url: webhookUrl,
    },
  };
}

// Resposta documentada (OpenAPI schema PixCharge + exemplo do guia): charge_id, gateway_id,
// external_id, status, amount, method, fee, net_amount, webhook_url, pix.{qr_code, qr_code_url,
// qr_code_base64, expires_at}. qr_code_url é um data URI (data:image/png;base64,...), pronto para
// <img src>; qr_code_base64 é o mesmo conteúdo sem o prefixo.
export function parseChargeResponse(json) {
  return {
    providerReference: json?.charge_id ?? null,
    gatewayId: json?.gateway_id ?? null,
    // Complemento da Ordem 35: o identificador externo (sempre o id da nossa própria
    // sc_payment_intents, enviado em external_id na criação) agora é extraído para que quem chama
    // possa confirmar que a resposta/consulta realmente se refere à cobrança esperada, e não só
    // confiar no charge_id sozinho.
    externalId: json?.external_id ?? null,
    status: json?.status ?? null,
    amountCents: json?.amount != null ? reaisToCents(json.amount) : null,
    feeCents: json?.fee != null ? reaisToCents(json.fee) : null,
    netAmountCents: json?.net_amount != null ? reaisToCents(json.net_amount) : null,
    qrCode: json?.pix?.qr_code ?? null,
    qrCodeImageDataUri: json?.pix?.qr_code_url ?? null,
    qrCodeImageBase64: json?.pix?.qr_code_base64 ?? null,
    expiresAt: json?.pix?.expires_at ?? null,
    raw: json,
  };
}

// GET /v1/charges/{charge_id} — confirmado. Status documentados: pending, processing, approved,
// failed, expired, cancelled, refunded, charged_back.
export function buildStatusRequest(providerReference) {
  return { method: 'GET', path: `/charges/${encodeURIComponent(providerReference)}` };
}

// POST /v1/charges/{charge_id}/refund — confirmado ("Reembolsa uma cobrança paga"). Sem campo de
// valor parcial documentado em nenhuma das duas fontes: nunca inventamos um parâmetro de amount
// aqui. Gera o evento de webhook charge.refunded.
export function buildRefundRequest(providerReference) {
  return { method: 'POST', path: `/charges/${encodeURIComponent(providerReference)}/refund` };
}

// POST /v1/charges/{charge_id}/cancel — confirmado, só para cobrança ainda `pending`. Gera
// charge.cancelled. Não faz parte do "contrato universal" dos outros adaptadores (nenhum dos
// dois documenta uma rota de cancelamento separada do estorno), mas é real e documentada aqui.
export function buildCancelRequest(providerReference) {
  return { method: 'POST', path: `/charges/${encodeURIComponent(providerReference)}/cancel` };
}

// Confirmado: header `X-Revantpay-Signature: t=<unix>,v1=<hex>`, HMAC-SHA256 de `${t}.${rawBody}`
// com o webhook_secret da API key — mesmo formato t=/v1= usado pela GGPix, e a própria doc oficial
// da Revant Pay usa 300s como janela de tolerância no exemplo de validação (Node/Python/PHP),
// igual à constante já compartilhada em contract.mjs.
export function verifyWebhookSignature({ rawBody, headers, secret, now = Date.now() }) {
  if (!secret) return false;
  const header = headers['x-revantpay-signature'];
  if (!header) return false;
  const match = /^t=(\d+),v1=([0-9a-f]+)$/.exec(header);
  if (!match) return false;
  const [, timestampStr, signature] = match;
  const timestamp = Number(timestampStr);
  if (!Number.isFinite(timestamp) || Math.abs(now / 1000 - timestamp) > WEBHOOK_TIMESTAMP_TOLERANCE_SECONDS) return false;
  const expected = hmacSha256Hex(secret, `${timestampStr}.${rawBody}`);
  return constantTimeHexEqual(expected, signature);
}

// Eventos confirmados da API REST associada à API Key (a doc é explícita: a área de webhooks do
// PAINEL tem outro catálogo payment.*/withdrawal.* e instrui a NÃO usar esses nomes para validar
// eventos da API REST — só os nomes charge.* abaixo valem aqui): charge.paid, charge.failed,
// charge.expired, charge.cancelled, charge.refunded, charge.charged_back. Mapeamento para o
// vocabulário interno (succeeded/failed/refunded/chargeback) de sc_process_payment_webhook_event —
// expired/cancelled nunca tiveram sucesso, tratados como failed (mesmo critério já usado pela
// SushiPay para sale.expired e pela GGPix para CANCELED).
const EVENT_STATUS_MAP = {
  'charge.paid': 'succeeded',
  'charge.failed': 'failed',
  'charge.expired': 'failed',
  'charge.cancelled': 'failed',
  'charge.refunded': 'refunded',
  'charge.charged_back': 'chargeback',
};

// Achado real (mesma classe de defeito que a Ordem 15 corrigiu em sc_process_payment_webhook_event):
// nem o OpenAPI nem o llms-full.txt documentam um id de evento de webhook separado do charge_id —
// só `event` (tipo) + `data.charge_id`. A GGPix tem a mesma lacuna e reaproveita o id da transação
// como "id do evento", mas isso faz um evento REAL diferente (ex.: um charge.refunded chegando
// depois de um charge.paid já processado para a MESMA cobrança) colidir no índice único
// (provider, provider_event_id) do nosso sc_webhook_events e ser silenciosamente ignorado como
// "já processado" — nunca aplicando o efeito do segundo evento. Em vez de reproduzir essa lacuna,
// sintetizamos `${event}:${charge_id}` como provider_event_id: isso ainda deduplica corretamente
// reentregas do MESMO evento (mesmo tipo, mesma cobrança — exatamente o que a doc descreve em
// "Reentregas"), mas deixa de colidir eventos de tipos diferentes para a mesma cobrança, que agora
// conseguem ser aplicados (o guard de transição de estado da Ordem 15 continua sendo a defesa
// contra duplicidade real de efeito, nunca dependendo só deste id sintético).
export function parseWebhookEvent(json) {
  const newStatus = EVENT_STATUS_MAP[json?.event] ?? null;
  const data = json?.data ?? {};
  const chargeId = data.charge_id ?? null;
  return {
    providerEventId: chargeId && json?.event ? `${json.event}:${chargeId}` : null,
    providerReference: chargeId,
    // Complemento da Ordem 35 (item 2: "validar... identificador externo"): o objeto `data` do
    // webhook espelha os mesmos campos do charge (confirmado no OpenAPI/guia — mesmo schema
    // PixCharge), incluindo external_id.
    externalId: data.external_id ?? null,
    newStatus,
    amountCents: data.amount != null ? reaisToCents(data.amount) : null,
    raw: json,
  };
}

// POST /v1/payouts — confirmado (saque via Pix). A doc é explícita: "A solicitação só é aceita
// quando allow_withdrawals está explicitamente true naquela API Key" — desligado por padrão em
// chaves novas. Preparado aqui só como o contrato de requisição; habilitar de fato depende de
// validar esse contrato com a Revant Pay antes (Ordem 33: "não habilitar saques reais sem validar
// o contrato correspondente").
const MIN_PAYOUT_CENTS = 500; // R$ 5,00 — OpenAPI PayoutRequest.amount.minimum = 5 (confirmado).
const PIX_KEY_TYPES = Object.freeze(['cpf', 'cnpj', 'email', 'phone', 'random']);
export function buildTransferRequest({ amountCents, pixKey, pixKeyType, externalId, idempotencyKey }) {
  if (!Number.isInteger(amountCents) || amountCents < MIN_PAYOUT_CENTS) {
    throw new Error(`revant_pay: amountCents deve ser inteiro >= ${MIN_PAYOUT_CENTS} (centavos)`);
  }
  if (!PIX_KEY_TYPES.includes(pixKeyType)) {
    throw new Error(`revant_pay: pixKeyType deve ser um de ${PIX_KEY_TYPES.join(', ')}`);
  }
  const headers = { 'content-type': 'application/json' };
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
  return {
    method: 'POST',
    path: '/payouts',
    headers,
    body: { amount: centsToReais(amountCents), pix_key: pixKey, pix_key_type: pixKeyType, external_id: externalId },
  };
}

// Chamada HTTP real única para as três funções abaixo — helper interno, não exportado. Timeout de
// 15s (mesmo valor usado por scripts/ops/revant-pay-health-check.mjs) evita pendurar a requisição
// do cliente indefinidamente se a Revant Pay não responder. Corpo de erro não-OK é repassado no
// campo providerError do Error lançado, para quem chamar decidir o código HTTP a devolver, sem
// nunca vazar a apiKey (ela nunca entra no corpo/():s log — só no header enviado).
async function request(apiKey, { method, path, headers = {}, body, timeoutMs = 15000 }) {
  if (!apiKey) throw new Error(`revant_pay: apiKey not provided (required for a real ${method} ${path} call)`);
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { ...headers, 'x-api-key': apiKey },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text();
  let json = null;
  if (text) {
    try { json = JSON.parse(text); } catch { /* resposta não-JSON: json permanece null */ }
  }
  if (!res.ok) {
    const err = new Error(json?.error || `revant_pay: HTTP ${res.status}`);
    err.status = res.status;
    err.providerError = json;
    throw err;
  }
  return json;
}

// POST /v1/charges/pix — cria a cobrança Pix de verdade. apiKey é sempre passada pelo chamador
// (nunca lida daqui); params é o mesmo objeto de buildChargeRequest (amountCents em centavos,
// convertido para reais dentro de buildChargeRequest).
export async function createCharge(apiKey, params) {
  const { method, path, headers, body } = buildChargeRequest(params);
  const json = await request(apiKey, { method, path, headers, body });
  return parseChargeResponse(json);
}

// GET /v1/charges/{id} — consulta o status real de uma cobrança já criada.
export async function getChargeStatus(apiKey, providerReference, { timeoutMs } = {}) {
  const { method, path } = buildStatusRequest(providerReference);
  const json = await request(apiKey, { method, path, timeoutMs });
  return parseChargeResponse(json);
}

// POST /v1/charges/{id}/refund — estorna uma cobrança real já paga (sem campo de valor parcial,
// como documentado — ver buildRefundRequest).
export async function createRefund(apiKey, providerReference) {
  const { method, path } = buildRefundRequest(providerReference);
  const json = await request(apiKey, { method, path });
  return parseChargeResponse(json);
}

// Saque (payout) continua fora do escopo da Ordem 34 ("criação, consulta e confirmação de
// pagamentos Pix" — não saque) e a Ordem 33 já havia decidido não habilitar saque real sem
// validar esse contrato à parte com a Revant Pay (allow_withdrawals, desligado por padrão).
export async function createTransfer() { return callBlocked(code, 'createTransfer'); }
