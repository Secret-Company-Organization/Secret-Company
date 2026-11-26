/* Secret Company V4 — independent authenticated workspaces. */
(function(){
'use strict';
const specs={
 assinante:{title:'Painel do assinante',subtitle:'Sua experiência e privacidade',sections:[['inicio','Visão geral'],['conta','Dados pessoais'],['favoritos','Favoritos'],['busca','Explorar acompanhantes'],['mensagens','Mensagens'],['live','Secret Live'],['avisos','Notificações'],['privacidade','Privacidade e segurança'],['suporte','Central de ajuda']]},
 anunciante:{title:'Painel do acompanhante',subtitle:'Meu Estúdio · Perfil e publicações',sections:[['inicio','Visão geral'],['perfil','Meu anúncio'],['galeria','Fotografias e vídeos'],['verificacao','Verificação e documentos'],['live','Secret Live Studio'],['contatos','Mensagens e contatos'],['estatisticas','Estatísticas'],['privacidade','Privacidade e bloqueios'],['avisos','Notificações'],['revisoes','Solicitações e revisões'],['suporte','Suporte']]},
 admin:{title:'Central administrativa',subtitle:'Gestão e moderação da plataforma',sections:[['inicio','Visão geral'],['usuarios','Usuários'],['identidade','Verificação de identidade'],['anuncios','Aprovação de anúncios'],['midias','Moderação de mídias'],['live','Supervisão Secret Live'],['denuncias','Denúncias e recursos'],['atendimento','Atendimento'],['relatorios','Relatórios'],['config','Configurações'],['seguranca','Segurança e auditoria'],['sistema','Saúde do sistema']]}
};
const notes={
 favoritos:'Suas listas privadas de perfis favoritos ficarão disponíveis aqui após a integração de dados.',
 busca:'Explore anúncios publicados e verificados no catálogo público.',
 mensagens:'Mensagens privadas serão habilitadas após a implementação do serviço de comunicação e bloqueios.',
 live:'Acesso às salas públicas e solicitações privadas, sujeito à verificação de idade e às permissões.',
 avisos:'Central de notificações e preferências de recebimento.',
 privacidade:'Gerencie sua senha, sessões e preferências de privacidade.',
 suporte:'Canal de suporte e acompanhamento de solicitações.',
 contatos:'Caixa de entrada e preferências de contato. Recurso em preparação.',
 estatisticas:'Indicadores de visualizações e contatos serão exibidos quando houver dados reais.',
 revisoes:'Acompanhe o resultado das revisões e solicitações do seu anúncio.',
 relatorios:'Relatórios operacionais serão exibidos após a integração dos indicadores reais.',
 config:'Configurações administrativas serão liberadas por permissão específica.',
 seguranca:'Registros de auditoria e controles de acesso da equipe.',
 sistema:'Estado dos serviços e integrações, sujeito à conexão com monitoramento.'
};
function make(role){
 const spec=specs[role],root=document.createElement('section');root.id='scPanel-'+role;root.className='sc-v4-panel auth-hidden';root.setAttribute('aria-label',spec.title);
 const header=document.createElement('div');header.className='sc-v4-header';
 const heading=document.createElement('div');const h=document.createElement('h1');h.textContent=spec.title;const p=document.createElement('p');p.textContent=spec.subtitle;heading.append(h,p);
 const links=document.createElement('div');links.className='sc-v4-headerlinks';const home=document.createElement('a');home.href='#inicio';home.textContent='Voltar ao site';const logout=document.createElement('button');logout.type='button';logout.textContent='Sair';logout.onclick=()=>window.logoutSecretCompany?.();links.append(home,logout);header.append(heading,links);
 const layout=document.createElement('div');layout.className='sc-v4-layout';const nav=document.createElement('nav');nav.className='sc-v4-sidebar';nav.setAttribute('aria-label','Menu '+spec.title);const content=document.createElement('div');content.className='sc-v4-content';
 for(const [id,label] of spec.sections){
  const button=document.createElement('button');button.type='button';button.textContent=label;button.dataset.section=id;button.addEventListener('click',()=>select(role,id));nav.append(button);
  const section=document.createElement('section');section.className='sc-v4-section';section.dataset.section=id;section.hidden=true;const title=document.createElement('h2');title.textContent=label;section.append(title);
  const slot=document.createElement('div');slot.className='sc-v4-slot';slot.dataset.slot=id;section.append(slot);content.append(section);
 }
 layout.append(nav,content);root.append(header,layout);document.querySelector('main')?.append(root);return root;
}
function select(role,id){
 const root=document.getElementById('scPanel-'+role);if(!root)return;
 root.querySelectorAll('.sc-v4-sidebar button').forEach(b=>{const active=b.dataset.section===id;b.classList.toggle('active',active);b.setAttribute('aria-current',active?'page':'false')});
 root.querySelectorAll('.sc-v4-section').forEach(s=>s.hidden=s.dataset.section!==id);
 const slot=root.querySelector('[data-slot="'+id+'"]');
 if(slot&&!slot.hasChildNodes()){const text=document.createElement('p');text.textContent=notes[id]||'Esta seção está preparada para integração com dados e operações reais.';slot.append(text)}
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
let subscriberLoading=false,subscriberReload=false;
async function subscriberFeatures(){
 if(subscriberLoading){subscriberReload=true;return}subscriberLoading=true;
 try{await loadSubscriberFeatures()}catch(e){console.error('Subscriber panel refresh failed',e);const root=document.getElementById('scPanel-assinante');const home=root?.querySelector('[data-slot="inicio"]');if(home){const p=document.createElement('p');p.textContent='Não foi possível atualizar todos os dados. Tente novamente.';home.append(p)}}finally{subscriberLoading=false;if(subscriberReload){subscriberReload=false;subscriberFeatures()}}
}
async function loadSubscriberFeatures(){
 const root=document.getElementById('scPanel-assinante'),client=window.scClient;if(!root||!client)return;
 const {data:{user}}=await client.auth.getUser();if(!user)return;
 const slot=id=>root.querySelector('[data-slot="'+id+'"]');
 const line=(parent,value)=>{const p=document.createElement('p');p.textContent=value;parent.append(p);return p};
 const action=(parent,label,fn)=>{const b=document.createElement('button');b.type='button';b.className='sc-v4-action';b.textContent=label;b.onclick=fn;parent.append(b);return b};
 const [favorites,preferences,requests]=await Promise.all([
  client.from('sc_subscriber_favorites').select('listing_id,created_at').eq('user_id',user.id),
  client.from('sc_subscriber_preferences').select('city,notifications_enabled').eq('user_id',user.id).maybeSingle(),
  client.from('sc_live_private_requests').select('id,status').eq('viewer_id',user.id)
 ]);
 const home=slot('inicio');home.replaceChildren();line(home,'Bem-vindo à sua área pessoal.');
 action(home,'Atualizar painel',()=>subscriberFeatures());const cards=document.createElement('div');cards.className='sc-v4-stats';for(const [label,value] of [['Favoritos',favorites.data?.length??'—'],['Conversas','Carregando…'],['Solicitações',requests.data?.length??'—']]){const c=document.createElement('div');const strong=document.createElement('strong');strong.textContent=String(value);c.append(strong);line(c,label);cards.append(c)}home.append(cards);
 const fav=slot('favoritos');fav.replaceChildren();
 if(favorites.error)line(fav,'Não foi possível carregar favoritos.');
 else if(!favorites.data?.length)line(fav,'Você ainda não salvou perfis favoritos.');
 else{
  const ids=favorites.data.map(x=>x.listing_id);
  const {data:listings,error}=await client.from('sc_public_listings').select('id,stage_name,city').eq('published',true).in('id',ids);
  if(error)line(fav,'Não foi possível carregar os anúncios favoritos.');
  else for(const item of listings||[]){const card=document.createElement('div');card.className='sc-v4-listing';const a=document.createElement('a');a.href='#/perfil/'+item.id;a.textContent=item.stage_name+' · '+(item.city||'');card.append(a);action(card,'Remover',async()=>{const {error}=await client.from('sc_subscriber_favorites').delete().eq('user_id',user.id).eq('listing_id',item.id);if(!error)subscriberFeatures()});fav.append(card)}
 }
 const search=slot('busca');search.replaceChildren();
 const input=document.createElement('input');input.type='search';input.placeholder='Buscar nome ou cidade';input.setAttribute('aria-label','Buscar anúncios');search.append(input);
 const results=document.createElement('div');search.append(results);
 const {data:published,error:publishedError}=await client.from('sc_public_listings').select('id,stage_name,city,bio,advertiser_id').eq('published',true).order('published_at',{ascending:false}).limit(100);
 const render=()=>{results.replaceChildren();if(publishedError){line(results,'Não foi possível consultar o catálogo.');return}const q=input.value.trim().toLocaleLowerCase('pt-BR');const rows=(published||[]).filter(x=>(x.stage_name+' '+x.city).toLocaleLowerCase('pt-BR').includes(q));if(!rows.length)line(results,'Nenhum anúncio encontrado.');for(const item of rows){const card=document.createElement('div');card.className='sc-v4-listing';const a=document.createElement('a');a.href='#/perfil/'+item.id;a.textContent=item.stage_name+' · '+(item.city||'');card.append(a);action(card,'Mensagem',async()=>{const {data:existing,error:lookupError}=await client.from('sc_conversations').select('id').eq('subscriber_id',user.id).eq('listing_id',item.id).maybeSingle();if(lookupError){alert('Não foi possível abrir conversa.');return}if(!existing){const {error}=await client.from('sc_conversations').insert({subscriber_id:user.id,advertiser_id:item.advertiser_id,listing_id:item.id});if(error){alert('Não foi possível iniciar conversa.');return}}await subscriberFeatures();window.scV4Select?.('assinante','mensagens')});action(card,'Favoritar',async()=>{const {error}=await client.from('sc_subscriber_favorites').upsert({user_id:user.id,listing_id:item.id},{onConflict:'user_id,listing_id',ignoreDuplicates:true});if(error)alert('Não foi possível favoritar.');else subscriberFeatures()});results.append(card)}};input.addEventListener('input',render);render();
 const pref=slot('avisos');pref.replaceChildren();const checkbox=document.createElement('input');checkbox.type='checkbox';checkbox.checked=!!preferences.data?.notifications_enabled;const label=document.createElement('label');label.append(checkbox,document.createTextNode(' Receber notificações quando disponíveis'));pref.append(label);const feedback=line(pref,'Preferência armazenada na sua conta; o envio de notificações ainda não está ativo.');
 action(pref,'Salvar preferência',async()=>{const {error}=await client.from('sc_subscriber_preferences').upsert({user_id:user.id,notifications_enabled:checkbox.checked,updated_at:new Date().toISOString()},{onConflict:'user_id'});feedback.textContent=error?'Não foi possível salvar.':'Preferência salva com sucesso.'});
 const saved=await client.from('sc_subscriber_saved_searches').select('id,query').eq('user_id',user.id).order('created_at',{ascending:false}).limit(30);
 const savedBox=document.createElement('div');search.append(savedBox);const savedTitle=document.createElement('h3');savedTitle.textContent='Buscas salvas';savedBox.append(savedTitle);
 if(saved.error)line(savedBox,'Não foi possível carregar buscas salvas.');
 else for(const item of saved.data||[]){const card=document.createElement('div');card.className='sc-v4-listing';action(card,item.query,()=>{input.value=item.query;render();input.focus()});action(card,'Excluir',async()=>{const {error}=await client.from('sc_subscriber_saved_searches').delete().eq('user_id',user.id).eq('id',item.id);if(!error)subscriberFeatures()});savedBox.append(card)}
 action(search,'Salvar esta busca',async()=>{const query=input.value.trim();if(!query||query.length>120){alert('Digite uma busca de até 120 caracteres.');return}const {error}=await client.from('sc_subscriber_saved_searches').insert({user_id:user.id,query});if(error)alert('Não foi possível salvar.');else subscriberFeatures()});
 const notifications=await client.from('sc_subscriber_notifications').select('id,title,body,read_at,created_at').eq('user_id',user.id).order('created_at',{ascending:false}).limit(40);
 if(notifications.error)line(pref,'Não foi possível carregar notificações.');
 else if(!notifications.data?.length)line(pref,'Nenhuma notificação recebida.');
 else for(const item of notifications.data){const card=document.createElement('div');card.className='sc-v4-listing';const info=document.createElement('div');const strong=document.createElement('strong');strong.textContent=item.title;info.append(strong);line(info,item.body);card.append(info);if(!item.read_at)action(card,'Marcar como lida',async()=>{const {error}=await client.from('sc_subscriber_notifications').update({read_at:new Date().toISOString()}).eq('id',item.id).eq('user_id',user.id);if(!error)subscriberFeatures()});pref.append(card)}
 const ticketSlot=slot('suporte');ticketSlot.replaceChildren();line(ticketSlot,'Envie uma solicitação à equipe. Não inclua documentos, senhas ou informações financeiras.');
 const subject=document.createElement('input');subject.placeholder='Assunto (3 a 120 caracteres)';subject.maxLength=120;subject.className='sc-v4-field';
 const message=document.createElement('textarea');message.placeholder='Descreva sua solicitação (10 a 3000 caracteres)';message.maxLength=3000;message.rows=5;message.className='sc-v4-field';ticketSlot.append(subject,message);
 const ticketFeedback=line(ticketSlot,'');
 action(ticketSlot,'Enviar solicitação',async()=>{const sub=subject.value.trim(),msg=message.value.trim();if(sub.length<3||msg.length<10){ticketFeedback.textContent='Informe assunto e mensagem válidos.';return}const {error}=await client.from('sc_subscriber_tickets').insert({user_id:user.id,subject:sub,message:msg});ticketFeedback.textContent=error?'Falha ao enviar solicitação.':'Solicitação registrada.';if(!error)subscriberFeatures()});
 const tickets=await client.from('sc_subscriber_tickets').select('id,subject,status,created_at').eq('user_id',user.id).order('created_at',{ascending:false}).limit(40);
 if(tickets.error)line(ticketSlot,'Não foi possível carregar seu histórico.');
 else if(!tickets.data?.length)line(ticketSlot,'Nenhuma solicitação anterior.');
 else for(const item of tickets.data)line(ticketSlot,item.subject+' — '+({open:'Aberto',in_progress:'Em análise',resolved:'Resolvido',closed:'Encerrado'}[item.status]||item.status));
 const privacy=slot('privacidade');privacy.replaceChildren();line(privacy,'Sua sessão é protegida pelo sistema de autenticação.');action(privacy,'Alterar senha por e-mail',()=>{location.href='/recuperar-senha.html'});action(privacy,'Encerrar sessão',()=>window.logoutSecretCompany?.());
 action(privacy,'Exportar meus dados (JSON)',async()=>{
  const tables=[['perfil','member_profiles','user_id'],['preferencias','sc_subscriber_preferences','user_id'],['favoritos','sc_subscriber_favorites','user_id'],['buscas','sc_subscriber_saved_searches','user_id'],['chamados','sc_subscriber_tickets','user_id'],['notificacoes','sc_subscriber_notifications','user_id'],['conversas','sc_conversations','subscriber_id'],['mensagens','sc_conversation_messages',null],['solicitacoes_live','sc_live_private_requests','viewer_id']];
  const archive={exported_at:new Date().toISOString(),account:{id:user.id,email:user.email},data:{}};
  const errors=[];
  for(const [key,table,field] of tables){
   let query=client.from(table).select('*');
   if(field)query=query.eq(field,user.id);
   else{const {data:conversations,error}=await client.from('sc_conversations').select('id').eq('subscriber_id',user.id);if(error){errors.push(key);continue}const ids=(conversations||[]).map(c=>c.id);if(!ids.length){archive.data[key]=[];continue}query=query.in('conversation_id',ids)}
   const {data,error}=await query.limit(1000);
   if(error)errors.push(key);else archive.data[key]=data||[];
  }
  if(errors.length){alert('Exportação incompleta. Não foi possível carregar: '+errors.join(', '));return}
  const blob=new Blob([JSON.stringify(archive,null,2)],{type:'application/json'});
  const url=URL.createObjectURL(blob);const link=document.createElement('a');link.href=url;link.download='secret-company-meus-dados.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
 });
 action(privacy,'Solicitar exclusão da conta',async()=>{
  if(!confirm('Deseja registrar um pedido de exclusão? A exclusão não é imediata; a equipe avaliará retenções legais e segurança.'))return;
  const {error}=await client.from('sc_subscriber_tickets').insert({user_id:user.id,subject:'Solicitação de exclusão de conta e dados',message:'Solicito a exclusão da minha conta e dos meus dados pessoais, observadas as obrigações legais de retenção.'});
  alert(error?'Não foi possível registrar o pedido.':'Pedido registrado na Central de Ajuda.');
 });
 const live=slot('live');live.replaceChildren();line(live,'Consulte as transmissões públicas e privadas disponíveis.');action(live,'Abrir Secret Live',()=>{location.hash='#ao-vivo'});const requestList=await client.from('sc_live_private_requests').select('id,status,created_at,requested_minutes').eq('viewer_id',user.id).order('created_at',{ascending:false}).limit(40);if(requestList.error)line(live,'Não foi possível carregar solicitações.');else if(!requestList.data?.length)line(live,'Nenhuma solicitação registrada.');else for(const request of requestList.data)line(live,new Date(request.created_at).toLocaleString('pt-BR')+' · '+request.requested_minutes+' min · '+({pending:'Pendente',accepted:'Aceita',rejected:'Recusada',cancelled:'Cancelada',completed:'Concluída'}[request.status]||request.status));
 const messages=slot('mensagens');messages.replaceChildren();
 const convs=await client.from('sc_conversations').select('id,listing_id,advertiser_id,created_at').eq('subscriber_id',user.id).order('created_at',{ascending:false}).limit(40);
 const conversationCount=cards.children[1]?.querySelector('strong');if(conversationCount)conversationCount.textContent=convs.error?'—':String(convs.data?.length||0);
 if(convs.error)line(messages,'Não foi possível carregar suas conversas.');
 else if(!convs.data?.length)line(messages,'Nenhuma conversa iniciada. Abra um anúncio publicado para começar.');
 else{
  const listings=await client.from('sc_public_listings').select('id,stage_name').in('id',convs.data.map(c=>c.listing_id));
  const names=new Map((listings.data||[]).map(x=>[x.id,x.stage_name]));
  for(const conv of convs.data){
   const card=document.createElement('div');card.className='sc-v4-listing';
   const title=document.createElement('strong');title.textContent=names.get(conv.listing_id)||'Conversa';card.append(title);
   const thread=document.createElement('div');thread.className='sc-v4-thread';
   const history=await client.from('sc_conversation_messages').select('sender_id,body,created_at').eq('conversation_id',conv.id).order('created_at',{ascending:true}).limit(100);
   if(history.error)line(thread,'Não foi possível carregar as mensagens.');
   else for(const msg of history.data||[]){const p=line(thread,(msg.sender_id===user.id?'Você: ':'Acompanhante: ')+msg.body);p.className='sc-v4-message'}
   const input=document.createElement('textarea');input.className='sc-v4-field';input.rows=2;input.maxLength=2000;input.placeholder='Digite sua mensagem';thread.append(input);
   action(thread,'Enviar mensagem',async()=>{const body=input.value.trim();if(!body)return;const {error}=await client.from('sc_conversation_messages').insert({conversation_id:conv.id,sender_id:user.id,body});if(error)alert('Não foi possível enviar.');else subscriberFeatures()});
   action(thread,'Bloquear acompanhante',async()=>{if(!confirm('Bloquear este acompanhante?'))return;const {error}=await client.from('sc_conversation_blocks').upsert({blocker_id:user.id,blocked_id:conv.advertiser_id},{onConflict:'blocker_id,blocked_id',ignoreDuplicates:true});if(error)alert('Não foi possível bloquear.');else{alert('Bloqueio registrado.');subscriberFeatures()}});
   action(thread,'Desbloquear acompanhante',async()=>{const {error}=await client.from('sc_conversation_blocks').delete().eq('blocker_id',user.id).eq('blocked_id',conv.advertiser_id);alert(error?'Não foi possível desbloquear.':'Bloqueio removido.');});
   action(thread,'Denunciar conversa',async()=>{const reason=prompt('Descreva o motivo da denúncia (mínimo de 10 caracteres):');if(!reason||reason.trim().length<10)return;const {error}=await client.from('sc_conversation_reports').insert({conversation_id:conv.id,reporter_id:user.id,reason:reason.trim().slice(0,1000)});alert(error?'Não foi possível registrar denúncia.':'Denúncia registrada.')});
   card.append(thread);messages.append(card);
  }
 }


}
window.scSubscriberRefresh=subscriberFeatures;
async function refreshCompanionOverview(){
 const root=document.getElementById('scPanel-anunciante'),client=window.scClient;
 if(!root||!client)return;
 const home=root.querySelector('[data-slot="inicio"]');
 if(!home)return;
 const {data,error}=await client.auth.getUser();
 if(error||!data?.user)return;
 const userId=data.user.id;
 const result=await client.from('advertiser_drafts').select('stage_name,city,review_status').eq('user_id',userId).maybeSingle();
 const current=await client.auth.getUser();
 if(current.data?.user?.id!==userId)return;
 home.replaceChildren();
 const p=document.createElement('p');
 p.textContent=result.error?'Não foi possível consultar o perfil.':result.data?'Perfil: '+result.data.stage_name+' · '+result.data.city+' · '+({draft:'Rascunho',submitted:'Enviado para análise',under_review:'Em análise',approved:'Aprovado',rejected:'Rejeitado'}[result.data.review_status]||'Status indisponível'):'Nenhum rascunho cadastrado.';
 home.append(p);
 for(const [label,id] of [['Meu perfil','perfil'],['Verificação de identidade','verificacao']]){
  const b=document.createElement('button');b.type='button';b.className='sc-v4-action';b.textContent=label;b.onclick=()=>select('anunciante',id);home.append(b);
 }
 const retry=document.createElement('button');retry.type='button';retry.className='sc-v4-action';retry.textContent='Atualizar situação';retry.onclick=()=>refreshCompanionOverview();home.append(retry);
}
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
function init(){
 window.addEventListener('sc:account-refreshed',()=>{
  const panel=document.getElementById('scPanel-anunciante');
  if(panel&&!panel.classList.contains('auth-hidden'))refreshCompanionOverview().catch(console.error);
 });
 const form=document.getElementById('advertiserDraftForm');
 if(form)form.addEventListener('input',()=>{
  const preview=document.getElementById('draftPreview');
  if(!preview||preview.hidden)return;
  for(const [source,target] of [['draftStageName','draftPreviewName'],['draftCity','draftPreviewCity'],['draftBio','draftPreviewBio']]){
   document.getElementById(target).textContent=document.getElementById(source).value.trim()||'Não informado';
  }
 });

 companionPrivacy();
 const previewButton=document.getElementById('draftPreviewButton');
 if(previewButton)previewButton.addEventListener('click',()=>{
  const preview=document.getElementById('draftPreview');
  for(const [source,target] of [['draftStageName','draftPreviewName'],['draftCity','draftPreviewCity'],['draftBio','draftPreviewBio']]){
   document.getElementById(target).textContent=document.getElementById(source).value.trim()||'Não informado';
  }
  preview.hidden=!preview.hidden;
  previewButton.textContent=preview.hidden?'Pré-visualizar rascunho':'Fechar pré-visualização';
  previewButton.setAttribute('aria-expanded',String(!preview.hidden));
 });

 for(const role of Object.keys(specs))make(role);
 addMfaPanel();
 move('accountPanel','assinante','conta');
 move('advertiserWorkspace','anunciante','perfil');
 move('scAdminWorkspace','admin','inicio');
 // Existing verification, media and moderation functions remain attached to their original DOM elements.
 const advertiser=document.getElementById('scPanel-anunciante');
 const media=document.getElementById('galleryFile')?.closest('.account-interest');
 if(media)advertiser?.querySelector('[data-slot="galeria"]')?.append(media);
 const verification=document.getElementById('verificationRequestButton')?.closest('.account-interest');
 if(verification)advertiser?.querySelector('[data-slot="verificacao"]')?.append(verification);
 // Preserve the original account controls and their event handlers.
 const personal=document.getElementById('sc-view-conta');
 if(personal)personal.hidden=false;

 const account=document.getElementById('accountPanel');if(account){account.classList.add('sc-v4-account');const tabs=account.querySelector('.sc-account-tabs');if(tabs)tabs.hidden=true}
 for(const role of Object.keys(specs))select(role,'inicio');
 const subscriber=document.querySelector('#scPanel-assinante [data-slot="inicio"]');
 if(subscriber){const a=document.createElement('p');a.textContent='Bem-vindo à sua área pessoal. Consulte seus dados, descubra acompanhantes e gerencie sua privacidade.';subscriber.replaceChildren(a)}
 const ad=document.querySelector('#scPanel-anunciante [data-slot="inicio"]');if(ad){const a=document.createElement('p');a.textContent='Gerencie seu anúncio, suas mídias, sua verificação e sua presença no Secret Live.';ad.replaceChildren(a)}
}
function show(role){
 for(const key of Object.keys(specs))document.getElementById('scPanel-'+key)?.classList.toggle('auth-hidden',key!==role);
 document.body.classList.toggle('sc-v4-active',!!role);
 if(role==='assinante')subscriberFeatures();
 if(role==='anunciante')refreshCompanionOverview();
 if(role==='anunciante'){const workspace=document.getElementById('advertiserWorkspace');const allowed=!!workspace&&!workspace.classList.contains('auth-hidden');for(const id of ['galeria','verificacao']){const slot=document.querySelector('#scPanel-anunciante [data-slot="'+id+'"]');if(slot)slot.classList.toggle('auth-hidden',!allowed)}}
}
window.scV4Show=role=>show(role==='acompanhante'?'anunciante':role);window.scV4Select=select;
window.addEventListener('sc:account-refreshed',()=>{if(location.hash.startsWith('#/assinante'))subscriberFeatures()});
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();