// Chromium offline. Dados sintéticos apenas para apresentação, nenhum endpoint novo.
const {chromium}=require('playwright')
const {stub}=require('./financial-browser.cjs')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const base='http://127.0.0.1:8456'
const widths=[320,360,375,390,430,768,1366]
const output=process.env.SC_EVIDENCE
async function check(p,view,selector){
  const root=p.locator(selector)
  await root.waitFor()
  for(const width of widths){
    await p.setViewportSize({width,height:900})
    assert(await root.evaluate(el=>el.scrollWidth<=el.clientWidth+1&&
      document.documentElement.scrollWidth<=innerWidth+1&&
      [...el.querySelectorAll('button,summary,dd,input,select')].every(n=>{
        const r=n.getBoundingClientRect()
        return !r.width||(r.left>=-1&&r.right<=innerWidth+1)
      })),view+' '+width)
    if(output&&[390,1366].includes(width))await root.screenshot({path:output+'/'+view+'-'+width+'.jpg',quality:80})
  }
  console.log(view,'OK',widths.length)
}
async function run(){
  const b=await chromium.launch(fs.existsSync('/usr/bin/chromium')?{executablePath:'/usr/bin/chromium'}:{})
  try{
    for(const role of ['assinante','anunciante','admin']){
      const p=await b.newPage({serviceWorkers:'block'})
      p.setDefaultTimeout(6000)
      const errors=[]
      p.on('pageerror',e=>errors.push(e.message))
      await p.route('**/*',r=>{
        const u=new URL(r.request().url())
        if(u.origin===base&&u.pathname==='/')return r.fulfill({path:'index.html'})
        if(u.origin===base&&u.pathname.startsWith('/assets/')&&fs.existsSync('.'+u.pathname))
          return r.fulfill({path:'.'+u.pathname})
        if(u.pathname.endsWith('supabase.min.js'))return r.fulfill({contentType:'application/javascript',
          body:'('+stub.toString()+')("'+role+'")'})
        return r.fulfill({json:[]})
      })
      await p.goto(base+'/#planos')
      await p.evaluate(()=>{
        const original=scClient.rpc
        window.demo={
          sc_public_pricing:['basico','premium'].flatMap(tier=>[30,90,180,365].map(period_days=>({tier,period_days,currency:'BRL',price_cents:12345}))),
          sc_admin_operating_mode:'simulation',
          sc_my_withdrawal_terms:[{min_cents:15000,rules_active:true,fee_bps:0,provider_fee_cents:0,
            destination_status:'verified',blocked:false,can_request:true,eligible_cents:14999,sla_business_days:2}]
        }
        scClient.rpc=(key,args)=>Object.hasOwn(demo,key)?Promise.resolve({data:demo[key]}):original(key,args)
      })
      if(role==='assinante'){
        await p.evaluate(async()=>{
          window.views=await import('/assets/js/commercial-views.mjs?v=38')
          await views.publicPlans(document.querySelector('#planos'),scClient)
        })
        assert.equal(await p.locator('#planos dd').count(),8)
        await check(p,'planos','#planos')
        await p.evaluate(()=>{
          const region=document.querySelector('#planos .sc-plan-featured details')
          region.open=true
          const slot=region.appendChild(document.createElement('div'))
          slot.id='offers'
          const categories=['Bronze','Ouro','Platina','Diamante','Diamante Negro']
          const periods=['Diária','7 dias','14 dias','30 dias','90 dias','180 dias','Anual']
          views.featuredOffers(slot,false,categories.map(c=>[c,periods.map(d=>[d,12345])]))
          slot.querySelectorAll('details').forEach(d=>d.open=true)
        })
        assert.equal(await p.locator('#offers dd').count(),35)
        await check(p,'categorias','#planos')
        await p.evaluate(()=>{
          views.featuredOffers(document.querySelector('#offers'),true,[['30 dias',12345]])
          document.querySelector('#offers details').open=true
        })
        assert.equal(await p.locator('#offers dd').count(),1)
        assert.equal(await p.locator('#offers').getByText('Bronze').count(),0)
        await check(p,'lancamento','#planos')
        await p.evaluate(()=>{
          document.querySelector('#offers').remove()
          return views.publicPlans(document.querySelector('#planos'),null)
        })
        assert.equal(await p.locator('#planos dd').count(),0)
      }
      await p.evaluate(role=>location.hash='#/'+(role==='anunciante'?'acompanhante':role),role)
      const root='#scPanel-'+role
      await p.locator(root+' .sc-v4-sidebar button[data-section=financeiro]').click()
      const fin=p.locator(root+' .sc-fin')
      const open=async title=>{
        await fin.getByRole('button',{name:title,exact:true}).click()
        await fin.getByText('Atualizar',{exact:true}).waitFor()
      }
      const sections={admin:['Comercial','Comissões e contribuições'],assinante:['Carteira','Contribuições'],anunciante:['Meu plano','Repasses']}
      for(const title of sections[role]){
        await open(title)
        if(title==='Repasses'){
          assert(await fin.locator('input[name=amount_cents]').isDisabled())
          await p.evaluate(()=>{
            demo.sc_my_withdrawal_terms[0].eligible_cents=15000
            demo.sc_my_withdrawal_terms[0].fee_bps=100
          })
          await open(title)
          assert(await fin.locator('input[name=amount_cents]').isDisabled())
          await p.evaluate(()=>demo.sc_my_withdrawal_terms[0].fee_bps=0)
          await open(title)
          assert(await fin.locator('input[name=amount_cents]').isEnabled())
        }
        await check(p,role+'-'+title.split(' ')[0],root+' .sc-fin')
      }
      if(role==='anunciante'){
        await p.evaluate(()=>{
          demo.sc_my_access_status=[{state:'lapsed',panel_allowed:false,regularization_required:true}]
          location.hash='#/acompanhante/live'
        })
        await p.getByText('Assinatura vencida',{exact:true}).waitFor()
        assert(!await p.locator(root).isVisible())
        assert(!await p.locator('#scSecretLiveStudio').isVisible())
        const recovery=p.locator('#scWorkspaceStatus')
        await recovery.getByText('Regularizar',{exact:true}).waitFor()
        assert.equal(await recovery.locator('.fin-nav button').filter({hasText:/Meu plano|Histórico|Secret Life/}).count(),0)
        await p.evaluate(()=>{
          demo.sc_my_access_status=[{state:'active',panel_allowed:true,can_edit:true,can_broadcast:true,can_use_internal_chat:true}]
        })
        await recovery.getByText('Verificar regularização').click()
        await p.locator(root).waitFor()
        assert(!await recovery.getByText('Assinatura vencida').count())
      }
      if(role==='assinante'){
        await fin.evaluate(host=>{
          host.replaceChildren()
          views.campaign(host,'31/03/2027',1)
          views.featured(host,'SP',0)
          views.quotas(host,5,1,0,0)
          views.balanceBreakdown(host,500,100)
          views.contributions(host,[500,1000,2000,5000,10000],3,600)
        })
        await fin.getByRole('button',{name:/10,00/}).click()
        assert.match(await fin.innerText(),/Saldo insuficiente/)
        assert.match(await fin.innerText(),/Sem vagas/)
        assert(await fin.getByText('Confirmar contribuição').isDisabled())
        await check(p,'simulacao',root+' .sc-fin')
        await fin.evaluate(host=>{
          views.contributionReceipt(host,'TESTE',500)
          if(!host.innerText.includes('TESTE'))throw Error('recibo')
          views.expiredSubscription(host)
        })
        assert.equal(await fin.locator('form,button,.fin-row').count(),0)
        assert.equal(await fin.locator('a').count(),2)
        await check(p,'vencida',root+' section.sc-fin')
      }
      assert.deepEqual(errors,[])
      await p.close()
    }
  }finally{await b.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
