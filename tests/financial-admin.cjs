// Painel financeiro em produção, com rede inteiramente interceptada. Nenhuma credencial ou cobrança real.
const {chromium}=require('playwright')
const assert=require('node:assert/strict')
const id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
async function run(){
  const browser=await chromium.launch(process.env.CHROMIUM?{executablePath:process.env.CHROMIUM}:{channel:'chrome'})
  try{
    for(const scenario of ['production','aal1','simulation']){
      const page=await browser.newPage({serviceWorkers:'block'}),errors=[],api=[]
      page.setDefaultTimeout(4000)
      page.on('pageerror',e=>errors.push(e.message))
      page.on('dialog',d=>d.accept())
      await page.route('**/*',r=>{
        const u=new URL(r.request().url())
        if(u.pathname.startsWith('/v1/payments/admin/')&&scenario==='production'){
          assert.equal(r.request().headers().authorization,'Bearer synthetic')
          api.push([u.pathname.split('/').pop(),r.request().postDataJSON()])
          return r.fulfill({json:u.pathname.endsWith('balance')?{balance:{availableCents:12050,pendingCents:null,blockedCents:0},statement:null}:{status:'submitted'}})
        }
        if(u.origin!=='https://frontend.invalid')return r.abort()
        if(u.pathname==='/')return r.fulfill({body:'<main class="sc-fin"></main>',contentType:'text/html'})
        return r.fulfill({path:'.'+u.pathname.replace('financial-client.js','financial-client.mjs'),contentType:'application/javascript'})
      })
      await page.goto('https://frontend.invalid')
      const mount=(section,role='admin')=>page.evaluate(async({id,scenario,section,role})=>{
        const {mount}=await import('/assets/js/financial-panels.js')
        window.writes=window.writes||[]
        window.features=window.features||{charge:true,query:false,webhook:false,refund:false,split:false,transfer:false}
        const rpc=async(name,args)=>{
          const reads={sc_is_staff:true,sc_admin_operating_mode:scenario==='simulation'?'simulation':'production',
            sc_admin_financial_system_status:[{suspended:false}],
            sc_admin_payment_providers_list:[{id:'revant_pay',label:'Revant Pay',lifecycle:'adapter_ready',mode:'live',active:true,is_default:true,features:{...features},capabilities:{charge:true,query:true},methods:{pix:true,...window.extra}}],
            sc_admin_commercial_launch_state:{campaign:{},promo:{},categories:[]},sc_my_withdrawal_terms:[window.terms||{}],
            sc_admin_payout_queue:[{id,advertiser_id:id,net_cents:15000,status:'pending',transfer_status:null}],
            sc_admin_accounting_report:[{line:'gross_received',item_count:1,amount_cents:2500}],
            sc_admin_accounting_entries:[{occurred_at:'2027-01-02T00:00:00Z',entry:'payment',method:'boleto',intent_id:id,amount_cents:2500,fee_cents:399,net_cents:2101,status:'succeeded',reference_id:'=1+1'}],
            sc_admin_financial_alerts:[{severity:'critical',alert_type:'payment_incident',detail:'evento de pagamento recusado (2x): valor',reference_id:id}],
            sc_admin_payment_incidents:[{id,kind:'webhook_rejected',event_status:'succeeded',message:'valor divergente',provider_reference:'ref',occurrences:2,last_seen_at:'2027-01-02T00:00:00Z'}]}
          if(name in reads)return {data:reads[name]}
          if(/_set_|_resolve_|_cancel_|_request_payout/.test(name)){writes.push([name,args]);if(args.p_method)window.extra={...window.extra,[args.p_method]:args.p_enabled};if(args.p_feature)features[args.p_feature]=args.p_enabled;return {data:null}}
          return {data:[]}
        }
        await mount(document.querySelector('main'),{supabaseUrl:'https://api.invalid',rpc,auth:{getUser:async()=>({data:{user:{id}}}),getSession:async()=>({data:{session:{access_token:'synthetic',user:{id}}}}),
          mfa:{getAuthenticatorAssuranceLevel:async()=>({data:{currentLevel:scenario==='aal1'?'aal1':'aal2'}})}}},role,section)
      },{id,scenario,section,role})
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
        // Cada função tem a própria chave, e o painel inteiro abre sem erro.
        await page.evaluate(()=>{writes.length=0})
        await mount('provedores')
        for(const name of ['Boleto','Cartão','Estornos','Saques']){
          await page.locator('summary',{hasText:'Ligar '+name}).click()
          await page.getByRole('button',{name:'Ligar '+name,exact:true}).click()
          await page.locator('summary',{hasText:'Desligar '+name}).waitFor()
        }
        assert.deepEqual(await page.evaluate(()=>writes.map(([,a])=>[a.p_method||a.p_feature,a.p_enabled])),[['boleto',true],['card',true],['refund',true],['transfer',true]])
        for(const tab of ['Transações','Histórico']){await page.getByRole('button',{name:tab,exact:true}).click();await page.getByText('Atualizar',{exact:true}).waitFor()}
        await mount('')
        for(const tab of ['Planos','Comercial','Carteiras','Cobranças','Comissões e contribuições','Emergência','Repasses']){await page.getByRole('button',{name:tab,exact:true}).click();await page.getByText('Atualizar',{exact:true}).waitFor();assert.equal(await page.getByText('Serviço financeiro indisponível.',{exact:true}).count(),0,tab)}
        await page.locator('summary',{hasText:'Enviar saque pela Revant Pay'}).click()
        const pay=page.locator('details',{has:page.locator('summary',{hasText:'Enviar saque pela Revant Pay'})})
        await pay.locator('input[name=payout]').fill(id);await pay.getByRole('button').click();await page.getByText(/Pedido aceito pelo provedor/).waitFor()
        await page.getByRole('button',{name:'Estornos',exact:true}).click()
        await page.locator('summary',{hasText:'Estornar pagamento'}).click()
        const back=page.locator('details',{has:page.locator('summary',{hasText:'Estornar pagamento'})})
        await back.locator('input[name=intent_id]').fill(id);await back.locator('input[name=reason]').fill('Pedido');await back.getByRole('button').click();await page.getByText(/Pedido aceito pelo provedor/).waitFor()
        await page.getByRole('button',{name:'Conciliação',exact:true}).click()
        const download=page.waitForEvent('download');await page.getByRole('button',{name:/Baixar lançamentos/}).click()
        const csv=require('fs').readFileSync(await (await download).path(),'utf8');assert.match(csv,/;25,00;3,99;21,01;/);assert.match(csv,/"'=1\+1"/)
        await page.getByRole('button',{name:'Consultar saldo na Revant Pay'}).click();await page.getByText(/120,50/).waitFor();await page.getByText('Extrato indisponível no provedor.').waitFor()
        assert.deepEqual(api,[['payout',{payoutId:id}],['refund',{intentId:id,reason:'Pedido'}],['balance',null]])
        // Acompanhante: saque só aparece quando o servidor permite.
        const terms={rules_active:true,can_request:true,blocked:false,destination_status:'verified',fee_bps:0,provider_fee_cents:0,min_cents:15000,eligible_cents:30000,held_cents:0}
        for(const open of [false,true]){
          await page.evaluate(t=>{window.terms=t;writes.length=0},open?terms:{...terms,can_request:false,reason:'withdrawals_disabled'})
          await mount('','anunciante');await page.getByRole('button',{name:'Repasses',exact:true}).click()
          await page.locator('summary',{hasText:'Cadastrar chave Pix'}).waitFor();await page.getByText('Atualizar',{exact:true}).waitFor()
          const ask=page.locator('summary',{hasText:'Solicitar saque'});assert.equal(await ask.count(),open?1:0)
          if(!open){await page.getByText('Saques ainda não estão disponíveis.').waitFor();continue}
          await ask.click();await page.fill('input[name=amount_cents]','15000');await page.getByRole('button',{name:'Solicitar saque',exact:true}).click()
          await page.waitForFunction(()=>writes.length===1);assert.deepEqual(await page.evaluate(()=>writes),[['sc_my_request_payout',{p_amount_cents:15000}]])
        }
      }
      assert.deepEqual(errors,[])
      await page.close()
      console.log(scenario,'OK')
    }
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
