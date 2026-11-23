
(function(){
'use strict';
const API='https://secret-live-api-preview.up.railway.app';
const el=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n};
async function call(path,method='GET',payload){
 if(!scClient)throw Error('Autenticação indisponível');
 const {data:{session}}=await scClient.auth.getSession();
 if(!session?.access_token)throw Error('Entre na sua conta para continuar.');
 const response=await fetch(API+path,{method,headers:{Authorization:'Bearer '+session.access_token,...(payload?{'Content-Type':'application/json'}:{})},...(payload?{body:JSON.stringify(payload)}:{})});
 const result=await response.json();
 if(!response.ok)throw Error(response.status===403?'Acesso não autorizado. Verifique sua identidade e as permissões.':response.status===401?'Sua sessão expirou. Entre novamente.':result.error||'Não foi possível completar a solicitação.');
 return result;
}
window.scReportListing=async function(listingId,button){
 if(!scClient){alert('Autenticação indisponível.');return}
 const {data:{user}}=await scClient.auth.getUser();
 if(!user){openAuth('visitante','login');return}
 const reason=prompt('Descreva o motivo da denúncia. A equipe administrativa fará a análise.','');
 if(reason===null)return;
 if(reason.trim().length<10||reason.trim().length>1000){alert('Descreva o motivo entre 10 e 1000 caracteres.');return}
 button.disabled=true;
 try{
  const {data:listing,error:lookupError}=await scClient.from('sc_public_listings').select('advertiser_id').eq('id',listingId).eq('published',true).maybeSingle();
  if(lookupError||!listing)throw Error('Anúncio indisponível.');
  const {error}=await scClient.from('sc_moderation_cases').insert({advertiser_id:listing.advertiser_id,reporter_id:user.id,reason:reason.trim()});
  if(error)throw error;
  alert('Denúncia recebida para análise. Obrigado.');
 }catch(e){alert('Não foi possível enviar: '+e.message)}
 finally{button.disabled=false}
};
window.scRequestFromListing=async function(listingId,button){
 if(!scClient){alert('Autenticação indisponível.');return}
 const {data:{session}}=await scClient.auth.getSession();
 if(!session?.access_token){openAuth('visitante','login');return}
 const minutesText=prompt('Solicitação privada de teste, sem pagamento e sem vídeo. Duração em minutos: 15, 30 ou 60','15');
 if(minutesText===null)return;
 const minutes=Number(minutesText);
 if(![15,30,60].includes(minutes)){alert('Escolha 15, 30 ou 60 minutos.');return}
 button.disabled=true;const previous=button.textContent;button.textContent='Enviando solicitação…';
 try{await call('/v1/live/private-requests','POST',{listingId,minutes});alert('Solicitação enviada para análise do acompanhante. Não há vídeo nem cobrança.')}
 catch(e){alert(e.message)}
 finally{button.disabled=false;button.textContent=previous}
};
const explorer=el('section','sc-live-panel');explorer.id='scLiveExplorer';const eh=el('h3','', 'Secret Live · Explorar');const ep=el('p','', 'Salas públicas são restritas a adultos autenticados e verificados. Transmissões e pagamentos ainda não estão disponíveis.');const es=el('p','sc-live-status','Vídeo indisponível nesta etapa.');const eb=el('button','', 'Verificar meu acesso');eb.type='button';eb.addEventListener('click',async()=>{eb.disabled=true;es.textContent='Consultando permissões…';try{const a=await call('/v1/live/eligibility');es.textContent=a.identityVerified?'Identidade verificada. A transmissão de vídeo ainda está desabilitada.':'Verificação de identidade e maioridade necessária antes de entrar em salas.'}catch(e){es.textContent=e.message}finally{eb.disabled=false}});const ea=el('div','sc-live-actions');ea.append(eb);explorer.append(eh,ep,ea,es);const target=document.getElementById('ao-vivo');if(target)target.append(explorer);else document.getElementById('explorar')?.parentNode?.insertBefore(explorer,document.getElementById('explorar'));
const panel=document.getElementById('accountPanel');if(!panel)return;
const tabs=panel.querySelector('.sc-account-tabs');if(!tabs)return;
const tab=el('button','','Secret Live');tab.type='button';tab.dataset.area='live';tab.id='sc-tab-live';tab.setAttribute('role','tab');tab.setAttribute('aria-controls','sc-view-live');tab.setAttribute('aria-selected','false');tabs.append(tab);
const view=el('div','sc-account-view');view.dataset.area='live';view.id='sc-view-live';view.setAttribute('role','tabpanel');view.setAttribute('aria-labelledby',tab.id);view.hidden=true;panel.append(view);tab.addEventListener('click',()=>scSelectArea('live'));
const box=el('section','sc-live-panel');box.append(el('h3','','Secret Live · Meu painel'),el('p','','Teste sua câmera e microfone localmente antes de transmitir. A prévia não é enviada a ninguém e não é gravada. Transmissão pública e privada permanecem bloqueadas até homologação.'));
const preview=el('section','sc-camera-preview');const video=el('video');video.autoplay=true;video.muted=true;video.playsInline=true;video.setAttribute('aria-label','Prévia local da câmera');const cameraStatus=el('p','sc-live-status','Câmera desligada — nenhum vídeo está sendo transmitido.');cameraStatus.setAttribute('role','status');const cameraActions=el('div','sc-live-actions');const startCamera=el('button','','Testar câmera');const stopCamera=el('button','','Desligar câmera');const micToggle=el('button','','Ativar microfone');stopCamera.disabled=true;micToggle.disabled=true;let localStream=null;
async function stopPreview(){if(localStream){localStream.getTracks().forEach(track=>track.stop());localStream=null}video.srcObject=null;startCamera.disabled=false;stopCamera.disabled=true;micToggle.disabled=true;micToggle.textContent='Ativar microfone';cameraStatus.textContent='Câmera desligada — nenhum vídeo está sendo transmitido.'}
startCamera.addEventListener('click',async()=>{startCamera.disabled=true;cameraStatus.textContent='Solicitando permissão para a câmera…';try{if(!navigator.mediaDevices?.getUserMedia)throw Error('É necessário HTTPS e um navegador com suporte à câmera.');localStream=await navigator.mediaDevices.getUserMedia({video:{facingMode:'user'},audio:false});video.srcObject=localStream;await video.play();stopCamera.disabled=false;micToggle.disabled=false;cameraStatus.textContent='Prévia local ativa. Ninguém pode assistir a esta imagem.'}catch(e){await stopPreview();cameraStatus.textContent='Não foi possível acessar a câmera: '+e.message}});
stopCamera.addEventListener('click',stopPreview);
micToggle.addEventListener('click',async()=>{if(!localStream)return;const audio=localStream.getAudioTracks();if(audio.length){audio.forEach(track=>{track.stop();localStream.removeTrack(track)});micToggle.textContent='Ativar microfone';cameraStatus.textContent='Microfone desligado. Prévia local ativa.';return}micToggle.disabled=true;try{const mic=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true},video:false});for(const track of mic.getAudioTracks())localStream.addTrack(track);micToggle.textContent='Desligar microfone';cameraStatus.textContent='Microfone ligado somente na prévia local; nada é transmitido.'}catch(e){cameraStatus.textContent='Microfone indisponível: '+e.message}finally{micToggle.disabled=false}});
cameraActions.append(startCamera,stopCamera,micToggle);preview.append(video,cameraActions,cameraStatus);box.append(preview);
document.addEventListener('visibilitychange',()=>{if(document.hidden)stopPreview()});window.addEventListener('pagehide',stopPreview);
const status=el('p','sc-live-status','Entre na sua conta para consultar permissões.');status.setAttribute('role','status');const actions=el('div','sc-live-actions');
const refresh=el('button','','Atualizar situação');const create=el('button','','Preparar sala pública (sem vídeo)');const inbox=el('div');const rooms=el('div');actions.append(refresh,create);box.append(actions,status,el('h4','','Solicitações privadas'),inbox,el('h4','','Minhas salas'),rooms,el('small','','Apenas operações de teste: não há publicação de vídeo, reservas pagas ou transmissão em andamento.'));view.append(box);
async function load(){refresh.disabled=true;status.textContent='Consultando permissões…';try{
 const eligibility=await call('/v1/live/eligibility');create.disabled=!eligibility.canHost;status.textContent=eligibility.canHost?'Acompanhante elegível. Salas de teste disponíveis; vídeo desabilitado.':eligibility.identityVerified?'Identidade verificada; a autorização para transmitir ainda não está liberada.':'Verificação de identidade e maioridade pendente.';
 inbox.replaceChildren();rooms.replaceChildren();
 if(!eligibility.canHost){inbox.append(el('p','','As solicitações recebidas aparecem após aprovação do acompanhante.'));return}
 const [requests,ownRooms]=await Promise.all([call('/v1/live/private-requests/inbox'),call('/v1/live/rooms/mine')]);
 const items=requests.requests||[];if(!items.length)inbox.append(el('p','','Nenhuma solicitação recebida.'));
 for(const item of items){const line=el('div','');line.append(el('span','', 'Solicitação '+item.id.slice(0,8)+' · '+item.requested_minutes+' min · '+item.status+' '));if(item.status==='requested'){for(const [label,action] of [['Aceitar','accept'],['Recusar','decline']]){const b=el('button','',label);b.type='button';b.addEventListener('click',async()=>{b.disabled=true;try{await call('/v1/live/private-requests/respond','POST',{requestId:item.id,action});await load()}catch(e){status.textContent=e.message;b.disabled=false}});line.append(b)}}inbox.append(line)}
 const list=ownRooms.rooms||[];if(!list.length)rooms.append(el('p','','Nenhuma sala cadastrada.'));
 for(const room of list){const line=el('div','');line.append(el('span','',room.mode+' · '+room.status+' · '+room.id.slice(0,8)+' '));if(['draft','scheduled'].includes(room.status)){const b=el('button','','Encerrar');b.type='button';b.addEventListener('click',async()=>{b.disabled=true;try{await call('/v1/live/rooms/end','POST',{roomId:room.id});await load()}catch(e){status.textContent=e.message;b.disabled=false}});line.append(b)}rooms.append(line)}
 }catch(e){status.textContent=e.message;create.disabled=true}finally{refresh.disabled=false}}
 refresh.addEventListener('click',load);create.disabled=true;create.addEventListener('click',async()=>{create.disabled=true;try{await call('/v1/live/rooms/public','POST');await load()}catch(e){status.textContent=e.message;create.disabled=false}});
 tab.addEventListener('click',load);
})();
