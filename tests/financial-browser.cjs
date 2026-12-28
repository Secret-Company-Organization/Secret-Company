const {chromium}=require('playwright'),fs=require('fs'),assert=require('assert')
const dir='memory/evidence/finance16/';fs.mkdirSync(dir,{recursive:true})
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
 async function rpc(k){
 if(window.slow&&k.includes('system_status'))await new Promise(resolve=>setTimeout(resolve,250))
 if(window.fail&&k.includes('system_status'))return {error:{code:'PGRST202'}}
 const map={sc_admin_financial_system_status:[{suspended:!!window.stopTest,reason:'Teste de suspensão'}],sc_financial_system_status:false,sc_wallet_balance:0,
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
;(async()=>{
const b=await chromium.launch({channel:'chrome'});try{
for(const role of ['anunciante','assinante','admin','mfa']){
const p=await b.newPage({viewport:{width:1366,height:960}})
p.setDefaultTimeout(8000)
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
 for(let i=0;i<await links.count();i++){
   await links.nth(i).click()
   await fin.getByText('Atualizar',{exact:true}).waitFor()
   if(role==='anunciante'&&i===1||role!=='anunciante'&&!i){
    for(const width of [1366,390]){
     await p.setViewportSize({width,height:width===390?844:960})
     await p.waitForTimeout(100)
     await l(root+' .sc-v4-section:not([hidden])').screenshot({path:dir+role+'-'+section+'-'+width+'.jpg',quality:84})
    }
   }
   await fin.locator('details').evaluateAll(nodes=>nodes.forEach(n=>n.open=true))
   for(const width of [390,1366]){
    await p.setViewportSize({width,height:960})
    assert(await fin.evaluate(n=>n.scrollWidth<=n.clientWidth+1&&document.documentElement.scrollWidth<=innerWidth+1),role+' '+section+' '+i+' '+width)
   }
   assert(!/SECRET_TEST|undefined|NaN|Serviço financeiro indisponível/m.test(await fin.innerText()))
 }
 console.log(role,section,await links.count())
 if(section==='financeiro'){
   await p.evaluate(()=>{window.fail=true;window.slow=true})
   await links.first().click()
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
})().catch(e=>{console.error(e);process.exitCode=1})
