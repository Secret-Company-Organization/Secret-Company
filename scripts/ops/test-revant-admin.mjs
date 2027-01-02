import assert from 'node:assert/strict'
import {createFinancialClient} from '../../assets/js/financial-client.mjs'

const owner='staff-test'
const initial=()=>({mode:'simulation', suspended:false, rows:[
  {id:'simulator',active:true,is_default:true,features:{charge:false}, methods:{sandbox:true}},
  {id:'revant_pay', label:'Revant Pay', lifecycle:'adapter_ready', mode:'sandbox',active:false,is_default:false,
   health_status:'unknown',capabilities:{charge:true},features:{charge:false,query:false,webhook:false,refund:false,split:false,transfer:false},methods:{}}
]})
function fixture({staff=true,aal='aal2',id=owner,url='https://example.invalid',fail=null,ledgerClean=true}={}){
  const state=initial(),writes=[]
  const provider=state.rows[1]
  const client={supabaseUrl:url,auth:{getUser:async()=>({data:{user:{id}}}),mfa:{getAuthenticatorAssuranceLevel:async()=>({data:{currentLevel:aal}})}},
    rpc:async(name,args)=>{
      if(name==='sc_is_staff')return {data:staff}
      if(name==='sc_admin_payment_providers_list')return {data:structuredClone(state.rows)}
      if(name==='sc_admin_financial_system_status')return {data:[{suspended:state.suspended}]}
      if(name==='sc_admin_operating_mode')return {data:state.mode}
      if(name==='sc_public_payment_methods')return {data:state.rows.flatMap(p=>p.active&&p.is_default?Object.entries(p.methods).filter(([,v])=>v).map(([method])=>({provider_id:p.id,method})):[])}
      writes.push([name,args])
      if(name===fail)return {error:{code:'55000'}}
      if(name==='sc_admin_set_operating_mode'){
        if(!ledgerClean)return {error:{code:'55000'}}
        assert.deepEqual(args,{p_mode:'production',p_confirm:'ENTER_PRODUCTION'});state.mode='production'
      }else if(name==='sc_admin_set_payment_provider'){
        assert.deepEqual(args,{p_id:'revant_pay',p_label:'Revant Pay',p_mode:'live',p_active:true});Object.assign(provider,{mode:'live',active:true})
      }else if(name==='sc_admin_set_default_payment_provider'){
        assert.deepEqual(args,{p_provider_id:'revant_pay'});state.rows.forEach(p=>p.is_default=p.id==='revant_pay')
      }else if(name==='sc_admin_set_payment_provider_feature'){
        assert.equal(args.p_provider_id,'revant_pay');assert.equal(args.p_feature,'charge');provider.features.charge=args.p_enabled
      }else if(name==='sc_admin_set_payment_provider_method'){
        assert.equal(args.p_provider_id,'revant_pay');assert.equal(args.p_method,'pix');provider.methods.pix=args.p_enabled
      }else throw Error('unexpected write '+name)
      return {data:null}
    }}
  return {state,provider,writes,api:createFinancialClient(client)}
}
const on={confirmation:'ENTER_PRODUCTION',enable:true}
const off={confirmation:'PAUSAR_PIX',enable:false}
const rejects=async(f,code)=>assert.rejects(f,e=>e.code===code)
{
  const x=fixture()
  await x.api.revantAdmin(on,owner)
  assert.equal(x.state.mode,'production')
  assert.equal(x.provider.features.charge,true)
  assert.equal(x.provider.methods.pix,true)
  assert.deepEqual(x.writes.map(([n])=>n),['sc_admin_set_operating_mode','sc_admin_set_payment_provider','sc_admin_set_default_payment_provider','sc_admin_set_payment_provider_feature','sc_admin_set_payment_provider_method'])
  assert.equal(x.provider.features.query,false);assert.equal(x.provider.features.webhook,false)
  assert.equal(x.provider.features.refund,false);assert.equal(x.provider.features.transfer,false)
  await x.api.revantAdmin(on,owner)
  assert.equal(x.writes.length,5)
  await x.api.revantAdmin(off,owner)
  assert.equal(x.provider.features.charge,false);assert.equal(x.provider.methods.pix,false)
  assert.equal(x.state.mode,'production')
  assert.equal(x.writes.length,7)
}
for(const [options,code] of [[{staff:false},'42501'],[{aal:'aal1'},'MFA'],[{id:'different'},'SESSION'],[{url:'http://127.0.0.1:54321'},'DISABLED']]){
  const x=fixture(options);await rejects(()=>x.api.revantAdmin(on,owner),code);assert.equal(x.writes.length,0)
}
for(const alter of [x=>x.state.suspended=true,x=>x.provider.features.transfer=true,x=>x.provider.methods.card=true,x=>x.provider.health_status='down',x=>x.state.rows[0].features.charge=true]){
  const x=fixture();alter(x);await rejects(()=>x.api.revantAdmin(on,owner),'55000');assert.equal(x.writes.length,0)
}
{
  const x=fixture({ledgerClean:false});await rejects(()=>x.api.revantAdmin(on,owner),'55000');assert.equal(x.writes.length,1);assert.equal(x.state.mode,'simulation');assert.equal(x.provider.features.charge,false)
}
{
  const x=fixture({fail:'sc_admin_set_payment_provider_method'});await rejects(()=>x.api.revantAdmin(on,owner),'UNCERTAIN');assert.equal(x.provider.methods.pix,undefined);assert.equal(x.state.mode,'production')
}
{
  const x=fixture();await rejects(()=>x.api.revantAdmin({...on,confirmation:'wrong'},owner),'22023');assert.equal(x.writes.length,0)
  await rejects(()=>x.api.call('sc_admin_set_payment_provider_feature',{provider_id:'revant_pay',feature:'transfer',enabled:true},owner),'DISABLED');assert.equal(x.writes.length,0)
  await rejects(()=>x.api.call('sc_admin_set_operating_mode',{mode:'production',confirm:'ENTER_PRODUCTION'},owner),'DISABLED');assert.equal(x.writes.length,0)
}
console.log('PASS: Revant Pay admin activation, MFA/role/session, ledger, configuration, partial failure, idempotence and pause.')
