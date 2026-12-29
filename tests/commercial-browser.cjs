// node tests/commercial-browser.cjs — somente arquivos locais e dados sintéticos.
const {chromium}=require('playwright')
const assert=require('node:assert/strict')
const {existsSync}=require('node:fs')
const id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'

async function run(){
  const browser=await chromium.launch(existsSync('/usr/bin/chromium')?{executablePath:'/usr/bin/chromium'}:{})
  try{
    const p=await browser.newPage({serviceWorkers:'block'})
    p.setDefaultTimeout(4000)
    await p.route('**/*',r=>{
      const u=new URL(r.request().url())
      if(u.origin!=='http://127.0.0.1')return r.abort()
      if(u.pathname==='/')return r.fulfill({contentType:'text/html',body:
        '<link rel="stylesheet" href="/assets/css/financial.css"><main class="sc-fin"></main>'})
      if(['/assets/js/financial-client.mjs','/assets/js/financial-panels.mjs','/assets/js/commercial-views.mjs','/assets/css/financial.css'].includes(u.pathname))
        return r.fulfill({path:'.'+u.pathname})
      return r.abort()
    })
    await p.goto('http://127.0.0.1/')
    await p.evaluate(async id=>{
      const {mount}=await import('/assets/js/financial-panels.mjs')
      window.calls=[]
      window.data={
        sc_financial_system_status:false,sc_admin_financial_system_status:[{suspended:false}],
        sc_admin_operating_mode:'simulation',sc_is_staff:true,
        sc_public_featured_periods:[{slug:'quarterly',days:90,label:'Trimestral'}],
        sc_public_payment_methods:[{provider_id:'simulator',method:'sandbox'}],
        sc_public_credit_packages:[{slug:'teste',label:'Pacote teste'}],
        sc_public_pricing:[{tier:'premium',period_days:30,price_cents:900}],
        sc_my_checkout_quote:[{list_cents:900,discount_cents:100,final_cents:800,credit_cents:1200,currency:'BRL'}],
        sc_my_checkout_simulate:id
      }
      const client={supabaseUrl:'http://127.0.0.1',auth:{
        getUser:async()=>({data:{user:{id}}}),mfa:{getAuthenticatorAssuranceLevel:async()=>({data:{currentLevel:'aal2'}})}
      },rpc:async(name,args)=>{
        calls.push({name,args})
        if(name==='sc_my_checkout_simulate'&&calls.filter(c=>c.name===name).length===1)throw Error('timeout')
        return {data:data[name]??[]}
      }}
      window.show=role=>mount(document.querySelector('main'),client,role,'financeiro')
      await show('admin')
    },id)
    const click=name=>p.getByRole('button',{name,exact:true}).click()
    await click('Comercial')
    await p.getByText('Atualizar',{exact:true}).waitFor()
    assert.match(await p.innerText('main'),/Modo operacional • Simulação/)
    assert.deepEqual(await p.locator('select[name=days] option').allTextContents(),['Selecione…','Trimestral • 90 dias'])
    await p.locator('details').evaluateAll(nodes=>nodes.forEach(n=>n.open=true))
    for(const width of [320,360,375,390,430,768,1366]){
      await p.setViewportSize({width,height:850})
      assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),String(width))
    }
    p.on('dialog',d=>d.accept())
    await p.fill('input[name=id]',id)
    await click('Ativar ou desativar desconto')
    await p.getByText(/^Concluído/).first().waitFor()
    assert.equal(await p.evaluate(()=>calls.find(c=>c.name==='sc_admin_set_discount_rule_active').args.p_id),id)
    await p.evaluate(()=>{data.sc_public_featured_periods=[];data.sc_admin_operating_mode='production'})
    await click('Comercial')
    await p.getByText('Atualizar',{exact:true}).waitFor()
    assert.equal(await p.locator('select[name=days] option').count(),5)
    assert(await p.locator('input[name=id]').isDisabled())
    await p.evaluate(()=>show('assinante'))
    await click('Recarga')
    await p.locator('summary').filter({hasText:'Simular pacote'}).click()
    await p.selectOption('select[name=package_slug]','teste')
    await click('Consultar cotação')
    await p.getByText('Total',{exact:true}).waitFor()
    assert.equal(await p.locator('input[name=discount_code]').count(),0)
    await click('Confirmar simulação')
    await click('Repetir a mesma solicitação')
    await p.getByText(/^Concluído/).waitFor()
    const sent=await p.evaluate(()=>calls.filter(c=>c.name==='sc_my_checkout_simulate'))
    assert.equal(sent.length,2)
    assert.deepEqual(sent[0],sent[1])
    assert(!('p_discount_code' in sent[0].args))
    assert.equal(sent[0].args.p_package_slug,'teste')
    await p.evaluate(()=>show('anunciante'))
    await click('Meu plano')
    await p.getByText('Meus contratos de Destaque').waitFor()
    await p.getByText('Simular assinatura',{exact:true}).click()
    await p.selectOption('select[name=option]','0')
    await click('Consultar cotação')
    await p.getByText('Confirmar simulação').waitFor()
    await p.fill('input[name=discount_code]','TESTE')
    assert.equal(await p.getByText('Confirmar simulação').count(),0)
    await click('Consultar cotação')
    await click('Confirmar simulação')
    await p.getByText(/^Concluído/).waitFor()
    const subscription=await p.evaluate(()=>calls.filter(c=>c.name==='sc_my_checkout_simulate').at(-1).args)
    assert.equal(subscription.p_discount_code,'TESTE')
    assert.equal(subscription.p_tier,'premium')
    assert.equal(subscription.p_period_days,30)
    assert(!('p_amount_cents' in subscription))
    console.log('OK: comercial, sete larguras, UUID, períodos, produção bloqueada, cotação e retry')
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
