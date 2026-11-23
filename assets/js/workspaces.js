/* Secret Company V4 — independent authenticated workspaces. */
(function(){
'use strict';
const specs={
 assinante:{title:'Painel do assinante',subtitle:'Sua experiência e privacidade',sections:[['inicio','Visão geral'],['conta','Dados pessoais'],['favoritos','Favoritos'],['busca','Explorar anunciantes'],['mensagens','Mensagens'],['live','Secret Live'],['avisos','Notificações'],['privacidade','Privacidade e segurança'],['suporte','Central de ajuda']]},
 anunciante:{title:'Painel do anunciante',subtitle:'Seu perfil e suas publicações',sections:[['inicio','Visão geral'],['perfil','Meu anúncio'],['galeria','Fotografias e vídeos'],['verificacao','Verificação e documentos'],['live','Secret Live Studio'],['contatos','Mensagens e contatos'],['estatisticas','Estatísticas'],['privacidade','Privacidade'],['revisoes','Solicitações e revisões'],['suporte','Suporte']]},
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
function init(){
 for(const role of Object.keys(specs))make(role);
 addMfaPanel();
 move('accountPanel','assinante','conta');
 move('advertiserWorkspace','anunciante','perfil');
 move('scAdminWorkspace','admin','inicio');
 // Existing verification, media and moderation functions remain attached to their original DOM elements.
 const advertiser=document.getElementById('scPanel-anunciante');
 const media=advertiser?.querySelector('#galleryFile')?.closest('.account-interest');
 if(media)advertiser.querySelector('[data-slot="galeria"]')?.append(media);
 const account=document.getElementById('accountPanel');if(account){account.classList.add('sc-v4-account');const tabs=account.querySelector('.sc-account-tabs');if(tabs)tabs.hidden=true}
 for(const role of Object.keys(specs))select(role,'inicio');
 const subscriber=document.querySelector('#scPanel-assinante [data-slot="inicio"]');
 if(subscriber){const a=document.createElement('p');a.textContent='Bem-vindo à sua área pessoal. Consulte seus dados, descubra anunciantes e gerencie sua privacidade.';subscriber.replaceChildren(a)}
 const ad=document.querySelector('#scPanel-anunciante [data-slot="inicio"]');if(ad){const a=document.createElement('p');a.textContent='Gerencie seu anúncio, suas mídias, sua verificação e sua presença no Secret Live.';ad.replaceChildren(a)}
}
function show(role){
 for(const key of Object.keys(specs))document.getElementById('scPanel-'+key)?.classList.toggle('auth-hidden',key!==role);
 document.body.classList.toggle('sc-v4-active',!!role);
}
window.scV4Show=show;window.scV4Select=select;
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();