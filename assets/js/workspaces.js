/* Secret Company V4 — independent authenticated workspaces. */
(function(){
'use strict';
const specs={
 assinante:{title:'Painel do assinante',subtitle:'Sua experiência e privacidade',sections:[['inicio','Visão geral'],['conta','Dados pessoais'],['verificacao','Verificação de identidade e maioridade'],['favoritos','Favoritos'],['busca','Explorar acompanhantes'],['mensagens','Mensagens'],['live','Secret Life'],['avisos','Notificações'],['privacidade','Privacidade e segurança'],['suporte','Central de ajuda']]},
 anunciante:{title:'Painel do acompanhante',subtitle:'Meu Estúdio · Perfil e publicações',sections:[['inicio','Visão geral'],['perfil','Meu anúncio'],['galeria','Fotos, vídeos e áudios'],['verificacao','Verificação e documentos'],['live','Secret Life Studio'],['contatos','Mensagens e contatos'],['estatisticas','Estatísticas'],['privacidade','Privacidade e bloqueios'],['avisos','Notificações'],['revisoes','Solicitações e revisões'],['suporte','Suporte']]},
 admin:{title:'Central administrativa',subtitle:'Cadastros e moderação',sections:[['inicio','Visão geral'],['anuncios','Fila de aprovação'],['aprovados','Perfis aprovados'],['identidade','Documentos para revisar'],['midias','Mídias em análise'],['denuncias','Denúncias e recursos']]}
};
for(const spec of Object.values(specs))spec.sections.push(['financeiro','Financeiro']);
specs.admin.sections.push(['provedores','Provedores de pagamento']);
let financeHost;
function resetFinance(){
 financeHost?.remove();
 financeHost=null;
}
specs.admin.sections.push(['auditoria','Auditoria operacional']);
const notes={
 favoritos:'Suas listas privadas de perfis favoritos ficarão disponíveis aqui após a integração de dados.',
 busca:'Explore anúncios publicados e verificados no catálogo público.',
 mensagens:'Suas conversas com acompanhantes.',
 live:'Acesso às salas públicas e solicitações privadas, sujeito à verificação de idade e às permissões.',
 avisos:'Central de notificações e preferências de recebimento.',
 privacidade:'Gerencie sua senha, sessões e preferências de privacidade.',
 suporte:'Canal de suporte e acompanhamento de solicitações.',
 contatos:'Conversas recebidas dos assinantes.',
 estatisticas:'Indicadores de visualizações e contatos serão exibidos quando houver dados reais.',
 revisoes:'Acompanhe o resultado das revisões e solicitações do seu anúncio.',
 relatorios:'Relatórios operacionais serão exibidos após a integração dos indicadores reais.',
 config:'Configurações administrativas serão liberadas por permissão específica.',
 seguranca:'Registros de auditoria e controles de acesso da equipe.',
 sistema:'Estado dos serviços e integrações, sujeito à conexão com monitoramento.'
};
const shortcuts={
 anunciante:[
  ['Preparar meu anúncio',['Dados e apresentação','Crie o anúncio e revise as informações.','Meu anúncio','perfil'],['Fotos, vídeos e áudios','Envie mídias para avaliação.','Galeria','galeria'],['Verificação de identidade','Confirme os documentos exigidos.','Verificação','verificacao']],
  ['Meu estúdio e revisões',['Secret Life Studio','Gerencie suas transmissões.','Abrir estúdio','live'],['Solicitações e revisões','Acompanhe o resultado do cadastro.','Ver revisões','revisoes'],['Estatísticas','Acompanhe publicações e conversas.','Ver dados','estatisticas']]
 ],
 assinante:[
  ['Acesso rápido',['Meus favoritos','Consulte os perfis que você salvou.','Ver favoritos','favoritos'],['Secret Life','Transmissões disponíveis ao vivo.','Ao vivo','live'],['Mensagens','Acesse suas conversas.','Abrir','mensagens']],
  ['Minha conta',['Dados pessoais','Confira as informações cadastradas.','Gerenciar','conta'],['Verificação de identidade','Consulte a situação da sua verificação.','Verificar','verificacao'],['Privacidade e segurança','Senha e preferências de acesso.','Acessar','privacidade']]
 ]
};
function node(parent,tag,text,cls){
 const element=document.createElement(tag);
 if(text)element.textContent=text;
 if(cls)element.className=cls;
 parent.append(element);return element;
}
function overview(role,home,metrics){
 home.replaceChildren();
 const cards=node(home,'div',null,'sc-v4-stats');
 for(const [label,value,hint] of metrics){
  const card=node(cards,'div');
  if(role==='anunciante')node(card,'b',label);
  node(card,'strong',String(value));
  if(role==='assinante')node(card,'b',label);
  node(card,'small',hint);
 }
 const columns=node(home,'div',null,'sc-overview-groups');
 for(const [heading,...items] of shortcuts[role]){
  const group=node(columns,'div',null,'sc-overview-box');
  node(group,'h3',heading);
  for(const [label,hint,button,id] of items){
   const row=node(group,'div',null,'sc-overview-row');
   const info=node(row,'div');
   node(info,'b',label);node(info,'small',hint);
   action(row,button,()=>select(role,id));
  }
 }
 return cards;
}
function make(role){
 const spec=specs[role],root=document.createElement('section');root.id='scPanel-'+role;root.className='sc-v4-panel auth-hidden';root.setAttribute('aria-label',spec.title);
 const header=document.createElement('div');header.className='sc-v4-header';
 const heading=document.createElement('div');const h=document.createElement('h1');h.textContent=spec.title;const p=document.createElement('p');p.textContent=spec.subtitle;heading.append(h,p);
 const links=document.createElement('div');links.className='sc-v4-headerlinks';const home=document.createElement('a');home.href='#inicio';home.className='sc-nav-action';home.textContent='Voltar';home.setAttribute('aria-label','Voltar ao site');const logout=document.createElement('button');logout.type='button';logout.textContent='Sair';logout.onclick=()=>window.logoutSecretCompany?.();links.append(home,logout);header.append(heading,links);
 const layout=document.createElement('div');layout.className='sc-v4-layout';const nav=document.createElement('nav');nav.className='sc-v4-sidebar';nav.setAttribute('aria-label','Menu '+spec.title);const content=document.createElement('div');content.className='sc-v4-content';
 const picker=node(layout,'select',null,'sc-section-picker');
 picker.setAttribute('aria-label','Seção do painel');
 picker.onchange=()=>select(role,picker.value);
 for(const [id,label] of spec.sections){
  picker.add(new Option(label,id));
  const button=document.createElement('button');button.type='button';button.textContent=label;button.dataset.section=id;button.addEventListener('click',()=>select(role,id));nav.append(button);
  const section=document.createElement('section');section.className='sc-v4-section';section.dataset.section=id;section.hidden=true;const title=document.createElement('h2');title.textContent=label;section.append(title);
  if(id==='inicio')node(section,'p',{assinante:'Gerencie sua área pessoal.',anunciante:'Acompanhe a situação do seu anúncio.',admin:'Área restrita à equipe autorizada.'}[role],'sc-overview-intro');
  const slot=document.createElement('div');slot.className='sc-v4-slot';slot.dataset.slot=id;section.append(slot);content.append(section);
 }
 layout.append(nav,content);root.append(header,layout);document.querySelector('main')?.append(root);return root;
}
function select(role,id){
 if(role==='anunciante'&&document.getElementById('scPanel-anunciante')?.classList.contains('auth-hidden'))return;
 const root=document.getElementById('scPanel-'+role);if(!root)return;
 root.querySelector('.sc-section-picker').value=id;
 root.querySelectorAll('.sc-v4-sidebar button').forEach(b=>{const active=b.dataset.section===id;b.classList.toggle('active',active);b.setAttribute('aria-current',active?'page':'false')});
 root.querySelectorAll('.sc-v4-section').forEach(s=>s.hidden=s.dataset.section!==id);
 if(role==='anunciante'){
  if(id==='galeria'){
   const slot=root.querySelector('[data-slot="galeria"]');
   slot.querySelector('[data-requests]')?.remove();
   const parent=node(slot,'div');parent.dataset.requests='';
   import('./private-gallery.js?v=38-31').then(({galleryRequests})=>{
    if(parent.isConnected)return galleryRequests(parent,window.scClient);
   }).catch(()=>{parent.textContent='Solicitações indisponíveis.'});
  }
  if(id==='live')window.scLoadLiveStudio?.();
  else window.scCloseLiveStudio?.();
 }
 if(id==='verificacao'){
  move('scVerificationPanel',role,id);
  scProntoPanel(role);
  loadVerificationStatus();
 }
 if(role==='admin'&&id==='auditoria')loadAdminAudit();
 const slot=root.querySelector('[data-slot="'+id+'"]');
 resetFinance();
 if(slot&&(id==='financeiro'||id==='provedores')){
  const host=financeHost=document.createElement('div');
  host.className='sc-fin';
  host.textContent='Carregando financeiro…';
  slot.replaceChildren(host);
  import('./financial-panels.js?v=38-39').then(async module=>{
   if(role==='admin')await scRequireReviewAccess();
   if(host.isConnected)await module.mount(host,window.scClient,role,id);
  }).catch(()=>{host.textContent='Financeiro indisponível. Verifique a sessão e o acesso.'});
  return;
 }
 if(slot&&!slot.hasChildNodes()){const text=document.createElement('p');text.textContent=notes[id]||'Esta seção está preparada para integração com dados e operações reais.';slot.append(text)}
}
// Contador ao lado do nome da seção, no menu lateral e no seletor do celular.
function badge(role,id,count){
 const root=document.getElementById('scPanel-'+role),label=specs[role].sections.find(section=>section[0]===id)?.[1];
 if(!root||!label)return;
 const text=count>0?label+' ('+(count>99?'99+':count)+')':label;
 const button=root.querySelector('.sc-v4-sidebar button[data-section="'+id+'"]');
 const option=[...root.querySelector('.sc-section-picker').options].find(item=>item.value===id);
 if(button)button.textContent=text;
 if(option)option.textContent=text;
}
window.scV4Badge=badge;
const chatSection=role=>role==='anunciante'?'contatos':'mensagens';
async function refreshUnread(client,role){
 const [notices,conversations]=await Promise.all([client.rpc('sc_unread_notification_count'),client.rpc('sc_my_conversations')]);
 if(document.getElementById('scPanel-'+role)?.classList.contains('auth-hidden'))return;
 if(!notices.error)badge(role,'avisos',Number(notices.data)||0);
 if(conversations.error)return;
 badge(role,chatSection(role),conversations.data.reduce((sum,row)=>sum+Number(row.unread),0));
 const host=document.querySelector('#scPanel-'+role+' [data-slot="'+chatSection(role)+'"]');
 let unknown=false;
 for(const row of conversations.data){
  const title=host?.querySelector('details[data-conversation="'+row.id+'"] > summary');
  if(title)threadTitle(title,row);else unknown=true;
 }
 return unknown;
}
function threadTitle(title,row){
 const unread=Number(row.unread);
 title.textContent=title.dataset.name+(row.last_message_at?' · '+new Date(row.last_message_at).toLocaleString('pt-BR',{dateStyle:'short',timeStyle:'short'}):'')+(unread?' · '+unread+(unread===1?' nova':' novas'):'');
 title.style.fontWeight=unread?'700':'';
}
async function readConversation(client,id,host){
 const {error}=await client.rpc('sc_mark_conversation_read',{p_conversation_id:id});
 const role=host.closest('.sc-v4-panel')?.id.replace('scPanel-','');
 if(!error&&role)await refreshUnread(client,role);
}
function move(id,role,section){
 const el=document.getElementById(id),slot=document.querySelector('#scPanel-'+role+' [data-slot="'+section+'"]');
 if(el&&slot)slot.append(el);
}
function addMfaPanel(){
 const root=document.getElementById('scPanel-admin');if(!root)return;
 const box=document.createElement('section');box.id='scMfaSetup';box.className='sc-v4-mfa auth-hidden';box.setAttribute('aria-label','Verificação administrativa');
 const h=document.createElement('h2');h.textContent='Verificação em duas etapas';const desc=document.createElement('p');desc.textContent='Para acessar a administração, valide um aplicativo autenticador (TOTP). O código é exigido em cada nova sessão administrativa.';
 const start=document.createElement('button');start.type='button';start.textContent='Configurar autenticador';
 const qr=document.createElement('div');qr.id='scMfaQr';const label=document.createElement('label');label.textContent='Código de seis dígitos';
 const input=document.createElement('input');input.id='scMfaCode';input.type='text';input.inputMode='numeric';input.pattern='[0-9]{6}';input.maxLength=6;input.autocomplete='one-time-code';
 const verify=document.createElement('button');verify.type='button';verify.textContent='Verificar código';const result=document.createElement('p');result.id='scMfaStatus';result.setAttribute('role','status');
 let factorId=null;
 function resetMfa(){
  factorId=null;input.value='';qr.replaceChildren();result.textContent='';
 }
 window.addEventListener('sc:session-ended',resetMfa);
 start.onclick=async()=>{
  start.disabled=true;result.textContent='Preparando autenticador…';
  try{
   const {data,error}=await window.scClient.auth.mfa.enroll({factorType:'totp',friendlyName:'Secret Company Admin'});
   if(error)throw error;factorId=data.id;qr.replaceChildren();
   if(data.totp?.qr_code){const img=document.createElement('img');img.src=data.totp.qr_code;img.alt='QR Code para configurar aplicativo autenticador';img.style.maxWidth='210px';qr.append(img)}
   if(data.totp?.secret){const p=document.createElement('p');p.textContent='Chave manual: '+data.totp.secret;qr.append(p)}
   result.textContent='Configure seu aplicativo autenticador e digite o código gerado.';
  }catch(e){result.textContent=e.message||'Não foi possível configurar MFA.'}
  finally{start.disabled=false}
 };
 verify.onclick=async()=>{
  if(!/^[0-9]{6}$/.test(input.value)){result.textContent='Informe seis dígitos.';return}
  verify.disabled=true;result.textContent='Validando…';
  try{
   const client=window.scClient;
   let id=factorId;
   if(!id){const {data,error}=await client.auth.mfa.listFactors();if(error)throw error;id=data.totp?.find(f=>f.status==='verified')?.id}
   if(!id)throw new Error('Configure primeiro o autenticador.');
   const {data:challenge,error:challengeError}=await client.auth.mfa.challenge({factorId:id});
   if(challengeError)throw challengeError;
   const {error}=await client.auth.mfa.verify({factorId:id,challengeId:challenge.id,code:input.value});
   if(error)throw error;
   resetMfa();
   result.textContent='Segundo fator validado. Abrindo painel…';
   window.dispatchEvent(new Event('sc:mfa-verified'));
  }catch(e){result.textContent=e.message||'Código inválido.'}
  finally{verify.disabled=false}
 };
 box.append(h,desc,start,qr,label,input,verify,result);
 root.prepend(box);
}
window.scV4ShowMfa=function(){const root=document.getElementById('scPanel-admin');if(!root)return;show('admin');root.querySelector('.sc-v4-layout')?.classList.add('auth-hidden');root.querySelector('#scMfaSetup')?.classList.remove('auth-hidden')};
window.scV4HideMfa=function(){const root=document.getElementById('scPanel-admin');root?.querySelector('.sc-v4-layout')?.classList.remove('auth-hidden');root?.querySelector('#scMfaSetup')?.classList.add('auth-hidden')};
const line=(parent,value)=>{const p=document.createElement('p');p.textContent=value;parent.append(p);return p};
 const action=(parent,label,fn)=>{const b=document.createElement('button');b.type='button';b.className='sc-v4-action';b.textContent=label;b.onclick=fn;parent.append(b);return b};
const subscriptions=new Map();
function stopSubscriptions(root){
 for(const [host,stop] of subscriptions){
  if(root.contains(host)||!host.isConnected){stop();subscriptions.delete(host)}
 }
}
async function loadNotifications(client,user,pref){
 if(!pref.isConnected)return;
 const run=Symbol();pref.noticeRun=run;
 const loading=pref.querySelector('[data-notifications-loading]')||line(pref,'Carregando notificações…');
 const role=pref.closest('.sc-v4-panel').id.replace('scPanel-','');
 const labels={live_request_new:'Novo pedido de sala privada',contribution_received:'Contribuição recebida',campaign_ending:'Seu acesso promocional está terminando',subscription_expiring:'Sua assinatura está perto de vencer',subscription_expired:'Sua assinatura venceu',private_gallery_request:'Novo pedido de galeria privada',private_gallery_decision:'Pedido de galeria privada atualizado',message:'Nova mensagem',application_decision:'Cadastro analisado',media_decision:'Mídia analisada',identity_decision:'Verificação analisada',moderation_case_resolution:'Moderação concluída',appeal_decision:'Recurso analisado',support_reply:'Resposta do suporte',live_request_decision:'Solicitação de sala atualizada',listing_status_change:'Anúncio atualizado',report_resolved:'Denúncia analisada'};
 const target={message:chatSection(role),live_request_new:'live',live_request_decision:'live',private_gallery_request:'galeria',support_reply:'suporte',contribution_received:'financeiro',campaign_ending:'financeiro',subscription_expiring:'financeiro',subscription_expired:'financeiro',application_decision:'revisoes',media_decision:'galeria',listing_status_change:'revisoes',moderation_case_resolution:'revisoes',appeal_decision:'revisoes',identity_decision:'verificacao'};
 const response=await client.rpc('sc_my_notifications',{p_limit:40,p_offset:0,p_unread_only:false});
 const modern=!response.error&&Array.isArray(response.data)&&response.data.every(item=>item.id&&typeof item.kind==='string');
 const notifications=modern?response:await client.from('sc_subscriber_notifications').select('id,title,body,read_at,created_at').eq('user_id',user.id).order('created_at',{ascending:false}).limit(40);
 if(!pref.isConnected||pref.noticeRun!==run)return;
 loading.remove();
 pref.querySelector('[data-notice-list]')?.remove();
 const list=node(pref,'div');list.dataset.noticeList='';
 if(notifications.error)line(list,'Não foi possível carregar notificações.');
 else if(!notifications.data?.length)line(list,'Nenhuma notificação recebida.');
 else{
 if(modern&&notifications.data.some(item=>!item.read_at))action(list,'Marcar todas como lidas',async event=>{
  const button=event.currentTarget;button.disabled=true;
  const {error}=await client.rpc('sc_mark_all_notifications_read');
  if(error){button.disabled=false;line(list,'Não foi possível marcar as notificações.').setAttribute('role','alert');return}
  await Promise.all([loadNotifications(client,user,pref),refreshUnread(client,role)]);
 });
 for(const item of notifications.data){
  const card=node(list,'div',null,'sc-v4-listing'),info=node(card,'div');
  node(info,'strong',modern?labels[item.kind]||'Atualização da conta':item.title);
  if(!modern)line(info,item.body);
  if(modern&&item.kind==='private_gallery_request')line(info,'Consulte as solicitações na Galeria.');
  if(modern&&item.kind==='private_gallery_decision')line(info,({accept:'Acesso autorizado',decline:'Pedido recusado',revoke:'Acesso revogado'})[item.payload?.action]||'Consulte a galeria do perfil.');
  if(modern&&item.payload?.ends_at)line(info,(item.kind==='subscription_expired'?'Venceu em ':'Vence em ')+new Date(item.payload.ends_at).toLocaleDateString('pt-BR'));
  if(item.created_at)line(info,new Date(item.created_at).toLocaleString('pt-BR'));
  const section=modern&&target[item.kind];
  if(section&&specs[role].sections.some(entry=>entry[0]===section))action(card,'Abrir',()=>{
   if(!item.read_at)client.rpc('sc_mark_notification_read',{p_id:item.id}).then(()=>{refreshUnread(client,role);loadNotifications(client,user,pref)});
   select(role,section);
  });
  if(!item.read_at)action(card,'Marcar como lida',async event=>{
   const button=event.currentTarget;button.disabled=true;
   const {error}=modern?await client.rpc('sc_mark_notification_read',{p_id:item.id}):
    await client.from('sc_subscriber_notifications').update({read_at:new Date().toISOString()}).eq('id',item.id).eq('user_id',user.id);
   if(!error){button.remove();refreshUnread(client,role)}
   else{line(card,'Não foi possível marcar a notificação.');button.disabled=false}
  });
 }
 }
 if(!subscriptions.has(pref))subscriptions.set(pref,subscribeRealtime(client,user,null,null,async notice=>{
  loadNotifications(client,user,pref);
  const id=notice?.kind==='message'&&notice.payload?.conversation_id;
  const host=document.querySelector('#scPanel-'+role+' [data-slot="'+chatSection(role)+'"]');
  const open=host?.querySelector('details[open]');
  if(id&&open?.dataset.conversation===id&&!host.closest('.sc-v4-section').hidden)return readConversation(client,id,open);
  // Conversa nova: remonta a lista, sem interromper uma conversa aberta.
  if(await refreshUnread(client,role)&&id&&!open)loadConversations(client,user,host.querySelector('[data-conversations]')||host,role==='anunciante'?'advertiser_id':'subscriber_id');
 }));
}
let channelRun=0;
function subscribeRealtime(client,user,conversationId,onMessage,onNotification){
 if(!client?.channel||!user)return ()=>{};
 const run=++channelRun;
 const channels=[];
 if(conversationId){
  const channel=client.channel('sc-v30-conversation-'+conversationId+'-'+run).on('postgres_changes',{event:'INSERT',schema:'public',table:'sc_conversation_messages',filter:'conversation_id=eq.'+conversationId},payload=>onMessage?.(payload.new));
  channel.subscribe();channels.push(channel);
 }
 if(onNotification){
  const notice=client.channel('sc-v30-notifications-'+user.id+'-'+run).on('postgres_changes',{event:'INSERT',schema:'public',table:'sc_notifications',filter:'user_id=eq.'+user.id},payload=>onNotification?.(payload.new));
  notice.subscribe();channels.push(notice);
 }
 return ()=>channels.forEach(channel=>client.removeChannel?.(channel));
}
window.scV30SubscribeRealtime=subscribeRealtime;

window.scRecoverySupport=async (slot,owner)=>{
 const client=window.scClient;
 const {data,error}=await client.auth.getUser();
 if(error||data.user?.id!==owner||!slot.isConnected)throw Error();
 return loadSupport(client,data.user,slot,'advertiser',true);
};
async function loadSupport(client,user,ticketSlot,sourceRole,recovery=false){
ticketSlot.replaceChildren();line(ticketSlot,'Envie uma solicitação à equipe. Não inclua documentos, senhas ou informações financeiras.');
 const subject=document.createElement('input');subject.setAttribute('aria-label','Assunto da solicitação');subject.placeholder='Assunto (3 a 120 caracteres)';subject.maxLength=120;subject.className='sc-v4-field';
 const message=document.createElement('textarea');message.setAttribute('aria-label','Descrição da solicitação');message.placeholder='Descreva sua solicitação (10 a 3000 caracteres)';message.maxLength=3000;message.rows=5;message.className='sc-v4-field';ticketSlot.append(subject,message);
 const ticketFeedback=line(ticketSlot,'');
 ticketFeedback.setAttribute('role','status');
 const submit=action(ticketSlot,'Enviar solicitação',async()=>{const sub=subject.value.trim(),msg=message.value.trim();if(sub.length<3||msg.length<10){ticketFeedback.textContent='Informe assunto e mensagem válidos.';return}submit.disabled=true;const {error}=await client.from('sc_subscriber_tickets').insert({user_id:user.id,subject:sub,message:msg,source_role:sourceRole});submit.disabled=false;ticketFeedback.textContent=error?'Falha ao enviar solicitação.':'Solicitação registrada.';if(!error&&!recovery)await loadSupport(client,user,ticketSlot,sourceRole);if(!error&&recovery){subject.value='';message.value=''}});
 if(recovery)return;
 const tickets=await client.from('sc_subscriber_tickets').select('id,subject,message,status,created_at').eq('user_id',user.id).order('updated_at',{ascending:false}).limit(40);
 if(tickets.error)line(ticketSlot,'Não foi possível carregar seu histórico.');
 else if(!tickets.data?.length)line(ticketSlot,'Nenhuma solicitação anterior.');
 else for(const item of tickets.data)loadSupportTicket(client,ticketSlot,item,()=>loadSupport(client,user,ticketSlot,sourceRole));
}
function loadSupportTicket(client,parent,item,reload){
 const wrap=document.createElement('div');parent.append(wrap);
 line(wrap,item.subject+' — '+({awaiting_reply:'Aguardando resposta',answered:'Respondida'}[item.status]||item.status));
 const body=document.createElement('div');body.hidden=true;wrap.append(body);
 action(wrap,'Ver conversa',async()=>{
  if(!body.hidden){body.hidden=true;return}
  body.hidden=false;body.replaceChildren();line(body,'Carregando…');
  const thread=await client.from('sc_subscriber_ticket_messages').select('sender_role,body,created_at').eq('ticket_id',item.id).order('created_at',{ascending:true});
  body.replaceChildren();line(body,item.message);
  if(thread.error)line(body,'Não foi possível carregar a conversa.');
  else for(const m of thread.data)line(body,(m.sender_role==='staff'?'Equipe: ':'Você: ')+m.body);
  const textarea=document.createElement('textarea');textarea.setAttribute('aria-label','Responder ao chamado');textarea.maxLength=3000;textarea.rows=3;textarea.className='sc-v4-field';body.append(textarea);
  const feedback=line(body,'');feedback.setAttribute('role','status');
  action(body,'Enviar',async()=>{
   const value=textarea.value.trim();
   if(value.length<1){feedback.textContent='Escreva uma resposta.';return}
   const {error}=await client.from('sc_subscriber_ticket_messages').insert({ticket_id:item.id,sender_role:'requester',body:value});
   feedback.textContent=error?'Não foi possível enviar.':'Enviada. Seu chamado foi reaberto.';
   if(!error){textarea.value='';await reload()}
  });
 });
}

async function loadConversations(client,user,host,ownerColumn){
 stopSubscriptions(host);
 const companion=ownerColumn==='advertiser_id';
 const counterpart=companion?'subscriber_id':'advertiser_id';
 const role=companion?'Assinante':'Acompanhante';
 const result=await client.rpc('sc_my_conversations');
 const own=(result.data||[]).filter(row=>row[ownerColumn]===user.id);
 const conversations={error:result.error,data:own,count:result.error?null:own.length};
 host.replaceChildren();
 host.dataset.conversations='';
 const requested=window.scOpenConversation;
 if(conversations.error)line(host,'Não foi possível carregar suas conversas.');
 else if(!conversations.data.length)line(host,companion?'Nenhuma conversa recebida.':'Nenhuma conversa iniciada. Abra um anúncio publicado para começar.');
 else{
  const listings=companion?[]:(await client.from('sc_public_listings').select('id,stage_name').in('id',conversations.data.map(c=>c.listing_id))).data||[];
  const names=new Map(listings.map(x=>[x.id,x.stage_name]));
  for(const conversation of conversations.data){
   const thread=document.createElement('details');
   thread.className='sc-v4-thread';
   const title=document.createElement('summary');
   thread.dataset.conversation=conversation.id;
   title.dataset.name=names.get(conversation.listing_id)||role+' · '+conversation.id.slice(0,8);
   threadTitle(title,conversation);
   thread.append(title);
   const body=document.createElement('div');
   thread.append(body);
   host.append(thread);
   thread.addEventListener('toggle',()=>{
    if(thread.open)loadConversation(client,user,conversation,counterpart,role,body);
    else stopSubscriptions(body);
   });
   if(requested&&conversation.listing_id===requested&&!companion){window.scOpenConversation=null;thread.open=true}
  }
 }
 return conversations;
}

async function loadConversation(client,user,conversation,counterpart,role,host){
 host.replaceChildren();
 stopSubscriptions(host);
 const status=line(host,'Carregando mensagens…');
 status.setAttribute('role','status');
 const [history,block]=await Promise.all([
  client.from('sc_conversation_messages').select('sender_id,body,created_at')
   .eq('conversation_id',conversation.id).order('created_at',{ascending:false}).limit(100),
  client.from('sc_conversation_blocks').select('blocked_id')
   .eq('blocker_id',user.id).eq('blocked_id',conversation[counterpart]).maybeSingle()
 ]);
 if(!host.isConnected||!status.isConnected||!host.closest('details')?.open)return;
 if(history.error||block.error){
  status.textContent='Não foi possível carregar a conversa.';
  action(host,'Tentar novamente',()=>loadConversation(client,user,conversation,counterpart,role,host));
  return;
 }
 readConversation(client,conversation.id,host);
 status.textContent=block.data?'Você bloqueou esta conta.':history.data.length?'':'Nenhuma mensagem.';
 for(const msg of history.data.reverse()){
  const item=line(host,(msg.sender_id===user.id?'Você: ':role+': ')+msg.body);
  item.className='sc-v4-message';
  item.title=new Date(msg.created_at).toLocaleString('pt-BR');
 }
 const feedback=line(host,'');
 feedback.setAttribute('role','status');
 if(!block.data)subscriptions.set(host,subscribeRealtime(client,user,conversation.id,msg=>{
  if(!feedback.isConnected||msg?.conversation_id!==conversation.id||msg.sender_id!==conversation[counterpart])return;
  status.textContent='';
  const item=node(host,'p',role+': '+msg.body,'sc-v4-message');
  feedback.before(item);
 }));
 const reload=()=>loadConversation(client,user,conversation,counterpart,role,host);
 if(!block.data){
  const input=document.createElement('textarea');
  input.className='sc-v4-field';input.rows=2;input.maxLength=2000;
  input.setAttribute('aria-label','Mensagem');
  host.append(input);
  const send=action(host,'Enviar mensagem',async()=>{
   const body=input.value.trim();
   if(!body){feedback.textContent='Digite uma mensagem antes de enviar.';input.focus();return}
   send.disabled=true;
   const {error}=await client.from('sc_conversation_messages').insert({conversation_id:conversation.id,sender_id:user.id,body});
   if(!error)return reload();
   feedback.textContent='Não foi possível enviar a mensagem.';
   send.disabled=false;
  });
 }
 const toggle=action(host,block.data?'Desbloquear conta':'Bloquear conta',async()=>{
  if(!block.data&&!confirm('Bloquear esta conta?'))return;
  toggle.disabled=true;
  const peer=conversation[counterpart];
  const blocks=client.from('sc_conversation_blocks');
  const {error}=await (block.data
   ?blocks.delete().eq('blocker_id',user.id).eq('blocked_id',peer)
   :blocks.upsert({blocker_id:user.id,blocked_id:peer},{onConflict:'blocker_id,blocked_id',ignoreDuplicates:true}));
  if(!error)return reload();
  feedback.textContent='Não foi possível atualizar o bloqueio.';
  toggle.disabled=false;
 });
 action(host,'Denunciar conversa',async()=>{
  const reason=prompt('Descreva o motivo da denúncia (mínimo de 10 caracteres):')?.trim();
  if(reason===undefined)return;
  if(reason.length<10){feedback.textContent='Informe pelo menos 10 caracteres para denunciar.';return}
  const {error}=await client.from('sc_conversation_reports').insert({conversation_id:conversation.id,reporter_id:user.id,reason:reason.slice(0,1000)});
  feedback.textContent=error?'Não foi possível registrar a denúncia.':'Denúncia registrada.';
 });
}
// Ações de conta comuns ao assinante e ao acompanhante.
// Quem criou a conta antes dos termos em vigor aceita pelo painel; o uso não é interrompido.
async function termsNotice(client,user,home){
 const version=window.scTermsVersion;
 const {data,error}=await client.from('sc_terms_acceptances').select('version').eq('user_id',user.id).eq('version',version).maybeSingle();
 if(error||data||!home.isConnected)return;
 home.querySelector('[data-terms]')?.remove();
 const box=document.createElement('div');box.dataset.terms='';box.className='sc-overview-box';
 const text=node(box,'p','Leia e aceite os ');
 const link=(href,label)=>{const a=node(text,'a',label);a.href=href;a.target='_blank';a.rel='noopener'};
 link('/termos.html','Termos de Uso');text.append(' e a ');link('/privacidade.html','Política de Privacidade');text.append('.');
 action(box,'Li e aceito',async event=>{
  const button=event.currentTarget;button.disabled=true;
  const {error}=await client.rpc('sc_accept_terms',{p_version:version});
  if(error){button.disabled=false;line(box,'Não foi possível registrar o aceite. Tente novamente.').setAttribute('role','alert');return}
  box.replaceChildren();line(box,'Aceite registrado.').setAttribute('role','status');
 });
 home.prepend(box);
}
// Mesma preferência do assinante: vale para os avisos opcionais por e-mail.
async function noticePreference(client,user,box){
 const {data,error}=await client.from('sc_subscriber_preferences').select('notifications_enabled').eq('user_id',user.id).maybeSingle();
 const label=node(box,'label'),checkbox=node(label,'input');checkbox.type='checkbox';
 // Sem linha gravada, os avisos opcionais são enviados.
 checkbox.checked=data?.notifications_enabled!==false;checkbox.disabled=!!error;
 label.append(' Receber avisos opcionais por e-mail');
 const feedback=line(box,error?'Não foi possível carregar a preferência.':'Avisos sobre o plano e sobre análises da conta são sempre enviados.');feedback.setAttribute('role','status');
 checkbox.onchange=async()=>{
  checkbox.disabled=true;
  const {error}=await client.from('sc_subscriber_preferences').upsert({user_id:user.id,notifications_enabled:checkbox.checked,updated_at:new Date().toISOString()},{onConflict:'user_id'});
  checkbox.disabled=false;
  if(error)checkbox.checked=!checkbox.checked;
  feedback.textContent=error?'Não foi possível salvar.':'Preferência salva.';
 };
}
function accountActions(privacy,client,user,companion){
 const feedback=node(privacy,'p');feedback.setAttribute('role','status');
 action(privacy,'Encerrar outras sessões',async()=>{
  const {error}=await client.auth.signOut({scope:'others'});
  feedback.textContent=error?'Não foi possível encerrar as outras sessões.':'As sessões em outros aparelhos foram encerradas.';
 });
 action(privacy,'Alterar e-mail',async()=>{
  const email=prompt('Informe o novo e-mail. A troca só vale depois da confirmação pelo link enviado.')?.trim().toLowerCase();
  if(!email)return;
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)){feedback.textContent='Informe um e-mail válido.';return}
  const {error}=await client.auth.updateUser({email},{emailRedirectTo:location.origin+location.pathname+(companion?'#/acompanhante':'#/assinante')});
  feedback.textContent=error?'Não foi possível solicitar a troca de e-mail. Tente novamente mais tarde.':'Solicitação enviada. Confirme pelo link recebido por e-mail.';
 });
 action(privacy,'Exportar meus dados (JSON)',async event=>{
  const button=event.currentTarget;button.disabled=true;feedback.textContent='Preparando arquivo…';
  const owner=companion?'advertiser_id':'subscriber_id';
  const tables=[['perfil','member_profiles','user_id'],['preferencias','sc_subscriber_preferences','user_id'],['chamados','sc_subscriber_tickets','user_id'],['notificacoes','sc_notifications','user_id'],['aceites_dos_termos','sc_terms_acceptances','user_id'],['conversas','sc_conversations',owner],['mensagens','sc_conversation_messages',null],['solicitacoes_live','sc_live_private_requests',companion?'advertiser_id':'viewer_id'],
   ...(companion?[['cadastro','advertiser_applications','user_id'],['rascunho','advertiser_drafts','user_id'],['anuncio','sc_public_listings','advertiser_id','id,stage_name,displayed_age,city,state_code,neighborhood,bio,body_type,published,published_at,created_at,updated_at']]:[['favoritos'],['buscas','sc_subscriber_saved_searches','user_id']])];
  const archive={exported_at:new Date().toISOString(),account:{id:user.id,email:user.email},data:{}},errors=[];
  for(const [key,table,field,columns='*'] of tables){
   if(key==='favoritos'){
    const result=await catalogFavorites(client,user.id);
    if(result.error)errors.push(key);
    else archive.data[key]=result.data.map(row=>({listing_id:row.listing_id,created_at:row.favorited_at||row.created_at}));
    continue;
   }
   let query=client.from(table).select(columns);
   if(field)query=query.eq(field,user.id);
   else{
    const ids=(archive.data.conversas||[]).map(row=>row.id);
    if(!ids.length){archive.data[key]=[];continue}
    query=query.in('conversation_id',ids);
   }
   const {data,error}=await query.limit(1000);
   if(error)errors.push(key);else archive.data[key]=data||[];
  }
  button.disabled=false;
  if(errors.length){feedback.textContent='Exportação incompleta. Não foi possível carregar: '+errors.join(', ')+'.';return}
  feedback.textContent='Arquivo gerado.';
  const url=URL.createObjectURL(new Blob([JSON.stringify(archive,null,2)],{type:'application/json'}));
  const link=document.createElement('a');link.href=url;link.download='secret-company-meus-dados.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
 });
 action(privacy,'Solicitar exclusão da conta',async()=>{
  if(!confirm('Deseja registrar um pedido de exclusão? A exclusão não é imediata; a equipe avaliará retenções legais e segurança.'))return;
  const {error}=await client.from('sc_subscriber_tickets').insert({user_id:user.id,subject:'Solicitação de exclusão de conta e dados',message:'Solicito a exclusão da minha conta e dos meus dados pessoais, observadas as obrigações legais de retenção.',source_role:companion?'advertiser':'subscriber'});
  feedback.textContent=error?'Não foi possível registrar o pedido.':'Pedido registrado. Acompanhe a resposta no suporte.';
 });
}
let subscriberLoading=false,subscriberReload=false;
async function subscriberFeatures(){
 if(subscriberLoading){subscriberReload=true;return}subscriberLoading=true;
 try{await loadSubscriberFeatures()}catch(e){console.error('Subscriber panel refresh failed',e);const root=document.getElementById('scPanel-assinante');const home=root?.querySelector('[data-slot="inicio"]');if(home){const p=document.createElement('p');p.textContent='Não foi possível atualizar todos os dados. Tente novamente.';home.append(p)}}finally{subscriberLoading=false;if(subscriberReload){subscriberReload=false;subscriberFeatures()}}
}
async function loadSubscriberFeatures(){
 const root=document.getElementById('scPanel-assinante'),client=window.scClient;if(!root||!client)return;
 const slots=new Map([...root.querySelectorAll('[data-slot]')].map(el=>[el.dataset.slot,el]));
 const slot=id=>slots.get(id);
 const {data:{user}}=await client.auth.getUser();
 if(!slot('inicio').isConnected||root.classList.contains('auth-hidden'))return;
 if(!user){slot('inicio').textContent='Não foi possível consultar a conta.';return}
 const [favorites,preferences,requests]=await Promise.all([
  catalogFavorites(client,user.id),
  client.from('sc_subscriber_preferences').select('city,notifications_enabled').eq('user_id',user.id).maybeSingle(),
  client.from('sc_live_private_requests').select('id,status').eq('viewer_id',user.id)
 ]);
 function favoriteAction(card,id,desired){
  action(card,desired?'Favoritar':'Remover',async event=>{
   const button=event.currentTarget;button.disabled=true;
   try{
    await setCatalogFavorite(client,user.id,id,desired);
    if(button.isConnected)subscriberFeatures();
   }catch{line(card,'Não foi possível atualizar os favoritos.').setAttribute('role','alert')}
   finally{button.disabled=false}
  });
 }
 if(!slot('inicio').isConnected)return;
 const home=slot('inicio');
 const cards=overview('assinante',home,[
  ['Favoritos',favorites.error?'—':favorites.data.length,'Perfis salvos'],
  ['Conversas','…','Mensagens privadas'],
  ['Solicitações',requests.error?'—':requests.data.length,'Secret Life']
 ]);
 action(home,'Atualizar',subscriberFeatures).classList.add('sc-refresh-panel');
 termsNotice(client,user,home);
 const fav=slot('favoritos');fav.replaceChildren();
 if(favorites.error)line(fav,'Não foi possível carregar favoritos.');
 else if(!favorites.data?.length)line(fav,'Você ainda não salvou perfis favoritos.');
 else{
  const ids=favorites.data.map(x=>x.listing_id);
  const {data:listings,error}=await client.from('sc_public_listings').select('id,stage_name,city').eq('published',true).in('id',ids);
  if(error)line(fav,'Não foi possível carregar os anúncios favoritos.');
  else if(!listings?.length)line(fav,'Nenhum favorito disponível no catálogo.');
  else for(const item of listings){const card=document.createElement('div');card.className='sc-v4-listing';const a=document.createElement('a');a.href='#/perfil/'+item.id;a.textContent=item.stage_name+' · '+(item.city||'');card.append(a);favoriteAction(card,item.id,false);fav.append(card)}
 }
 const search=slot('busca');search.replaceChildren();
 const geography=document.createElement('a');geography.href='#explorar';geography.className='sc-v4-action';geography.textContent='Filtrar por estado, cidade e bairro';search.append(geography);
 const input=document.createElement('input');input.type='search';input.placeholder='Buscar nome ou cidade';input.setAttribute('aria-label','Buscar anúncios');search.append(input);
 const results=document.createElement('div');search.append(results);
 const {data:published,error:publishedError}=await client.from('sc_public_listings').select('id,stage_name,city,bio,advertiser_id').eq('published',true).order('published_at',{ascending:false}).limit(100);
 const render=()=>{results.replaceChildren();if(publishedError){line(results,'Não foi possível consultar o catálogo.');return}const q=input.value.trim().toLocaleLowerCase('pt-BR');const rows=(published||[]).filter(x=>(x.stage_name+' '+x.city).toLocaleLowerCase('pt-BR').includes(q));if(!rows.length)line(results,'Nenhum anúncio encontrado.');for(const item of rows){const card=document.createElement('div');card.className='sc-v4-listing';const a=document.createElement('a');a.href='#/perfil/'+item.id;a.textContent=item.stage_name+' · '+(item.city||'');card.append(a);action(card,'Mensagem',async()=>{const {data:existing,error:lookupError}=await client.from('sc_conversations').select('id').eq('subscriber_id',user.id).eq('listing_id',item.id).maybeSingle();if(lookupError){alert('Não foi possível abrir conversa.');return}if(!existing){const {error}=await client.from('sc_conversations').insert({subscriber_id:user.id,advertiser_id:item.advertiser_id,listing_id:item.id});if(error){alert('Não foi possível iniciar conversa.');return}}window.scOpenConversation=item.id;await subscriberFeatures();window.scV4Select?.('assinante','mensagens')});favoriteAction(card,item.id,true);results.append(card)}};input.addEventListener('input',render);render();
 const pref=slot('avisos');stopSubscriptions(pref);pref.replaceChildren();const checkbox=document.createElement('input');checkbox.type='checkbox';checkbox.checked=preferences.data?.notifications_enabled!==false;const label=document.createElement('label');label.append(checkbox,document.createTextNode(' Receber notificações quando disponíveis'));pref.append(label);const feedback=line(pref,'Preferência de notificações da sua conta.');
 feedback.setAttribute('role','status');
 if(preferences.error){
  checkbox.disabled=true;
  feedback.textContent='Não foi possível carregar a preferência. Atualize a visão geral.';
 }
 action(pref,'Salvar preferência',async()=>{const {error}=await client.from('sc_subscriber_preferences').upsert({user_id:user.id,notifications_enabled:checkbox.checked,updated_at:new Date().toISOString()},{onConflict:'user_id'});feedback.textContent=error?'Não foi possível salvar.':'Preferência salva com sucesso.'}).disabled=!!preferences.error;
 const saved=await client.from('sc_subscriber_saved_searches').select('id,query').eq('user_id',user.id).order('created_at',{ascending:false}).limit(30);
 const savedBox=document.createElement('div');search.append(savedBox);const savedTitle=document.createElement('h3');savedTitle.textContent='Buscas salvas';savedBox.append(savedTitle);
 if(saved.error)line(savedBox,'Não foi possível carregar buscas salvas.');
 else for(const item of saved.data||[]){const card=document.createElement('div');card.className='sc-v4-listing';action(card,item.query,()=>{input.value=item.query;render();input.focus()});action(card,'Excluir',async()=>{const {error}=await client.from('sc_subscriber_saved_searches').delete().eq('user_id',user.id).eq('id',item.id);if(error)line(card,'Não foi possível excluir a busca.').setAttribute('role','alert');else subscriberFeatures()});savedBox.append(card)}
 action(search,'Salvar esta busca',async()=>{const query=input.value.trim();if(!query||query.length>120){alert('Digite uma busca de até 120 caracteres.');return}const {error}=await client.from('sc_subscriber_saved_searches').insert({user_id:user.id,query});if(error)alert('Não foi possível salvar.');else subscriberFeatures()});
 await Promise.all([loadNotifications(client,user,pref),loadSupport(client,user,slot('suporte'),'subscriber')]);
 const privacy=slot('privacidade');privacy.replaceChildren();line(privacy,'Sua sessão é protegida pelo sistema de autenticação.');action(privacy,'Alterar senha por e-mail',()=>{location.href='/recuperar-senha.html'});action(privacy,'Encerrar sessão',()=>window.logoutSecretCompany?.());
 accountActions(privacy,client,user,false);
 const live=slot('live');live.replaceChildren();line(live,'Consulte as transmissões públicas e privadas disponíveis.');action(live,'Abrir Secret Life',()=>{location.hash='#ao-vivo'});const requestList=await client.from('sc_live_private_requests').select('id,status,created_at,requested_minutes').eq('viewer_id',user.id).order('created_at',{ascending:false}).limit(40);if(requestList.error)line(live,'Não foi possível carregar solicitações.');else if(!requestList.data?.length)line(live,'Nenhuma solicitação registrada.');else for(const request of requestList.data)line(live,new Date(request.created_at).toLocaleString('pt-BR')+' · '+request.requested_minutes+' min · '+({requested:'Aguardando resposta',accepted:'Aceita',declined:'Recusada',cancelled:'Cancelada',completed:'Concluída',expired:'Expirada'}[request.status]||request.status));
 const access=await client.rpc('sc_my_access_status')
 const canChat=access.data?.[0]?.can_use_internal_chat===true
 if(!canChat)slot('mensagens').textContent='Chat interno indisponível.'
 const convs=canChat?await loadConversations(client,user,slot('mensagens'),'subscriber_id'):{count:null};
 const conversationCount=cards.children[1]?.querySelector('strong');
 if(convs.count===0&&!convs.error)cards.children[1].querySelector('small').textContent='Nenhuma conversa aberta';
 if(conversationCount)conversationCount.textContent=convs.error?'—':String(convs.count??0);
 await refreshUnread(client,'assinante');
}
window.scSubscriberRefresh=subscriberFeatures;
const reviewLabels={draft:'Perfil salvo',submitted:'Enviado para análise',under_review:'Em análise',approved:'Aprovado',rejected:'Rejeitado'};
const applicationLabels={pending:'Em análise',approved:'Aprovado',rejected:'Não aprovado'};
const identityLabels={pending:'Pendente',under_review:'Em análise',approved:'Verificada',rejected:'Não verificada'};
let companionRefresh=0;

