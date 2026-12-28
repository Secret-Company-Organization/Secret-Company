import {createFinancialClient,FinancialError,local} from './financial-client.mjs'

const tiers={basico:'Básico',premium:'Premium',destaque:'Destaque'}
const outcomes={succeeded:'Confirmado',failed:'Falhou',refunded:'Estornado',chargeback:'Chargeback'}
const health={up:'Disponível',down:'Indisponível',unknown:'Sem verificação',degraded:'Instável'}
const names={...tiers,...outcomes,...health,gratuito:'Gratuito',active:'Ativo',pending:'Pendente',paid:'Pago',
  canceled:'Cancelado',expired:'Vencido',partially_refunded:'Estorno parcial',subscription:'Assinatura',
  topup:'Recarga',wallet_topup:'Recarga',private_call_charge:'Secret Life privado',private_call_payout:'Receita de transmissão',
  gift_sent:'Presente enviado',gift_received:'Presente recebido',gift:'Presente',refund:'Estorno',payout:'Repasse',
  admin_adjustment:'Ajuste',live_minute:'Minuto privado',image:'Foto',video:'Vídeo',simulator:'Simulador',
  adapter_ready:'Adaptador pronto',planned:'Planejado',disabled:'Desativado',sandbox:'Homologação',live:'Produção'}
