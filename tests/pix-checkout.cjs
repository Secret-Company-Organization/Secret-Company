// Rede inteiramente interceptada. Nenhuma credencial ou cobrança real.
const {chromium}=require('playwright')
const assert=require('node:assert/strict')
const id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
async function run(){
  const browser=await chromium.launch(process.env.CHROMIUM?{executablePath:process.env.CHROMIUM}:{channel:'chrome'})
  try{
    for(const scenario of ['boleto','card','retry','plan','expired','mismatch','logout','suspended','featured','placed','unpersisted']){
      const featured=['featured','placed','unpersisted'].includes(scenario)
      const plan=scenario==='plan'||featured
      const page=await browser.newPage({serviceWorkers:'block'})
      page.setDefaultTimeout(3000)
      const posts=[],errors=[]
      let paid=false
      page.on('pageerror',e=>errors.push(e.message))
      await page.route('**/*',r=>{
        const req=r.request(),u=new URL(req.url())
        if(u.origin==='https://frontend.invalid'){
          if(u.pathname==='/')return r.fulfill({body:'<link rel="stylesheet" href="/assets/css/financial.css"><main class="sc-fin"></main>',contentType:'text/html'})
          return r.fulfill({path:'.'+u.pathname.replace('financial-client.js','financial-client.mjs'),contentType:u.pathname.endsWith('.css')?'text/css':'application/javascript'})
        }
        const expected=req.method()==='POST'?(featured?'featured':'charges')+'/revant_pay':'charges/revant_pay/'+id
        if(u.pathname!=='/v1/payments/'+expected||req.headers().authorization!=='Bearer synthetic')return r.abort()
        if(req.method()==='POST'){
          posts.push(req.postDataJSON())
          if(scenario==='retry'&&posts.length===1)return r.abort()
          if(scenario==='card')return r.fulfill({json:{intentId:id,status:'pending',checkoutUrl:'https://revantpay.com/c/abc',expiresAt:new Date(Date.now()+60000).toISOString()}})
          if(scenario==='boleto')return r.fulfill({json:{intentId:id,status:'pending',boletoUrl:'https://boleto.invalid/a.pdf',boletoBarcode:'34191',expiresAt:new Date(Date.now()+2592e5).toISOString()}})
          return r.fulfill({json:{intentId:id,status:'pending',qrCode:'synthetic',qrCodeImageDataUri:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
            expiresAt:new Date(Date.now()+(scenario==='expired'?-1000:60000)).toISOString()}})
        }
        return r.fulfill({json:{id,status:paid?'succeeded':'pending',amountCents:scenario==='mismatch'?801:800,currency:'BRL',purpose:featured?'featured':plan?'subscription':'wallet_topup'}})
      })
      await page.goto('https://frontend.invalid')
      await page.evaluate(async({id,scenario,plan})=>{
        const {mount}=await import('/assets/js/financial-panels.js')
        window.calls=[]
        const user={id}
        const data={sc_financial_system_status:scenario==='suspended',
          sc_my_campaign_status:[{state:'inactive'}],
          sc_public_featured_periods:[{days:30}],
          sc_my_featured_quote:[{state_code:'BA',available:true,level:6,period_days:30,currency:'BRL',list_cents:800,final_cents:800}],
          sc_public_payment_methods:(['boleto','card'].includes(scenario)?['pix','card','boleto']:['pix']).map(method=>({provider_id:'revant_pay',method})),
          sc_public_credit_packages:[{slug:'teste',label:'Teste'}],
          sc_public_pricing:[{tier:'premium',period_days:30,price_cents:800}],
          sc_my_checkout_quote:[{currency:'BRL',final_cents:800,list_cents:800,discount_cents:0,credit_cents:800}]}
        await mount(document.querySelector('main'),{supabaseUrl:'https://api.invalid',auth:{
          getUser:async()=>({data:{user}}),getSession:async()=>({data:{session:{user,access_token:'synthetic'}}}),
          onAuthStateChange:fn=>{window.logout=()=>fn('SIGNED_OUT',null)}
        },from:()=>({select(){return this},eq(){return this},maybeSingle:async()=>({data:{status:scenario==='unpersisted'?'pending':'succeeded'}})}),
          rpc:async(name,args)=>{calls.push(name)
            if(scenario==='placed'&&name==='sc_my_featured_quote'){
              if(args.p_promo)return {data:[{state_code:'BA',reason:'promo_unavailable'}]}
              return {data:[{...data.sc_my_featured_quote[0],level:1}]}
            }
            if(name==='sc_my_featured_contracts'&&calls.filter(n=>n===name).length===2)return {data:[{id,featured_level:6,valid_until:new Date(Date.now()+86400000).toISOString(),placed_position:scenario==='placed'?8:null}]}
            return {data:data[name]??[]}}},plan?'anunciante':'assinante')
      },{id,scenario,plan})
      const click=name=>page.getByRole('button',{name,exact:true}).click()
      await click(plan?'Meu plano':'Recarga')
      await page.getByText('Atualizar',{exact:true}).waitFor()
      if(scenario==='suspended'){
        assert.equal(await page.locator('summary').count(),0)
      }else{
        if(featured){
          if(scenario==='placed'){
            await page.getByText('Destaque na vitrine • BA',{exact:true}).click()
            await page.selectOption('select[name=level]','1')
            await page.selectOption('select[name=days]','30')
          }else await page.getByText('Destaque de lançamento',{exact:true}).click()
          await click('Consultar vagas e preço')
          await page.getByText(/vitrine de BA não é garantida/).waitFor()
          assert.equal(posts.length,0)
        }else{
          await page.getByText(['boleto','card'].includes(scenario)?'Recarregar':plan?'Assinar com Pix':'Recarregar com Pix',{exact:true}).click()
          await page.locator('select:visible').selectOption(plan?'0':'teste')
          await click('Consultar cotação')
        }
        if(['boleto','card'].includes(scenario)){
          await click('Pix');await click(scenario==='card'?'Cartão':'Boleto')
          await page.fill('[name=customerName]','Teste');await page.fill('[name=customerEmail]','teste@example.invalid')
          if(scenario==='boleto')await page.fill('[name=customerCpf]','00000000000')
          assert.equal(await page.locator('input[name*=card i]').count(),0)
          await click(scenario==='card'?'Continuar com cartão':'Gerar boleto')
          const link=page.getByRole('link',{name:scenario==='card'?'Abrir página segura de pagamento':'Abrir boleto'})
          await link.waitFor();assert.equal(await link.getAttribute('href'),scenario==='card'?'https://revantpay.com/c/abc':'https://boleto.invalid/a.pdf')
          if(scenario==='boleto')assert.equal(await page.locator('input[readonly]').inputValue(),'34191')
          assert.equal(posts.length,1);assert.equal(posts[0].method,scenario);assert(await page.getByRole('button',{name:'Pix',exact:true}).isDisabled())
          for(const width of [320,390,1366]){await page.setViewportSize({width,height:900});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))}
          paid=true;await click('Consultar pagamento')
          await page.waitForFunction(()=>calls.filter(n=>n==='sc_wallet_breakdown').length===2,{timeout:12000})
          assert.deepEqual(errors,[]);console.log(scenario,'OK');await page.close();continue
        }
        await page.fill('[name=customerName]','Teste')
        await page.fill('[name=customerEmail]','teste@example.invalid')
        await click('Gerar Pix')
        if(scenario==='retry'){
          await page.getByText(/repita esta mesma/).waitFor()
          await click('Gerar Pix')
        }
        if(['expired','mismatch'].includes(scenario)){
          await page.getByText(/Pix expirado|Cobrança divergente/).waitFor()
          assert.equal(await page.locator('img').count(),0)
        }else{
          await page.getByText('Copiar código Pix').waitFor()
          assert.equal(await page.locator('input[readonly]').inputValue(),'synthetic')
          await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{value:{writeText:async code=>window.copied=code}}))
          await click('Copiar código Pix')
          assert.equal(await page.evaluate(()=>window.copied),'synthetic')
          assert.equal(posts[0].amountCents,undefined)
          if(featured){
            const {idempotencyKey,customerName,customerEmail,...product}=posts[0]
            assert.deepEqual(product,{level:scenario==='placed'?1:6,periodDays:30,promo:scenario!=='placed'})
          }else assert.equal(plan?posts[0].tier:posts[0].packageSlug,plan?'premium':'teste')
          if(scenario==='retry')assert.deepEqual(posts[0],posts[1])
          for(const width of [320,390,1366]){
            await page.setViewportSize({width,height:900})
            assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
          }
          const read=plan?'sc_my_plan':'sc_wallet_breakdown'
          assert.equal(await page.evaluate(k=>calls.filter(n=>n===k).length,read),1)
          if(scenario==='logout')await page.evaluate(()=>logout())
          else{
            paid=true
            if(plan)await click('Consultar pagamento')
            if(scenario==='unpersisted'){
              await page.getByText(/Não foi possível verificar/).waitFor()
              assert.equal(await page.evaluate(()=>calls.filter(n=>n==='sc_my_plan').length),1)
            }else{
              await page.waitForFunction(k=>calls.filter(n=>n===k).length===2,read,{timeout:12000})
              if(featured){
                await page.getByText(/Pagamento do Destaque confirmado/).waitFor()
                await page.getByText(scenario==='placed'?'8':'Posicionamento pendente',{exact:true}).first().waitFor()
              }
            }
          }
          assert.equal(await page.locator('img').count(),0)
        }
      }
      assert.deepEqual(errors,[])
      console.log(scenario,'OK')
      await page.close()
    }
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