async function refreshCompanionOverview(includeOperations=false){
 const root=document.getElementById('scPanel-anunciante'),client=window.scClient;
 if(!root||!client||root.classList.contains('auth-hidden'))return;
 const refresh=++companionRefresh;
 const slot=id=>root.querySelector('[data-slot="'+id+'"]');
 const home=slot('inicio');
 const session=await client.auth.getUser();
 if(refresh!==companionRefresh)return;
 if(session.error||!session.data?.user){home.textContent='Não foi possível consultar a conta.';return}
 const user=session.data.user;
 const [draft,application,identity,publication]=await Promise.all([
  client.from('advertiser_drafts').select('stage_name,city,review_status').eq('user_id',user.id).maybeSingle(),
  client.from('advertiser_applications').select('status').eq('user_id',user.id).maybeSingle(),
  client.from('identity_verification_requests').select('status').eq('user_id',user.id).maybeSingle(),
  client.from('sc_public_listings').select('id',{count:'exact',head:true}).eq('advertiser_id',user.id).eq('published',true)
 ]);
 if(refresh!==companionRefresh||root.classList.contains('auth-hidden'))return;
 const profile=draft.error?'Indisponível':draft.data?reviewLabels[draft.data.review_status]||'Indisponível':'Não criado';
 const enrollment=application.error?'Indisponível':applicationLabels[application.data?.status]||'Sem solicitação';
 const verification=identity.error?'Indisponível':identityLabels[identity.data?.status]||'Sem solicitação';
 const listing=publication.error?'Indisponível':publication.count?'Publicado':'Não publicado';
 overview('anunciante',home,[
  ['Cadastro',enrollment,'Cadastro do profissional'],['Perfil',profile,'Seu anúncio'],
  ['Identidade',verification,'Verificação'],['Vitrine',listing,'Visibilidade do anúncio']
 ]);
 termsNotice(client,user,home);
 const review=slot('revisoes');
 review.querySelector('[data-review-summary]')?.remove();
 const summary=document.createElement('div');
 summary.dataset.reviewSummary='';
 line(summary,'Cadastro · '+enrollment);
 line(summary,'Perfil · '+profile);
 line(summary,'Identidade · '+verification);
 review.prepend(summary);

 if(includeOperations||!slot('estatisticas').querySelector('[data-stats]')){
  const contacts=operationHost(slot('contatos'),()=>refreshCompanionOverview(true));
  const notices=operationHost(slot('avisos'),()=>refreshCompanionOverview(true));
  const support=operationHost(slot('suporte'),()=>refreshCompanionOverview(true));
  const stats=slot('estatisticas');
  stats.replaceChildren();
  line(stats,'Anúncios publicados · '+(publication.count??'Indisponível'));
  const total=line(stats,'Conversas · Carregando…');
  const details=node(stats,'div','Carregando estatísticas…');details.dataset.stats='';
  client.rpc('sc_advertiser_stats').then(({data,error})=>{
   if(!details.isConnected)return;
   const row=Array.isArray(data)?data[0]:data;
   details.textContent='';
   if(!error&&row)for(const [field,label] of Object.entries({
    views_total:'Visualizações',views_7d:'Últimos 7 dias',views_30d:'Últimos 30 dias',
    contact_clicks_total:'Cliques em contatos',favorites_total:'Favoritos',messages_total:'Mensagens',live_requests_total:'Solicitações de sala'
   })){
    if(Number.isFinite(row[field]))line(details,label+' · '+row[field]);
   }
   if(!details.childElementCount)details.textContent='Estatísticas detalhadas indisponíveis.';
  });
  await Promise.all([
   loadConversations(client,user,contacts,'advertiser_id').then(result=>{total.textContent='Conversas · '+(result.count??'Indisponível')}),
   loadNotifications(client,user,notices),
   loadSupport(client,user,support,'advertiser')
  ]);
  refreshUnread(client,'anunciante');
  const privacy=slot('privacidade');
  if(privacy&&!privacy.querySelector('[data-account]')){const box=node(privacy,'div');box.dataset.account='';accountActions(box,client,user,true);noticePreference(client,user,box)}
  slot('perfil').querySelector('.sc-v30-plan-status')?.remove();
  const planBox=node(slot('perfil'),'div',null,'sc-v30-plan-status');
  const [plan,quota]=await Promise.all([client.rpc('sc_my_plan'),client.rpc('sc_my_media_quota_status')]);
  if(!plan.error){const row=Array.isArray(plan.data)?plan.data[0]:plan.data;if(row)line(planBox,'Plano atual · '+(row.effective_tier||row.tier||'indisponível'));}
  if(!quota.error&&Array.isArray(quota.data))for(const item of quota.data)line(planBox,(item.media_type==='video'?'Vídeos':'Imagens')+' · '+item.used+' de '+(item.max_allowed??'sem limite'));
  if(!planBox.childElementCount)planBox.textContent='Plano e limites de mídia indisponíveis no momento.';
}
}

