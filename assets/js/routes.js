/* Secret Company: public/visitor/advertiser/staff navigation boundaries. */
(function(){
'use strict';
const routes=new Set(['assinante','anunciante','admin']);
let handling=false;
let pending=false;
async function navigate(){
 if(handling){pending=true;return;}
 const path=location.hash.replace(/^#\/?/,'').split('/')[0];
 if(!routes.has(path)){document.body.classList.remove('sc-workspace-route');return;}
 document.body.classList.add('sc-workspace-route');
 handling=true;
 try{
  const client=window.scClient||null;
  const dialog=document.getElementById('authDialog');
  if(!dialog)return;
  if(!dialog.open)window.openAuth(path==='anunciante'?'anunciante':'visitante','login');
  const session=client?await client.auth.getUser():{data:{user:null}};
  const user=session?.data?.user;
  if(!user){document.getElementById('authSubtitle').textContent='Entre na sua conta para acessar esta área.';return}
  await window.refreshAccountPanel?.();
  const area=path==='admin'?'admin':path==='anunciante'?'anuncio':'conta';
  const button=document.querySelector('.sc-account-tabs button[data-area="'+area+'"]');
  if(path==='admin'&&(!button||button.hidden)){document.getElementById('accountStatus').textContent='Área administrativa restrita à equipe autorizada.';window.scSelectArea?.('conta');return}
  if(path==='anunciante'&&(!button||button.hidden)){window.scSelectArea?.('conta');document.getElementById('accountStatus').textContent='Solicite acesso como anunciante na seção Minha conta.';return}
  window.scSelectArea?.(area);
 }finally{handling=false;if(pending){pending=false;queueMicrotask(navigate)}}
}
window.addEventListener('hashchange',navigate);
window.addEventListener('DOMContentLoaded',()=>{navigate();window.scClient?.auth.onAuthStateChange(()=>{const p=location.hash.slice(1).replace(/^\//,'').split('/')[0];if(routes.has(p))setTimeout(navigate,0)})});
 document.getElementById('authDialog')?.addEventListener('close',()=>{if(document.body.classList.contains('sc-workspace-route'))location.hash='#inicio'});
})();
