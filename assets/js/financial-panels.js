import {balanceBreakdown,campaign,featured} from './commercial-views.js?v=38-31'
import {createFinancialClient,FinancialError,local} from './financial-client.js?v=38-39'

const methods={sandbox:'Simulação',pix:'Pix',card:'Cartão',boleto:'Boleto'}
const tiers={basico:'Básico',premium:'Premium',destaque:'Destaque'}
const outcomes={succeeded:'Confirmado',failed:'Falhou',refunded:'Estornado',chargeback:'Chargeback'}
const health={up:'Disponível',down:'Indisponível',unknown:'Sem verificação',degraded:'Instável'}
const names={open:'Em análise',cancelled:'Contrato cancelado',dismissed:'Contrato mantido',lapsed:'Vencida',public_room:'Pública',collective_paid:'Coletiva paga',private_individual:'Privada individual',public:"Pública",private:"Privada",verified:"Verificado",rejected:"Recusado",simulated:'Simulado',real:'Real',payment_intents_succeeded:'Pagamentos confirmados',
  refunds:'Estornos',payouts_net:'Repasses líquidos',...tiers,...outcomes,...health,gratuito:'Gratuito',active:'Ativo',pending:'Pendente',paid:'Pago',
  canceled:'Cancelado',expired:'Vencido',partially_refunded:'Estorno parcial',subscription:'Assinatura',
  topup:'Recarga',wallet_topup:'Recarga',private_call_charge:'Secret Life privado',private_call_payout:'Receita de transmissão',
  gift_sent:'Presente enviado',gift_received:'Presente recebido',gift:'Presente',refund:'Estorno',payout:'Repasse',
  admin_adjustment:'Ajuste',live_minute:'Minuto privado',image:'Foto',video:'Vídeo',simulator:'Simulador',
  adapter_ready:'Adaptador pronto',planned:'Planejado',disabled:'Desativado',sandbox:'Homologação',live:'Produção'}
const labels={
  confirmation:'Confirmação',customerName:'Nome completo',customerEmail:'E-mail',customerCpf:'CPF (11 dígitos)',
  revenue_cents:'Receita',refunds_cents:'Estornos',chargebacks_cents:'Chargebacks',gross_commission_cents:'Comissão bruta',
  payouts_paid_cents:'Repasses pagos',payouts_pending_cents:'Repasses pendentes',active_subscriptions:'Assinaturas ativas',
  expired_subscriptions:'Assinaturas vencidas',pending_payments:'Pagamentos pendentes',wallet_total_liability_cents:'Total em carteiras',
  advertiser_payable_unpaid_cents:'A repassar',amount_cents:'Valor',clawed_back_cents:'Recuperado',balance_after_cents:'Saldo após',
  commission_cents:'Comissão',gross_cents:'Bruto',net_cents:'Líquido',platform_fee_cents:'Comissão sobre presente',
  price_cents:'Preço',intents_count:'Intenções',refunds_count:'Estornos',refunded_cents:'Estornado',chargebacks_count:'Chargebacks',
  charged_back_cents:'Contestado',created_at:'Data',occurred_at:'Data',updated_at:'Atualização',paid_at:'Pagamento',
  id:'ID',user_id:'Usuário',advertiser_id:'Acompanhante',recipient_id:'Destinatário',tier:'Plano',effective_tier:'Plano vigente',
  status:'Estado',tier_expires_at:'Vigência até',period_days:'Dias',auto_renew:'Renovação automática',cancel_at_period_end:'Cancelar ao vencer',
  kind:'Tipo',purpose:'Finalidade',reference_type:'Origem',reference_id:'Referência',created_by:'Autor',actor:'Responsável',actor_id:'Responsável',
  provider_id:'Provedor',provider:'Provedor',label:'Provedor',mode:'Ambiente',active:'Ativo',is_default:'Principal',lifecycle:'Estágio',
  health_status:'Disponibilidade',health_checked_at:'Verificação',check_type:'Divergência',detail:'Detalhe',action:'Ação',scope:'Origem',
  count:'Operações',name:'Presente',slug:'Código',media_type:'Mídia',used:'Utilizado',max_allowed:'Limite',period_start:'Início',period_end:'Fim',
  available_cents:'Disponível',pending_cents:'Pendente',eligible_cents:'Elegível para repasse',
  mark_paid:'Confirmar pagamento simulado',is_secondary:'Secundário',option:'Plano e vigência',
  rate_cents_per_minute:'Tarifa por minuto',commission_bps:'Comissão vigente',currency:'Moeda',
  suspend_old:'Suspender o anterior (exceto simulador)', suspended:'Suspensão',reason:'Motivo',updated_by:'Responsável',note:'Justificativa',intent_id:'ID da intenção',payout_id:'ID do repasse',
  outcome:'Resultado',expires_at:'Vigência até',immediate:'Imediato',since:'Desde',expired:'Assinaturas',gift_slug:'Presente'
}
Object.assign(labels,{
  incident:'ID do incidente',message:'Motivo da recusa',occurrences:'Ocorrências',last_seen_at:'Última ocorrência',event_status:'Evento',
  review:'ID da conciliação',decision:'Decisão',account_state:'Assinatura',pending_payout:'Saque pendente',blocked:'Bloqueado',requested_at:'Solicitado em',
  provider_name:'Provedor do saque',fee_cents:'Custo',day:'Data',year:'Ano',source:'Fonte',contract_id:'Contrato',
  cumulative_cents:'Estorno acumulado',rules_active:'Regras ativas',rate_cents:'Tarifa por minuto',modality:'Modalidade',enabled:'Ativa',starts_at:'Início',ends_at:'Fim',capacity_per_uf:'Limite por UF',state:'UF',
  room_id:'Sala',promo:'Promoção',pos_from:'Primeira posição',pos_to:'Última posição',slot:'Posição',until:'Até',
  visibility:'Visibilidade',over_limit:'Acima da quota',max_private_photos:'Fotos privadas',max_private_videos:'Vídeos privados',
  pix_key_type:'Tipo de chave Pix',pix_key:'Chave Pix de teste',holder_name:'Titular de teste',destination_status:'Situação do Pix',
  min_cents:'Saque mínimo',held_cents:'Valor reservado',provider_fee_cents:'Custo do provedor',sla_business_days:'Dias úteis após aprovação',
  approve:'Aprovar',hold:'ID da reserva',blocks_all:'Bloquear todos os saques',payout:'ID do repasse',
  bonus_outstanding_cents:'Bônus em circulação',bonus_issued_cents:'Emitido',bonus_consumed_cents:'Consumido',bonus_annulled_cents:'Anulado',
  expected_pay_by:'Previsão de pagamento',total_cents:'Saldo total',min_withdrawal_cents:'Saque mínimo',fee_bps:'Comissão anterior da plataforma',
  label:'Nome',listing:'ID do anúncio',listing_id:'Anúncio',position:'Posição na vitrine',days:'Dias',
  level:'Nível comercial',featured_level:'Nível contratado',home_position:'Posição mapeada',
  placed_position:'Posição na vitrine',period_slug:'Período',contract:'ID do contrato',
  valid_from:'Início da vigência',valid_until:'Fim da vigência',origin:'Origem',metric:'Indicador',
  item_count:'Quantidade',package_slug:'Pacote de créditos',discount_code:'Código de desconto (opcional)',
  list_cents:'Preço de lista',discount_cents:'Desconto',final_cents:'Total',credit_cents:'Crédito',
  home_featured_position:'Posição na vitrine',home_featured_until:'Destaque até'
})
Object.assign(labels,{
  holder_name:'Titular',pix_key:'Chave Pix',method:'Meio',entry:'Lançamento',line:'Indicador',transfer_status:'Transferência',provider_status:'Situação no provedor',
  approved_at:'Aprovado em',provider_reference:'Referência no provedor',chargeback:'ID da contestação',won:'Contestação vencida',until:'Até o dia',
  availableCents:'Disponível',pendingCents:'Pendente',blockedCents:'Bloqueado',amountCents:'Valor',createdAt:'Data',type:'Tipo',barcode:'Código de barras'
})
Object.assign(names,{
  pix:'Pix',boleto:'Boleto',card:'Cartão',sending:'Enviando',submitted:'Aceito pelo provedor',uncertain:'Sem resposta',won:'Vencida',lost:'Perdida',returned:'Devolvido à carteira',
  payment:'Pagamento',chargeback_won:'Contestação vencida',gross_received:'Recebido bruto',provider_fees:'Taxas da Revant Pay',received_net:'Recebido líquido',
  missing_fee:'Pagamentos sem taxa informada',refunds_total:'Estornos',chargebacks_total:'Contestações',chargebacks_won:'Contestações vencidas',payouts_paid:'Repasses pagos',
  payouts_open:'Repasses em aberto',wallet_liability:'Saldo devido em carteiras',cpf:'CPF',cnpj:'CNPJ',email:'E-mail',phone:'Telefone',random:'Aleatória'
})
const overview=Object.keys(labels).slice(0,11).join(' ')
const statement='created_at kind amount_cents balance_after_cents reference_type reference_id'
const payments='created_at id purpose amount_cents status provider'
const payouts='period_start period_end gross_cents commission_cents net_cents status paid_at'
const plan='tier status tier_expires_at auto_renew cancel_at_period_end'
const message=e=>e instanceof FinancialError?e.message:'Serviço financeiro indisponível.'
function display(k,v,row){
  if(k==='placed_position'&&v==null)return Date.parse(row.valid_until)>Date.now()?'Posicionamento pendente':'Sem posição'
  if(v==null||v==='')return k==='price_cents'?'Não configurado':'Não informado'
  if(typeof v==='boolean')return v?'Sim':'Não'
  if(k==='commission_bps'||k==='fee_bps')return (v/10000).toLocaleString('pt-BR',{style:'percent',maximumFractionDigits:2})
  if(k.endsWith('_cents')||k.endsWith('Cents')||k==='rate_cents_per_minute')return Number.isSafeInteger(Number(v))?
    (Number(v)/100).toLocaleString('pt-BR',{style:'currency',currency:row.currency||'BRL'}):'Valor indisponível'
  if(k.endsWith('_at')||k==='createdAt'||['valid_from','valid_until'].includes(k))return new Date(v).toLocaleString('pt-BR',{dateStyle:'short',timeStyle:'short'})
  return Object.hasOwn(names,v)?names[v]:String(v)
}
function el(parent,tag,text,cls){
  const node=document.createElement(tag)
  if(text!=null)node.textContent=text
  if(cls)node.className=cls
  parent.append(node)
  return node
}
function button(parent,title,click){
  const b=el(parent,'button',title,'sc-v4-action')
  b.type='button'
  b.onclick=click
  return b
}
function cards(parent,rows,keys,empty='Nenhum registro.',metrics=false){
  if(!rows.length)return el(parent,'p',empty)
  const grid=el(parent,'div',null,metrics?'fin-metrics':'fin-list')
  for(const row of rows){
    const box=el(grid,'div',null,'fin-row')
    for(const k of keys.split(' ')){
      const field=el(box,'div')
      el(field,'small',labels[k]||k)
      el(field,'strong',display(k,row[k],row))
    }
  }
}
function field(form,key,type){
  const label=el(form,'label',key==='commission_bps'?'Comissão (pontos-base)':labels[key]||key)
  const select=typeof type==='object'
  const input=el(label,select?'select':'input')
  input.name=key
  if(select){
    if(['level','days','period_slug','option','package_slug','tier','scope'].includes(key)&&!Object.hasOwn(type,'')){
      input.add(new Option('Selecione…',''))
      input.required=true
    }
    for(const [v,title] of Object.entries(type))input.add(new Option(title,v))
  }else{
    input.type=type.replace('?','')
    input.required=!type.endsWith('?')&&type!=='checkbox'
    if(type==='number')input.min=['rate_cents','provider_fee_cents','max_private_photos','max_private_videos','commission_cents','commission_bps','featured_level','max_photos','max_videos','min_withdrawal_cents'].includes(key)?0:1
    if(['position','level','days'].includes(key))input.max={position:100,level:10,days:366}[key]
    if(key.endsWith('_cents')||key==='rate_cents_per_minute')label.firstChild.appendData(' (centavos)')
  }
  return input
}
function form(parent,title,fields,run,disabled=false){
  const box=el(parent,'form',null,'fin-form')
  const inputs=Object.entries(fields).map(([k,t])=>field(box,k,t))
  const submit=button(box,title,null)
  submit.type='submit'
  submit.disabled=disabled
  inputs.forEach(i=>i.disabled=disabled)
  const result=el(box,'span')
  result.role='status'
  box.onsubmit=async e=>{
    e.preventDefault()
    if(disabled||submit.disabled||!box.isConnected)return
    const args={}
    for(const i of inputs){
      if(!i.required&&!i.value&&i.type!=='checkbox')continue
      args[i.name]=i.type==='checkbox'?i.checked:i.type==='number'?i.valueAsNumber:
        i.type==='datetime-local'?new Date(i.value).toISOString():i.value.trim()
    }
    submit.disabled=true
    result.textContent='Processando…'
    try{
      result.textContent=await run(args)||''
      submit.disabled=false
    }catch(e){
      result.textContent=e.code==='23514'&&title==='Criar repasse'?'Confira o saldo disponível e os valores do repasse.':message(e)
      submit.disabled=e.code==='UNCERTAIN'
    }
  }
  return box
}

