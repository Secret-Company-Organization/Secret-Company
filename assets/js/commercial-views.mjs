// Componentes de apresentação. Autorização, valores e vigências pertencem ao servidor.
import {createFinancialClient,local} from './financial-client.mjs?v=38-28'

const brl=new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'})
const money=cents=>Number.isSafeInteger(cents)&&cents>=0?brl.format(cents/100):'Indisponível'
function add(host,tag,text,cls){
  const element=document.createElement(tag)
  if(cls)element.className=cls
  if(text!=null)element.textContent=text
  host.append(element)
  return element
}
function pair(host,title,value){
  const row=add(host,'div')
  add(row,'dt',title)
  add(row,'dd',value)
}
export async function publicPlans(root,client){
  const slots=[...root.querySelectorAll('[data-plan-prices]')]
  const targets=slots.map(slot=>{
    slot.replaceChildren()
    return add(slot,'div','Consultando valores…')
  })
  let rows
  try{rows=await createFinancialClient(client).call('sc_public_pricing')}catch{rows=null}
  slots.forEach((slot,i)=>{
    if(!slot.contains(targets[i]))return
    const prices=Array.isArray(rows)?rows.filter(r=>r?.tier===slot.dataset.planPrices&&
      Number.isInteger(r.period_days)&&r.period_days>=30&&r.currency==='BRL'&&
      Number.isSafeInteger(r.price_cents)&&r.price_cents>0).sort((a,b)=>a.period_days-b.period_days):[]
    if(!prices.length){
      targets[i].textContent=Array.isArray(rows)?'Sem valores disponíveis.':'Não foi possível consultar os valores.'
      return
    }
    slot.replaceChildren()
    const list=add(slot,'dl',null,'sc-plan-periods')
    for(const price of prices)pair(list,price.period_days+' dias',money(price.price_cents))
  })
}

export function campaign(host,end,remaining){
  const box=add(host,'div',null,'fin-banner')
  if(!end||!Number.isInteger(remaining)||remaining<0){
    add(box,'strong','Campanha de lançamento')
    add(box,'p','Vigência e elegibilidade indisponíveis.')
    return
  }
  add(box,'strong','Premium promocional')
  add(box,'p','Até '+end+' · '+(remaining===0?'Termina hoje':remaining===1?'Resta 1 dia':'Restam '+remaining+' dias'))
  add(box,'p','Sem cobrança automática. Para continuar após a promoção, escolha um plano pago. Uma vaga de Destaque exige contratação separada.')
  add(box,'p','A mídia acima da nova quota será preservada.')
}

export function featured(host,region,available){
  const box=add(host,'div',null,'fin-row fin-region')
  add(box,'strong','Destaque regional')
  add(box,'p','O nível contratado é diferente da posição na vitrine.')
  add(box,'p',!region||!Number.isInteger(available)||available<0?'Disponibilidade por UF indisponível.':
    region+' · '+(available===0?'Sem vagas no momento':available===1?'1 vaga disponível':available+' vagas disponíveis'))
  return box
}

export function balanceBreakdown(host,paid,bonus){
  const list=add(host,'dl',null,'fin-row')
  pair(list,'Saldo pago',money(paid))
  pair(list,'Bônus',money(bonus))
  add(host,'p','O bônus não pode ser sacado, transferido ou reembolsado em dinheiro.')
}

// A tela é independente do painel. Nunca deduzir vencimento a partir de sc_my_plan.
export function expiredSubscription(host){
  const box=document.createElement('section')
  box.className='sc-fin'
  host.replaceChildren(box)
  const notice=add(box,'div',null,'fin-banner')
  const title=add(notice,'h2','Assinatura vencida')
  title.tabIndex=-1
  add(notice,'p','Seu perfil continua público. WhatsApp e Telegram permanecem disponíveis conforme seu consentimento.')
  add(notice,'p','Painel, histórico, edição, chat, contatos internos e transmissões estão suspensos. Seus dados e saldo são preservados.')
  add(notice,'p','Escolha um plano para regularizar a assinatura. O acesso depende da confirmação do pagamento e da elegibilidade da conta. Não há cobrança automática.')
  const links=add(notice,'div',null,'fin-nav')
  add(links,'a','Consultar planos','btn').href='#planos'
  add(links,'a','Recuperar conta','btn outline').href='/recuperar-senha.html'
  title.focus()
  return links
}

