// Painel financeiro em produção, com rede inteiramente interceptada. Nenhuma credencial ou cobrança real.
const {chromium}=require('playwright')
const assert=require('node:assert/strict')
const id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
async function run(){
  const browser=await chromium.launch(process.env.CHROMIUM?{executablePath:process.env.CHROMIUM}:{channel:'chrome'})
  try{
    for(const scenario of ['production','aal1','simulation']){
      const page=await browser.newPage({serviceWorkers:'block'}),errors=[]
      page.setDefaultTimeout(4000)
      page.on('pageerror',e=>errors.push(e.message))
      page.on('dialog',d=>d.accept())
      await page.route('**/*',r=>{
        const u=new URL(r.request().url())
        if(u.origin!=='https://frontend.invalid')return r.abort()
        if(u.pathname==='/')return r.fulfill({body:'<main class="sc-fin"></main>',contentType:'text/html'})
        return r.fulfill({path:'.'+u.pathname.replace('financial-client.js','financial-client.mjs'),contentType:'application/javascript'})
      })
      await page.goto('https://frontend.invalid')
      const mount=section=>page.evaluate(async({id,scenario,section})=>{
        const {mount}=await import('/assets/js/financial-panels.js')
        window.writes=window.writes||[]
        window.features=window.features||{charge:true,query:false,webhook:false,refund:false,split:false,transfer:false}
        const rpc=async(name,args)=>{
          const reads={sc_is_staff:true,sc_admin_operating_mode:scenario==='simulation'?'simulation':'production',
            sc_admin_financial_system_status:[{suspended:false}],
            sc_admin_payment_providers_list:[{id:'revant_pay',label:'Revant Pay',lifecycle:'adapter_ready',mode:'live',active:true,is_default:true,features:{...features},capabilities:{charge:true,query:true},methods:{pix:true}}],
            sc_admin_financial_alerts:[{severity:'critical',alert_type:'payment_incident',detail:'evento de pagamento recusado (2x): valor',reference_id:id}],
            sc_admin_payment_incidents:[{id,kind:'webhook_rejected',event_status:'succeeded',message:'valor divergente',provider_reference:'ref',occurrences:2,last_seen_at:'2027-01-02T00:00:00Z'}]}
          if(name in reads)return {data:reads[name]}
          if(/_set_|_resolve_|_cancel_/.test(name)){writes.push([name,args]);if(args.p_feature)features[args.p_feature]=args.p_enabled;return {data:null}}
          return {data:[]}
        }
        await mount(document.querySelector('main'),{supabaseUrl:'https://api.invalid',rpc,auth:{getUser:async()=>({data:{user:{id}}}),
          mfa:{getAuthenticatorAssuranceLevel:async()=>({data:{currentLevel:scenario==='aal1'?'aal1':'aal2'}})}}},'admin',section)
      },{id,scenario,section})
      await mount('provedores')
      const on=page.locator('summary',{hasText:'Ligar consulta de contingência'})
      if(scenario!=='production'){
        assert.equal(await on.count(),0)
        if(scenario==='aal1')await page.getByText('Confirme o segundo fator para continuar.').waitFor()
      }else{
        await on.click()
        await page.getByRole('button',{name:'Ligar consulta de contingência',exact:true}).click()
        await page.locator('summary',{hasText:'Desligar consulta de contingência'}).waitFor()
        await page.getByText(/A indicação Webhook é informativa/).waitFor()
        await mount('')
        await page.getByText(/evento de pagamento recusado/).waitFor()
        await page.getByRole('button',{name:'Conciliação',exact:true}).click()
        await page.getByText('valor divergente',{exact:true}).waitFor()
        await page.locator('summary',{hasText:'Encerrar evento recusado'}).click()
        await page.fill('input[name=incident]',id);await page.fill('input[name=note]','Conferido')
        await page.getByRole('button',{name:'Encerrar evento recusado',exact:true}).click()
        await page.waitForFunction(()=>writes.length===2)
        assert.deepEqual(await page.evaluate(()=>writes),[
          ['sc_admin_set_payment_provider_feature',{p_provider_id:'revant_pay',p_feature:'query',p_enabled:true}],
          ['sc_admin_resolve_payment_incident',{p_incident:id,p_note:'Conferido'}]])
      }
      assert.deepEqual(errors,[])
      await page.close()
      console.log(scenario,'OK')
    }
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
