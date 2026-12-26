(function(){
'use strict';
window.scPasswordResetErrorMessage=function(error){
 const code=error?.code;
 const message=error?.message;
 if(code==='over_email_send_rate_limit'||message==='email rate limit exceeded'){
  return 'O serviço atingiu o limite de envio de e-mails. Confira se já recebeu um link, inclusive no spam. Se não recebeu, aguarde antes de tentar novamente.';
 }
 if(code==='over_request_rate_limit'||error?.status===429){
  return 'Houve muitas tentativas em pouco tempo. Aguarde antes de pedir outro link.';
 }
 return 'Não foi possível solicitar o link agora. Tente novamente mais tarde.';
};
})();