// Planilha com ponto e vírgula e vírgula decimal (Excel em português). Texto nunca vira fórmula.
function exportCsv(rows,columns,name){
  const cell=(k,v)=>{
    if(v==null)return ''
    if(k.endsWith('_cents'))return (Number(v)/100).toFixed(2).replace('.',',')
    const text=String(display(k,v,{})).replace(/^[=+\-@\t\r]/,"'$&")
    return '"'+text.replace(/"/g,'""')+'"'
  }
  const lines=[columns.map(k=>'"'+(labels[k]||k)+'"'),...rows.map(r=>columns.map(k=>cell(k,r[k])))]
  const a=document.createElement('a')
  a.href=URL.createObjectURL(new Blob(['\ufeff'+lines.map(l=>l.join(';')).join('\r\n')],{type:'text/csv;charset=utf-8'}))
  a.download=name
  a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),1000)
}

export async function mount(host,client,role,section,refreshAccess){
  const recovery=role==='regularizacao'
  const admin=role==='admin', advertiser=role==='anunciante'
  const lab=local(client)&&['127.0.0.1','[::1]'].includes(location.hostname)
  const {call,mine,revantAdmin,operate,provider}=createFinancialClient(client,{isolatedSimulator:lab})
  const read=(key,args)=>call('sc_admin_'+key,args)
  host.replaceChildren()
  const banner=el(host,'div',null,'fin-banner')
  el(banner,'strong',admin?'Financeiro administrativo':lab?'Simulador • Ambiente de teste • Sem dinheiro real':'Pagamento indisponível. Nenhuma cobrança será realizada.')
  const mode=admin&&el(banner,'p','Consultando modo operacional…')
  const state=el(banner,'p','Verificando disponibilidade…')
  state.role='status'
  const nav=el(host,'div',null,'fin-nav')
  const main=el(host,'div')
  const tabs=recovery?['Regularizar','Canal financeiro','Suporte','Privacidade']:admin?(section==='provedores'?['Provedores','Transações','Histórico']:
    ['Visão geral','Planos','Comercial','Carteiras','Cobranças','Comissões e contribuições','Repasses','Estornos','Conciliação','Emergência']):
    ['Carteira','Meu plano',advertiser?'Recebimentos':'Contribuições','Secret Life','Pagamentos',advertiser?'Repasses':'Recarga']
  let since=new Date(Date.now()-30*86400000).toISOString()
  async function open(title,featuredPaid=false){
    if(!host.isConnected)return
    for(const b of nav.children)b.setAttribute('aria-pressed',String(b.textContent===title))
    main.replaceChildren()
    const page=el(main,'div')
    const loading=el(page,'p','Carregando…')
    loading.role='status'
    let status
    try{
      status=admin?(await read('financial_system_status'))[0]:{suspended:await call('sc_financial_system_status')}
      if(!page.isConnected)return
      if(typeof status?.suspended!=='boolean')throw new FinancialError('UNAVAILABLE')
      state.textContent=status.suspended?'Operações suspensas. '+(status.reason||''):''
      state.className=status.suspended?'critical':''
    }catch(e){
      if(!page.isConnected)return
      state.textContent=message(e)
      if(admin&&['42501','MFA','SESSION'].includes(e.code)){page.replaceChildren();return}
      status=null
    }
    loading.remove()
    let operating
    if(admin){
      try{operating=await read('operating_mode')}catch{operating=null}
      if(!page.isConnected)return
      mode.textContent='Modo operacional • '+(operating==='simulation'?'Simulação':
        operating==='production'?'Produção':'Indisponível')
    }
    const locked=!lab||status?.suspended!==false||(admin&&operating!=='simulation')
    const session=await client.auth.getUser().catch(()=>null)
    const owner=session?.data?.user?.id
    if(!page.isConnected)return
    if(!owner||session.error){state.textContent=message(new FinancialError('SESSION'));return}
    const heading=t=>el(page,'h3',t)
    const note=t=>el(page,'p',t)
    const action=(label,fn,fields={},prepare=x=>x,blocked=locked)=>{
      const box=el(page,'details')
      el(box,'summary',label)
      if(blocked)el(box,'p',locked?'Disponível apenas com o simulador local operacional.':'Operação indisponível no estado atual.')
      return form(box,label,fields,async args=>{
        if(!confirm(label+'? Apenas no simulador.'))return
        const id=await call(fn,prepare(args),owner)
        if(!page.isConnected)return
        await open(title)
        const receipt=el(page,'p',id?'Concluído • '+id:'Concluído')
        receipt.role='status'
        main.prepend(receipt)
      },blocked)
    }
    // Operação real: exige produção, HTTPS e confirmação. Staff e MFA são conferidos no servidor.
    const live=!lab&&!local(client)&&location.protocol==='https:'
    const produce=(label,fn,fields,ask,prepare=x=>x)=>{
      if(!live||(admin&&operating!=='production'))return
      const box=el(page,'details')
      el(box,'summary',label)
      form(box,label,fields,async args=>{
        if(!confirm(ask))return
        const text=typeof fn==='function'?await fn(prepare(args)):await operate(fn,prepare(args),owner)
        if(!page.isConnected)return
        await open(title)
        const receipt=el(main,'p',text||'Concluído.')
        receipt.role='status'
        main.prepend(receipt)
      })
      return box
    }
    // No laboratório, a versão simulada; em produção, a real com confirmação.
    const both=(label,fn,fields,ask,prepare=x=>x)=>live?produce(label,fn,fields,ask,prepare):action(label,fn,fields,prepare)
    const sent={submitted:'Pedido aceito pelo provedor. Aguardando a confirmação.',rejected:'Recusado pelo provedor. Nada foi movimentado.',uncertain:'Sem resposta do provedor. Não repita: o sistema vai conferir e avisar nos alertas.',paid:'Transferência confirmada.',failed:'Transferência recusada. O valor voltou para a carteira.'}
    const viaProvider=route=>async args=>sent[(await provider(route,args,owner)).status]||sent.uncertain
    const report=async (label,load,keys,empty,metrics)=>{
      heading(label)
      const box=el(page,'div','Carregando…')
      try{
        const rows=await load()
        box.replaceChildren()
        cards(box,rows,keys,empty,metrics)
      }catch(e){box.textContent=message(e)}
    }
    const history=(label,key,keys)=>{
      let offset=0
      heading(label)
      const box=el(page,'div')
      const next=button(page,'Ver mais',async()=>{
        next.disabled=true
        try{
          const rows=await mine(key,offset)
          cards(box,rows,keys)
          offset+=rows.length
          next.hidden=rows.length<20
        }catch(e){el(box,'p',message(e));next.hidden=true}
        next.disabled=false
      })
      next.click()
    }
    async function checkoutMethod(purpose){
      if(status?.suspended!==false)return null
      const catalog=await call('sc_public_payment_methods')
      if(!page.isConnected)return null
      if(lab)return !locked&&catalog.some(r=>r.provider_id==='simulator'&&r.method==='sandbox')?'sandbox':null
      if(!['subscription','wallet_topup','featured'].includes(purpose)||local(client)||location.protocol!=='https:')return null
      const real=['pix','card','boleto'].filter(m=>catalog.some(r=>r.provider_id==='revant_pay'&&r.method===m))
      return real.length?real:null
    }
    async function checkout(plans){
      const packages=plans?[]:await call('sc_public_credit_packages')
      if(!plans)cards(page,packages,'label price_cents credit_cents','Nenhum pacote disponível.')
      const method=await checkoutMethod(plans?'subscription':'wallet_topup')
      if(!method)return
      const pix=method!=='sandbox'
      const only=pix&&method.length===1?methods[method[0]]:null
      if(pix)banner.querySelector('strong').textContent=(only||'Pagamento online')+' • Benefícios após confirmação do pagamento'
      const options=plans?.filter(p=>['basico','premium'].includes(p.tier)&&p.period_days>=30&&p.active!==false&&p.price_cents!=null)
      const choices=Object.create(null)
      if(plans){
        options.forEach(({tier,period_days},i)=>{choices[i]=tiers[tier]+' • '+period_days+' dias'})
      }else{
        note('O crédito inclui o bônus aplicável ao pacote. Não há desconto adicional.')
        for(const pack of packages)choices[pack.slug]=pack.label+' • crédito '+display('credit_cents',pack.credit_cents,pack)
      }
      if(!Object.keys(choices).length)return note(plans?'Nenhuma assinatura configurada.':'Nenhum pacote disponível.')
      const box=el(page,'details')
      el(box,'summary',pix?(plans?'Assinar':'Recarregar')+(only?' com '+only:''):plans?'Simular assinatura':'Simular pacote de créditos')
      const fields=plans?{option:choices,discount_code:'text?'}:{package_slug:choices}
      let revision=0
      const entry=form(box,'Consultar cotação',fields,async({option,...values})=>{
        const current=++revision
        review.replaceChildren()
        const args={purpose:plans?'subscription':'wallet_topup',...values}
        if(plans){
          const {tier,period_days}=options[option]
          Object.assign(args,{tier,period_days})
        }
        const [quote]=await call('sc_my_checkout_quote',args,owner)
        if(current!==revision||!page.isConnected)return
        const keys=['list_cents','discount_cents','final_cents']
        if(!plans)keys.push('credit_cents')
        if(!quote||quote.currency!=='BRL'||quote.final_cents<=0||
          keys.some(k=>!Number.isSafeInteger(quote[k])||quote[k]<0))throw new FinancialError('UNAVAILABLE')
        cards(review,[quote],keys.join(' '))
        if(values.discount_code&&!quote.discount_id)el(review,'p','Código sem desconto aplicável a este item.')
        if(pix){
          const {renderCheckout}=await import('./pix-checkout.js?v=36')
          if(current!==revision||!page.isConnected)return
          renderCheckout({methods:method,review,entry,client,owner,args,quote,el,button,form,
            refresh:()=>recovery&&refreshAccess?refreshAccess():open(plans?'Meu plano':'Carteira')})
          return
        }
        const request={...args,idempotency_key:crypto.randomUUID()}
        const result=el(review,'p','Simulação local. Nenhuma cobrança real.')
        result.role='status'
        const submit=button(review,'Confirmar simulação',async()=>{
          if(submit.disabled||current!==revision||!page.isConnected)return
          submit.disabled=true
          for(const input of entry.elements)input.disabled=true
          result.textContent='Processando…'
          try{
            const id=await call('sc_my_checkout_simulate',request,owner)
            if(!id)throw new FinancialError('UNCERTAIN')
            result.textContent='Concluído • '+id
            if(recovery&&page.isConnected)void refreshAccess()
          }catch(e){
            result.textContent=message(e)
            if(e.code==='UNCERTAIN'){
              submit.textContent='Repetir a mesma solicitação'
              submit.disabled=false
            }else{
              for(const input of entry.elements)input.disabled=false
              submit.remove()
            }
          }
        })
      },locked&&!pix)
      const review=el(box,'div')
      entry.oninput=()=>{revision++;review.replaceChildren()}
    }
    async function regional(campaignState){
      const quote=async item=>(await call('sc_my_featured_quote',item,owner))[0]
      const launch=await quote({level:6,period_days:30,promo:true})
      const reasons={published_listing_required:'É preciso um anúncio publicado.',state_required:'A UF do anúncio precisa ser validada.',
        promo_unavailable:'Oferta de lançamento indisponível.',invalid_period:'Período indisponível.',
        promo_capacity_full:'Vagas promocionais esgotadas.',category_unavailable:'Categoria indisponível.',
        price_not_configured:'Preço não configurado.',already_has_active_contract:'Seu contrato de Destaque já está vigente.',
        no_slot_available:'Não há vagas nesta categoria.'}
      if(!launch.state_code||['published_listing_required','state_required'].includes(launch.reason)){
        note(reasons[launch.reason]||'UF indisponível.');return
      }
      const promo=launch.reason!=='promo_unavailable'
      if(!promo&&campaignState==='active'){note(reasons.promo_unavailable);return}
      const levels={1:'Bronze',2:'Ouro',3:'Platina',4:'Diamante',5:'Diamante Negro'}
      const periods=promo?[30]:(await call('sc_public_featured_periods')).map(p=>p.days)
      if(!periods.length)return note('Nenhum período disponível.')
      const box=el(page,'details')
      el(box,'summary',promo?'Destaque de lançamento':'Destaque na vitrine • '+launch.state_code)
      el(box,'p','O nível contratado não fixa a posição. Durante a vigência, o Destaque inclui Premium e mantém suas próprias quotas, sem outra assinatura.')
      if(promo)el(box,'p',launch.period_days+' dias • '+display('final_cents',launch.final_cents,launch))
      const choices=Object.fromEntries(periods.map(d=>[d,d+' dias']))
      const fields=promo?{}:{level:levels,days:choices}
      let revision=0
      const entry=form(box,'Consultar vagas e preço',fields,async values=>{
        const current=++revision
        review.replaceChildren()
        const item={level:promo?6:Number(values.level),period_days:promo?30:Number(values.days),promo}
        const q=await quote(item)
        if(!page.isConnected||current!==revision)return
        featured(review,q.state_code,q.slots_free)
        if(q.available!==true)return reasons[q.reason]||'Oferta indisponível.'
        if(q.currency!=='BRL'||!Number.isSafeInteger(q.final_cents)||q.final_cents<=0)throw new FinancialError('UNAVAILABLE')
        cards(review,[q],'level period_days list_cents final_cents')
        const method=await checkoutMethod('featured')
        if(current!==revision||!page.isConnected)return
        if(Array.isArray(method)){
          const {renderCheckout}=await import('./pix-checkout.js?v=36')
          if(current!==revision||!page.isConnected)return
          el(review,'p','A posição na vitrine de '+q.state_code+' não é garantida. Se as vagas acabarem antes da confirmação do pagamento, o contrato será registrado e o posicionamento ficará pendente.')
          renderCheckout({methods:method,review,entry,client,owner,args:{purpose:'featured',...item},quote:q,el,button,form,
            refresh:()=>open('Meu plano',true)})
          return
        }
        if(method!=='sandbox')return 'Pagamento de Destaque indisponível. Nenhuma vaga foi reservada.'
        const request={...item,idempotency_key:crypto.randomUUID()}
        const messageBox=el(review,'p','A vaga será conferida novamente ao confirmar.')
        messageBox.role='status'
        const confirm=button(review,'Confirmar Destaque simulado',async()=>{
          if(locked||current!==revision||!page.isConnected||confirm.disabled)return
          confirm.disabled=true
          for(const input of entry.elements)input.disabled=true
          try{
            const id=await call('sc_my_featured_checkout_simulate',request,owner)
            if(!id)throw new FinancialError('UNCERTAIN')
            messageBox.textContent='Concluído • '+id
            if(page.isConnected)await open('Meu plano')
          }catch(e){
            messageBox.textContent=message(e)
            if(e.code==='UNCERTAIN'){confirm.disabled=false;confirm.textContent='Repetir a mesma solicitação'}
            else for(const input of entry.elements)input.disabled=false
          }
        })
        confirm.disabled=locked
      })
      const review=el(box,'div')
      entry.oninput=()=>{revision++;review.replaceChildren()}
    }
    const rate=()=>report('Tarifas disponíveis por minuto',async()=>{
      const rows=await call('sc_public_live_modality_rates')
      return rows.filter(r=>r.active)
    },'modality rate_cents_per_minute')
    const pricing=async()=>{
      heading('Comparar planos')
      const rows=await call('sc_public_pricing')
      cards(page,(admin?Object.keys(tiers):['basico','premium']).flatMap(tier=>{
        const options=rows.filter(r=>r.tier===tier&&(admin||r.period_days>=30)&&r.price_cents!=null&&r.active!==false)
        return options.length?options:[{tier,period_days:'—',price_cents:null}]
      }),'tier period_days price_cents')
      note('Preços ausentes não estão configurados.')
      if(!admin)await checkout(rows)
    }
    if(['Visão geral','Comissões e contribuições','Estornos','Conciliação'].includes(title)){
      const filter=form(page,'Filtrar',{since:'date'},a=>{since=new Date(a.since).toISOString();open(title)})
      filter.elements.since.value=since.slice(0,10)
    }
    try{
      switch(title){
        case 'Visão geral': {
          await report('Resumo do período',()=>read('financial_overview',{since,include_simulator:lab}),overview,'Sem indicadores.',true)
          heading('Alertas financeiros')
          const alerts=await read('financial_alerts')
          if(!alerts.length)note('Nenhum alerta.')
          for(const a of alerts){
            const box=el(page,'div',null,a.severity==='critical'?'critical':'warning')
            el(box,'strong',a.detail||a.alert_type)
            if(a.reference_id)el(box,'p',a.reference_id)
          }
          break
        }
        case 'Planos': {
          const list=el(page,'div')
          const refresh=async({expired})=>{
            const rows=await read('subscriptions_list',{expired:expired==='yes'})
            list.replaceChildren()
            cards(list,rows,'user_id '+plan)
          }
          list.before(form(page,'Consultar',{expired:{no:'Ativas',yes:'Vencidas'}},refresh))
          action('Conceder ou alterar','sc_admin_set_advertiser_tier',{user_id:'text',tier:tiers,expires_at:'datetime-local',auto_renew:'checkbox'})
          action('Renovar','sc_admin_renew_advertiser_plan',{user_id:'text',period_days:'number'})
          action('Cancelar','sc_admin_cancel_advertiser_plan',{user_id:'text',immediate:'checkbox'})
          produce('Cancelar plano em produção','sc_admin_cancel_advertiser_plan',{user_id:'text',immediate:'checkbox'},'Cancelar o plano deste titular? Com Imediato marcado, o acesso termina agora.')
          action('Simular preço e vigência','sc_admin_set_pricing',{tier:tiers,period_days:'number',price_cents:'number',currency:{BRL:'BRL'},active:'checkbox'})
          await refresh({})
          await pricing()
          break
        }
        case 'Comercial': {
          await report('Simulado e real por origem',()=>read('financial_segregation_report'),'origin metric item_count amount_cents')
          const launch=read('commercial_launch_state')
          await report('Campanha de lançamento',async()=>[(await launch).campaign],'enabled starts_at ends_at')
          await report('Destaque promocional',async()=>[(await launch).promo],'enabled starts_at ends_at price_cents period_days capacity_per_uf')
          note('Datas em horário local. Apenas configuração inativa em simulação.')
          const dates={starts_at:'datetime-local',ends_at:'datetime-local'}
          action('Preparar campanha inativa','sc_admin_set_launch_campaign',dates,a=>({...a,enabled:false}))
          action('Preparar promoção inativa','sc_admin_set_featured_promo',{...dates,price_cents:'number',period_days:'number',capacity_per_uf:'number'},a=>({...a,enabled:false}))
          await report('Categorias por UF',async()=>(await launch).categories,'level label pos_from pos_to active promo')
          action('Configurar categoria','sc_admin_set_featured_category',{level:'number',slug:'text',label:'text',pos_from:'number',pos_to:'number',active:'checkbox'})
          const slots=el(page,'div')
          slots.before(form(page,'Consultar posições por UF',{state:'text'},async({state})=>{
            slots.replaceChildren()
            cards(slots,await read('featured_slots',{state:state.toUpperCase()}),'slot listing_id featured_level until promo')
          }))
          action('Configurar quotas privadas','sc_admin_set_private_media_quota',{tier:tiers,max_private_photos:'number',max_private_videos:'number'})
          await report('Bônus',()=>read('bonus_liability'),'bonus_outstanding_cents bonus_issued_cents bonus_consumed_cents bonus_annulled_cents')
          heading('Destaques da vitrine')
          await report('Destaques ativos',()=>read('list_home_featured'),'listing_id home_featured_position home_featured_until','Nenhum destaque ativo.')
          try{
            const periods=await call('sc_public_featured_periods')
            const days=periods.length?Object.fromEntries(periods.map(p=>[p.days,p.label+' • '+p.days+' dias'])):
              Object.fromEntries([7,14,21,30].map(d=>[d,d+' dias']))
            action('Atribuir Destaque','sc_admin_set_home_featured',{listing:'text',position:'number',days},
              a=>({...a,days:Number(a.days)}))
            if(periods.length){
              const period_slug=Object.fromEntries(periods.map(p=>[p.slug,p.label+' • '+p.days+' dias']))
              action('Registrar contrato de Destaque','sc_admin_grant_featured_contract',
                {listing:'text',level:'number',period_slug,note:'text?'})
            }else note('Ative um período para registrar contratos. A atribuição direta usa os prazos anteriores.')
          }catch(e){note('Períodos indisponíveis. '+message(e))}
          await report('Períodos de Destaque',()=>read('list_featured_periods'),'slug label days active')
          action('Salvar período','sc_admin_set_featured_period',{slug:'text',label:'text',days:'number',active:'checkbox'})
          await report('Níveis e posições',()=>read('list_featured_level_positions'),'featured_level home_position active')
          note('O mapa legado tem precedência sobre a faixa regional. Alterar o mapa preserva os contratos já posicionados.')
          action('Mapear nível para posição','sc_admin_set_featured_level_position',{level:'number',position:'number',active:'checkbox'}).elements.position.max=20
          await report('Contratos de Destaque',()=>read('list_featured_contracts'),
            'id listing_id featured_level period_slug period_days valid_from valid_until placed_position')
          note('Deixe a posição em branco para usar o mapeamento do nível contratado.')
          action('Posicionar contrato','sc_admin_place_featured_contract',{contract:'text',position:'number?'})
          action('Remover Destaque','sc_admin_clear_home_featured',{listing:'text'})
          heading('Quotas de mídia por plano')
          await report('Configurações atuais',()=>read('list_media_quota'),'tier max_photos max_videos','Nenhuma quota configurada.')
          action('Configurar quota','sc_admin_set_media_quota',{tier:tiers,max_photos:'number',max_videos:'number'})
          heading('Tabela de preços')
          await report('Vigências e dimensões',()=>read('list_pricing'),'tier period_days featured_level state_code city price_cents currency active valid_from valid_until','Nenhum preço configurado.')
          action('Criar vigência de preço','sc_admin_set_pricing',{tier:tiers,period_days:'number',price_cents:'number',currency:{BRL:'BRL'},active:'checkbox',featured_level:'number',state_code:'text?',city:'text?'})
          heading('Descontos e promoções')
          await report('Regras cadastradas',()=>read('list_discount_rules'),'id scope code tier percent_bps fixed_cents valid_from valid_until active','Nenhuma regra configurada.')
          action('Criar desconto','sc_admin_set_discount_rule',{scope:{subscription:'Assinatura',gift:'Presente',credit_package:'Pacote de créditos',live_minute:'Minuto privado'},code:'text?',tier:{'':'Todos',...tiers},percent_bps:'number?',fixed_cents:'number?',valid_from:'datetime-local?',valid_until:'datetime-local?',active:'checkbox'})
          action('Ativar ou desativar desconto','sc_admin_set_discount_rule_active',{id:'text',active:'checkbox'})
          heading('Pacotes de créditos')
          await report('Catálogo',()=>read('list_credit_packages'),'slug label credit_cents price_cents currency active','Nenhum pacote configurado.')
          action('Criar pacote','sc_admin_set_credit_package',{slug:'text',label:'text',credit_cents:'number',price_cents:'number',active:'checkbox',currency:{BRL:'BRL'}})
          heading('Regras de saque')
          await report('Regra vigente',()=>call('sc_my_withdrawal_terms'),'min_cents provider_name provider_fee_cents sla_business_days rules_active','Regra indisponível.')
          action('Configurar provedor de saque','sc_admin_set_withdrawal_provider',{name:'text',provider_fee_cents:'number'})
          action('Remover provedor e zerar custo','sc_admin_set_withdrawal_provider',{},()=>({name:'',provider_fee_cents:0}))
          heading('Calendário de dias úteis')
          note('Confira a fonte oficial antes de alterar o calendário. Informe a mesma data para atualizar ou desativar.')
          const holidays=el(page,'div')
          holidays.before(form(page,'Consultar feriados',{year:'number'},async args=>{
            holidays.replaceChildren()
            cards(holidays,await call('sc_public_business_holidays',args),'day name source','Nenhum feriado ativo neste ano.')
          }))
          action('Salvar feriado','sc_admin_set_business_holiday',{day:'date',name:'text',source:'text',active:'checkbox'})
          action('Definir termos de saque','sc_admin_set_withdrawal_terms',{min_cents:'number',provider_fee_cents:'number',sla_business_days:'number',active:'checkbox'},a=>({...a,fee_bps:0}))
          produce('Alterar termos de saque em produção','sc_admin_set_withdrawal_terms',{min_cents:'number',provider_fee_cents:'number',sla_business_days:'number',active:'checkbox'},'Alterar o mínimo, o custo e o prazo dos próximos saques?',a=>({...a,fee_bps:0}))
          note('Sem tarifa adicional da plataforma. Eventuais custos externos devem ser confirmados antes do saque.')
          heading('Histórico comercial unificado')
          await report('Alterações recentes',()=>read('commercial_config_history',{limit:100}),'config_key old_value new_value changed_by changed_at','Sem alterações registradas.')
          break
        }
        case 'Carteiras': {
          const list=el(page,'div')
          list.before(form(page,'Consultar',{user_id:'text'},async({user_id})=>{
            list.replaceChildren()
            const rows=await read('wallet_statement',{user_id,limit:500})
            if(rows.length)el(list,'h3','Saldo • '+display('amount_cents',rows[0].balance_after_cents,{}))
            let i=0
            const more=button(list,'Ver mais',()=>{
              const box=el(list,'div')
              more.before(box)
              cards(box,rows.slice(i,i+20),statement+' created_by')
              i+=20
              more.hidden=i>=rows.length
            })
            more.click()
            if(rows.length===500)el(list,'p','Limite de 500 lançamentos recentes.')
          }))
          const inputs={user_id:'text',amount_cents:'number',reference_id:'text',note:'text'}
          action('Recarga manual','sc_admin_wallet_topup',inputs)
          action('Ajuste manual','sc_admin_wallet_adjust',inputs).elements.amount_cents.removeAttribute('min')
          break
        }
        case 'Cobranças': {
          heading('Simulador de pagamentos')
          for(const [purpose,title] of Object.entries({wallet_topup:'recarga',subscription:'assinatura'})){
            const inputs={user_id:'text',amount_cents:'number'}
            if(purpose==='subscription')Object.assign(inputs,{tier:tiers,period_days:'number'})
            const prepare=({tier,period_days,...a})=>tier?{...a,purpose,metadata:{tier,period_days}}:{...a,purpose}
            action('Simular '+title,'sc_admin_simulate_payment',{...inputs,outcome:{succeeded:'Confirmado',failed:'Falhou'}},prepare)
            action('Criar intenção de '+title,'sc_admin_simulate_payment_intent',inputs,prepare)
          }
          action('Simular desfecho','sc_admin_simulate_payment_outcome',{intent_id:'text',outcome:outcomes,amount_cents:'number?'})
          note('Informe valor no desfecho apenas para estorno ou chargeback parcial.')
          await report('Pendentes',()=>read('pending_payments'),'user_id '+payments)
          break
        }
        case 'Comissões e contribuições':
          await report('Comissões',()=>read('commission_summary',{since,include_simulator:lab}),'scope count commission_cents')
          await report('Contribuições em dinheiro',()=>call('sc_public_contribution_options'),'amount_cents')
          action('Configurar contribuição','sc_admin_set_contribution_option',{amount_cents:'number',active:'checkbox'})
          form(page,'Consultar divisão',{scope:{contribution:'Contribuição',live_minute:'Minuto'},amount_cents:'number'},async args=>{
            const [row]=await read('preview_commission',args)
            return 'Plataforma '+display('platform_cents',row.platform_cents,row)+' • Acompanhante '+display('companion_cents',row.companion_cents,row)
          })
          action('Simular comissão','sc_admin_set_commission_rule',{scope:{gift:'Presentes anteriores',live_minute:'Transmissões',contribution:'Contribuições'},commission_bps:'number',active:'checkbox'})
          produce('Alterar comissão em produção','sc_admin_set_commission_rule',{scope:{gift:'Presentes anteriores',live_minute:'Transmissões',contribution:'Contribuições'},commission_bps:'number',active:'checkbox'},'Alterar a comissão das próximas operações? 1.000 pontos-base = 10%.')
          heading('Secret Life por minuto')
          action('Ajustar tarifa vigente','sc_admin_set_live_modality_rate',{modality:{public_room:'Pública',collective_paid:'Coletiva paga',private_individual:'Privada individual'},rate_cents:'number'},a=>({...a,active:true}))
          produce('Tarifa e ativação em produção','sc_admin_set_live_modality_rate',{modality:{collective_paid:'Coletiva paga',private_individual:'Privada individual'},rate_cents:'number',active:'checkbox'},'Alterar a cobrança das próximas salas? Salas já abertas mantêm o preço.')
          await rate()
          note('Aparecem só as modalidades ligadas. Desligar impede novas salas pagas; as abertas seguem até o fim.')
          break
        case 'Canal financeiro':
        case 'Repasses': {
          if(!admin){
            const [terms]=await call('sc_my_withdrawal_terms',{},owner)
            const channel=recovery?(await call('sc_my_financial_channel',{},owner))[0]:null
            if(recovery&&channel?.account_state!=='lapsed'){
              note('Situação da conta alterada ou indisponível. Verifique a regularização.')
              break
            }
            if(!terms)throw new FinancialError('UNAVAILABLE')
            if(channel){
              heading('Ganhos e solicitações de saque')
              cards(page,[channel],'account_state eligible_cents held_cents blocked pending_payout destination_status min_cents sla_business_days')
              note('Apenas ganhos elegíveis. Créditos comprados e bônus não são sacáveis.')
            }else cards(page,[terms],'destination_status eligible_cents held_cents min_cents sla_business_days')
            if(terms.provider_name||terms.provider_fee_cents>0)cards(page,[terms],'provider_name provider_fee_cents')
            else note('Provedor de saque ainda não configurado.')
            note('Prazo em dias úteis a partir da aprovação, considerando os feriados cadastrados.')
            note('Pix de titularidade verificada. Alterações exigem nova aprovação.'+(live?'':' Use somente dados fictícios no simulador.'))
            if(live)note('A chave precisa ser sua. A equipe confere a titularidade antes do primeiro saque.')
            both(live?'Cadastrar chave Pix':'Cadastrar Pix de teste','sc_my_set_payout_destination',{pix_key_type:{cpf:'CPF',cnpj:'CNPJ',email:'E-mail',phone:'Telefone',random:'Aleatória'},pix_key:'text',holder_name:'text'},'Salvar esta chave para receber os saques? Uma nova conferência será necessária.')
            const reasons={withdrawals_disabled:'Saques ainda não estão disponíveis.',verified_pix_required:'Pix verificado necessário.',blocked_by_dispute:'Saque bloqueado por contestação.',payout_pending:'Já existe uma solicitação pendente.',below_minimum:'Saldo elegível abaixo do mínimo para saque.'}
            const inconsistent=channel&&(['eligible_cents','held_cents','min_cents','destination_status','sla_business_days'].some(k=>terms[k]!==channel[k])||
              channel.pending_payout!==false||channel.blocked!==false)
            const blocked=inconsistent||terms.rules_active!==true||terms.can_request!==true||terms.blocked!==false||
              terms.destination_status!=='verified'||terms.fee_bps!==0||!Number.isSafeInteger(terms.provider_fee_cents)||
              terms.provider_fee_cents<0||!(terms.min_cents>0&&terms.eligible_cents>=terms.min_cents)
            if(blocked)note(reasons[terms.reason]||'Saque indisponível.')
            const request=live?!blocked&&produce('Solicitar saque','sc_my_request_payout',{amount_cents:'number'},'Solicitar este saque? O valor sai da carteira agora e é enviado após a aprovação.')?.querySelector('form'):
              action('Solicitar repasse','sc_my_request_payout',{amount_cents:'number'},a=>a,locked||blocked)
            if(request){
              request.elements.amount_cents.min=terms.min_cents
              request.elements.amount_cents.max=terms.eligible_cents
            }
            if(channel){
              heading('Comprovantes de saque')
              cards(page,channel.receipts||[],'id requested_at gross_cents fee_cents net_cents status expected_pay_by paid_at','Nenhum saque registrado.')
            }else await report('Acompanhamento de repasses',()=>call('sc_my_payouts',{limit:200}),payouts+' expected_pay_by')
            break
          }
          if(live&&operating==='production'){
            await report('Chaves Pix aguardando conferência',()=>read('payout_destinations'),'user_id holder_name pix_key_type pix_key updated_at','Nenhuma chave aguardando.')
            await report('Fila de saques',()=>read('payout_queue'),'id advertiser_id created_at net_cents status approved_at expected_pay_by destination_status holder_name pix_key_type pix_key transfer_status provider_status message','Nenhum saque.')
            note('Ordem: conferir a chave, aprovar e enviar. O envio pela Revant Pay exige a função Saques ligada em Provedores e a permissão allow_withdrawals na chave da API.')
          }
          both('Verificar Pix','sc_admin_verify_payout_destination',{user_id:'text',approve:'checkbox'},'Registrar a conferência desta chave? Com Aprovar desmarcado, ela é recusada.')
          both('Reservar valores','sc_admin_hold_payout',{user_id:'text',amount_cents:'number',reason:'text',blocks_all:'checkbox'},'Reservar este valor? Ele deixa de poder ser sacado.')
          both('Liberar reserva','sc_admin_release_payout_hold',{hold:'text'},'Liberar esta reserva?')
          both('Aprovar saque','sc_admin_approve_payout',{payout:'text'},'Aprovar este saque? O envio é um passo separado.')
          produce('Enviar saque pela Revant Pay',viaProvider('payout'),{payout:'text'},'ENVIAR DINHEIRO REAL para a chave Pix verificada deste saque?')
          produce('Encerrar saque manualmente','sc_admin_resolve_payout',{payout:'text',outcome:{returned:'Devolver à carteira',paid:'Já foi pago fora do sistema',retry:'Não chegou ao provedor: liberar reenvio'},note:'text'},'Confirma que conferiu a situação no painel da Revant Pay? A justificativa fica registrada.')
          const list=el(page,'div')
          const refresh=async({status})=>{
            const rows=await read('payouts_list',status?{status}:{})
            list.replaceChildren()
            cards(list,rows,'id advertiser_id '+payouts)
          }
          list.before(form(page,'Filtrar',{status:{'':'Todos',pending:'Pendentes',paid:'Pagos',failed:'Falhos'}},refresh))
          if(live){await refresh({});break}
          const simulator=(await read('payment_providers_list')).find(p=>p.id==='simulator')
          const transfers=simulator?.features?.transfer===true&&simulator.health_status!=='down'
          if(!transfers)note('O simulador não habilitou transferências. A criação de repasses está bloqueada.')
          action('Simular transferência','sc_admin_simulate_transfer',{advertiser_id:'text',amount_cents:'number',mark_paid:'checkbox'},a=>a,locked||!transfers)
          action('Criar repasse','sc_admin_create_payout',{advertiser_id:'text',period_start:'date',period_end:'date',gross_cents:'number',commission_cents:'number'},a=>({...a,provider:'simulator'}),locked||!transfers)
          note('Confirme apenas repasses cuja transferência simulada foi verificada.')
          action('Marcar como pago','sc_admin_mark_payout_paid',{payout_id:'text'})
          await refresh({})
          break
        }
        case 'Estornos': {
          heading('Conciliação de Destaque')
          note('Estorno integral cancela o contrato e libera a posição. No parcial, revise antes de decidir.')
          await report('Estornos parciais em aberto',()=>read('featured_refund_reviews',{status:'open'}),
            'id contract_id intent_id source amount_cents cumulative_cents created_at','Nenhuma conciliação em aberto.')
          const reviews=el(page,'div')
          reviews.before(form(page,'Consultar decisões',{decision:{cancelled:'Contrato cancelado',dismissed:'Contrato mantido'}},async({decision})=>{
            reviews.replaceChildren()
            cards(reviews,await read('featured_refund_reviews',{status:decision}),'id contract_id status note')
          }))
          for(const [title,cancel] of [['Manter contrato de Destaque',false],['Cancelar contrato e liberar posição',true]]){
            action(title,'sc_admin_resolve_featured_refund_review',{review:'text',note:'text'},a=>({...a,cancel}))
          }
          heading('Estornos e chargebacks')
          const rows=await read('refunds_and_chargebacks',{since})
          note('Valor solicitado e montante efetivamente recuperado da carteira.')
          cards(page,rows,'occurred_at kind id payment_intent_id user_id amount_cents clawed_back_cents status')
          if(live&&operating==='production'){
            await report('Pagamentos confirmados no período',async()=>(await read('accounting_entries',{since,limit:200})).filter(r=>r.entry==='payment'),'occurred_at intent_id purpose method user_id amount_cents status','Nenhum pagamento no período.')
            await report('Pedidos de estorno',()=>read('refund_requests'),'requested_at intent_id user_id amount_cents status reason message','Nenhum pedido.')
            note('A Revant Pay estorna apenas o valor total. Crédito já gasto pelo cliente não volta para a plataforma e aparece como divergência.')
            produce('Estornar pagamento',viaProvider('refund'),{intent_id:'text',reason:'text'},'DEVOLVER DINHEIRO REAL ao cliente, no valor total deste pagamento?')
            note('A defesa de uma contestação é feita no painel da Revant Pay. Registre aqui o resultado.')
            produce('Registrar resultado de contestação','sc_admin_resolve_chargeback',{chargeback:'text',won:'checkbox',note:'text'},'Registrar o resultado? Contestação vencida devolve ao cliente o crédito recuperado.')
          }
          break
        }
        case 'Conciliação':
          if(live&&operating==='production'){
            await report('Relatório contábil do período',()=>read('accounting_report',{since}),'line item_count amount_cents')
            note('Recebimentos pela data de confirmação. Líquido considera só as taxas já informadas pelo provedor.')
            button(page,'Baixar lançamentos (CSV)',async e=>{
              const b=e.currentTarget
              b.disabled=true
              try{
                const rows=await read('accounting_entries',{since,limit:5000})
                exportCsv(rows,'occurred_at entry purpose method amount_cents fee_cents net_cents status intent_id reference_id user_id'.split(' '),'secret-company-financeiro-'+since.slice(0,10)+'.csv')
                b.textContent=rows.length===5000?'Limite de 5.000 linhas: reduza o período':'Baixar lançamentos (CSV)'
              }catch(e){b.textContent=message(e)}
              b.disabled=false
            })
            const account=el(page,'div')
            button(page,'Consultar saldo na Revant Pay',async e=>{
              const b=e.currentTarget
              b.disabled=true
              account.replaceChildren()
              try{
                const result=await provider('balance',{},owner)
                if(result.balance)cards(account,[result.balance],'availableCents pendingCents blockedCents')
                else el(account,'p','Saldo indisponível no provedor.')
                if(result.statement)cards(account,result.statement,'createdAt type status amountCents','Sem movimentos informados.')
                else el(account,'p','Extrato indisponível no provedor.')
              }catch(e){el(account,'p',message(e))}
              b.disabled=false
            })
          }
          await report('Eventos de pagamento recusados',()=>read('payment_incidents',{open:true}),'id kind event_status message provider_reference occurrences last_seen_at','Nenhum evento recusado em aberto.')
          produce('Encerrar evento recusado','sc_admin_resolve_payment_incident',{incident:'text',note:'text'},'Encerrar este evento? A justificativa fica registrada.')
          await report('Divergências atuais',()=>read('financial_reconciliation'),'check_type detail reference_id amount_cents','Sem divergências.')
          await report('Auditoria do período',()=>read('financial_audit_log',{since}),'occurred_at actor action user_id amount_cents reference_type reference_id')
          break
        case 'Emergência':
          if(status){
            cards(page,[status],'suspended reason updated_by updated_at')
            const label=status.suspended?'Retomar operações':'Suspender operações',prepare=a=>({...a,suspended:!status.suspended})
            if(live)produce(label,'sc_admin_set_financial_suspension',{reason:'text'},status.suspended?'Retomar todas as operações financeiras?':'SUSPENDER todas as operações financeiras, inclusive o Pix?',prepare)
            else action(label,'sc_admin_set_financial_suspension',{reason:'text'},prepare,!lab)
          }
          break
        case 'Provedores': {
          note('Alterações valem apenas para novas operações. O secundário não assume cobranças automaticamente.')
          const features={charge:'Cobrança',query:'Consulta',webhook:'Webhook',refund:'Estorno',split:'Divisão',transfer:'Transferência'}
          const rows=await read('payment_providers_list')
          if(!rows.length)note('Nenhum provedor cadastrado.')
          const revant=rows.find(p=>p.id==='revant_pay')
          if(revant && !lab && !local(client) && location.protocol==='https:'){
            heading('Controle de Pix real • Revant Pay')
            const charged=revant.features?.charge===true
            const available=operating==='production'&&revant.active===true&&revant.is_default===true&&
              revant.mode==='live'&&charged&&revant.methods?.pix===true&&status?.suspended===false
            note(available?'Pix real habilitado no catálogo.':'Pix real não confirmado como habilitado.')
            note('A entrada em produção é irreversível. A operação exige staff com MFA e ledger limpo. Este controle habilita só o Pix; as demais funções têm chave própria abaixo.')
            const controls=el(page,'details')
            el(controls,'summary',available?'Controles de produção':'Ativar Pix real')
            if(!available && status?.suspended===false && ['simulation','production'].includes(operating)){
              el(controls,'p','Digite ENTER_PRODUCTION para confirmar a ativação. Não cria uma cobrança por si só. Se houver falha, recarregue esta tela e confira o estado antes de repetir.')
              form(controls,'Ativar Pix real',{confirmation:'text'},async ({confirmation})=>{
                if(confirmation!=='ENTER_PRODUCTION')throw new FinancialError('22023')
                if(!confirm('Entrar em produção irreversivelmente e liberar novas cobranças Pix reais?'))return
                await revantAdmin({confirmation,enable:true},owner)
                if(page.isConnected)await open(title)
                return 'Pix real habilitado e catálogo conferido.'
              })
            }
            if(charged||revant.methods?.pix===true){
              el(controls,'p','Digite PAUSAR_PIX para bloquear novas cobranças sem desativar o webhook.')
              form(controls,'Pausar novas cobranças Pix',{confirmation:'text'},async ({confirmation})=>{
                if(confirmation!=='PAUSAR_PIX')throw new FinancialError('22023')
                if(!confirm('Bloquear novas cobranças Pix?'))return
                await revantAdmin({confirmation,enable:false},owner)
                if(page.isConnected)await open(title)
                return 'Novas cobranças Pix pausadas.'
              })
            }
          }

          if(revant){
            const querying=revant.features?.query===true
            heading('Funções da Revant Pay')
            produce(querying?'Desligar consulta de contingência':'Ligar consulta de contingência','sc_admin_set_payment_provider_feature',{},
              querying?'Desligar a consulta? Um webhook perdido deixará o pagamento pendente.':'Ligar a consulta? Ela só lê cobranças pendentes e confirma pagamentos já feitos.',
              ()=>({provider_id:'revant_pay',feature:'query',enabled:!querying}))
            const toggles=[
              ['method','boleto','Boleto','Emite boletos a partir de R$ 5,00. Compensação em 1 a 3 dias úteis.'],
              ['method','card','Cartão','Página segura da Revant Pay, com parcelas e antifraude deles. Exige a consulta de contingência ligada e a liberação de cartão na sua conta.'],
              ['feature','refund','Estornos','Permite à equipe devolver o valor total de um pagamento.'],
              ['feature','transfer','Saques','Permite solicitar saques e enviá-los por Pix. Exige allow_withdrawals na chave da API.'],
              ['feature','charge','Novas cobranças (chave geral)','Vale para Pix, boleto e cartão ao mesmo tempo.']]
            for(const [kind,key,name,about] of toggles){
              const on=(kind==='method'?revant.methods:revant.features)?.[key]===true
              note(name+' • '+(on?'Ligado':'Desligado')+' • '+about)
              if(key==='card'&&on&&!querying)el(page,'p','Cartão oculto no site enquanto a consulta de contingência estiver desligada.','warning')
              produce((on?'Desligar ':'Ligar ')+name,'sc_admin_set_payment_provider_'+kind,{},(on?'Desligar ':'Ligar ')+name+'?',
                ()=>({provider_id:'revant_pay',[kind]:key,enabled:!on}))
            }
            note('A Revant Pay não oferece estorno parcial, divisão automática (split) nem recorrência no cartão. A comissão é separada no extrato interno e a renovação é lembrada por avisos.')
            note('A indicação Webhook é informativa. A confirmação assinada é sempre processada, mesmo com a indicação desligada.')
          }
          for(const p of rows){
            heading(p.label+(p.is_default?' • Principal':''))
            if(p.health_status==='down')el(page,'p','Indisponível • Novas cobranças bloqueadas.','critical')
            cards(page,[p],'lifecycle mode active is_secondary health_status health_checked_at updated_at')
            if(p.is_secondary)action('Remover secundário','sc_admin_set_secondary_payment_provider')
            else if(p.lifecycle==='adapter_ready'&&!p.is_default&&p.health_status!=='down')
              action('Definir como secundário','sc_admin_set_secondary_payment_provider',{},()=>({provider_id:p.id}))
            const payment=el(page,'details')
            el(payment,'summary','Meios de pagamento')
            for(const [method,name] of Object.entries(methods)){
              const enabled=p.methods?.[method]===true
              el(payment,'p',name+' • '+(enabled?'Habilitado':'Desabilitado'))
              if(p.id==='simulator'){
                const control=action((enabled?'Desabilitar ':'Habilitar ')+name,'sc_admin_set_payment_provider_method',{},
                  ()=>({provider_id:p.id,method,enabled:!enabled}))
                payment.append(control.parentNode)
              }
            }
            const info=el(page,'details')
            el(info,'summary','Capacidades e controles')
            for(const [key,label] of Object.entries(features)){
              const enabled=p.features?.[key]===true
              const supported=p.capabilities?.[key]===true
              el(info,'p',label+' • '+(enabled?'Ligado':'Desligado')+' • '+(supported?'Suportado':'Sem confirmação'))
              if(p.lifecycle==='simulator'&&(enabled||supported)&&!(key==='charge'&&!enabled&&p.health_status==='down')){
                const box=action((enabled?'Desligar ':'Ligar ')+label,'sc_admin_set_payment_provider_feature',{},
                  ()=>({provider_id:p.id,feature:key,enabled:!enabled}))
                info.append(box.parentNode)
              }
            }
            if(!p.is_default&&!p.is_secondary&&['simulator','adapter_ready'].includes(p.lifecycle)&&p.health_status!=='down')
              action('Definir como principal apenas para novas cobranças','sc_admin_replace_default_payment_provider',
                {suspend_old:'checkbox',reason:'text'},a=>({...a,new_provider_id:p.id}))
            if(!['simulator','disabled'].includes(p.lifecycle))
              action('Suspender provedor e desligar funcionalidades','sc_admin_set_payment_provider_lifecycle',
                {reason:'text'},a=>({...a,provider_id:p.id,new_lifecycle:'disabled'}))
            action('Registrar disponibilidade','sc_admin_report_payment_provider_health',{status:health,note:'text'},a=>({...a,provider_id:p.id}))
          }
          break
        }
        case 'Transações': {
          heading('Totais por provedor')
          try{
            const summary=await read('provider_reconciliation_summary')
            // O backend repete o total de estornos do provedor em cada estado.
            const totals=[...new Map(summary.map(r=>[r.provider,r])).values()]
            cards(page,totals,'provider refunds_count refunded_cents chargebacks_count charged_back_cents')
            heading('Intenções por estado')
            cards(page,summary,'provider status intents_count amount_cents')
          }catch(e){note(message(e))}
          const rows=await read('pending_payments')
          heading('Intenções pendentes')
          const list=el(page,'div')
          const show=({provider})=>{list.replaceChildren();cards(list,rows.filter(r=>!provider||r.provider===provider),payments+' user_id')}
          list.before(form(page,'Filtrar',{provider:{'':'Todos',...Object.fromEntries(rows.map(r=>[r.provider,r.provider]))}},show))
          show({})
          break
        }
        case 'Histórico': {
          const rows=await read('payment_providers_list')
          const list=el(page,'div')
          const show=async({provider_id})=>{
            list.replaceChildren()
            if(!provider_id){
              cards(list,await read('payment_provider_audit_log'),'created_at actor_id provider_id action')
              return
            }
            const events=await read('payment_provider_history',{provider_id})
            // Nunca renderizar o JSON de configuração do provedor.
            for(const event of events){
              const match=/^(?:purpose=(subscription|wallet_topup) amount_cents|net_cents)=(\d+)$/.exec(event.detail)
              const values=match?{purpose:match[1],amount_cents:Number(match[2])}:{}
              cards(list,[{...event,...values}],'occurred_at actor_id kind'+(match?' amount_cents':'')+(match?.[1]?' purpose':''))
            }
            if(!events.length)el(list,'p','Sem operações.')
          }
          list.before(form(page,'Consultar',{provider_id:{'':'Configurações de todos',...Object.fromEntries(rows.map(r=>[r.id,r.label]))}},show))
          await show({})
          break
        }
        case 'Regularizar':
          await pricing()
          break
        case 'Suporte':
          heading('Atendimento da conta')
          await window.scRecoverySupport(el(page,'div'),owner)
          break
        case 'Privacidade':
          action('Retirar meu anúncio','sc_my_withdraw_ad',{},a=>a,!lab)
          action('Revogar contato externo','sc_set_advertiser_contact_consent',{channel:{whatsapp:'WhatsApp',telegram:'Telegram'}},a=>({...a,consent:false}),!lab)
          break
        case 'Carteira':
        case 'Secret Life': {
          const live=title==='Secret Life'
          if(live)await rate()
          if(!live){
            const [balance]=await call('sc_wallet_breakdown')
            if(balance)cards(page,[balance],'total_cents','',true)
            balanceBreakdown(page,balance?.paid_cents,balance?.bonus_cents)
          }
          heading(live?'Transmissões privadas • Por página do extrato':'Extrato')
          let before_id
          const next=button(page,'Ver mais',async()=>{
            next.disabled=true
            try{
              const rows=await call('sc_wallet_statement',before_id?{before_id,limit:20}:{limit:20})
              const box=el(page,'div')
              next.before(box)
              cards(box,live?rows.filter(r=>r.kind===(advertiser?'private_call_payout':'private_call_charge')):rows,statement,'Sem lançamentos nesta página.')
              before_id=rows.at(-1)?.id
              next.hidden=rows.length<20
            }catch(e){note(message(e));next.hidden=true}
            next.disabled=false
          })
          next.click()
          break
        }
        case 'Meu plano':
          if(featuredPaid)note('Pagamento do Destaque confirmado. Confira a posição na vitrine em Meus contratos de Destaque. Sem posição atribuída, a exibição continua pendente.')
          if(advertiser){
            await report('Assinatura atual',()=>call('sc_my_plan'),'effective_tier '+plan,'Sem assinatura.')
            both('Cancelar renovação','sc_cancel_my_plan',{},'Cancelar a renovação? O plano continua até o vencimento.')
            const [access]=await call('sc_my_access_status',{},owner)
            if(access?.entitlement_source==='featured')note('Destaque vigente com benefícios Premium incluídos e quotas próprias.')
            try{
              const [c]=await call('sc_my_campaign_status')
              if(c.promo_active)campaign(page,new Date(c.ends_at).toLocaleDateString('pt-BR',{timeZone:'America/Sao_Paulo'}),c.days_remaining)
              else note('Campanha de lançamento • '+({inactive:'Inativa',upcoming:'Em breve',ended:'Encerrada',active:'Sem benefício promocional'}[c.state]||'Indisponível'))
              await regional(c.state)
            }catch(e){note(message(e))}
            await report('Meus contratos de Destaque',()=>call('sc_my_featured_contracts'),
              'id featured_level period_slug valid_from valid_until placed_position')
            await report('Quotas de mídia',()=>call('sc_my_media_quota_v2'),'tier visibility media_type used max_allowed over_limit')
            await pricing()
          }else{
            await report('Assinatura atual',()=>call('sc_my_plan'),'effective_tier '+plan,'Sem assinatura.')
            both('Cancelar renovação','sc_cancel_my_plan',{},'Cancelar a renovação? O plano continua até o vencimento.')
            await pricing()
            history('Histórico de pagamentos e assinaturas','payments',payments)
          }
          break
        case 'Recebimentos':
          history('Presentes recebidos','received','created_at price_cents platform_fee_cents')
          note('Consulte os recebimentos líquidos de transmissões na aba Secret Life. A comissão individual de cada minuto não está disponível.')
          break
        case 'Contribuições':
          note('Para contribuir, acesse uma transmissão disponível no Secret Life.')
          await report('Recibos de contribuição',()=>call('sc_my_contribution_receipts',{limit:50}),'created_at id room_id amount_cents')
          history('Histórico de presentes anteriores','sent','created_at price_cents')
          break
        case 'Pagamentos':
          try{
            const open=(await mine('charges')).filter(r=>r.status==='pending'&&r.barcode)
            if(open.length){
              heading('Boletos em aberto')
              cards(page,open,'created_at purpose amount_cents barcode')
              for(const r of open)if(/^https:\/\//.test(r.boleto_url||'')){
                const a=el(page,'a','Abrir boleto de '+display('amount_cents',r.amount_cents,r),'sc-v4-action')
                a.href=r.boleto_url
                a.target='_blank'
                a.rel='noopener noreferrer'
              }
            }
          }catch{}
          history('Histórico de pagamentos e estornos','payments',payments)
          note('O valor corresponde ao pagamento original. Consulte o extrato para créditos e débitos de estorno.')
          break
        case 'Recarga':
          heading('Recarga de créditos')
          await checkout()
          break
      }
    }catch(e){note(message(e))}
    if(page.isConnected)button(page,'Atualizar',()=>open(title))
  }
  for(const title of tabs)button(nav,title,()=>open(title))
  await open(tabs[0])
}
