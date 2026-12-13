(function(){
'use strict';
const eye='<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Z"/><circle cx="12" cy="12" r="2.5"/><path class="sc-password-eye-slash" d="m4 4 16 16"/></svg>';
for(const input of document.querySelectorAll('input[data-password-visibility]')){
 const wrap=document.createElement('span');wrap.className='sc-password-field';
 input.before(wrap);wrap.append(input);
 const button=document.createElement('button');button.type='button';button.className='sc-password-eye';
 button.setAttribute('aria-controls',input.id);button.innerHTML=eye;
 function sync(){
  const visible=input.type==='text';
  const label=(visible?'Ocultar ':'Mostrar ')+input.dataset.passwordVisibility;
  button.setAttribute('aria-label',label);button.title=label;
  button.setAttribute('aria-pressed',String(visible));
 }
 button.onclick=()=>{input.type=input.type==='text'?'password':'text';sync()};
 wrap.append(button);sync();
 input.form?.addEventListener('reset',()=>{input.type='password';sync()});
}
})();
