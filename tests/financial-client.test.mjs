import test from 'node:test'
import assert from 'node:assert/strict'
import {createFinancialClient} from '../assets/js/financial-client.mjs'

const id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const simulate='sc_admin_simulate_payment'
const input={user_id:id,purpose:'wallet_topup',amount_cents:1,outcome:'failed'}
function setup(overrides={}){
  const state={id,staff:true,level:'aal2',calls:[],...overrides}
  const client={
    supabaseUrl:state.url||'http://127.0.0.1:54321',
    auth:{
      getUser:async()=>({data:{user:state.id?{id:state.id}:null}}),
      mfa:{getAuthenticatorAssuranceLevel:async()=>({data:{currentLevel:state.level}})}
    },
    async rpc(name,args){
      if(name==='sc_is_staff')return {data:state.staff}
      state.calls.push({name,args})
      return state.reply?.()||{data:[]}
    }
  }
  state.call=createFinancialClient(client,{isolatedSimulator:state.isolated}).call
  return state
}
test('visitante só consulta catálogo e suspensão',async()=>{
  const s=setup({id:null})
  assert.deepEqual(await s.call('sc_public_pricing'),[])
  await assert.rejects(s.call('sc_wallet_balance'),{code:'SESSION'})
  await assert.rejects(s.call('sc_admin_financial_overview'),{code:'SESSION'})
  assert.equal(s.calls.length,1)
})
test('extrato pessoal não permite escolher titular e não devolve dados após troca de conta',async()=>{
  const s=setup()
  await assert.rejects(s.call('sc_wallet_statement',{user_id:id}),{code:'22023'})
  await s.call('sc_wallet_statement',{limit:10,before_id:'9007199254740993'})
  assert.deepEqual(s.calls[0].args,{p_limit:10,p_before_id:'9007199254740993'})
  s.reply=()=>{s.id='other';return {data:'private'}}
  await assert.rejects(s.call('sc_wallet_balance'),{code:'SESSION'})
})
test('staff e AAL2 revalidados por chamada',async()=>{
  const s=setup({isolated:true})
  await s.call('sc_admin_financial_alerts')
  s.level='aal1'
  await assert.rejects(s.call(simulate,input),{code:'MFA'})
  s.level='aal2';s.staff=false
  await assert.rejects(s.call('sc_admin_wallet_statement',{user_id:id}),{code:'42501'})
  assert.equal(s.calls.length,1)
})
test('sem escrita real, função privilegiada ou simulador remoto',async()=>{
  const s=setup()
  for(const name of [simulate,'sc_process_payment_webhook_event','sc_charge_private_broadcast_minute','sc_admin_set_pricing','sc_admin_mark_payout_paid','sc_send_gift','__proto__'])
    await assert.rejects(s.call(name,input),{code:'DISABLED'})
  for(const url of ['https://example.invalid','http://127.0.0.1.example.invalid','http://127.0.0.1@example.invalid'])
    await assert.rejects(setup({isolated:true,url}).call(simulate,input),{code:'DISABLED'})
  assert.equal(s.calls.length,0)
})
test('simulador valida centavos, finalidade e metadados antes do envio',async()=>{
  const s=setup({isolated:true})
  for(const invalid of [{amount_cents:0},{amount_cents:1.5},{purpose:'subscription'},{outcome:'unknown'},{provider:'real'},{metadata:{tier:'premium',period_days:1}}])
    await assert.rejects(s.call(simulate,{...input,...invalid}),{code:'22023'})
  assert.equal(s.calls.length,0)
})
test('erros sanitizados, operação incerta nunca repetida',async()=>{
  for(const code of ['42501','22023','23514','55000','PGRST202']){
    const s=setup({reply:()=>({error:{code,message:'raw-data'}})})
    await assert.rejects(s.call('sc_wallet_balance'),e=>e.code===(code==='PGRST202'?'UNAVAILABLE':code)&&!e.message.includes('raw-data'))
  }
  const s=setup({isolated:true,reply:()=>{throw Error('network')}})
  await assert.rejects(s.call(simulate,input),{code:'UNCERTAIN'})
  assert.equal(s.calls.length,1)
})

test('provedores e repasses preservam os limites do laboratório',async()=>{
  const {call,calls}=setup({isolated:true})
  await assert.rejects(call('sc_admin_set_payment_provider_lifecycle',{provider_id:'x',new_lifecycle:'adapter_ready',reason:'x'}),{code:'22023'})
  await assert.rejects(call('sc_admin_set_payment_provider',{active:true}),{code:'DISABLED'})
  await assert.rejects(call('sc_my_payouts',{user_id:id}),{code:'22023'})
  await assert.rejects(call('sc_admin_create_payout',{advertiser_id:id,period_start:'2026-01-01',period_end:'2026-01-02',gross_cents:1,commission_cents:0,provider:'real'}),{code:'22023'})
  assert.equal(calls.length,0)
})

