// Financeiro V38 • contrato 4a93713
const messages = {
  '53400':'As vagas em sua UF acabaram. Consulte novamente.',
  '23505':'Posição ocupada. Consulte a disponibilidade novamente.',
  '42501': 'Acesso não autorizado.',
  '22023': 'Parâmetros inválidos.',
  '23514': 'A operação violaria um limite de saldo ou de integridade.',
  '55000': 'Operação indisponível no estado ou configuração atual.',
  PAYMENT_UNAVAILABLE: 'Pagamento indisponível.',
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
const required = v => typeof v === 'string' && !!v.trim() && v.length <= 300
const boolean = v => typeof v === 'boolean'
const nonnegative=n=>n===0||positive(n)
const fields = {
  chargeback:uuid,won:boolean,until:v=>fields.since(v),
  incident:uuid,open:boolean,review:uuid,cancel:boolean,source:required,year:v=>Number.isInteger(v)&&v>=1000&&v<=9999,
  day:v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().startsWith(v),
  modality:v=>['public_room','collective_paid','private_individual'].includes(v),rate_cents:nonnegative,
  channel:v=>['whatsapp','telegram'].includes(v),consent:v=>v===false,
  promo:boolean,room_id:uuid,approve:boolean,blocks_all:boolean,hold:uuid,payout:uuid,
  pix_key_type:v=>['cpf','cnpj','email','phone','random'].includes(v),pix_key:required,holder_name:required,
  min_cents:positive,fee_bps:v=>v===0,provider_fee_cents:nonnegative,sla_business_days:positive,
  starts_at:v=>Number.isFinite(Date.parse(v)),ends_at:v=>Number.isFinite(Date.parse(v)),capacity_per_uf:v=>positive(v)&&v<=100,
  max_private_photos:nonnegative,max_private_videos:nonnegative,state:v=>/^[A-Z]{2}$/.test(v),
  pos_from:v=>positive(v)&&v<=100,pos_to:v=>positive(v)&&v<=100,
  price_cents:positive, rate_cents_per_minute:positive, active:boolean, slug:required, name:required,
  currency:v=>v==='BRL', scope:v=>['gift','live_minute','payout','contribution'].includes(v),
  commission_bps:v=>Number.isInteger(v)&&v>=0&&v<=10000,
  method:v=>['sandbox','pix','card','boleto'].includes(v), mark_paid:boolean,
  include_simulator:boolean, suspend_old:boolean, new_provider_id:required, new_lifecycle:v=>v==='disabled',
  recipient_id:uuid, advertiser_id:uuid, payout_id:uuid, gift_slug:required, idempotency_key:uuid,
  tier:v=>['gratuito','basico','premium','destaque'].includes(v), period_days:positive,
  auto_renew:boolean, immediate:boolean, suspended:boolean, enabled:boolean,
  reason:required, note:required, reference_id:required, provider_id:required,
  feature:v=>['charge','query','webhook','refund','split','transfer'].includes(v),
  expires_at:v=>Number.isFinite(Date.parse(v)), period_start:required, period_end:required,
  provider:v=>v==='simulator', gross_cents:positive, commission_cents:v=>v===0||positive(v),
  user_id: uuid, intent_id: uuid, amount_cents: positive, outcome,
  purpose: v => ['wallet_topup','subscription'].includes(v),
  expired: v => typeof v === 'boolean',
  limit: positive,
  before_id: v => (Number.isSafeInteger(v) && v > 0) ||
    (typeof v === 'string' && /^[1-9]\d{0,18}$/.test(v) && BigInt(v) <= 9223372036854775807n),
  status: v => ['pending','paid','failed'].includes(v),
  since: v => typeof v === 'string' && /^\d{4}-\d\d-\d\dT.*(Z|[+-]\d\d:\d\d)$/.test(v) && Number.isFinite(Date.parse(v)),
  listing: uuid, position:v=>positive(v)&&v<=100, days:v=>positive(v)&&v<=366,
  max_photos:v=>Number.isInteger(v)&&v>=0, max_videos:v=>Number.isInteger(v)&&v>=0,
  featured_level:v=>Number.isInteger(v)&&v>=0, state_code:v=>typeof v==='string'&&v.length<=10,
  city:v=>typeof v==='string'&&v.length<=120, code:v=>typeof v==='string'&&v.length<=80,
  percent_bps:v=>Number.isInteger(v)&&v>=0&&v<=10000, fixed_cents:v=>Number.isInteger(v)&&v>=0,
  valid_from:v=>typeof v==='string'&&Number.isFinite(Date.parse(v)), valid_until:v=>typeof v==='string'&&Number.isFinite(Date.parse(v)),
  label:required, credit_cents:positive, min_withdrawal_cents:v=>Number.isSafeInteger(v)&&v>=0,
  id:uuid, contract:uuid, level:v=>positive(v)&&v<=10,
  package_slug:required, period_slug:required, discount_code:required,
  metadata: v => v && Object.getPrototypeOf(v) === Object.prototype &&
    Object.keys(v).length === 2 && Object.hasOwn(v,'tier') && Object.hasOwn(v,'period_days') &&
    ['basico','premium','destaque'].includes(v.tier) && positive(v.period_days)
}
// O nome da operação nunca é encaminhado sem conferir a lista. O sufixo ? mantém o default SQL.
const reads = {
  sc_my_financial_channel:[],sc_public_business_holidays:['year?'],sc_admin_featured_refund_reviews:['status?'],
  sc_my_access_status:[],sc_my_campaign_status:[],sc_my_media_quota_v2:[],
  sc_my_featured_quote:['level','period_days','promo?'],sc_wallet_breakdown:[],
  sc_public_contribution_options:[],sc_my_contribution_receipts:['limit?'],
  sc_room_contribution_summary:['room_id'],sc_public_live_modality_rates:[],sc_my_withdrawal_terms:[],
  sc_admin_commercial_launch_state:[],sc_admin_featured_slots:['state'],sc_admin_bonus_liability:[],
  sc_admin_preview_commission:['scope','amount_cents'],
  sc_my_live_minute_rate:[], sc_my_payout_overview:[], sc_public_payment_methods:[],
  sc_my_payouts:['limit?'], sc_admin_payment_provider_history:['provider_id','limit?'],
  sc_admin_payment_providers_list:[], sc_admin_payment_provider_audit_log:['provider_id?','limit?'],
  sc_admin_provider_reconciliation_summary:[],
  sc_admin_payout_queue:[],sc_admin_payout_destinations:[],sc_admin_refund_requests:[],
  sc_admin_accounting_report:['since','until?'],sc_admin_accounting_entries:['since','until?','limit?'],
  sc_public_pricing: [], sc_public_gifts: [], sc_financial_system_status: [],
  sc_my_plan: [], sc_my_media_quota_status: [], sc_wallet_balance: [],
  sc_wallet_statement: ['limit?', 'before_id?'],
  sc_admin_financial_overview: ['since?','include_simulator?'], sc_admin_financial_alerts: [], sc_admin_payment_incidents:['open?'],
  sc_admin_financial_system_status: [], sc_admin_financial_reconciliation: [],
  sc_admin_subscriptions_list: ['expired?'], sc_admin_pending_payments: [],
  sc_admin_wallet_statement: ['user_id','limit?'], sc_admin_payouts_list: ['status?'],
  sc_admin_refunds_and_chargebacks: ['since?'], sc_admin_commission_summary: ['since?','include_simulator?'],
  sc_admin_financial_audit_log: ['since?','limit?'],
  sc_public_credit_packages:[], sc_public_featured_periods:[], sc_my_featured_contracts:[],
  sc_admin_list_featured_contracts:['listing?'], sc_admin_list_featured_periods:[],
  sc_admin_list_featured_level_positions:[], sc_admin_operating_mode:[],
  sc_admin_financial_segregation_report:[],
  sc_my_checkout_quote:['purpose','tier?','period_days?','package_slug?','discount_code?'],
  sc_admin_list_home_featured:[], sc_admin_list_media_quota:[], sc_admin_list_pricing:['tier?'],
  sc_admin_list_discount_rules:['scope?'], sc_admin_list_credit_packages:[], sc_my_media_quota:[],
  sc_my_withdrawal_rules:[], sc_admin_commercial_config_history:['config_key?','limit?']
}
// Escritas permitidas apenas no laboratório local.
const simulations = {
  sc_admin_set_business_holiday:['day','name','source','active'],
  sc_admin_set_withdrawal_provider:['name','provider_fee_cents'],
  sc_admin_resolve_featured_refund_review:['review','cancel','note?'],
  sc_set_advertiser_contact_consent:['channel','consent'],
  sc_my_featured_checkout_simulate:['level','period_days','idempotency_key','promo?'],
  sc_send_contribution:['room_id','amount_cents','idempotency_key'],sc_my_withdraw_ad:[],
  sc_my_set_payout_destination:['pix_key_type','pix_key','holder_name'],
  sc_admin_verify_payout_destination:['user_id','approve'],
  sc_admin_hold_payout:['user_id','amount_cents','reason','blocks_all?'],
  sc_admin_release_payout_hold:['hold'],sc_admin_approve_payout:['payout'],
  sc_admin_set_withdrawal_terms:['min_cents','fee_bps','provider_fee_cents','sla_business_days','active'],
  sc_admin_set_private_media_quota:['tier','max_private_photos','max_private_videos'],
  sc_admin_set_contribution_option:['amount_cents','active'],
  sc_admin_set_live_modality_rate:['modality','rate_cents','active'],
  sc_admin_set_launch_campaign:['enabled','starts_at','ends_at'],
  sc_admin_set_featured_promo:['enabled','starts_at','ends_at','price_cents','period_days','capacity_per_uf'],
  sc_admin_set_featured_category:['level','slug','label','pos_from','pos_to','active','promo?'],
  sc_admin_set_gift:['slug','name','price_cents','active'],
  sc_admin_set_pricing:['tier','period_days','price_cents','currency','active','featured_level?','state_code?','city?'],
  sc_admin_set_live_billing:['rate_cents_per_minute','active'],
  sc_admin_set_commission_rule:['scope','commission_bps','active'],
  sc_admin_set_featured_period:['slug','label','days','active'],
  sc_admin_set_featured_level_position:['level','position','active'],
  sc_admin_grant_featured_contract:['listing','level','period_slug','note?'],
  sc_admin_place_featured_contract:['contract','position?'],
  sc_my_checkout_simulate:['purpose','idempotency_key','amount_cents?','tier?','period_days?','package_slug?','discount_code?'],
  sc_my_request_payout:['amount_cents?'],
  sc_admin_simulate_transfer:['advertiser_id','amount_cents','mark_paid'],
  sc_admin_set_secondary_payment_provider:['provider_id?'],
  sc_admin_set_payment_provider_method:['provider_id','method','enabled'],
  sc_cancel_my_plan:[], sc_send_gift:['recipient_id','gift_slug','idempotency_key'],
  sc_admin_set_advertiser_tier:['user_id','tier','expires_at','auto_renew'],
  sc_admin_renew_advertiser_plan:['user_id','period_days'],
  sc_admin_cancel_advertiser_plan:['user_id','immediate'],
  sc_admin_wallet_adjust:['user_id','amount_cents','reference_id','note'],
  sc_admin_wallet_topup:['user_id','amount_cents','reference_id','note'],
  sc_admin_set_financial_suspension:['suspended','reason'],
  sc_admin_create_payout:['advertiser_id','period_start','period_end','gross_cents','commission_cents','provider'],
  sc_admin_mark_payout_paid:['payout_id'],
  sc_admin_set_payment_provider_lifecycle:['provider_id','new_lifecycle','reason'],
  sc_admin_replace_default_payment_provider:['new_provider_id','suspend_old','reason'],
  sc_admin_set_default_payment_provider:['provider_id'],
  sc_admin_set_payment_provider_feature:['provider_id','feature','enabled'],
  sc_admin_report_payment_provider_health:['provider_id','status','note'],
  sc_admin_set_home_featured:['listing','position','days'], sc_admin_clear_home_featured:['listing'],
  sc_admin_set_media_quota:['tier','max_photos','max_videos'],
  sc_admin_set_discount_rule:['scope','code?','tier?','percent_bps?','fixed_cents?','valid_from?','valid_until?','active'],
  sc_admin_set_discount_rule_active:['id','active'],
  sc_admin_set_credit_package:['slug','label','credit_cents','price_cents','active','currency'],
  sc_admin_set_withdrawal_rules:['min_withdrawal_cents','fee_bps','active'],

  sc_admin_simulate_payment_intent: ['user_id','purpose','amount_cents','metadata?'],
  sc_admin_simulate_payment: ['user_id','purpose','amount_cents','outcome','metadata?'],
  sc_admin_simulate_payment_outcome: ['intent_id','outcome','amount_cents?']
}
function params(schema, input, name) {
  requireValid(input && Object.getPrototypeOf(input) === Object.prototype)
  const args = {}
  for (const field of schema) {
    const key = field.replace(/\?$/, '')
    if (!Object.hasOwn(input,key) && field.endsWith('?')) continue
    const value = input[key]
    const validate = name==='sc_admin_resolve_payout'&&key==='outcome'
      ? v=>['paid','returned','retry'].includes(v)
      : name==='sc_admin_featured_refund_reviews'&&key==='status'
      ? v=>['open','cancelled','dismissed'].includes(v)
      : name==='sc_admin_set_withdrawal_provider'&&key==='name'
      ? v=>v===''||required(v)
      : name==='sc_admin_preview_commission' && key==='scope'
      ? v=>['contribution','live_minute'].includes(v)
      : name==='sc_admin_set_featured_level_position' && key==='position'
      ? v=>positive(v)&&v<=20
      : key==='scope' && name.includes('discount_rule')
      ? v=>['subscription','gift','credit_package','live_minute'].includes(v)
      : name === 'sc_admin_wallet_adjust' && key === 'amount_cents'
      ? n=>positive(Math.abs(n)) && typeof n==='number'
      : name === 'sc_admin_report_payment_provider_health' && key === 'status'
        ? v=>['up','down','unknown','degraded'].includes(v) : fields[key]
    requireValid(Object.hasOwn(input,key) && validate(value))
    args['p_'+key] = key === 'metadata' ? {tier:value.tier, period_days:value.period_days} : value
  }
  requireValid(Object.keys(args).length === Object.keys(input).length)
  if(name==='sc_my_checkout_simulate'||name==='sc_my_checkout_quote'){
    const subscription=args.p_purpose==='subscription'
    const manual=name==='sc_my_checkout_simulate' && !!args.p_amount_cents && !args.p_discount_code
    requireValid(subscription
      ? !!args.p_tier && !!args.p_period_days && !args.p_amount_cents && !args.p_package_slug
      : !args.p_tier && !args.p_period_days && (args.p_package_slug ? !args.p_amount_cents : manual))
  }else if (args.p_purpose) requireValid((args.p_purpose === 'subscription') === !!args.p_metadata)
  if(name==='sc_admin_set_withdrawal_provider'&&!args.p_name)requireValid(args.p_provider_fee_cents===0)
  if(name==='sc_admin_set_live_modality_rate')requireValid(args.p_modality==='public_room'?args.p_rate_cents===0:positive(args.p_rate_cents))
  if(name==='sc_admin_set_launch_campaign'||name==='sc_admin_set_featured_promo'){
    requireValid(!args.p_enabled&&Date.parse(args.p_starts_at)<Date.parse(args.p_ends_at))
  }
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
export function local(client) {
  try {
    const u = new URL(client.supabaseUrl)
    return ['http:', 'https:'].includes(u.protocol) && ['127.0.0.1','[::1]'].includes(u.hostname)
  } catch { return false }
}
export function createFinancialClient(client, {isolatedSimulator = false} = {}) {
  async function call(name, input = {}, expectedOwner) {
    const simulate = Object.hasOwn(simulations,name)
    if (typeof name !== 'string' || (simulate ? !isolatedSimulator || !local(client) : !Object.hasOwn(reads,name)))
      throw new FinancialError('DISABLED')
    const args = params(simulate ? simulations[name] : reads[name],input,name)
    const admin = name.startsWith('sc_admin_')
    const personal = simulate || admin || name==='sc_room_contribution_summary' || name.startsWith('sc_my_') || name.startsWith('sc_wallet_')
    let sent = false
    try {
      const owner = personal && await authorize(client,admin)
      if(expectedOwner!==undefined && owner!==expectedOwner)throw new FinancialError('SESSION')
      sent = true
      const {data,error} = await client.rpc(name,args)
      if (error) {
        if(error.code==='55000'&&['sc_my_checkout_simulate','sc_my_featured_checkout_simulate'].includes(name))
          throw new FinancialError('PAYMENT_UNAVAILABLE')
        if (['42501','22023','23514','55000','53400','23505'].includes(error.code)) throw new FinancialError(error.code)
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

  // Fluxo real separado da allowlist do simulador: somente Revant Pay/Pix.
  // A segurança efetiva continua nas RPCs existentes (staff/AAL2 e ledger limpo).
  async function revantAdmin({confirmation, enable}, expectedOwner) {
    requireValid(typeof expectedOwner==='string' && !!expectedOwner &&
      typeof enable==='boolean' && confirmation===(enable?'ENTER_PRODUCTION':'PAUSAR_PIX'))
    if(isolatedSimulator || local(client) || !client.supabaseUrl?.startsWith('https://'))
      throw new FinancialError('DISABLED')
    const owner=await authorize(client,true)
    if(owner!==expectedOwner)throw new FinancialError('SESSION')
    const read=async name=>call(name,{},owner)
    let changed=false
    const write=async(name,args)=>{
      try{
        if(await authorize(client,true)!==owner)throw new FinancialError('SESSION')
        const {error}=await client.rpc(name,args)
        if(error){
          if(['42501','22023','23514','55000'].includes(error.code))throw new FinancialError(error.code)
          throw new FinancialError('UNCERTAIN')
        }
        changed=true
        if(await authorize(client,true)!==owner)throw new FinancialError('UNCERTAIN')
      }catch(e){
        if(!changed && e instanceof FinancialError)throw e
        throw new FinancialError('UNCERTAIN')
      }
    }
    const rows=await read('sc_admin_payment_providers_list')
    const provider=rows.find(p=>p.id==='revant_pay')
    if(!provider)throw new FinancialError('55000')
    if(!enable){
      // Não interromper a recepção de notificações de cobranças já criadas.
      // Com boleto ou cartão ligados, a chave geral continua: só o Pix para.
      const shared=['boleto','card'].some(k=>provider.methods?.[k]===true)
      if(provider.features?.charge===true&&!shared)
        await write('sc_admin_set_payment_provider_feature',{p_provider_id:'revant_pay',p_feature:'charge',p_enabled:false})
      if(provider.methods?.pix===true)
        await write('sc_admin_set_payment_provider_method',{p_provider_id:'revant_pay',p_method:'pix',p_enabled:false})
      const after=(await read('sc_admin_payment_providers_list')).find(p=>p.id==='revant_pay')
      if(!after || (!shared&&after.features?.charge!==false) || after.methods?.pix===true)throw new FinancialError('UNCERTAIN')
      return
    }
    const config=(await read('sc_admin_financial_system_status'))[0]
    const mode=await read('sc_admin_operating_mode')
    const conflicting=rows.some(p=>p.id!=='revant_pay'&&(p.features?.charge===true||(p.id!=='simulator'&&p.active!==false)))
    if(config?.suspended!==false || !['simulation','production'].includes(mode) || conflicting ||
      provider.lifecycle!=='adapter_ready' || provider.health_status==='down' || provider.capabilities?.charge!==true ||
      // Na entrada em produção nada além do Pix pode estar ligado; depois, cada função tem a própria chave.
      (mode==='simulation' && (Object.entries(provider.methods||{}).some(([k,v])=>k!=='pix'&&v===true) ||
      ['refund','split','transfer'].some(k=>provider.features?.[k]!==false))))
      throw new FinancialError('55000')
    // Irreversível. O servidor valida a ausência de lançamentos simulados e grava auditoria.
    if(mode==='simulation')
      await write('sc_admin_set_operating_mode',{p_mode:'production',p_confirm:'ENTER_PRODUCTION'})
    // O catálogo público também exige provedor ativo, principal e método habilitado.
    // Habilitar o método por último: não anunciar checkout antes de configurar a cobrança.
    if(provider.mode!=='live'||provider.active!==true)
      await write('sc_admin_set_payment_provider',{p_id:'revant_pay',p_label:provider.label,p_mode:'live',p_active:true})
    if(provider.is_default!==true)
      await write('sc_admin_set_default_payment_provider',{p_provider_id:'revant_pay'})
    if(provider.features?.charge!==true)
      await write('sc_admin_set_payment_provider_feature',{p_provider_id:'revant_pay',p_feature:'charge',p_enabled:true})
    if(provider.methods?.pix!==true)
      await write('sc_admin_set_payment_provider_method',{p_provider_id:'revant_pay',p_method:'pix',p_enabled:true})
    const after=(await read('sc_admin_payment_providers_list')).find(p=>p.id==='revant_pay')
    const catalog=await call('sc_public_payment_methods')
    if(await authorize(client,true)!==owner)throw new FinancialError('UNCERTAIN')
    if(await read('sc_admin_operating_mode')!=='production' || !after?.active || !after.is_default ||
      after.mode!=='live'||after.features?.charge!==true||after.methods?.pix!==true||
      !catalog.some(p=>p.provider_id==='revant_pay'&&p.method==='pix'))
      throw new FinancialError('UNCERTAIN')
  }
  // Operações administrativas liberadas em produção, fora da allowlist do simulador. Nenhuma movimenta dinheiro
  // no provedor: estorno e saque saem só por provider(). A autorização efetiva (staff/AAL2) e a auditoria continuam nas RPCs.
  const operations = {
    sc_admin_set_payment_provider_feature:a=>a.provider_id==='revant_pay'&&['charge','query','refund','transfer'].includes(a.feature),
    sc_admin_set_payment_provider_method:a=>a.provider_id==='revant_pay'&&['boleto','card'].includes(a.method),
    sc_admin_verify_payout_destination:()=>true,sc_admin_hold_payout:()=>true,sc_admin_release_payout_hold:()=>true,
    sc_admin_approve_payout:()=>true,sc_admin_resolve_payout:()=>true,sc_admin_resolve_chargeback:()=>true,
    sc_admin_set_financial_suspension:()=>true,sc_admin_set_commission_rule:()=>true,sc_admin_set_withdrawal_terms:()=>true,
    sc_admin_set_live_modality_rate:a=>a.modality!=='public_room'&&positive(a.rate_cents),
    sc_admin_resolve_payment_incident:()=>true,
    sc_admin_cancel_advertiser_plan:()=>true
  }
  const operationFields={...simulations,sc_admin_resolve_payout:['payout','outcome','note'],sc_admin_resolve_chargeback:['chargeback','won','note'],
    sc_admin_resolve_payment_incident:['incident','note'],sc_admin_cancel_advertiser_plan:['user_id','immediate']}
  // Do próprio titular, sem MFA de equipe: a RPC só alcança a conta da sessão.
  const personal={sc_my_set_payout_destination:()=>true,sc_my_request_payout:a=>positive(a.amount_cents),sc_cancel_my_plan:()=>true}
  const real=()=>!isolatedSimulator && !local(client) && client.supabaseUrl?.startsWith('https://')
  async function operate(name,input,expectedOwner) {
    const allowed=Object.hasOwn(operations,name)?operations:Object.hasOwn(personal,name)?personal:null
    if(!real() || !allowed)throw new FinancialError('DISABLED')
    const args=params(operationFields[name],input,name)
    requireValid(typeof expectedOwner==='string' && !!expectedOwner && allowed[name](input))
    if(await authorize(client,allowed===operations)!==expectedOwner)throw new FinancialError('SESSION')
    let response
    try{response=await client.rpc(name,args)}catch{throw new FinancialError('UNCERTAIN')}
    if(response.error)
      throw new FinancialError(['42501','22023','23514','55000'].includes(response.error.code)?response.error.code:'UNCERTAIN')
  }
  // Estorno, saque e saldo na Revant Pay passam pela API, que confere equipe, MFA e a função ligada no banco.
  const routes={refund:['intent_id','reason'],payout:['payout'],balance:null}
  const bodies={refund:a=>({intentId:a.intent_id,reason:a.reason}),payout:a=>({payoutId:a.payout})}
  async function provider(route,input,expectedOwner) {
    if(!real() || !Object.hasOwn(routes,route))throw new FinancialError('DISABLED')
    if(routes[route])params(routes[route],input,route)
    if(await authorize(client,true)!==expectedOwner)throw new FinancialError('SESSION')
    const {data,error}=await client.auth.getSession()
    if(error||!data?.session?.access_token||data.session.user?.id!==expectedOwner)throw new FinancialError('SESSION')
    const write=!!routes[route]
    let response,value
    try{
      response=await fetch('https://secret-live-api-preview.up.railway.app/v1/payments/admin/'+route,{
        method:write?'POST':'GET',cache:'no-store',credentials:'omit',redirect:'error',
        headers:{Authorization:'Bearer '+data.session.access_token,'Content-Type':'application/json'},
        body:write?JSON.stringify(bodies[route](input)):undefined,signal:AbortSignal.timeout(25000)})
      value=await response.json()
    }catch{throw new FinancialError(write?'UNCERTAIN':'UNAVAILABLE')}
    if(!response.ok)throw new FinancialError(['42501','22023','23514','55000'].includes(value?.code)?value.code:write&&response.status!==503?'UNCERTAIN':'UNAVAILABLE')
    return value
  }
  const tables = {
    charges:['sc_payment_intents','user_id','id,purpose,amount_cents,status,created_at,boleto_url:metadata->provider_charge->>boletoUrl,barcode:metadata->provider_charge->>boletoBarcode'],
    payments:['sc_payment_intents','user_id','id,purpose,amount_cents,provider,status,created_at'],
    received:['sc_gift_events','recipient_id','price_cents,platform_fee_cents,created_at'],
    sent:['sc_gift_events','sender_id','price_cents,created_at']
  }
  async function mine(key,offset=0) {
    requireValid(Object.hasOwn(tables,key) && Number.isSafeInteger(offset) && offset>=0)
    const [table,column,projection]=tables[key]
    try {
      const owner=await authorize(client,false)
      const {data,error}=await client.from(table).select(projection).eq(column,owner)
        .order('created_at',{ascending:false}).order('id').range(offset,offset+19)
      if(owner!==await authorize(client,false)) throw new FinancialError('SESSION')
      if(error) throw new FinancialError(error.code==='42501'?'42501':'UNAVAILABLE')
      return data
    } catch(e) {
      if(e instanceof FinancialError) throw e
      throw new FinancialError('UNAVAILABLE')
    }
  }
  return Object.freeze({call,mine,revantAdmin,operate,provider})
}
