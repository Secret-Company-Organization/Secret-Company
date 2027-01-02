// Canal público de denúncias e dados pessoais: funciona sem conta e sem carregar a biblioteca de sessão.
(()=>{
'use strict';
const field=id=>document.getElementById(id);
const form=field('reportForm'),status=field('status'),kind=field('kind'),email=field('email'),send=field('send');
const sync=()=>{
 email.required=kind.value==='data_protection';
 field('emailLabel').textContent=email.required?'Seu e-mail para resposta':'Seu e-mail para resposta (opcional)';
};
const wanted=new URLSearchParams(location.search).get('tipo');
if([...kind.options].some(option=>option.value===wanted))kind.value=wanted;
kind.addEventListener('change',sync);sync();
form.addEventListener('submit',async event=>{
 event.preventDefault();
 const description=field('description').value.trim();
 if(description.length<20){status.textContent='Descreva o caso com pelo menos 20 caracteres.';field('description').focus();return}
 send.disabled=true;status.textContent='Enviando…';
 try{
  const response=await fetch('https://mqtzyuusvninahljvvwf.supabase.co/rest/v1/rpc/sc_submit_public_report',{
   method:'POST',credentials:'omit',
   headers:{apikey:'sb_publishable_aX8C6tmf-uACmKm1uz--iw_e9ijyhNh','content-type':'application/json'},
   body:JSON.stringify({p_kind:kind.value,p_description:description,p_target:field('target').value.trim()||null,p_email:email.value.trim()||null})
  });
  const result=await response.json();
  if(!response.ok)throw result;
  form.reset();form.hidden=true;
  status.textContent='Recebemos seu relato. Anote o protocolo: '+result+'.';
 }catch(error){
  status.textContent={'54000':'Muitos envios em pouco tempo. Tente novamente em uma hora.','22023':'Revise os campos e tente novamente.'}[error?.code]||'Não foi possível enviar. Verifique sua conexão e tente novamente.';
 }finally{send.disabled=false}
});
})();
