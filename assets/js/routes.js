/* Secret Company: role-aware workspaces; authorization is enforced by Supabase RLS/server. */
(function(){
'use strict';
const valid=new Set(['assinante','anunciante','admin']);
let seq=0;
const path=()=>location.hash.replace(/^#\/?/,'').split('/')[0];
function status(message){const el=document.getElementById('scWorkspaceStatus');if(el)el.textContent=message}
function shell(){
 let el=document.getElementById('scWorkspaceStatus');
 if(!el){el=document.createElement('div');el.id='scWorkspaceStatus';el.setAttribute('role','status');el.setAttribute('aria-live','polite');document.querySelector('main')?.prepend(el)}
 return el;
}
async function navigate(){
 const n=++seq,route=path(),admin=document.getElementById('scAdminWorkspace');
 shell();
 if(!valid.has(route)){document.body.classList.remove('sc-workspace-route');if(admin)admin.classList.add('auth-hidden');status('');return}
 document.body.classList.add('sc-workspace-route');
 if(admin)admin.classList.add('auth-hidden');
 status('Verificando acesso…');
 const client=window.scClient;
 if(!client){status('Autenticação indisponível.');return}
 const {data:{user},error}=await client.auth.getUser();
 if(n!==seq)return;
 if(error||!user){status('Entre na sua conta para continuar.');const dialog=document.getElementById('authDialog');if(dialog&&!dialog.open)window.openAuth(route==='anunciante'?'anunciante':'visitante','login');return}
 const [staffResult,applicationResult]=await Promise.all([
 client.from('sc_staff').select('role').eq('user_id',user.id).maybeSingle(),
 client.from('advertiser_applications').select('status').eq('user_id',user.id).maybeSingle()
 ]);
 if(n!==seq)return;
 if(staffResult.error||applicationResult.error){status('Não foi possível verificar as permissões. Tente novamente.');return}
 const isAdmin=!!staffResult.data;
 const isAdvertiser=!!applicationResult.data;
 // A staff member can open their own subscriber workspace, but never sees staff controls there.
 if(route==='admin'&&!isAdmin){status('Acesso administrativo restrito à equipe autorizada.');return}
 if(route==='anunciante'&&!isAdvertiser){status('Para acessar o painel do anunciante, solicite seu cadastro como anunciante.');return}
 await window.refreshAccountPanel?.();
 if(n!==seq)return;
 const dialog=document.getElementById('authDialog');
 if(route==='admin'){
  if(dialog?.open)dialog.close();
  document.getElementById('scAdminWorkspace')?.classList.remove('auth-hidden');
  status('');
  return;
 }
 if(dialog&&!dialog.open)dialog.showModal();
 window.scSelectArea?.(route==='anunciante'?'anuncio':'conta');
 status('');
}
window.addEventListener('hashchange',navigate);
window.addEventListener('DOMContentLoaded',()=>{
 navigate();
 window.scClient?.auth.onAuthStateChange(event=>{
  if(event==='SIGNED_IN'||event==='SIGNED_OUT'||event==='USER_UPDATED')setTimeout(navigate,0);
 });
});
document.getElementById('authDialog')?.addEventListener('close',()=>{
 if(path()==='assinante'||path()==='anunciante')location.hash='#inicio';
});
})();
