const endpoint='https://secret-live-api-preview.up.railway.app/v1/payments/charges/revant_pay'
const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i

// Retém apenas a chave de repetição na aba, sem dados do pagador ou do Pix.
async function requestKey(owner,args){
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([owner,args])))
  const slot='sc-pix-'+Array.from(new Uint8Array(digest)).join('-')
  let key=sessionStorage.getItem(slot)
  if(!uuid.test(key)){
    key=crypto.randomUUID()
    sessionStorage.setItem(slot,key)
  }
  return {key,clear(){if(sessionStorage.getItem(slot)===key)sessionStorage.removeItem(slot)}}
}

const wording={
  pix:{name:'Pix',submit:'Gerar Pix',poll:6000,expired:'Pix expirado. Consulte o pagamento antes de tentar novamente.'},
  boleto:{name:'Boleto',submit:'Gerar boleto',poll:60000,expired:'Boleto vencido. Consulte o pagamento antes de tentar novamente.'},
  card:{name:'Cartão',submit:'Continuar com cartão',poll:10000,expired:'Página de pagamento expirada. Consulte o pagamento antes de tentar novamente.'}
}
// Um meio: abre direto. Mais de um: a pessoa escolhe antes de informar os dados.
export function renderCheckout({methods,...options}){
  const {review,quote,el,button}=options
  const available=methods.filter(m=>wording[m]&&(m==='pix'||quote.final_cents>=500))
  if(!available.length)return el(review,'p','Nenhum meio de pagamento disponível para este valor.')
  if(available.length===1)return renderPix({...options,method:available[0]})
  el(review,'p','Como deseja pagar?')
  const choices=available.map(method=>button(review,wording[method].name,()=>{
    box.replaceChildren()
    for(const b of choices)b.setAttribute('aria-pressed',String(b.textContent===wording[method].name))
    renderPix({...options,review:box,method,lock:on=>{for(const b of choices)b.disabled=on}})
  }))
  const box=el(review,'div')
}

