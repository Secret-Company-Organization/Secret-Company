import crypto from 'node:crypto';

// Contrato universal de adaptador de provedor de pagamento (#66, Ordem 15 — "Arquitetura
// financeira multiprovedor"). Cada adaptador (sushipay.mjs, ggpix.mjs, revant_pay.mjs) implementa
// o mesmo formato, sem nenhuma dependência entre eles e sem nenhuma chamada de rede de fato: toda
// função que FARIA uma chamada real (createCharge, getChargeStatus, createRefund,
// createTransfer) passa por callBlocked() abaixo, que sempre lança um erro antes de qualquer
// fetch(). As funções puras (buildXRequest/parseXResponse/verifyWebhookSignature/
// parseWebhookEvent) são as únicas que os testes isolados exercitam de verdade — elas não tocam
// rede, só moldam e interpretam dados, então podem ser testadas sem nenhum crédito ou segredo
// real. Nenhum adaptador é importado por server.js: eles ficam "preparados" (item 4 da Ordem),
// nunca conectados ao fluxo real, até autorização comercial explícita de Max (contrato, provedor
// escolhido e credenciais configuradas fora deste repositório).
export const REAL_OPERATIONS_BLOCKED = true;

export function callBlocked(providerCode, operation) {
  throw new Error(
    `[${providerCode}] Operação real "${operation}" bloqueada por construção. ` +
    'Nenhum provedor de pagamento está contratado (ver docs/v31-payment-provider-architecture.md). ' +
    'Este adaptador existe apenas para preparação/teste isolado — não faz nenhuma chamada de rede.'
  );
}

// HMAC-SHA256 em hex, comparação em tempo constante — mesmo padrão já usado em apps/api/server.js
// (verifyProntoSignature) para o webhook do ProntoID, reaproveitado aqui para os provedores de
// pagamento em vez de duplicar a lógica de comparação insegura (timing attack) em cada adaptador.
export function hmacSha256Hex(secret, message) {
  return crypto.createHmac('sha256', secret).update(message).digest('hex');
}

export function constantTimeHexEqual(expectedHex, givenHex) {
  if (typeof expectedHex !== 'string' || typeof givenHex !== 'string') return false;
  const a = Buffer.from(expectedHex, 'utf8');
  const b = Buffer.from(givenHex, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

// Janela de tolerância padrão contra replay de webhook atrasado (item 9 da Ordem: "eventos
// atrasados"). Cada adaptador decide se e como aplica isto ao verificar a assinatura.
export const WEBHOOK_TIMESTAMP_TOLERANCE_SECONDS = 300;
