// Contrato financeiro V30, Ordem 13. Módulo sem inicialização ou vínculo com a interface.
const messages = {
  '42501': 'Acesso não autorizado.',
  '22023': 'Parâmetros inválidos.',
  '23514': 'A operação violaria um limite de saldo ou de integridade.',
  '55000': 'Operação indisponível no estado ou configuração atual.',
  MFA: 'Confirme o segundo fator para continuar.',
  SESSION: 'Sessão ausente ou alterada. Entre novamente.',
  UNAVAILABLE: 'Serviço financeiro indisponível.',
  UNCERTAIN: 'Resultado não confirmado. Confira o histórico antes de tentar novamente.',
  DISABLED: 'Operação financeira desativada.'
}
export class FinancialError extends Error {
  constructor(code) {
    super(messages[code])
    this.code = code
  }
}
function requireValid(ok) {
  if (!ok) throw new FinancialError('22023')
}
const uuid = value => typeof value === 'string' && /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(value)
const positive = n => Number.isInteger(n) && n > 0 && n <= 2147483647
const outcome = v => ['succeeded','failed','refunded','chargeback'].includes(v)
const fields = {
  user_id: uuid, intent_id: uuid, amount_cents: positive, outcome,
  purpose: v => ['wallet_topup','subscription'].includes(v),
  expired: v => typeof v === 'boolean',
  limit: positive,
  before_id: v => (Number.isSafeInteger(v) && v > 0) ||
    (typeof v === 'string' && /^[1-9]\d{0,18}$/.test(v) && BigInt(v) <= 9223372036854775807n),
  status: v => ['pending','paid','failed'].includes(v),
  since: v => typeof v === 'string' && /^\d{4}-\d\d-\d\dT.*(Z|[+-]\d\d:\d\d)$/.test(v) && Number.isFinite(Date.parse(v)),
  metadata: v => v && Object.getPrototypeOf(v) === Object.prototype &&
    Object.keys(v).length === 2 && Object.hasOwn(v,'tier') && Object.hasOwn(v,'period_days') &&
    ['basico','premium','destaque'].includes(v.tier) && positive(v.period_days)
}
// O nome da operação nunca é encaminhado sem conferir a lista. O sufixo ? mantém o default SQL.
const reads = {
  sc_public_pricing: [], sc_public_gifts: [], sc_financial_system_status: [],
  sc_my_plan: [], sc_my_media_quota_status: [], sc_wallet_balance: [],
  sc_wallet_statement: ['limit?', 'before_id?'],
  sc_admin_financial_overview: ['since?'], sc_admin_financial_alerts: [],
  sc_admin_financial_system_status: [], sc_admin_financial_reconciliation: [],
  sc_admin_subscriptions_list: ['expired?'], sc_admin_pending_payments: [],
  sc_admin_wallet_statement: ['user_id','limit?'], sc_admin_payouts_list: ['status?'],
  sc_admin_refunds_and_chargebacks: ['since?'], sc_admin_commission_summary: ['since?'],
  sc_admin_financial_audit_log: ['since?','limit?']
}
const simulations = {
  sc_admin_simulate_payment_intent: ['user_id','purpose','amount_cents','metadata?'],
  sc_admin_simulate_payment: ['user_id','purpose','amount_cents','outcome','metadata?'],
  sc_admin_simulate_payment_outcome: ['intent_id','outcome','amount_cents?']
}
function params(schema, input) {
  requireValid(input && Object.getPrototypeOf(input) === Object.prototype)
  const args = {}
  for (const field of schema) {
    const key = field.replace(/\?$/, '')
    if (!Object.hasOwn(input,key) && field.endsWith('?')) continue
    const value = input[key]
    requireValid(Object.hasOwn(input,key) && fields[key](value))
    args['p_'+key] = key === 'metadata' ? {tier:value.tier, period_days:value.period_days} : value
  }
  requireValid(Object.keys(args).length === Object.keys(input).length)
  if (args.p_purpose) requireValid((args.p_purpose === 'subscription') === !!args.p_metadata)
  if (args.p_intent_id && args.p_amount_cents) requireValid(['refunded','chargeback'].includes(args.p_outcome))
  return args
}
async function authorize(client, admin) {
  const {data,error} = await client.auth.getUser()
  if (error || !data?.user?.id) throw new FinancialError('SESSION')
  if (admin) {
    const level = await client.auth.mfa.getAuthenticatorAssuranceLevel()
    if (level.error || level.data?.currentLevel !== 'aal2') throw new FinancialError('MFA')
    const staff = await client.rpc('sc_is_staff')
    if (staff.error || staff.data !== true) throw new FinancialError('42501')
  }
  return data.user.id
}
function local(client) {
  try {
    const u = new URL(client.supabaseUrl)
    return ['http:', 'https:'].includes(u.protocol) && ['127.0.0.1','[::1]'].includes(u.hostname)
  } catch { return false }
}
export function createFinancialClient(client, {isolatedSimulator = false} = {}) {
  async function call(name, input = {}) {
    const simulate = Object.hasOwn(simulations,name)
    if (typeof name !== 'string' || (simulate ? !isolatedSimulator || !local(client) : !Object.hasOwn(reads,name)))
      throw new FinancialError('DISABLED')
    const args = params(simulate ? simulations[name] : reads[name],input)
    const admin = name.startsWith('sc_admin_')
    const personal = admin || name.startsWith('sc_my_') || name.startsWith('sc_wallet_')
    let sent = false
    try {
      const owner = personal && await authorize(client,admin)
      sent = true
      const {data,error} = await client.rpc(name,args)
      if (error) {
        if (['42501','22023','23514','55000'].includes(error.code)) throw new FinancialError(error.code)
        if (error.code === 'PGRST202') throw new FinancialError('UNAVAILABLE')
        throw new FinancialError(simulate ? 'UNCERTAIN' : 'UNAVAILABLE')
      }
      if (owner && owner !== await authorize(client,admin)) throw new FinancialError('SESSION')
      return data
    } catch (error) {
      if (error instanceof FinancialError && !(simulate && sent && ['MFA','SESSION'].includes(error.code))) throw error
      throw new FinancialError(simulate && sent ? 'UNCERTAIN' : 'UNAVAILABLE')
    }
  }
  return Object.freeze({call})
}
