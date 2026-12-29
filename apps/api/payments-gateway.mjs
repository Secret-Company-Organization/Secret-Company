import { REAL_OPERATIONS_BLOCKED } from './providers/contract.mjs';
import * as sushipay from './providers/sushipay.mjs';
import * as ggpix from './providers/ggpix.mjs';
import * as revantPay from './providers/revant_pay.mjs';

// Rotas de pagamento/webhook preparadas para a futura integração multiprovedor (#66, Ordem 22).
// São apenas o ENCAIXE de roteamento: todo provedor registrado responde 503 enquanto
// REAL_OPERATIONS_BLOCKED for verdadeiro (constante de código, nunca variável de ambiente — não há
// flag que a desligue por engano). Nenhuma rota lê o corpo, verifica assinatura, chama rede ou toca
// o banco: quando um provedor for contratado, é aqui (e só aqui) que o adaptador passa a ser ligado
// ao RPC público-service sc_process_payment_webhook_event, com o mesmo isolamento por modo
// operacional já imposto no banco (sc_private.sc_require_provider_mode).
export const PROVIDERS = Object.freeze([sushipay.code, ggpix.code, revantPay.code]);

export function routePayments(method, url) {
  const path = String(url).split('?')[0];
  if (!path.startsWith('/v1/payments/')) return null;
  if (method === 'GET' && path === '/v1/payments/providers') {
    return { status: 200, body: { providers: PROVIDERS, realOperationsBlocked: REAL_OPERATIONS_BLOCKED } };
  }
  const m = /^\/v1\/payments\/(webhooks|charges)\/([a-z0-9_]+)$/.exec(path);
  if (m && method === 'POST') {
    if (!PROVIDERS.includes(m[2])) return { status: 404, body: { error: 'unknown_provider' } };
    if (REAL_OPERATIONS_BLOCKED) return { status: 503, body: { error: 'real_payments_blocked' } };
    return { status: 501, body: { error: 'not_implemented' } };
  }
  return { status: 404, body: { error: 'not_found' } };
}