export function contributions(host,amounts=[],count,available,send){
  const box=add(host,'fieldset',null,'fin-form')
  add(box,'legend','Contribuições em dinheiro')
  if(Number.isSafeInteger(count)&&count>=0)add(box,'p','Contribuições nesta transmissão: '+count)
  const choices=amounts.filter(n=>Number.isSafeInteger(n)&&n>0)
  if(!choices.length){
    add(box,'p','Contribuições indisponíveis. Consulte a sala durante a transmissão.')
    return
  }
  const buttons=add(box,'div',null,'fin-nav')
  const status=add(box,'p','Selecione um valor.')
  status.role='status'
  let selected
  for(const amount of choices){
    const button=add(buttons,'button',money(amount),'sc-v4-action')
    button.type='button'
    button.setAttribute('aria-pressed','false')
    button.onclick=()=>{
      for(const option of box.querySelectorAll('button'))option.setAttribute('aria-pressed',String(button===option))
      selected=amount
      confirm.disabled=!send||!Number.isSafeInteger(available)||available<amount
      status.textContent=Number.isSafeInteger(available)&&available<amount?'Saldo insuficiente.':'Valor selecionado: '+money(amount)
    }
  }

  const confirm=add(host,'button','Confirmar contribuição','sc-v4-action')
  confirm.type='button'
  confirm.disabled=true
  confirm.onclick=async()=>{
    if(confirm.disabled||!selected||!host.isConnected)return
    confirm.disabled=true
    box.disabled=true
    try{
      const receipt=await send(selected)
      if(!receipt)throw Error()
      contributionReceipt(host,receipt,selected)
      confirm.remove()
    }catch(e){
      status.textContent=e.code==='23514'?'Saldo insuficiente.':'Contribuição não confirmada. Consulte os recibos.'
      if(e.code==='UNCERTAIN'){
        confirm.textContent='Repetir a mesma solicitação'
        confirm.disabled=false
      }else box.disabled=false
    }
  }
}

export async function roomContributions(container,client,roomId,host){
  const lab=local(client)&&['127.0.0.1','[::1]'].includes(location.hostname)
  const {call}=createFinancialClient(client,{isolatedSimulator:lab})
  const owner=(await client.auth.getUser()).data?.user?.id
  if(!owner||!container.isConnected)return
  if(host){
    const [row]=await call('sc_room_contribution_summary',{room_id:roomId},owner)
    if(row)container.textContent='Contribuições: '+row.contributions+' · Líquido '+money(row.net_cents)
    return
  }
  if(!lab||await call('sc_financial_system_status')!==false)return
  const verified=await client.rpc('sc_is_verified_subscriber')
  if(verified.error||verified.data!==true)return
  const [balance]=await call('sc_wallet_breakdown',{},owner)
  const options=await call('sc_public_contribution_options')
  if(!container.isConnected)return
  const key=crypto.randomUUID()
  contributions(container,options.map(o=>o.amount_cents),undefined,balance?.total_cents,
    amount=>call('sc_send_contribution',{room_id:roomId,amount_cents:amount,idempotency_key:key},owner))
}

// Os formatos abaixo são elementos visuais, sem mapeamento de transporte.
function offer(host,title,periods){
  const details=add(host,'details')
  add(details,'summary',title)
  const list=add(details,'dl',null,'sc-plan-periods')
  for(const [label,cents] of periods)pair(list,label,money(cents))
  if(!periods.length)add(details,'p','Nenhum período disponível.')
}

export function quotas(host,publicPhotos,publicVideos,privatePhotos,privateVideos){
  const list=add(host,'dl',null,'fin-row')
  const limit=value=>Number.isInteger(value)&&value>=0?String(value):'Indisponível'
  pair(list,'Fotos públicas',limit(publicPhotos))
  pair(list,'Vídeos públicos',limit(publicVideos))
  pair(list,'Fotos privadas',limit(privatePhotos))
  pair(list,'Vídeos privados',limit(privateVideos))
}

export function contributionReceipt(host,reference,cents){
  const box=add(host,'div',null,'fin-banner')
  box.role='status'
  add(box,'strong','Contribuição confirmada')
  add(box,'p','Recibo • '+reference+' · '+money(cents))
}

// Uma campanha vigente nunca exibe as categorias regulares em paralelo.
export function featuredOffers(host,promotion,offers){
  host.replaceChildren()
  if(promotion===true){
    offer(host,'Destaque de lançamento',offers)
    add(host,'p','Contratação opcional, sem renovação automática.')
  }else if(promotion===false){
    for(const [category,periods] of offers)offer(host,category,periods)
  }else add(host,'p','Ofertas indisponíveis.')
}