test('consulta pessoal aplica titular, projeção mínima e descarta troca de sessão',async()=>{
  let current=id
  const db={auth:{getUser:async()=>({data:{user:{id:current}}})},from(table){
    assert.equal(table,'sc_payment_intents')
    return {
      select(keys){assert(!/metadata|reference/.test(keys));return this},
      eq(col,value){assert.equal(col,'user_id');assert.equal(value,id);return this},
      order(){return this},range(){current='other';return {data:[{}]}}
    }
  }}
  await assert.rejects(createFinancialClient(db).mine('payments'),{code:'SESSION'})
})

test('checkout ignora configuração externa e recusa valor ou provedor na assinatura',async()=>{
  const name='sc_my_checkout_simulate'
  const data={purpose:'subscription',tier:'premium',period_days:1,idempotency_key:id}
  const {call,calls}=setup({isolated:true})
  for(const extra of [{amount_cents:1},{provider:'simulator'},{user_id:id},{tier:undefined}]){
    await assert.rejects(call(name,{...data,...extra}),{code:'22023'})
  }
  await call(name,data)
  assert.deepEqual(calls,[{name,args:{p_purpose:'subscription',p_tier:'premium',p_period_days:1,p_idempotency_key:id}}])
  const remote=setup({isolated:true,url:'https://example.invalid'})
  for(const fn of [name,'sc_my_request_payout','sc_admin_set_pricing','sc_admin_simulate_transfer','sc_admin_set_payment_provider_method']){
    await assert.rejects(remote.call(fn),{code:'DISABLED'})
  }
  const staff=setup({isolated:true,level:'aal1'})
  await assert.rejects(staff.call('sc_admin_set_secondary_payment_provider'),{code:'MFA'})
  assert.deepEqual(staff.calls,[])
})

test('V36: desconto por UUID, contratos e permissões administrativas',async()=>{
  const {call,calls}=setup({isolated:true})
  const toggle='sc_admin_set_discount_rule_active'
  await assert.rejects(call(toggle,{id:12,active:true}),{code:'22023'})
  await call(toggle,{id,active:false})
  assert.deepEqual(calls[0].args,{p_id:id,p_active:false})
  await call('sc_admin_set_discount_rule',{scope:'credit_package',active:true,percent_bps:100})
  await call('sc_admin_set_home_featured',{listing:id,position:20,days:180})
  await call('sc_admin_place_featured_contract',{contract:id})
  assert.deepEqual(calls.at(-1).args,{p_contract:id})
  await assert.rejects(call('sc_admin_set_featured_level_position',{level:11,position:1,active:true}),{code:'22023'})
  await assert.rejects(call('sc_admin_set_operating_mode'),{code:'DISABLED'})
  for(const name of ['sc_admin_list_featured_periods','sc_admin_operating_mode','sc_admin_financial_segregation_report']){
    await assert.rejects(setup({level:'aal1'}).call(name),{code:'MFA'})
    await assert.rejects(setup({staff:false}).call(name),{code:'42501'})
  }
})

test('V36: cotação e simulação de pacote sem preço informado pelo cliente',async()=>{
  const {call,calls}=setup({isolated:true})
  const quote='sc_my_checkout_quote',simulate='sc_my_checkout_simulate'
  const item={purpose:'wallet_topup',package_slug:'teste',discount_code:'TESTE'}
  await call(quote,item)
  await call(simulate,{...item,idempotency_key:id})
  assert.deepEqual(calls[1].args,{...calls[0].args,p_idempotency_key:id})
  await assert.rejects(call(quote,{...item,amount_cents:1}),{code:'22023'})
  await assert.rejects(call(simulate,{...item,idempotency_key:id,amount_cents:1}),{code:'22023'})
  await assert.rejects(call(quote,{...item,purpose:'subscription',tier:'premium',period_days:7}),{code:'22023'})
  await assert.rejects(setup({id:null}).call(quote,item),{code:'SESSION'})
})

test('V36: troca de titular após a cotação bloqueia a confirmação antes do envio',async()=>{
  const {call,calls}=setup({isolated:true})
  await assert.rejects(call('sc_my_checkout_simulate',{
    purpose:'wallet_topup',package_slug:'teste',idempotency_key:id
  },'outro-titular'),{code:'SESSION'})
  assert.deepEqual(calls,[])
})