export function renderPix({review,entry,client,owner,args,quote,el,button,form,refresh,method='pix',lock=()=>{}}){
  const text=wording[method]
  if(!['subscription','wallet_topup','featured'].includes(args.purpose))throw Error('Produto Pix indisponível')
  const featured=args.purpose==='featured'
  const createUrl=featured?endpoint.replace('/charges/','/featured/'):endpoint
  const fields={customerName:'text',customerEmail:'email'}
  if(method==='boleto'||(method==='pix'&&quote.final_cents>100000))fields.customerCpf='text'
  const payer=form(review,text.submit,fields,create)
  if(method==='card')el(review,'p','Você informa o cartão e escolhe as parcelas na página segura da Revant Pay. Este site não recebe os dados do cartão.')
  if(method==='boleto')el(review,'p','O boleto compensa em 1 a 3 dias úteis. O benefício é liberado após a confirmação.')
  if(fields.customerCpf){
    const cpf=payer.elements.customerCpf
    cpf.inputMode='numeric'
    cpf.pattern='[0-9]{11}'
  }
  const status=el(review,'p')
  status.role='status'
  const payment=el(review,'div')
  let retry,charge,deadline,timer,busy=false,done=false,next=0
  const active=()=>!done&&review.isConnected&&payer.parentNode===review
  let subscription,consult
  function stop(){
    clearInterval(timer)
    done=true
    payment.replaceChildren()
    consult?.remove()
    subscription?.data.subscription.unsubscribe()
  }
  subscription=client.auth.onAuthStateChange?.((event,session)=>{
    if(event==='SIGNED_OUT'||session?.user?.id!==owner){
      stop()
      review.replaceChildren()
    }
  })

  const observer=new MutationObserver(()=>{
    if(!active()){observer.disconnect();stop()}
  })
  observer.observe(document.body,{subtree:true,childList:true})

  async function request(id,body){
    const {data,error}=await client.auth.getSession()
    const session=data?.session
    if(error||!session?.access_token||session.user.id!==owner||!active())throw Error()
    const response=await fetch(id?endpoint+'/'+id:createUrl,{
      method:id?'GET':'POST',cache:'no-store',credentials:'omit',redirect:'error',
      headers:{Authorization:'Bearer '+session.access_token,'Content-Type':'application/json'},
      body:body&&JSON.stringify(body),signal:AbortSignal.timeout(15000)
    })
    if(!response.ok)throw Error()
    const value=await response.json()
    const user=await client.auth.getUser()
    if(!active()||user.error||user.data?.user?.id!==owner)throw Error()
    return value
  }

  async function create(customer){
    if(charge||!active()||busy)return
    if(!customer.customerName)return 'Informe seu nome completo.'
    busy=true
    lock(true)
    for(const input of entry.elements)input.disabled=true
    try{
      retry??=await requestKey(owner,method==='pix'?args:{...args,method})
      const product=featured?{level:args.level,periodDays:args.period_days,promo:args.promo}:args.purpose==='subscription'
        ?{tier:args.tier,periodDays:args.period_days,discountCode:args.discount_code}
        :{packageSlug:args.package_slug}
      const result=await request(null,{...(!featured&&{purpose:args.purpose}),...product,...customer,...(method!=='pix'&&{method}),idempotencyKey:retry.key})
      if(!uuid.test(result.intentId))throw Error()
      charge=result
      deadline=Date.parse(result.expiresAt)
      payer.reset()
      payer.hidden=true
      payer.style.display='none'
    }catch{
      lock(false)
      return text.name+' indisponível. Consulte Pagamentos ou repita esta mesma solicitação.'
    }finally{busy=false}
    status.textContent='Conferindo cobrança…'
    consult=button(review,'Consultar pagamento',check)
    timer=setInterval(tick,1000)
    await check()
  }

  const link=(title,href)=>{
    const a=el(payment,'a',title,'sc-v4-action')
    a.href=href
    a.target='_blank'
    a.rel='noopener noreferrer'
  }
  const secure=value=>{try{return new URL(value).protocol==='https:'?value:null}catch{return null}}
  function showCode(){
    if(payment.childElementCount)return
    if(method==='card'){
      if(/^https:\/\/(www\.)?revantpay\.com\/c\/[\w-]+\/?$/.test(charge.checkoutUrl))link('Abrir página segura de pagamento',charge.checkoutUrl)
      return
    }
    if(method==='boleto'&&secure(charge.boletoUrl))link('Abrir boleto',charge.boletoUrl)
    const code=method==='boleto'?charge.boletoBarcode:charge.qrCode
    if(typeof code!=='string'||!code.trim())return
    const uri=charge.qrCodeImageDataUri
    if(typeof uri==='string'&&/^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(uri)){
      const image=el(payment,'img')
      image.alt='QR Code Pix'
      image.width=240
      image.style.maxWidth='100%'
      image.src=uri
    }
    const field=el(el(payment,'label',method==='boleto'?'Código de barras':'Pix copia e cola'),'input')
    field.readOnly=true
    field.style.width='100%'
    field.value=code
    button(payment,method==='boleto'?'Copiar código de barras':'Copiar código Pix',async e=>{
      if(!active()||Date.now()>=deadline)return
      const button=e.currentTarget
      try{await navigator.clipboard.writeText(code);button.textContent='Código copiado'}
      catch{field.select();button.textContent='Copie o código selecionado'}
    })
  }
  function tick(){
    if(!active())return stop()
    if(method==='boleto'){
      if(Date.now()>=deadline)payment.replaceChildren()
      status.textContent=Date.now()>=deadline?text.expired:'Aguardando pagamento'+(Number.isFinite(deadline)?' • Vencimento em '+new Date(deadline).toLocaleDateString('pt-BR',{timeZone:'America/Sao_Paulo'}):'')
      if(!document.hidden&&Date.now()>=next)void check()
      return
    }
    if(Date.now()>=deadline+60000||!Number.isFinite(deadline))clearInterval(timer)
    const remaining=Math.ceil((deadline-Date.now())/1000)
    if(!(remaining>0)){
      payment.replaceChildren()
      status.textContent=Number.isFinite(deadline)?text.expired:'Validade indisponível. Consulte o pagamento.'
    }else if(payment.childElementCount){
      status.textContent='Aguardando confirmação • Expira em '+Math.floor(remaining/60)+':'+String(remaining%60).padStart(2,'0')
    }
    if(!document.hidden&&Date.now()>=next&&Date.now()<deadline+60000)void check()
  }
  async function check(){
    if(busy||!active())return
    busy=true
    try{
      const result=await request(charge.intentId)
      if(result.id!==charge.intentId||result.purpose!==args.purpose||
        result.currency!=='BRL'||result.amountCents!==quote.final_cents){
        stop()
        status.textContent='Cobrança divergente. Não pague. Consulte Pagamentos.'
        return
      }
      if(result.status==='succeeded'){
        // Uma reconciliação só vale depois de persistida na intenção do titular.
        const {data,error}=await client.from('sc_payment_intents').select('status')
          .eq('user_id',owner).eq('id',charge.intentId).eq('provider','revant_pay')
          .eq('purpose',args.purpose).eq('amount_cents',quote.final_cents).eq('currency','BRL').maybeSingle()
        if(!active()||error||data?.status!=='succeeded')throw Error()
        const current=await client.auth.getUser()
        if(!active()||current.error||current.data?.user?.id!==owner)throw Error()
        retry.clear()
        stop()
        status.textContent='Pagamento confirmado. Atualizando…'
        await refresh()
      }else if(['failed','expired','cancelled','canceled','refunded','chargeback'].includes(result.status)){
        retry.clear()
        stop()
        status.textContent='Cobrança encerrada. Consulte Pagamentos.'
        for(const input of entry.elements)input.disabled=false
        lock(false)
      }else if(result.status==='pending'){
        if(!(Date.now()>=deadline)&&charge.status==='pending')showCode()
        if(!payment.childElementCount)status.textContent='Aguardando confirmação financeira.'
        tick()
      }else throw Error()
    }catch{
      payment.replaceChildren()
      status.textContent=done?'Atualize o painel para consultar os benefícios.':'Não foi possível verificar o pagamento. Consulte novamente.'
    }finally{
      next=Date.now()+text.poll
      busy=false
    }
  }
}
