/* Secret Company: role-aware workspaces; authorization is enforced by Supabase RLS/server. */
(function(){
'use strict';
const valid=new Set(['assinante','anunciante','acompanhante','admin','desenvolvimento','entrar']);
const previewOrigin='https://secret-company-web-preview-1b8fc3ac.up.railway.app';
const panels=[['assinante','Painel do Assinante'],['acompanhante','Painel do Acompanhante'],['admin','Painel Administrativo']];
let seq=0;
let displayedWorkspaceUser=null;
let presenceTimer;
function updatePresence(route){
 clearInterval(presenceTimer);
 if(route!=='anunciante')return;
 const touch=()=>{
  if(document.visibilityState==='visible')window.scClient.rpc('sc_touch_advertiser_presence').then(({error})=>{
   if(error)console.warn('Não foi possível atualizar presença.',error.code);
  });
 };
 touch();
 presenceTimer=setInterval(touch,45000);
}
document.addEventListener('visibilitychange',()=>{
 if(document.visibilityState==='visible'&&presenceTimer)updatePresence('anunciante');
});

function renderDeveloperNavigation(enabled,route){
 const nav=document.getElementById('scDeveloperNavigation');
 if(!enabled){nav?.remove();return}
 const target=nav||document.createElement('nav');
 target.id='scDeveloperNavigation';
 target.className='sc-developer-navigation';
 target.setAttribute('aria-label','Alternar painel');
 target.replaceChildren();
 const label=document.createElement('strong');label.textContent='Escolher painel';target.append(label);
 for(const [key,title] of panels){
  const link=document.createElement('a');link.href='#/'+key;link.textContent=title;
  if(key===(route==='anunciante'?'acompanhante':route))link.setAttribute('aria-current','page');
  target.append(link);
 }
 if(route==='desenvolvimento'){
  const signout=document.createElement('button');signout.type='button';signout.textContent='Sair';
  signout.onclick=()=>window.logoutSecretCompany?.();target.append(signout);
 }
 if(!nav)document.querySelector('main')?.prepend(target);
}

window.scGetDeveloperAccess=async function(){
 if(location.origin!==previewOrigin)return false;
 const {data,error}=await window.scClient.rpc('sc_is_master_developer');
 return !error&&data===true;
};
const path=()=>{const route=location.hash.replace(/^#\/?/,'').split('/')[0];return route==='acompanhante'?'anunciante':route};
function status(message){const el=document.getElementById('scWorkspaceStatus');if(el)el.textContent=message}
function shell(){
 let el=document.getElementById('scWorkspaceStatus');
 if(!el){el=document.createElement('div');el.id='scWorkspaceStatus';el.setAttribute('role','status');el.setAttribute('aria-live','polite');document.querySelector('main')?.prepend(el)}
 return el;
}
async function navigate(){
 updatePresence(null);presenceTimer=null;
 const n=++seq,route=path(),admin=document.getElementById('scAdminWorkspace');
 let timer;
 try{
  const deadline=new Promise((_,reject)=>{
   timer=setTimeout(()=>reject(new Error('Access check timed out')),12000);
  });
  await Promise.race([resolveAccess(n,route,admin),deadline]);
 }catch(error){
  if(n!==seq)return;
  seq++;
  renderDeveloperNavigation(false,route);
  window.scV4Show?.(null);
  admin?.classList.add('auth-hidden');
  status('Não foi possível verificar o acesso. Tente novamente.');
  const retry=document.createElement('button');
  retry.type='button';retry.className='sc-v4-action';retry.textContent='Tentar novamente';
  retry.addEventListener('click',navigate);
  shell().append(retry);
  console.warn('Falha ao verificar acesso.',error);
 }finally{clearTimeout(timer)}
}
async function resolveAccess(n,route,admin){
 shell();
 if(!valid.has(route)){renderDeveloperNavigation(false);window.scV4Show?.(null);document.body.classList.remove('sc-workspace-route');if(admin)admin.classList.add('auth-hidden');status('');return}
 document.body.classList.add('sc-workspace-route');
 if(admin)admin.classList.add('auth-hidden');
 if(route==='desenvolvimento'&&location.origin!==previewOrigin){
  renderDeveloperNavigation(false);
  window.scV4Show?.(null);
  status('Acesso de desenvolvimento indisponível.');
  return;
 }
 window.scV4Show?.(null);
 status('Verificando acesso…');
 const client=window.scClient;
 if(!client){status('Autenticação indisponível.');return}
 const {data:{user},error}=await client.auth.getUser();
 if(n!==seq)return;
 if(error||!user){
  renderDeveloperNavigation(false);window.scV4Show?.(null);
  status('Entre na sua conta para continuar. ');
  const retry=document.createElement('button');
  retry.type='button';retry.className='sc-v4-action';retry.textContent='Entrar';
  retry.onclick=navigate;shell().append(retry);
  const dialog=document.getElementById('authDialog');
  if(dialog&&!dialog.open)window.openAuth(route==='anunciante'?'anunciante':'assinante','login');
  return;
 }
 const [staffResult,applicationResult,isDeveloper]=await Promise.all([
 route==='admin'?client.rpc('sc_is_staff'):null,
 client.from('advertiser_applications').select('status').eq('user_id',user.id).maybeSingle(),
 window.scGetDeveloperAccess()
 ]);
 if(n!==seq)return;
 if(staffResult?.error||applicationResult.error){window.scV4Show?.(null);status('Não foi possível verificar as permissões. Tente novamente.');return}
 if(route==='entrar'){
  const destination=isDeveloper&&!window.scHasLoginPanelChoice?.()?'desenvolvimento':window.scGetLoginPanel?.()||'assinante';
  location.replace('#/'+destination);
  return;
 }
 renderDeveloperNavigation(isDeveloper,route);
 if(route==='desenvolvimento'){
  window.scV4Show?.(null);
  if(!isDeveloper){status('Acesso de desenvolvimento indisponível.');return}
  const dialog=document.getElementById('authDialog');
  if(dialog?.open)dialog.close();
  status('Selecione um painel para começar.');
  return;
 }
 const isAdmin=staffResult?.data===true;
 const isAdvertiser=!!applicationResult.data;
 // A staff member can open their own subscriber workspace, but never sees staff controls there.
 if(route==='anunciante'&&!isAdvertiser){
  window.scV4Show?.(null);
  status('Solicite o cadastro de acompanhante para acessar esta área.');
  const button=document.createElement('button');
  button.type='button';
  button.className='sc-v4-action';
  button.textContent='Solicitar cadastro de acompanhante';
  button.onclick=async()=>{
   button.disabled=true;
   const {error:requestError}=await client.from('advertiser_applications').insert({user_id:user.id});
   if(n!==seq)return;
   if(!requestError||requestError.code==='23505'){await navigate();return}
   status('Não foi possível registrar a solicitação. Tente novamente.');
   button.disabled=false;
   shell().append(button);
  };
  shell().append(button);
  return;
 }
 if(route==='admin'){
  const assurance=await client.auth.mfa.getAuthenticatorAssuranceLevel();
  if(n!==seq)return;
  if(assurance.error){window.scV4Show?.(null);status('Não foi possível verificar o segundo fator. Recarregue a página.');return}
  // The central account only qualifies as staff after MFA. Allow the challenge alone.
  if(!isAdmin&&assurance.data?.currentLevel!=='aal2'){
   const master=await client.rpc('sc_is_master_developer');
   if(n!==seq)return;
   if(!master.error&&master.data===true){
    window.scV4ShowMfa?.();
    status('Confirme o segundo fator para acessar a administração.');
    return;
   }
  }
  if(!isAdmin){window.scV4Show?.(null);status('Acesso administrativo restrito à equipe autorizada.');return}
  if(assurance.data?.currentLevel!=='aal2'){
   window.scV4ShowMfa?.();
   status('Confirme o segundo fator para acessar a administração.');
   return;
  }
 }
 const dialog=document.getElementById('authDialog');
 if(dialog?.open)dialog.close();
 window.scV4Show?.(route);
 displayedWorkspaceUser=user.id;
 updatePresence(route);
 if(route==='admin')window.scV4HideMfa?.();
 if(route==='admin')document.getElementById('scAdminWorkspace')?.classList.remove('auth-hidden');
 const subsection=location.hash.split('/')[2];
 window.scV4Select?.(route,route==='assinante'&&['mensagens','favoritos'].includes(subsection)?subsection:'inicio');
 status('');
 Promise.resolve().then(()=>window.refreshAccountPanel?.()).catch(error=>{
  if(n===seq)status('O painel abriu, mas alguns dados da conta não carregaram. Atualize a página para tentar novamente.');
  console.warn('Falha ao carregar os dados da conta.',error);
 });
}
window.addEventListener('hashchange',navigate);
window.addEventListener('sc:mfa-verified',navigate);
window.addEventListener('sc:login-complete',navigate);
window.addEventListener('DOMContentLoaded',()=>{
 navigate();
 window.scClient?.auth.onAuthStateChange((event,session)=>{
  if(event==='SIGNED_IN'&&session?.user?.id===displayedWorkspaceUser)return;
  if(event==='SIGNED_OUT'){window.scV4Show?.(null);displayedWorkspaceUser=null;renderDeveloperNavigation(false)}
  if(event==='SIGNED_IN'||event==='SIGNED_OUT'||event==='USER_UPDATED'||event==='MFA_CHALLENGE_VERIFIED')setTimeout(navigate,0);
 });
});

})();

(function(){
 const page=document.getElementById('anunciar');
 function sync(){
  const open=location.hash==='#anunciar';
  const leaving=!page.classList.contains('hidden');
  page.classList.toggle('hidden',!open);
  if(open){
   for(const id of ['home','profilePage'])document.getElementById(id)?.classList.add('hidden');
   document.title='Anunciar | Secret Company';
   document.getElementById('adTitle').focus({preventScroll:true});
   window.scrollTo(0,0);
  }else if(location.hash==='#planos'){
   document.title='Planos | Secret Company';
   import('./commercial-views.mjs?v=26').then(({publicPlans})=>{
    if(location.hash==='#planos')return publicPlans(document.getElementById('planos'),window.scClient);
   }).catch(()=>{ /* Mantém o aviso estático de indisponibilidade. */ });
   document.getElementById('scPlansTitle').focus({preventScroll:true});
   window.scrollTo(0,0);
  }else if(leaving&&['','#inicio'].includes(location.hash))window.showHome();
 }
 document.getElementById('adCreate').onclick=()=>openAuth('anunciante','cadastro');
 document.getElementById('adLogin').onclick=()=>openAuth('anunciante','login');
 window.addEventListener('hashchange',sync);
 sync();
})();