test('V38: UF e preço pertencem ao servidor, concorrência e reenvio mantêm o contrato',async()=>{
  const question={level:5,period_days:365,promo:false}
  const {call,calls}=setup({isolated:true})
  for(const extra of [{state_code:'SP'},{price_cents:1},{position:1}]){
    await assert.rejects(call('sc_my_featured_quote',{...question,...extra}),{code:'22023'})
  }
  const buy='sc_my_featured_checkout_simulate'
  await call(buy,{...question,idempotency_key:id})
  assert.deepEqual(calls[0].args,{p_level:5,p_period_days:365,p_promo:false,p_idempotency_key:id})
  const full=setup({isolated:true,reply:()=>({error:{code:'53400'}})})
  await assert.rejects(full.call(buy,{...question,idempotency_key:id}),{code:'53400'})
  await assert.rejects(setup({isolated:true,url:'https://example.invalid'}).call(buy,{...question,idempotency_key:id}),{code:'DISABLED'})
})

test('V38: privacidade só revoga, ativação de campanha e modalidade desconhecida recusadas',async()=>{
  const {call,calls}=setup({isolated:true})
  await assert.rejects(call('sc_set_advertiser_contact_consent',{channel:'telegram',consent:true}),{code:'22023'})
  await assert.rejects(call('sc_admin_set_launch_campaign',{enabled:true,starts_at:'2027-01-01',ends_at:'2027-04-01'}),{code:'22023'})
  await assert.rejects(call('sc_admin_set_live_modality_rate',{modality:'outra',rate_cents:300,active:true}),{code:'22023'})
  await assert.rejects(setup({isolated:true,level:'aal1'}).call('sc_admin_verify_payout_destination',{user_id:id,approve:true}),{code:'MFA'})
  assert.deepEqual(calls,[])
})

test('Ordem 28 • canal pessoal e controles de conciliação, feriado e saque',async()=>{
  const s=setup({isolated:true})
  await assert.rejects(s.call('sc_my_financial_channel',{user_id:id}),{code:'22023'})
  await s.call('sc_my_financial_channel')
  const holiday={day:'2028-02-29',name:'Teste',source:'Local',active:true}
  await assert.rejects(s.call('sc_admin_set_business_holiday',{...holiday,day:'2027-02-29'}),{code:'22023'})
  await assert.rejects(s.call('sc_admin_set_withdrawal_provider',{name:'',provider_fee_cents:1}),{code:'22023'})
  await assert.rejects(s.call('sc_admin_featured_refund_reviews',{status:'pending'}),{code:'22023'})
  for(const [name,args] of [
    ['sc_admin_set_business_holiday',holiday],
    ['sc_admin_set_withdrawal_provider',{name:'',provider_fee_cents:0}],
    ['sc_admin_resolve_featured_refund_review',{review:id,cancel:true,note:'Teste local'}]
  ]){
    s.level='aal1'
    await assert.rejects(s.call(name,args),{code:'MFA'})
    s.level='aal2'
    await s.call(name,args)
  }
  assert.equal(s.calls.length,4)
  assert.equal(s.calls.at(-1).args.p_cancel,true)
})

test('Ordem 31 • checkout bloqueado informa indisponibilidade sem repetir a operação',async()=>{
  const s=setup({isolated:true,reply:()=>({error:{code:'55000'}})})
  const unavailable={code:'PAYMENT_UNAVAILABLE',message:'Pagamento indisponível.'}
  await assert.rejects(s.call('sc_my_checkout_simulate',{
    purpose:'wallet_topup',package_slug:'teste',idempotency_key:id
  }),unavailable)
  await assert.rejects(s.call('sc_my_featured_checkout_simulate',{
    level:1,period_days:30,idempotency_key:id
  }),unavailable)
  await assert.rejects(s.call('sc_my_plan'),{code:'55000'})
  assert.equal(s.calls.length,3)
})