function operationHost(slot,reload){
 stopSubscriptions(slot);
 slot.replaceChildren();
 action(slot,'Atualizar',reload).classList.add('sc-nav-action');
 const host=document.createElement('div');
 line(host,'Carregando…').dataset.notificationsLoading='';
 slot.append(host);
 return host;
}
const auditLabels={published:'Anúncio publicado',unpublished:'Anúncio retirado',room_draft_created:'Sala criada',media_prepared:'Transmissão preparada',media_live:'Transmissão iniciada',room_ended:'Sala encerrada',room_reported:'Sala denunciada',host_absent:'Encerrada por ausência do anfitrião',private_request_accepted:'Sala privada aceita',billing_stopped_insufficient_balance:'Saída por saldo insuficiente'};
async function loadAdminAudit(){
 const root=document.getElementById('scPanel-admin'),slot=root?.querySelector('[data-slot="auditoria"]'),client=window.scClient;
 if(!slot||!client||root.classList.contains('auth-hidden')||root.querySelector('.sc-v4-layout').classList.contains('auth-hidden'))return;
 slot.replaceChildren();
 const loading=line(slot,'Consultando auditoria operacional…');
 try{await scRequireReviewAccess()}catch{loading.textContent='Acesso administrativo indisponível.';return}
 if(!loading.isConnected)return;
 const [listings,live]=await Promise.all([client.rpc('sc_admin_listing_audit',{p_limit:100}),client.rpc('sc_admin_live_audit_events',{p_limit:100})]);
 if(!loading.isConnected)return;
 slot.replaceChildren();
 if(listings.error&&live.error){line(slot,'Auditoria indisponível no momento. Tente novamente.');return}
 const ref=id=>id?String(id).slice(0,8):'sistema';
 const table=(title,result,row)=>{
  node(slot,'h3',title);
  if(result.error){line(slot,'Registros indisponíveis no momento.');return}
  if(!result.data?.length)line(slot,'Nenhum registro.');
  for(const item of result.data||[])line(slot,row(item));
 };
 const when=value=>new Date(value).toLocaleString('pt-BR');
 table('Anúncios',listings,item=>when(item.created_at)+' · '+(auditLabels[item.action]||item.action)+' · Perfil '+ref(item.advertiser_id)+' · Por '+ref(item.actor_id));
 table('Secret Life',live,item=>when(item.occurred_at)+' · '+(auditLabels[item.event_type]||item.event_type)+' · Sala '+ref(item.room_id)+' · Por '+ref(item.actor_id));
}

