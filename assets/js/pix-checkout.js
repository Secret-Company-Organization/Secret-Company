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

export function renderPix({review,entry,client,owner,args,quote,el,button,form,refresh}){
  if(!['subscription','wallet_topup','featured'].includes(args.purpose))throw Error('Produto Pix indisponível')
  const featured=args.purpose==='featured'
  const createUrl=featured?endpoint.replace('/charges/','/featured/'):endpoint
  const fields={customerName:'text',customerEmail:'email'}
  if(quote.final_cents>100000)fields.customerCpf='text'
  const payer=form(review,'Gerar Pix',fields,create)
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
    for(const input of entry.elements)input.disabled=true
    try{
      retry??=await requestKey(owner,args)
      const product=featured?{level:args.level,periodDays:args.period_days,promo:args.promo}:args.purpose==='subscription'
        ?{tier:args.tier,periodDays:args.period_days,discountCode:args.discount_code}
        :{packageSlug:args.package_slug}
      const result=await request(null,{...(!featured&&{purpose:args.purpose}),...product,...customer,idempotencyKey:retry.key})
      if(!uuid.test(result.intentId))throw Error()
      charge=result
      deadline=Date.parse(result.expiresAt)
      payer.reset()
      payer.hidden=true
      payer.style.display='none'
    }catch{
      return 'Pix indisponível. Consulte Pagamentos ou repita esta mesma solicitação.'
    }finally{busy=false}
    status.textContent='Conferindo cobrança…'
    consult=button(review,'Consultar pagamento',check)
    timer=setInterval(tick,1000)
    await check()
  }

  function showCode(){
    const code=charge.qrCode
    if(payment.childElementCount||typeof code!=='string'||!code.trim())return
    const uri=charge.qrCodeImageDataUri
    if(typeof uri==='string'&&/^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(uri)){
      const image=el(payment,'img')
      image.alt='QR Code Pix'
      image.width=240
      image.style.maxWidth='100%'
      image.src=uri
    }
    const field=el(el(payment,'label','Pix copia e cola'),'input')
    field.readOnly=true
    field.style.width='100%'
    field.value=code
    button(payment,'Copiar código Pix',async e=>{
      if(!active()||Date.now()>=deadline)return
      const button=e.currentTarget
      try{await navigator.clipboard.writeText(code);button.textContent='Código copiado'}
      catch{field.select();button.textContent='Copie o código selecionado'}
    })
  }
  function tick(){
    if(!active())return stop()
    if(Date.now()>=deadline+60000||!Number.isFinite(deadline))clearInterval(timer)
    const remaining=Math.ceil((deadline-Date.now())/1000)
    if(!(remaining>0)){
      payment.replaceChildren()
      status.textContent=Number.isFinite(deadline)?'Pix expirado. Consulte o pagamento antes de tentar novamente.':'Validade indisponível. Consulte o pagamento.'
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
      }else if(result.status==='pending'){
        if(Date.now()<deadline&&charge.status==='pending')showCode()
        if(!payment.childElementCount)status.textContent='Aguardando confirmação financeira.'
        tick()
      }else throw Error()
    }catch{
      payment.replaceChildren()
      status.textContent=done?'Atualize o painel para consultar os benefícios.':'Não foi possível verificar o Pix. Consulte novamente.'
    }finally{
      next=Date.now()+6000
      busy=false
    }
  }
}