test('operações de produção: só a lista permitida, com equipe, MFA e HTTPS',async()=>{
  const feature='sc_admin_set_payment_provider_feature', on={provider_id:'revant_pay',feature:'query',enabled:true}
  const make=(o={})=>{
    const state={level:'aal2',staff:true,url:'https://example.invalid',calls:[],...o}
    const client={supabaseUrl:state.url,auth:{getUser:async()=>({data:{user:{id}}}),
      mfa:{getAuthenticatorAssuranceLevel:async()=>({data:{currentLevel:state.level}})}},
      rpc:async(name,args)=>{
        if(name==='sc_is_staff')return {data:state.staff}
        state.calls.push({name,args});return state.reply||{data:null}
      }}
    state.operate=createFinancialClient(client).operate
    return state
  }
  const s=make()
  await s.operate(feature,on,id)
  assert.deepEqual(s.calls,[{name:feature,args:{p_provider_id:'revant_pay',p_feature:'query',p_enabled:true}}])
  const rate='sc_admin_set_live_modality_rate', live=make()
  await live.operate(rate,{modality:'collective_paid',rate_cents:300,active:true},id)
  assert.deepEqual(live.calls,[{name:rate,args:{p_modality:'collective_paid',p_rate_cents:300,p_active:true}}])
  await assert.rejects(live.operate(rate,{modality:'public_room',rate_cents:0,active:false},id),{code:'22023'})
  await assert.rejects(make({level:'aal1'}).operate(rate,{modality:'collective_paid',rate_cents:300,active:true},id))
  for(const blocked of ['webhook','split'])
    await assert.rejects(s.operate(feature,{...on,feature:blocked},id),{code:'22023'})
  await assert.rejects(s.operate(feature,{...on,provider_id:'outro'},id),{code:'22023'})
  for(const method of ['pix','sandbox'])await assert.rejects(s.operate('sc_admin_set_payment_provider_method',{provider_id:'revant_pay',method,enabled:true},id),{code:'22023'})
  await assert.rejects(s.operate('sc_admin_resolve_payout',{payout:id,outcome:'succeeded',note:'abc'},id),{code:'22023'})
  await assert.rejects(s.operate('sc_my_request_payout',{},id),{code:'22023'})
  for(const name of ['sc_admin_wallet_topup','sc_admin_create_payout','sc_admin_set_operating_mode'])
    await assert.rejects(s.operate(name,{},id),{code:'DISABLED'})
  await assert.rejects(s.operate(feature,on,'outro'),{code:'SESSION'})
  assert.equal(s.calls.length,1)
  for(const [o,code] of [[{level:'aal1'},'MFA'],[{staff:false},'42501'],[{url:'http://127.0.0.1:1'},'DISABLED']]){
    const x=make(o);await assert.rejects(x.operate(feature,on,id),{code});assert.equal(x.calls.length,0)
  }
  const own=make({level:'aal1',staff:false});await own.operate('sc_my_request_payout',{amount_cents:15000},id)
  assert.deepEqual(own.calls,[{name:'sc_my_request_payout',args:{p_amount_cents:15000}}])
  await assert.rejects(make({reply:{error:{code:'XX000'}}}).operate(feature,on,id),{code:'UNCERTAIN'})
})

test('estorno e saque: exigem MFA e sessão, não saem do laboratório e falha de rede é incerta',async()=>{
  const original=globalThis.fetch,sent=[]
  const make=(level='aal2',url='https://example.invalid')=>createFinancialClient({supabaseUrl:url,auth:{getUser:async()=>({data:{user:{id}}}),
    getSession:async()=>({data:{session:{access_token:'t',user:{id}}}}),mfa:{getAuthenticatorAssuranceLevel:async()=>({data:{currentLevel:level}})}},
    rpc:async()=>({data:true})}).provider
  try{
    globalThis.fetch=async(url,o)=>{sent.push([url,JSON.parse(o.body)]);return {ok:true,json:async()=>({status:'submitted'})}}
    assert.equal((await make()('refund',{intent_id:id,reason:'Pedido'},id)).status,'submitted')
    assert.match(sent[0][0],/\/v1\/payments\/admin\/refund$/);assert.deepEqual(sent[0][1],{intentId:id,reason:'Pedido'})
    await assert.rejects(make('aal1')('payout',{payout:id},id),{code:'MFA'})
    await assert.rejects(make('aal2','http://127.0.0.1:1')('payout',{payout:id},id),{code:'DISABLED'})
    await assert.rejects(make()('payout',{payout:'x'},id),{code:'22023'})
    await assert.rejects(make()('outro',{},id),{code:'DISABLED'})
    assert.equal(sent.length,1)
    globalThis.fetch=async()=>{throw Error('rede')}
    await assert.rejects(make()('payout',{payout:id},id),{code:'UNCERTAIN'})
    globalThis.fetch=async()=>({ok:false,status:409,json:async()=>({code:'55000'})})
    await assert.rejects(make()('payout',{payout:id},id),{code:'55000'})
  }finally{globalThis.fetch=original}
})