const labels={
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
  rate_cents_per_minute:'Tarifa por minuto',commission_bps:'Comissão (pontos-base)',currency:'Moeda',
  suspend_old:'Suspender o anterior (exceto simulador)', suspended:'Suspensão',reason:'Motivo',updated_by:'Responsável',note:'Justificativa',intent_id:'ID da intenção',payout_id:'ID do repasse',
  outcome:'Resultado',expires_at:'Vigência até',immediate:'Imediato',since:'Desde',expired:'Assinaturas',gift_slug:'Presente'
}
const overview=Object.keys(labels).slice(0,11).join(' ')
const statement='created_at kind amount_cents balance_after_cents reference_type reference_id'
const payments='created_at id purpose amount_cents status provider'
const payouts='period_start period_end gross_cents commission_cents net_cents status paid_at'
const plan='tier status tier_expires_at auto_renew cancel_at_period_end'
const message=e=>e instanceof FinancialError?e.message:'Serviço financeiro indisponível.'
function display(k,v,row){
  if(v==null||v==='')return k==='price_cents'?'Não configurado':'Não informado'
  if(typeof v==='boolean')return v?'Sim':'Não'
  if(k.endsWith('_cents'))return Number.isSafeInteger(Number(v))?
    (Number(v)/100).toLocaleString('pt-BR',{style:'currency',currency:row.currency||'BRL'}):'Valor indisponível'
  if(k.endsWith('_at'))return new Date(v).toLocaleString('pt-BR',{dateStyle:'short',timeStyle:'short'})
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
  const label=el(form,'label',labels[key]||key)
  const select=typeof type==='object'
  const input=el(label,select?'select':'input')
  input.name=key
  if(select){
    for(const [v,title] of Object.entries(type))input.add(new Option(title,v))
  }else{
    input.type=type.replace('?','')
    input.required=!type.endsWith('?')&&type!=='checkbox'
    if(type==='number')input.min=key==='commission_cents'?0:1
    if(key.endsWith('_cents'))label.firstChild.appendData(' (centavos)')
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

export async function mount(host,client,role,section){
  const admin=role==='admin', advertiser=role==='anunciante'
  const lab=local(client)&&['127.0.0.1','[::1]'].includes(location.hostname)
  const {call,mine}=createFinancialClient(client,{isolatedSimulator:lab})
  const read=(key,args)=>call('sc_admin_'+key,args)
  host.replaceChildren()
  const banner=el(host,'div',null,'fin-banner')
  el(banner,'strong',lab?'Simulador • Ambiente de teste • Sem dinheiro real':'Homologação • Valores de teste • Operações reais desativadas')
  const state=el(banner,'p','Verificando disponibilidade…')
  state.role='status'
  const nav=el(host,'div',null,'fin-nav')
  const main=el(host,'div')
  const tabs=admin?(section==='provedores'?['Provedores','Transações','Histórico']:
    ['Visão geral','Planos','Carteiras','Cobranças','Comissões e presentes','Repasses','Estornos','Conciliação','Emergência']):
    ['Carteira','Meu plano',advertiser?'Recebimentos':'Presentes','Secret Life','Pagamentos',advertiser?'Repasses':'Recarga']
  let since=new Date(Date.now()-30*86400000).toISOString()
  async function open(title){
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
    const locked=!lab||status?.suspended!==false
    const heading=t=>el(page,'h3',t)
    const note=t=>el(page,'p',t)
    const action=(label,fn,fields={},prepare=x=>x,blocked=locked)=>{
      const box=el(page,'details')
      el(box,'summary',label)
      if(blocked)el(box,'p','Disponível apenas com o simulador local operacional.')
      return form(box,label,fields,async args=>{
        if(!confirm(label+'? Apenas no simulador.'))return
        const id=await call(fn,prepare(args))
        if(!page.isConnected)return
        await open(title)
        const receipt=el(page,'p',id?'Concluído • '+id:'Concluído')
        receipt.role='status'
        main.prepend(receipt)
      },blocked)
    }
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
    function commercial(label,fields){
      const box=el(page,'details')
      el(box,'summary',label)
      el(box,'p','Edição bloqueada até aprovação comercial de Max.')
      form(box,'Salvar',fields,null,true)
    }
    const pricing=async()=>{
      heading('Comparar planos')
      const rows=await call('sc_public_pricing')
      cards(page,Object.keys(tiers).flatMap(tier=>{
        const options=rows.filter(r=>r.tier===tier&&r.price_cents!=null&&r.active!==false)
        return options.length?options:[{tier,period_days:'—',price_cents:null}]
      }),'tier period_days price_cents')
      note('Preços ausentes não estão configurados. Contratação e renovação paga indisponíveis.')
    }
    if(['Visão geral','Comissões e presentes','Estornos','Conciliação'].includes(title)){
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
          commercial('Definir preço e vigência',{tier:tiers,period_days:'number',price_cents:'number',currency:'text',active:'checkbox'})
          await refresh({})
          await pricing()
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
        case 'Comissões e presentes':
          await report('Comissões',()=>read('commission_summary',{since,include_simulator:lab}),'scope count commission_cents')
          await report('Presentes ativos',()=>call('sc_public_gifts'),'name slug price_cents','Catálogo não configurado.')
          commercial('Editar catálogo',{slug:'text',name:'text',price_cents:'number',active:'checkbox'})
          commercial('Definir comissão',{scope:{gift:'Presentes',live_minute:'Transmissões',payout:'Repasses'},commission_bps:'number',active:'checkbox'})
          heading('Secret Life privado')
          commercial('Definir tarifa',{rate_cents_per_minute:'number',active:'checkbox'})
          note('Tarifa por minuto indisponível para consulta. Alterações de tarifa, comissão, catálogo e preços aguardam aprovação de Max.')
          break
        case 'Repasses': {
          if(!admin){
            await report('Acompanhamento de repasses',()=>call('sc_my_payouts',{limit:200}),payouts)
            note('Solicitação direta indisponível. O saldo de carteira não representa o valor elegível para repasse.')
            break
          }
          const list=el(page,'div')
          const refresh=async({status})=>{
            const rows=await read('payouts_list',status?{status}:{})
            list.replaceChildren()
            cards(list,rows,'id advertiser_id '+payouts)
          }
          list.before(form(page,'Filtrar',{status:{'':'Todos',pending:'Pendentes',paid:'Pagos',failed:'Falhos'}},refresh))
          const simulator=(await read('payment_providers_list')).find(p=>p.id==='simulator')
          const transfers=simulator?.features?.transfer===true&&simulator.health_status!=='down'
          if(!transfers)note('O simulador não habilitou transferências. A criação de repasses está bloqueada.')
          action('Criar repasse','sc_admin_create_payout',{advertiser_id:'text',period_start:'date',period_end:'date',gross_cents:'number',commission_cents:'number'},a=>({...a,provider:'simulator'}),locked||!transfers)
          note('Confirme apenas repasses cuja transferência simulada foi verificada.')
          action('Marcar como pago','sc_admin_mark_payout_paid',{payout_id:'text'})
          await refresh({})
          break
        }
        case 'Estornos': {
          heading('Estornos e chargebacks')
          const rows=await read('refunds_and_chargebacks',{since})
          const gaps=await read('financial_reconciliation').catch(()=>null)
          for(const row of rows){
            const gap=gaps?.find(g=>g.reference_id===row.id&&g.check_type===row.kind+'_shortfall')
            if(gap)row.clawed_back_cents=row.amount_cents-gap.amount_cents
          }
          note('Recuperação calculada apenas quando há divergência identificada. O contrato não retorna o recuperado diretamente.')
          cards(page,rows,'occurred_at kind user_id amount_cents clawed_back_cents status')
          break
        }
        case 'Conciliação':
          await report('Divergências atuais',()=>read('financial_reconciliation'),'check_type detail reference_id amount_cents','Sem divergências.')
          await report('Auditoria do período',()=>read('financial_audit_log',{since}),'occurred_at actor action user_id amount_cents reference_type reference_id')
          break
        case 'Emergência':
          if(status){
            cards(page,[status],'suspended reason updated_by updated_at')
            action(status.suspended?'Retomar operações':'Suspender operações','sc_admin_set_financial_suspension',
              {reason:'text'},a=>({...a,suspended:!status.suspended}),!lab)
          }
          break
        case 'Provedores': {
          note('O principal vale apenas para novas cobranças. Provedor secundário, tarifas e meios individuais não estão disponíveis no contrato.')
          const features={charge:'Cobrança',query:'Consulta',webhook:'Webhook',refund:'Estorno',split:'Divisão',transfer:'Transferência'}
          const rows=await read('payment_providers_list')
          if(!rows.length)note('Nenhum provedor cadastrado.')
          for(const p of rows){
            heading(p.label+(p.is_default?' • Principal':''))
            if(p.health_status==='down')el(page,'p','Indisponível • Novas cobranças bloqueadas.','critical')
            cards(page,[p],'lifecycle mode active health_status health_checked_at updated_at')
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
            if(!p.is_default&&['simulator','adapter_ready'].includes(p.lifecycle)&&p.health_status!=='down')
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
          await report('Totais por provedor',()=>read('provider_reconciliation_summary'),'provider status intents_count amount_cents refunds_count refunded_cents chargebacks_count charged_back_cents')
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
        case 'Carteira':
        case 'Secret Life': {
          const live=title==='Secret Life'
          if(!live)await report('Carteira digital',async()=>[{amount_cents:await call('sc_wallet_balance')}],'amount_cents','',true)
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
          if(advertiser){
            await report('Assinatura atual',()=>call('sc_my_plan'),'effective_tier '+plan,'Sem assinatura.')
            action('Cancelar renovação','sc_cancel_my_plan')
            await report('Quotas de mídia',()=>call('sc_my_media_quota_status'),'media_type used max_allowed')
            await pricing()
          }else{
            note('Consulte as assinaturas no histórico. O contrato de vigência atual é exclusivo de acompanhantes.')
            history('Histórico de pagamentos e assinaturas','payments',payments)
          }
          break
        case 'Recebimentos':
          history('Presentes recebidos','received','created_at price_cents platform_fee_cents')
          note('Consulte os recebimentos líquidos de transmissões na aba Secret Life. A comissão individual de cada minuto não está disponível.')
          break
        case 'Presentes': {
          history('Enviados','sent','created_at price_cents')
          const gifts=await call('sc_public_gifts')
          cards(page,gifts,'name price_cents','Catálogo não configurado.')
          if(gifts.length)action('Enviar presente','sc_send_gift',{recipient_id:'text',gift_slug:Object.fromEntries(gifts.map(g=>[g.slug,g.name]))},a=>({...a,idempotency_key:crypto.randomUUID()}))
          break
        }
        case 'Pagamentos':
          history('Histórico de pagamentos e estornos','payments',payments)
          note('O valor corresponde ao pagamento original. Consulte o extrato para créditos e débitos de estorno.')
          break
        case 'Recarga':
          heading('Recarga de créditos')
          note('Nenhum meio autorizado para checkout. As opções dependem das capacidades confirmadas pelo provedor.')
          form(page,'Continuar',{amount_cents:'number',Método:{pix:'Pix',card:'Cartão',boleto:'Boleto'}},null,true)
          break
      }
    }catch(e){note(message(e))}
    if(page.isConnected)button(page,'Atualizar',()=>open(title))
  }
  for(const title of tabs)button(nav,title,()=>open(title))
  await open(tabs[0])
}
