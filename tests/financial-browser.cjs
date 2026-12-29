const {chromium}=require('playwright'),fs=require('fs'),assert=require('assert')
const dir='memory/evidence/finance18/';fs.mkdirSync(dir,{recursive:true})
function stub(role){
 const user={id:'synthetic-'+role,email:'test@example.invalid'},callbacks=[]
 let session={user,access_token:'synthetic'}
 const advertiser=['anunciante','master'].includes(role)
 const app=advertiser?{status:'pending',user_id:user.id}:null
 const auth={getUser:async()=>({data:{user:session?.user}}),getSession:async()=>({data:{session}}),onAuthStateChange:cb=>callbacks.push(cb),signOut:async()=>{session=null;callbacks.forEach(cb=>cb('SIGNED_OUT',null));return {}},mfa:{getAuthenticatorAssuranceLevel:async()=>({data:{currentLevel:role==='admin'?'aal2':'aal1'}})}}
 function from(t){
 const filters={}
 const result=one=>{
 if(t==='sc_subscriber_notifications')assertScope(filters.user_id);function assertScope(id){if(id!==user.id)throw Error('notice scope')}; const data={sc_conversations:[{id:'thread-1',listing_id:'test',subscriber_id:'peer',advertiser_id:'peer'}],sc_public_listings:[{id:'test',stage_name:'TESTE 01',city:'São Paulo'}],advertiser_applications:app?[app]:[],member_profiles:[{display_name:'Teste'}],sc_subscriber_favorites:[{listing_id:'test'}],sc_live_private_requests:[{id:'test',status:'pending'}],sc_subscriber_notifications:[{title:'Aviso '+user.id,body:'Teste'}]}[t]||[]
 if(t==='sc_conversations'&&filters[location.hash.includes('acompanhante')?'advertiser_id':'subscriber_id']!==user.id)throw Error('scope '+JSON.stringify(filters))
 return {data:one?data[0]||null:data,count:data.length,error:null}
 }
 const q=new Proxy({then:resolve=>resolve(result(false)),maybeSingle:async()=>result(true),single:async()=>result(true),eq:(k,v)=>{filters[k]=v;return q}},{get:(o,k)=>o[k]||(()=>q)})
 return q
 }
 async function rpc(k,args){
 if(window.slow&&k.includes('system_status'))await new Promise(resolve=>setTimeout(resolve,250))
 if(window.fail&&k.includes('system_status'))return {error:{code:'PGRST202'}}
 if(window.database&&/^sc_(admin_|my_(checkout|payout|live_minute|request_payout|plan)|public_(pricing|payment_methods|gifts)|financial_system_status|wallet_)/.test(k)&&!window.stopTest)return window.database(k,args)
 const map={sc_my_access_status:[{state:'active',panel_allowed:true,can_edit:true,can_broadcast:true,can_use_internal_chat:true}],
 sc_admin_operating_mode:'simulation',sc_public_payment_methods:[{provider_id:'simulator',method:'sandbox'}],sc_my_payout_overview:[{available_cents:0,pending_cents:0,eligible_cents:0,has_pending_request:false}],sc_admin_financial_system_status:[{suspended:!!window.stopTest,reason:'Teste de suspensão'}],sc_financial_system_status:false,sc_wallet_balance:0,
 sc_admin_financial_overview:[Object.fromEntries('revenue_cents refunds_cents chargebacks_cents gross_commission_cents payouts_paid_cents payouts_pending_cents active_subscriptions expired_subscriptions pending_payments wallet_total_liability_cents advertiser_payable_unpaid_cents'.split(' ').map(k=>[k,0]))],
 sc_admin_payment_providers_list:[{id:'simulator',label:'Simulador de pagamentos',mode:'sandbox',active:true,lifecycle:'simulator',health_status:'unknown',is_default:true,credential_ref:'SECRET_TEST',features:{charge:true}},{id:'ggpix',label:'GGPix',mode:'sandbox',active:false,lifecycle:'adapter_ready',health_status:'unknown'}],sc_my_favorites:[{listing_id:'test'}],sc_my_plan:[{tier:'gratuito',effective_tier:'gratuito',auto_renew:false,cancel_at_period_end:false}],sc_my_media_quota_status:[{media_type:'image',used:0,max_allowed:null}],sc_is_staff:['admin','mfa'].includes(role),sc_is_master_developer:role==='master',sc_is_verified_subscriber:false,sc_advertiser_stats:[{views_total:14}],sc_my_notifications:[{kind:'message',id:'1',created_at:'2026-12-20'}]}
 if(role==='assinante'&&k==='sc_my_notifications')return {error:{code:'PGRST202'}}
 return {data:map[k]??[],error:null}
 }
  window.channels=new Set()
 function channel(name){
 const c={name,on(_,filter,callback){this.filter=filter;this.callback=callback;return c},subscribe(){window.channels.add(c)}}
 return c
 }
 window.supabase={createClient:()=>({supabaseUrl:"http://127.0.0.1",auth,from,rpc,channel,removeChannel:c=>window.channels.delete(c)})}
}
async function run(database,roles=['anunciante','assinante','admin','mfa']){
const b=await chromium.launch({channel:'chrome'});try{
for(const role of roles){
const p=await b.newPage({viewport:{width:1366,height:960}})
p.setDefaultTimeout(20000)
if(database)await p.exposeFunction('database',database)
p.on('dialog',d=>d.accept())
p.on('pageerror',e=>{console.error(role,e.message);process.exitCode=1})
p.on('console',m=>{if(m.type()==='error'&&!m.text().includes('Failed to load'))console.log('console',role,m.text().slice(0,125))})
const base='http://127.0.0.1:8456'
await p.route('**/*',r=>{
 const u=new URL(r.request().url()),x=u.pathname
 if(x.endsWith('.mjs')&&u.origin===base)return r.fulfill({path:'.'+x,contentType:'application/javascript'});if(u.origin===base)return r.fulfill({path:x==='/'?'index.html':'.'+x})
 if(x.endsWith('supabase.min.js'))return r.fulfill({contentType:'application/javascript',body:'('+stub.toString()+')("'+role+'")'})
 return r.fulfill({json:[]})
})
const l=s=>p.locator(s),go=async route=>{await p.goto(base+'/#/'+route);await p.waitForTimeout(300)}
await go(({mfa:'admin',denied:'admin',master:'desenvolvimento',anunciante:'acompanhante'})[role]||role)
if(role==='mfa'){
 assert(!await l('#scPanel-admin .sc-v4-layout').isVisible())
 await p.close();continue
}
const root='#scPanel-'+role
for(const section of role==='admin'?['financeiro','provedores']:['financeiro']){
 await l(root+' .sc-v4-sidebar button[data-section='+section+']').click()
 const fin=l(root+' .sc-fin')
 await fin.locator('.fin-nav').waitFor()
 const links=fin.locator('.fin-nav button')
 const focused=process.env.SC_RATE_CHECK==='1'
 const selected=focused?(role==='admin'?(section==='provedores'?[1]:[4]):[3]):role==='admin'?(section==='provedores'?[0,1]:[1,4,5,6]):role==='anunciante'?[1,3,5]:[1,3,5]
 for(const i of selected){
   await links.nth(i).click()
   await fin.getByText('Atualizar',{exact:true}).waitFor()
   if(focused&&section==='provedores'){
     assert.equal(await fin.getByText('Estornado',{exact:true}).count(),1)
   }else if(focused){
     assert.match(await fin.innerText(),/R\$\s*0,20/)
     assert.match(await fin.innerText(),/5%/)
   }
   if(database){
    const label=await links.nth(i).innerText()
    const shot=role+'-'+section+'-'+label.normalize('NFD').replace(/[\u0300-\u036f]/g,'').replaceAll(' ','-').toLowerCase()
    if(section==='provedores'&&!i)await fin.locator('details').first().evaluate(n=>n.open=true)
    if(i===5&&role!=='admin')await fin.locator('details').first().evaluate(n=>n.open=true)
    if(i===1&&role!=='admin')await fin.getByText('Simular assinatura',{exact:true}).first().click()
    for(const width of [1366,390]){
     await p.setViewportSize({width,height:width===390?844:960})
     await p.waitForTimeout(100)
     await l(root+' .sc-v4-section:not([hidden])').screenshot({path:dir+shot+'-'+width+'.jpg',quality:84})
    }
   }
   await fin.locator('details').evaluateAll(nodes=>nodes.forEach(n=>n.open=true))
   for(const width of [390,1366]){
    await p.setViewportSize({width,height:960})
    assert(await fin.evaluate(n=>n.scrollWidth<=n.clientWidth+1&&document.documentElement.scrollWidth<=innerWidth+1),role+' '+section+' '+i+' '+width)
   }
   if(database&&role!=='admin'&&i===5){
    const box=fin.locator('form').filter({has:fin.page().locator('input[name=amount_cents]')}).first()
    await box.locator('input[name=amount_cents]').fill(role==='anunciante'?'38':'1')
    await box.locator('button').click()
    await fin.getByText(/^Concluído/).first().waitFor()
    if(role==='anunciante'){
      await fin.getByText('Já existe uma solicitação pendente.').waitFor()
      assert(await fin.locator('form button').first().isDisabled())
    }
   }
   if(database&&section==='provedores'&&!i){
     await fin.getByRole('button',{name:'Habilitar Pix',exact:true}).click()
     await fin.getByText(/^Concluído/).first().waitFor()
     await fin.getByText('Pix • Habilitado').first().waitFor({state:'attached'})
   }
   assert(!/SECRET_TEST|undefined|NaN|Serviço financeiro indisponível/m.test(await fin.innerText()))
 }
 console.log(role,section,selected.length)
 if(!focused&&section==='financeiro'){
   await p.evaluate(()=>{window.fail=true;window.slow=true})
   await links.nth(1).click()
   await fin.getByText('Carregando…',{exact:true}).first().waitFor()
   await fin.getByText(/Serviço financeiro indisponível/).first().waitFor()
   await p.evaluate(()=>{window.fail=false;window.slow=false})
   if(role==='admin'){
     await p.evaluate(()=>window.stopTest=true)
     await links.nth(3).click()
     await fin.locator('.critical').waitFor()
     await fin.getByText('Atualizar',{exact:true}).waitFor()
     assert.equal(await fin.locator('form button:enabled').count(),0)
     await p.evaluate(()=>window.stopTest=false)
   }
 }
}
await l(root+' .sc-v4-sidebar button[data-section=inicio]').click()
assert.equal(await l('.sc-fin').count(),0)
await p.close()
}
}finally{await b.close()}
}
module.exports=run
module.exports.stub=stub
if(require.main===module)run().catch(e=>{console.error(e);process.exitCode=1})
