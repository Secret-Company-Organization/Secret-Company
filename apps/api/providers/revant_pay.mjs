import { callBlocked } from './contract.mjs';

// Revant Pay — nenhuma documentação pública de API foi localizada em 28/12/2026. revantpay.com.br
// e revantpay.com são só páginas institucionais, sem portal de desenvolvedor, endpoints,
// autenticação ou formato de webhook publicados (ver docs/v31-payment-provider-architecture.md).
// Este arquivo é só a casca do contrato universal (item 4 da Ordem: "adaptadores inicialmente
// preparados... com operações reais bloqueadas") — toda função lança explicitamente, sem inventar
// nenhum endpoint, campo ou esquema de assinatura. Substituir por uma implementação real só
// depois que Max/Roxane obtiverem a documentação oficial do fornecedor.
export const code = 'revant_pay';
export const baseUrl = null;
export const capabilities = Object.freeze({
  auth: 'desconhecido', charge: 'desconhecido', query: 'desconhecido', webhook: 'desconhecido',
  refund: 'desconhecido', split: 'desconhecido', transfer: 'desconhecido', sandbox: 'desconhecido',
});

const NOT_DOCUMENTED = 'revant_pay: nenhuma documentação pública de API disponível — adaptador é um placeholder.';

export function buildChargeRequest() { throw new Error(NOT_DOCUMENTED); }
export function parseChargeResponse() { throw new Error(NOT_DOCUMENTED); }
export function buildStatusRequest() { throw new Error(NOT_DOCUMENTED); }
export function verifyWebhookSignature() { return false; }
export function parseWebhookEvent() { throw new Error(NOT_DOCUMENTED); }
export function buildRefundRequest() { throw new Error(NOT_DOCUMENTED); }
export function buildTransferRequest() { throw new Error(NOT_DOCUMENTED); }

export async function createCharge() { return callBlocked(code, 'createCharge'); }
export async function getChargeStatus() { return callBlocked(code, 'getChargeStatus'); }
export async function createRefund() { return callBlocked(code, 'createRefund'); }
export async function createTransfer() { return callBlocked(code, 'createTransfer'); }
