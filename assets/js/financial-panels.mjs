import {balanceBreakdown,campaign,contributions,featured} from './commercial-views.mjs?v=26'
import {createFinancialClient,FinancialError,local} from './financial-client.mjs?v=23'

const methods={sandbox:'Simulação',pix:'Pix',card:'Cartão',boleto:'Boleto'}
const tiers={basico:'Básico',premium:'Premium',destaque:'Destaque'}
const outcomes={succeeded:'Confirmado',failed:'Falhou',refunded:'Estornado',chargeback:'Chargeback'}
const health={up:'Disponível',down:'Indisponível',unknown:'Sem verificação',degraded:'Instável'}
const names={simulated:'Simulado',real:'Real',payment_intents_succeeded:'Pagamentos confirmados',
  refunds:'Estornos',payouts_net:'Repasses líquidos',...tiers,...outcomes,...health,gratuito:'Gratuito',active:'Ativo',pending:'Pendente',paid:'Pago',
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
  available_cents:'Disponível',pending_cents:'Pendente',eligible_cents:'Elegível para repasse',
  mark_paid:'Confirmar pagamento simulado',is_secondary:'Secundário',option:'Plano e vigência',
  rate_cents_per_minute:'Tarifa por minuto',commission_bps:'Comissão vigente',currency:'Moeda',
  suspend_old:'Suspender o anterior (exceto simulador)', suspended:'Suspensão',reason:'Motivo',updated_by:'Responsável',note:'Justificativa',intent_id:'ID da intenção',payout_id:'ID do repasse',
  outcome:'Resultado',expires_at:'Vigência até',immediate:'Imediato',since:'Desde',expired:'Assinaturas',gift_slug:'Presente'
}
Object.assign(labels,{
  total_cents:'Saldo total',min_withdrawal_cents:'Saque mínimo',fee_bps:'Comissão anterior da plataforma',
  label:'Nome',listing:'ID do anúncio',listing_id:'Anúncio',position:'Posição na vitrine',days:'Dias',
  level:'Nível comercial',featured_level:'Nível contratado',home_position:'Posição mapeada',
  placed_position:'Posição na vitrine',period_slug:'Período',contract:'ID do contrato',
  valid_from:'Início da vigência',valid_until:'Fim da vigência',origin:'Origem',metric:'Indicador',
  item_count:'Quantidade',package_slug:'Pacote de créditos',discount_code:'Código de desconto (opcional)',
  list_cents:'Preço de lista',discount_cents:'Desconto',final_cents:'Total',credit_cents:'Crédito',
  home_featured_position:'Posição na vitrine',home_featured_until:'Destaque até'
})
const overview=Object.keys(labels).slice(0,11).join(' ')
const statement='created_at kind amount_cents balance_after_cents reference_type reference_id'
const payments='created_at id purpose amount_cents status provider'
const payouts='period_start period_end gross_cents commission_cents net_cents status paid_at'
const plan='tier status tier_expires_at auto_renew cancel_at_period_end'
const message=e=>e instanceof FinancialError?e.message:'Serviço financeiro indisponível.'
function display(k,v,row){
  if(k==='placed_position'&&v==null)return 'Ainda sem posição'
  if(v==null||v==='')return k==='price_cents'?'Não configurado':'Não informado'
  if(typeof v==='boolean')return v?'Sim':'Não'
  if(k==='commission_bps'||k==='fee_bps')return (v/10000).toLocaleString('pt-BR',{style:'percent',maximumFractionDigits:2})
  if(k.endsWith('_cents')||k==='rate_cents_per_minute')return Number.isSafeInteger(Number(v))?
    (Number(v)/100).toLocaleString('pt-BR',{style:'currency',currency:row.currency||'BRL'}):'Valor indisponível'
  if(k.endsWith('_at')||['valid_from','valid_until'].includes(k))return new Date(v).toLocaleString('pt-BR',{dateStyle:'short',timeStyle:'short'})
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
    if(['days','period_slug','option','package_slug','tier','scope'].includes(key)&&!Object.hasOwn(type,'')){
      input.add(new Option('Selecione…',''))
      input.required=true
    }
    for(const [v,title] of Object.entries(type))input.add(new Option(title,v))
  }else{
    input.type=type.replace('?','')
    input.required=!type.endsWith('?')&&type!=='checkbox'
    if(type==='number')input.min=['commission_cents','commission_bps','featured_level','max_photos','max_videos','min_withdrawal_cents'].includes(key)?0:1
    if(['position','level','days'].includes(key))input.max={position:20,level:10,days:366}[key]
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

export async function mount(host,client,role,section){
  const admin=role==='admin', advertiser=role==='anunciante'
  const lab=local(client)&&['127.0.0.1','[::1]'].includes(location.hostname)
  const {call,mine}=createFinancialClient(client,{isolatedSimulator:lab})
  const read=(key,args)=>call('sc_admin_'+key,args)
  host.replaceChildren()
  const banner=el(host,'div',null,'fin-banner')
  el(banner,'strong',admin?'Financeiro administrativo • Pagamentos reais desativados':lab?'Simulador • Ambiente de teste • Sem dinheiro real':'Homologação • Valores de teste • Operações reais desativadas')
  const mode=admin&&el(banner,'p','Consultando modo operacional…')
  const state=el(banner,'p','Verificando disponibilidade…')
  state.role='status'
  const nav=el(host,'div',null,'fin-nav')
  const main=el(host,'div')
  const tabs=admin?(section==='provedores'?['Provedores','Transações','Histórico']:
    ['Visão geral','Planos','Comercial','Carteiras','Cobranças','Comissões e contribuições','Repasses','Estornos','Conciliação','Emergência']):
    ['Carteira','Meu plano',advertiser?'Recebimentos':'Contribuições','Secret Life','Pagamentos',advertiser?'Repasses':'Recarga']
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
    let operating
    if(admin){
      try{operating=await read('operating_mode')}catch{operating=null}
      if(!page.isConnected)return
      mode.textContent='Modo operacional • '+(operating==='simulation'?'Simulação':
        operating==='production'?'Produção':'Indisponível')
    }
    const locked=!lab||status?.suspended!==false||(admin&&operating!=='simulation')
    const heading=t=>el(page,'h3',t)
    const note=t=>el(page,'p',t)
    const action=(label,fn,fields={},prepare=x=>x,blocked=locked)=>{
      const box=el(page,'details')
      el(box,'summary',label)
      if(blocked)el(box,'p',locked?'Disponível apenas com o simulador local operacional.':'Operação indisponível no estado atual.')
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
    async function checkout(plans){
      const catalog=await call('sc_public_payment_methods')
      const sandbox=catalog.some(r=>r.provider_id==='simulator'&&r.method==='sandbox')
      if(!sandbox)return note('Checkout indisponível. O método de simulação não está habilitado no provedor principal.')
      const options=plans?.filter(p=>['basico','premium'].includes(p.tier)&&p.period_days>=30&&p.active!==false&&p.price_cents!=null)
      const choices=Object.create(null)
      if(plans){
        options.forEach(({tier,period_days},i)=>{choices[i]=tiers[tier]+' • '+period_days+' dias'})
      }else{
        note('A recarga avulsa usa o valor informado, sem desconto ou bônus.')
        const key=crypto.randomUUID()
        action('Simular recarga','sc_my_checkout_simulate',{amount_cents:'number'},
          a=>({...a,purpose:'wallet_topup',idempotency_key:key}))
        for(const pack of await call('sc_public_credit_packages'))choices[pack.slug]=pack.label
      }
      if(!Object.keys(choices).length)return note(plans?'Nenhuma assinatura configurada.':'Nenhum pacote disponível.')
      const box=el(page,'details')
      el(box,'summary',plans?'Simular assinatura':'Simular pacote de créditos')
      const fields=plans?{option:choices}:{package_slug:choices}
      let revision=0
      const entry=form(box,'Consultar cotação',{...fields,discount_code:'text?'},async({option,...values})=>{
        const current=++revision
        review.replaceChildren()
        const args={purpose:plans?'subscription':'wallet_topup',...values}
        if(plans){
          const {tier,period_days}=options[option]
          Object.assign(args,{tier,period_days})
        }
        const owner=(await client.auth.getUser()).data?.user?.id
        if(!owner)throw new FinancialError('SESSION')
        const [quote]=await call('sc_my_checkout_quote',args,owner)
        if(current!==revision||!page.isConnected)return
        const keys=['list_cents','discount_cents','final_cents']
        if(!plans)keys.push('credit_cents')
        if(!quote||quote.currency!=='BRL'||quote.final_cents<=0||
          keys.some(k=>!Number.isSafeInteger(quote[k])||quote[k]<0))throw new FinancialError('UNAVAILABLE')
        cards(review,[quote],keys.join(' '))
        if(values.discount_code&&!quote.discount_id)el(review,'p','Código sem desconto aplicável a este item.')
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
      },locked)
      const review=el(box,'div')
      entry.oninput=()=>{revision++;review.replaceChildren()}
    }
    const rate=()=>report('Tarifa vigente por minuto',()=>call('sc_my_live_minute_rate'),'rate_cents_per_minute active commission_bps')
    const pricing=async()=>{
      heading('Comparar planos')
      const rows=await call('sc_public_pricing')
      cards(page,(admin?Object.keys(tiers):['basico','premium']).flatMap(tier=>{
        const options=rows.filter(r=>r.tier===tier&&(admin||r.period_days>=30)&&r.price_cents!=null&&r.active!==false)
        return options.length?options:[{tier,period_days:'—',price_cents:null}]
      }),'tier period_days price_cents')
      note('Preços ausentes não estão configurados. Contratação real indisponível.')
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
          action('Simular preço e vigência','sc_admin_set_pricing',{tier:tiers,period_days:'number',price_cents:'number',currency:{BRL:'BRL'},active:'checkbox'})
          await refresh({})
          await pricing()
          break
        }
        case 'Comercial': {
          await report('Simulado e real por origem',()=>read('financial_segregation_report'),'origin metric item_count amount_cents')
          campaign(page)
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
          note('Níveis de 1 a 10 e posições de 1 a 20. Alterar o mapa preserva os contratos já posicionados.')
          action('Mapear nível para posição','sc_admin_set_featured_level_position',{level:'number',position:'number',active:'checkbox'})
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
          await report('Regra vigente',()=>call('sc_my_withdrawal_rules'),'min_withdrawal_cents fee_bps active','Regra neutra ou indisponível.')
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
          note('As contribuições em dinheiro dependem da disponibilidade na transmissão.')
          action('Simular comissão','sc_admin_set_commission_rule',{scope:{gift:'Presentes anteriores',live_minute:'Transmissões',payout:'Repasses'},commission_bps:'number',active:'checkbox'})
          heading('Secret Life privado')
          action('Simular tarifa','sc_admin_set_live_billing',{rate_cents_per_minute:'number',active:'checkbox'})
          await rate()
          note('Alterações comerciais aguardam aprovação de Max.')
          break
        case 'Repasses': {
          if(!admin){
            const [balance]=await call('sc_my_payout_overview')
            cards(page,[balance],'available_cents pending_cents eligible_cents','',true)
            note('Pix em conta de sua titularidade verificada. Prazo de até dois dias úteis após aprovação.')
            let rule
            try{[rule]=await call('sc_my_withdrawal_rules')}catch{rule=null}
            const ready=rule?.active===true&&Number.isSafeInteger(rule.min_withdrawal_cents)&&
              rule.min_withdrawal_cents>0&&rule.fee_bps===0
            if(ready){
              cards(page,[rule],'min_withdrawal_cents')
            }else note('Regras de saque indisponíveis. Aguarde a confirmação do mínimo e das tarifas.')
            const blocked=!ready||balance.has_pending_request!==false||!(balance.eligible_cents>=rule.min_withdrawal_cents)
            if(balance.has_pending_request)note('Já existe uma solicitação pendente.')
            else if(ready&&blocked)note('Saldo elegível abaixo do mínimo para saque.')
            const request=action('Solicitar repasse','sc_my_request_payout',{amount_cents:'number'},a=>a,locked||blocked)
            if(ready)request.elements.amount_cents.min=rule.min_withdrawal_cents
            request.elements.amount_cents.max=balance.eligible_cents
            await report('Acompanhamento de repasses',()=>call('sc_my_payouts',{limit:200}),payouts)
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
          action('Simular transferência','sc_admin_simulate_transfer',{advertiser_id:'text',amount_cents:'number',mark_paid:'checkbox'},a=>a,locked||!transfers)
          action('Criar repasse','sc_admin_create_payout',{advertiser_id:'text',period_start:'date',period_end:'date',gross_cents:'number',commission_cents:'number'},a=>({...a,provider:'simulator'}),locked||!transfers)
          note('Confirme apenas repasses cuja transferência simulada foi verificada.')
          action('Marcar como pago','sc_admin_mark_payout_paid',{payout_id:'text'})
          await refresh({})
          break
        }
        case 'Estornos': {
          heading('Estornos e chargebacks')
          const rows=await read('refunds_and_chargebacks',{since})
          note('Valor solicitado e montante efetivamente recuperado da carteira.')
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
          note('Alterações valem apenas para novas operações. O secundário não assume cobranças automaticamente.')
          const features={charge:'Cobrança',query:'Consulta',webhook:'Webhook',refund:'Estorno',split:'Divisão',transfer:'Transferência'}
          const rows=await read('payment_providers_list')
          if(!rows.length)note('Nenhum provedor cadastrado.')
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
        case 'Carteira':
        case 'Secret Life': {
          const live=title==='Secret Life'
          if(live)await rate()
          if(!live){
            await report('Carteira digital',async()=>[{total_cents:await call('sc_wallet_balance')}],'total_cents','',true)
            balanceBreakdown(page)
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
          if(advertiser){
            await report('Assinatura atual',()=>call('sc_my_plan'),'effective_tier '+plan,'Sem assinatura.')
            action('Cancelar renovação','sc_cancel_my_plan')
            campaign(page)
            featured(page)
            await report('Meus contratos de Destaque',()=>call('sc_my_featured_contracts'),
              'id featured_level period_slug valid_from valid_until placed_position')
            await report('Quotas de mídia',()=>call('sc_my_media_quota_status'),'media_type used max_allowed')
            await pricing()
          }else{
            await report('Assinatura atual',()=>call('sc_my_plan'),'effective_tier '+plan,'Sem assinatura.')
            action('Cancelar renovação','sc_cancel_my_plan')
            await pricing()
            history('Histórico de pagamentos e assinaturas','payments',payments)
          }
          break
        case 'Recebimentos':
          history('Presentes recebidos','received','created_at price_cents platform_fee_cents')
          note('Consulte os recebimentos líquidos de transmissões na aba Secret Life. A comissão individual de cada minuto não está disponível.')
          break
        case 'Contribuições':
          contributions(page)
          history('Histórico de presentes anteriores','sent','created_at price_cents')
          break
        case 'Pagamentos':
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
