// Cenário offline da Ordem 31. A origem externa fictícia impede o modo simulador local.
const {chromium}=require('playwright')
const assert=require('node:assert/strict')
const {stub}=require('./financial-browser.cjs')
const base=process.env.SC_NGINX?'http://127.0.0.1:8461':'https://frontend.invalid'
function fixture(){
  const original=window.supabase.createClient
  window.calls=[]
  window.supabase.createClient=()=>{
    const client=original()
    const rpc=client.rpc
    client.supabaseUrl='https://api.invalid'
    client.rpc=async(name,args)=>{
      window.calls.push(name)
      const data={
        sc_public_payment_methods:[],
        sc_public_credit_packages:[25,50,100,200,500,1000].map(n=>({
          slug:'recarga-'+n,label:'Recarga R$ '+n,price_cents:n*100,credit_cents:n*(n>=500?110:100),currency:'BRL'
        })),
        sc_public_pricing:['basico','premium'].flatMap((tier,i)=>[30,90,180,365].map((period_days,j)=>({
          tier,period_days,currency:'BRL',price_cents:[[1990,5373,10149,17910],[30000,81000,153000,270000]][i][j]
        }))),
        sc_my_campaign_status:[{state:'inactive',promo_active:false}],
        sc_public_featured_periods:[{days:30}],
        sc_my_featured_quote:[{state_code:'SP',reason:'promo_unavailable'}]
      }
      return name in data?{data:data[name]}:rpc(name,args)
    }
    return client
  }
}
async function run(){
  const browser=await chromium.launch(process.env.CHROMIUM?{executablePath:process.env.CHROMIUM}:{channel:'chrome'})
  try{
    for(const role of ['assinante','anunciante','admin']){
      const p=await browser.newPage({serviceWorkers:'block'})
      const errors=[]
      p.on('pageerror',e=>errors.push(e.message))
      p.setDefaultTimeout(5000)
      await p.route('**/*',r=>{
        const u=new URL(r.request().url()),x=u.pathname
        if(x.endsWith('supabase.min.js'))return r.fulfill({contentType:'application/javascript',body:
          '('+stub.toString()+')("'+role+'");('+fixture.toString()+')()'})
        if(u.origin!==base)return r.fulfill({json:[]})
        if(process.env.SC_NGINX)return r.continue()
        return r.fulfill({path:x==='/'?'index.html':'.'+x})
      })
      await p.goto(base+'/#/'+(role==='anunciante'?'acompanhante':role))
      const panel=p.locator('#scPanel-'+role)
      await panel.locator('.sc-v4-sidebar [data-section=financeiro]').click()
      const fin=panel.locator('.sc-fin')
      for(const tab of role==='admin'?['Planos']:role==='assinante'?['Meu plano','Recarga']:['Meu plano']){
        await fin.getByText(tab,{exact:true}).first().click()
        await fin.getByText(tab==='Recarga'?'Recarga R$ 1000':'Comparar planos',{exact:true}).first().waitFor()
        const text=(await fin.innerText()).replaceAll('\u00a0',' ')
        if(role!=='admin')assert.match(text,/Pagamento indisponível/)
        if(tab==='Recarga'){
          assert.match(text,/550,00/)
          assert.match(text,/1\.100,00/)
          assert.equal(await fin.locator('.fin-row').count(),6)
        }else{
          assert.match(text,/19,90/)
          assert.match(text,/2\.700,00/)
        }
        if(role==='anunciante')assert.match(text,/Campanha de lançamento • Inativa/)
        assert.doesNotMatch(text,/Simular assinatura|Simular pacote|Confirmar Destaque simulado/)
        for(const width of [320,390,1366]){
          await p.setViewportSize({width,height:900})
          assert(await fin.evaluate(e=>e.scrollWidth<=e.clientWidth+1&&document.documentElement.scrollWidth<=innerWidth+1),role+tab+width)
          if(process.env.SC_EVIDENCE&&tab==='Recarga'&&width!==320)
            await fin.screenshot({path:process.env.SC_EVIDENCE+'/recarga-'+width+'.png'})
        }
        console.log(role,tab,'OK')
      }
      assert.deepEqual(await p.evaluate(()=>window.calls.filter(k=>k.includes('checkout_simulate'))),[])
      assert.deepEqual(errors,[])
      await p.close()
    }
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
