/* Secret Company: role-aware workspaces; authorization is enforced by Supabase RLS/server. */
(function(){
'use strict';
const valid=new Set(['assinante','anunciante','acompanhante','admin']);
let seq=0;
const path=()=>{const route=location.hash.replace(/^#\/?/,'').split('/')[0];return route==='acompanhante'?'anunciante':route};
function status(message){const el=document.getElementById('scWorkspaceStatus');if(el)el.textContent=message}
function shell(){
 let el=document.getElementById('scWorkspaceStatus');
 if(!el){el=document.createElement('div');el.id='scWorkspaceStatus';el.setAttribute('role','status');el.setAttribute('aria-live','polite');document.querySelector('main')?.prepend(el)}
 return el;
}
async function navigate(){
 const n=++seq,route=path(),admin=document.getElementById('scAdminWorkspace');
 shell();
 if(!valid.has(route)){window.scV4Show?.(null);document.body.classList.remove('sc-workspace-route');if(admin)admin.classList.add('auth-hidden');status('');return}
 document.body.classList.add('sc-workspace-route');
 if(admin)admin.classList.add('auth-hidden');
 status('Verificando acesso…');
 const client=window.scClient;
 if(!client){status('Autenticação indisponível.');return}
 const {data:{user},error}=await client.auth.getUser();
 if(n!==seq)return;
 if(error||!user){window.scV4Show?.(null);status('Entre na sua conta para continuar.');const dialog=document.getElementById('authDialog');if(dialog&&!dialog.open)window.openAuth(route==='anunciante'?'anunciante':'assinante','login');return}
 const [staffResult,applicationResult]=await Promise.all([
 client.from('sc_staff').select('role').eq('user_id',user.id).maybeSingle(),
 client.from('advertiser_applications').select('status').eq('user_id',user.id).maybeSingle()
 ]);
 if(n!==seq)return;
 if(staffResult.error||applicationResult.error){window.scV4Show?.(null);status('Não foi possível verificar as permissões. Tente novamente.');return}
 const isAdmin=!!staffResult.data;
 const isAdvertiser=!!applicationResult.data;
 // A staff member can open their own subscriber workspace, but never sees staff controls there.
 if(route==='admin'&&!isAdmin){window.scV4Show?.(null);status('Acesso administrativo restrito à equipe autorizada.');return}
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
  if(assurance.error||assurance.data?.currentLevel!=='aal2'){
   window.scV4ShowMfa?.();
   status('Confirme o segundo fator para acessar a administração.');
   return;
  }
 }
 await window.refreshAccountPanel?.();
 if(n!==seq)return;
 const dialog=document.getElementById('authDialog');
 if(dialog?.open)dialog.close();
 window.scV4Show?.(route);
 if(route==='admin')window.scV4HideMfa?.();
 if(route==='admin')document.getElementById('scAdminWorkspace')?.classList.remove('auth-hidden');
 window.scV4Select?.(route,'inicio');
 status('');
}
window.addEventListener('hashchange',navigate);
window.addEventListener('sc:mfa-verified',navigate);
window.addEventListener('DOMContentLoaded',()=>{
 navigate();
 window.scClient?.auth.onAuthStateChange(event=>{
  if(event==='SIGNED_IN'||event==='SIGNED_OUT'||event==='USER_UPDATED')setTimeout(navigate,0);
 });
});

})();