window.addEventListener('sc:companion-status-changed',()=>refreshCompanionOverview().catch(console.error));
function companionPrivacy(){
 const root=document.getElementById('scPanel-anunciante');
 const slot=root?.querySelector('[data-slot="privacidade"]');
 if(!slot)return;
 slot.replaceChildren();
 const p=document.createElement('p');p.textContent='Gerencie sua sessão e a segurança da sua conta. Nunca compartilhe senhas ou documentos por mensagens.';slot.append(p);
 for(const [label,fn] of [['Recuperar ou alterar senha',()=>{location.href='/recuperar-senha.html'}],['Encerrar sessão',()=>window.logoutSecretCompany?.()]]){
 const b=document.createElement('button');b.type='button';b.className='sc-v4-action';b.textContent=label;b.onclick=fn;slot.append(b);
 }
}
function syncCompanionSections(){
 const workspace=document.getElementById('advertiserWorkspace');
 const allowed=!!workspace&&!workspace.classList.contains('auth-hidden');
 for(const id of ['galeria','verificacao']){
  document.querySelector('#scPanel-anunciante [data-slot="'+id+'"]')?.classList.toggle('auth-hidden',!allowed);
 }
}
function init(){
 window.addEventListener('sc:account-refreshed',()=>{
  const panel=document.getElementById('scPanel-anunciante');
  if(panel&&!panel.classList.contains('auth-hidden')){
   syncCompanionSections();
   refreshCompanionOverview().catch(console.error);
  }
 });
 for(const role of Object.keys(specs))make(role);
 companionPrivacy();
 move('advertiserAppeal','anunciante','revisoes');
 addMfaPanel();
 move('accountPanel','assinante','conta');
 move('scVerificationPanel','assinante','verificacao');
 move('advertiserWorkspace','anunciante','perfil');
 move('scSecretLiveStudio','anunciante','live');
 const profileTitle=document.querySelector('#scPanel-anunciante .sc-v4-section[data-section="perfil"] > h2');
 const editProfile=document.getElementById('draftEdit');
 if(profileTitle&&editProfile){
  const heading=document.createElement('div');heading.className='sc-profile-form-heading';
  profileTitle.before(heading);heading.append(profileTitle,editProfile);
 }
 move('scAdminWorkspace','admin','inicio');
 for(const [element,section] of [['staffQueuePane','anuncios'],['staffProfilesPane','aprovados'],['staffDocumentsPane','identidade'],['staffMediaPane','midias'],['staffReportsPane','denuncias']]){
  move(element,'admin',section);
 }
 document.getElementById('staffProfileSearchForm')?.addEventListener('submit',event=>{
  event.preventDefault();
  scLoadAdminListings().catch(()=>{document.getElementById('staffListings').textContent='Não foi possível buscar os perfis. Tente novamente.'});
 });
 // Existing verification, media and moderation functions remain attached to their original DOM elements.
 const advertiser=document.getElementById('scPanel-anunciante');
 const media=document.getElementById('galleryFile')?.closest('.account-interest');
 if(media)advertiser?.querySelector('[data-slot="galeria"]')?.append(media);
 const accountSlot=document.querySelector('#scPanel-assinante [data-slot="conta"]');
 action(accountSlot,'Verificação de identidade e maioridade',()=>{
  select('assinante','verificacao');
  const title=document.querySelector('#scPanel-assinante [data-section="verificacao"] h2');
  title.tabIndex=-1;title.focus();
 });
 // Preserve the original account controls and their event handlers.
 const personal=document.getElementById('sc-view-conta');
 if(personal)personal.hidden=false;

 const account=document.getElementById('accountPanel');if(account){account.classList.add('sc-v4-account');const tabs=account.querySelector('.sc-account-tabs');if(tabs)tabs.hidden=true}
 for(const role of Object.keys(specs))select(role,'inicio');

}
async function resumeVerification(role){
 try{
  const marker=JSON.parse(sessionStorage.getItem('scProntoReturn'));
  if(!marker||marker.role!==role)return;
  sessionStorage.removeItem('scProntoReturn');
  const {data:{session}}=await window.scClient.auth.getSession();
  const root=document.getElementById('scPanel-'+role);
  if(marker.owner===session?.user.id&&marker.until>Date.now()&&!root.classList.contains('auth-hidden')){
   select(role,'verificacao');
  }
 }catch{/* O painel continua acessível sem armazenamento local. */}
}
function show(role){
 resetFinance();
 resetVerification();
 for(const root of document.querySelectorAll('.sc-v4-panel'))stopSubscriptions(root);
 document.querySelector('#scPanel-admin [data-slot="auditoria"]')?.replaceChildren();
 if(role==='assinante'||role==='anunciante')resumeVerification(role);
 for(const key of Object.keys(specs))document.getElementById('scPanel-'+key)?.classList.toggle('auth-hidden',key!==role);
 document.body.classList.toggle('sc-v4-active',!!role);
 if(role==='assinante'||role==='anunciante'){
  const home=document.querySelector('#scPanel-'+role+' [data-slot="inicio"]');
  home.textContent='Carregando…';home.setAttribute('aria-live','polite');
 }
 if(role==='assinante')subscriberFeatures();
 else{
  const subscriber=document.getElementById('scPanel-assinante');
  for(const id of ['inicio','favoritos','busca','mensagens','avisos','privacidade','suporte','live']){
   const old=subscriber?.querySelector('[data-slot="'+id+'"]');
   if(old)old.replaceWith(old.cloneNode(false));
  }
 }
 if(role==='anunciante')refreshCompanionOverview(true).catch(console.error);
 else {
  companionRefresh++;
  const root=document.getElementById('scPanel-anunciante');
  for(const id of ['inicio','contatos','estatisticas','avisos','suporte']){
   const old=root?.querySelector('[data-slot="'+id+'"]');
   if(old)old.replaceWith(old.cloneNode(false));
  }
  root?.querySelector('[data-requests]')?.remove();
  root?.querySelector('[data-account]')?.remove();
  root?.querySelector('[data-review-summary]')?.remove();
  root?.querySelector('.sc-v30-plan-status')?.remove();
 }
 if(role==='anunciante')syncCompanionSections();
}
window.scV4Show=role=>show(role==='acompanhante'?'anunciante':role);window.scV4Select=select;
window.addEventListener('sc:account-refreshed',()=>{
 if(location.hash.startsWith('#/assinante')&&!subscriberLoading&&!document.querySelector('#scPanel-assinante .sc-v4-stats'))subscriberFeatures();
});
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();
