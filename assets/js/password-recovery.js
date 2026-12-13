(function(){
'use strict';
const status=document.getElementById('status');
const requestForm=document.getElementById('requestForm');
const newForm=document.getElementById('newPasswordForm');
const heading=document.getElementById('resetHeading');
const intro=document.getElementById('intro');
const password=document.getElementById('password');
const confirmation=document.getElementById('confirm');
const freshLink=document.getElementById('freshLink');
const client=window.supabase?.createClient('https://mqtzyuusvninahljvvwf.supabase.co','sb_publishable_aX8C6tmf-uACmKm1uz--iw_e9ijyhNh',{auth:{detectSessionInUrl:false,persistSession:false}});
if(!client){status.textContent='Serviço de autenticação indisponível. Atualize a página e tente novamente.';return}
let recovery=false;
const url=new URL(location.href);
const hash=new URLSearchParams(url.hash.slice(1));
const read=name=>hash.get(name)??url.searchParams.get(name);
const isCallback=['type','access_token','refresh_token','token_hash','code','error','error_code','error_description'].some(name=>read(name)!==null);
function showInvalidLink(){
 heading.textContent='Link indisponível';
 intro.textContent='Este link expirou, já foi usado ou não pôde ser validado.';
 status.textContent='Solicite um novo link para trocar sua senha.';
 freshLink.hidden=false;
}
async function restoreRecoverySession(){
 requestForm.hidden=true;
 heading.textContent='Trocar senha';
 intro.textContent='Validando o link de recuperação…';
 const type=read('type'),tokenHash=read('token_hash');
 const access=read('access_token'),refresh=read('refresh_token');
 history.replaceState(null,'',url.pathname);
 try{
  if(read('error')||read('error_code')||type!=='recovery')throw Error('Invalid recovery link');
  let result;
  if(tokenHash)result=await client.auth.verifyOtp({token_hash:tokenHash,type:'recovery'});
  else if(access&&refresh)result=await client.auth.setSession({access_token:access,refresh_token:refresh});
  if(result?.error||!result?.data?.session)throw Error('Invalid recovery session');
  recovery=true;
  intro.textContent='Digite e confirme a nova senha. Use pelo menos 12 caracteres.';
  newForm.hidden=false;
  password.focus();
 }catch{showInvalidLink()}
}
if(isCallback)void restoreRecoverySession();
requestForm.addEventListener('submit',async event=>{
 event.preventDefault();
 const input=document.getElementById('email'),button=document.getElementById('send');
 if(!input.reportValidity())return;
 button.disabled=true;
 status.textContent='Enviando solicitação…';
 try{
  const {error}=await client.auth.resetPasswordForEmail(input.value.trim().toLowerCase(),{redirectTo:location.origin+'/recuperar-senha.html'});
  if(error)throw error;
  status.textContent='Se este e-mail estiver cadastrado, enviaremos um link de recuperação. Confira também o spam.';
 }catch(error){status.textContent=window.scPasswordResetErrorMessage(error)}
 finally{button.disabled=false}
});
newForm.addEventListener('submit',async event=>{
 event.preventDefault();
 if(!recovery)return;
 if(password.value.length<12){status.textContent='A senha deve ter pelo menos 12 caracteres.';return}
 if(password.value!==confirmation.value){status.textContent='As senhas não coincidem.';confirmation.focus();return}
 const button=document.getElementById('save');button.disabled=true;
 try{
  const {error}=await client.auth.updateUser({password:password.value});
  if(error)throw error;
  recovery=false;
  newForm.reset();newForm.hidden=true;
  heading.textContent='Senha alterada';
  intro.textContent='Você já pode entrar com a nova senha.';
  status.textContent='';
  document.getElementById('backToLogin').hidden=false;
  await client.auth.signOut({scope:'local'});
 }catch{if(recovery)status.textContent='Não foi possível salvar a nova senha. Tente novamente ou solicite outro link.'}
 finally{button.disabled=false}
});
})();
