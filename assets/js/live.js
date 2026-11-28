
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
 if(!user){openAuth('assinante','login');return}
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
 if(!session?.access_token){openAuth('assinante','login');return}
 const minutesText=prompt('Solicitar sala privada. Duração em minutos: 15, 30 ou 60','15');
 if(minutesText===null)return;
 const minutes=Number(minutesText);
 if(![15,30,60].includes(minutes)){alert('Escolha 15, 30 ou 60 minutos.');return}
 button.disabled=true;const previous=button.textContent;button.textContent='Enviando solicitação…';
 try{await call('/v1/live/private-requests','POST',{listingId,minutes});alert('Solicitação enviada. Consulte o status em Salas ao Vivo.')}
 catch(e){alert(e.message)}
 finally{button.disabled=false;button.textContent=previous}
};
let sdkPromise, connectedRoom, roomChange=0;
let mediaHost=false;
function mediaSdk(){
 if(!sdkPromise)sdkPromise=import('https://cdn.jsdelivr.net/npm/livekit-client@2.15.6/dist/livekit-client.esm.mjs').catch(error=>{
  sdkPromise=null;throw error;
 });
 return sdkPromise;
}
async function disconnectMedia(){
 roomChange++;
 const room=connectedRoom;
 connectedRoom=null;
 mediaHost=false;
 if(room)await room.disconnect();
}
async function connectMedia(endpoint,roomId,output,message,{host=false,mic=false}={}){
 await disconnectMedia();
 const change=++roomChange;
 const [sdk,access]=await Promise.all([mediaSdk(),call(endpoint,'POST',{roomId})]);
 if(change!==roomChange)return;
 const room=new sdk.Room();
 connectedRoom=room;
 mediaHost=host;
 const nodes=new Map();
 room.on(sdk.RoomEvent.TrackSubscribed,track=>{
  const node=track.attach();
  if(node.tagName==='VIDEO')node.playsInline=true;
  nodes.set(track,node);output.append(node);
 });
 room.on(sdk.RoomEvent.TrackUnsubscribed,track=>{
  const node=nodes.get(track);
  if(node){track.detach(node);node.remove();nodes.delete(track)}
 });
 room.on(sdk.RoomEvent.Disconnected,()=>{
  output.replaceChildren();
  if(connectedRoom===room){
   connectedRoom=null;message.textContent='A conexão com a sala foi encerrada.';
  }
 });
 try{
  output.replaceChildren();
  await room.connect(access.url,access.token);
  if(change!==roomChange){await room.disconnect();return}
  if(host){
   const camera=await room.localParticipant.setCameraEnabled(true);
   if(!camera?.track)throw Error('A câmera não foi publicada.');
   const node=camera.track.attach();node.muted=true;node.playsInline=true;output.append(node);
   if(mic)await room.localParticipant.setMicrophoneEnabled(true);
   await call('/v1/live/media/activate','POST',{roomId});
  }else{
   await room.startAudio().catch(()=>{});
  }
  if(change!==roomChange){await room.disconnect();return}
  message.textContent=host?'Você está ao vivo.':'Conectado à sala.';
 }catch(error){
  if(connectedRoom===room){connectedRoom=null;mediaHost=false}
  await room.disconnect();
  throw error;
 }
}
function liveButton(label,handler){
 const button=el('button','',label);button.type='button';
 button.onclick=async()=>{
  button.disabled=true;
  try{await handler()}finally{button.disabled=false}
 };
 return button;
}

const explorer=el('section','sc-live-panel');explorer.id='scLiveExplorer';
const es=el('p','sc-live-status','Consulte as salas disponíveis.');es.setAttribute('role','status');
const publicRooms=el('div'),privateRooms=el('div'),viewerMedia=el('div','sc-camera-preview');
const attend=roomId=>liveButton('Assistir',async()=>{
 try{await connectMedia('/v1/live/media/join',roomId,viewerMedia,es)}
 catch(error){es.textContent=error.message}
});
const refreshViewer=liveButton('Ver salas e solicitações',async()=>{
 es.textContent='Carregando salas…';
 try{
  const {data:{session}}=await scClient.auth.getSession();
  if(!session){openAuth('assinante','login');es.textContent='Entre para consultar suas salas.';return}
  const eligibility=await call('/v1/live/eligibility');
  publicRooms.replaceChildren();privateRooms.replaceChildren();
  if(!eligibility.mediaEnabled){es.textContent='O provedor de transmissão ainda não está configurado.';return}
  if(!eligibility.identityVerified){es.textContent='Confirme sua identidade e maioridade para assistir.';return}
  const [open,own]=await Promise.all([call('/v1/live/media/public'),call('/v1/live/private-requests/mine')]);
  for(const room of open.rooms){
   const line=el('p','',''+room.name+(room.city?' · '+room.city:'')+' ');line.append(attend(room.id));publicRooms.append(line);
  }
  if(!open.rooms.length)publicRooms.append(el('p','','Nenhuma sala pública ao vivo.'));
  const requestLabels={requested:'Aguardando resposta',accepted:'Aceita',declined:'Recusada',cancelled:'Cancelada',completed:'Encerrada',expired:'Expirada'};
  for(const request of own.requests){
   const line=el('p','',requestLabels[request.status]||request.status);
   if(request.status==='accepted'&&request.room_id)line.append(attend(request.room_id));
   privateRooms.append(line);
  }
  if(!own.requests.length)privateRooms.append(el('p','','Nenhuma solicitação.'));
  es.textContent='';
 }catch(error){es.textContent=error.message}
});
const leave=liveButton('Sair da transmissão',async()=>{await disconnectMedia();es.textContent='Você saiu da sala.'});
explorer.append(el('h3','','Secret Live'),refreshViewer,es,el('h4','','Salas públicas'),publicRooms,
 el('h4','','Minhas solicitações privadas'),privateRooms,viewerMedia,leave);
document.getElementById('ao-vivo')?.append(explorer);
window.addEventListener('pagehide',()=>{void disconnectMedia()});
scClient?.auth.onAuthStateChange(event=>{if(event==='SIGNED_OUT')setTimeout(()=>{void disconnectMedia()},0)});

const panel=document.getElementById('accountPanel');if(!panel)return;
const tabs=panel.querySelector('.sc-account-tabs');if(!tabs)return;
const tab=el('button','','Secret Live');tab.type='button';tab.dataset.area='live';tab.id='sc-tab-live';tab.setAttribute('role','tab');tab.setAttribute('aria-controls','sc-view-live');tab.setAttribute('aria-selected','false');tabs.append(tab);
const view=el('div','sc-account-view');view.dataset.area='live';view.id='sc-view-live';view.setAttribute('role','tabpanel');view.setAttribute('aria-labelledby',tab.id);view.hidden=true;panel.append(view);tab.addEventListener('click',()=>scSelectArea('live'));
const box=el('section','sc-live-panel');box.id='scSecretLiveStudio';box.append(el('p','','Teste a câmera e o microfone antes de começar. A prévia fica no seu dispositivo.'));
const preview=el('section','sc-camera-preview');const video=el('video');video.autoplay=true;video.muted=true;video.playsInline=true;video.setAttribute('aria-label','Prévia local da câmera');const cameraStatus=el('p','sc-live-status','Câmera desligada — nenhum vídeo está sendo transmitido.');cameraStatus.setAttribute('role','status');const cameraActions=el('div','sc-live-actions');const startCamera=el('button','','Testar câmera');const stopCamera=el('button','','Desligar câmera');const micToggle=el('button','','Ativar microfone');stopCamera.disabled=true;micToggle.disabled=true;let localStream=null;
async function stopPreview(){if(localStream){localStream.getTracks().forEach(track=>track.stop());localStream=null}video.srcObject=null;startCamera.disabled=false;stopCamera.disabled=true;micToggle.disabled=true;micToggle.textContent='Ativar microfone';cameraStatus.textContent='Câmera desligada — nenhum vídeo está sendo transmitido.'}
startCamera.addEventListener('click',async()=>{startCamera.disabled=true;cameraStatus.textContent='Solicitando permissão para a câmera…';try{if(!navigator.mediaDevices?.getUserMedia)throw Error('É necessário HTTPS e um navegador com suporte à câmera.');localStream=await navigator.mediaDevices.getUserMedia({video:{facingMode:'user'},audio:false});video.srcObject=localStream;await video.play();stopCamera.disabled=false;micToggle.disabled=false;cameraStatus.textContent='Prévia local ativa. Ninguém pode assistir a esta imagem.'}catch(e){await stopPreview();cameraStatus.textContent='Não foi possível acessar a câmera: '+e.message}});
stopCamera.addEventListener('click',stopPreview);
micToggle.addEventListener('click',async()=>{if(!localStream)return;const audio=localStream.getAudioTracks();if(audio.length){audio.forEach(track=>{track.stop();localStream.removeTrack(track)});micToggle.textContent='Ativar microfone';cameraStatus.textContent='Microfone desligado. Prévia local ativa.';return}micToggle.disabled=true;try{const mic=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true},video:false});for(const track of mic.getAudioTracks())localStream.addTrack(track);micToggle.textContent='Desligar microfone';cameraStatus.textContent='Microfone ligado somente na prévia local; nada é transmitido.'}catch(e){cameraStatus.textContent='Microfone indisponível: '+e.message}finally{micToggle.disabled=false}});
cameraActions.append(startCamera,stopCamera,micToggle);preview.append(video,cameraActions,cameraStatus);box.append(preview);
document.addEventListener('visibilitychange',()=>{if(document.hidden)stopPreview()});window.addEventListener('pagehide',stopPreview);
const status=el('p','sc-live-status','Entre na sua conta para consultar permissões.');status.setAttribute('role','status');const actions=el('div','sc-live-actions');
const refresh=el('button','','Atualizar situação');const create=el('button','','Criar sala pública');const inbox=el('div');const rooms=el('div');actions.append(refresh,create);box.append(actions,status,el('h4','','Solicitações privadas'),inbox,el('h4','','Minhas salas'),rooms);view.append(box);
const hostMedia=el('div','sc-camera-preview');box.append(hostMedia);
const micLabel=el('label','','Transmitir com microfone ');const broadcastMic=el('input');broadcastMic.type='checkbox';micLabel.append(broadcastMic);actions.append(micLabel);
async function load(){refresh.disabled=true;status.textContent='Consultando permissões…';try{
 const eligibility=await call('/v1/live/eligibility');create.disabled=!eligibility.canHost||!eligibility.mediaEnabled;status.textContent=eligibility.canHost?(eligibility.mediaEnabled?'Crie uma sala pública ou aceite uma solicitação privada.':'O provedor de transmissão ainda não está configurado.'):eligibility.identityVerified?'Identidade verificada; a autorização para transmitir ainda não está liberada.':'Verificação de identidade e maioridade pendente.';
 inbox.replaceChildren();rooms.replaceChildren();
 if(!eligibility.canHost){inbox.append(el('p','','As solicitações recebidas aparecem após aprovação do acompanhante.'));return}
 const [requests,ownRooms]=await Promise.all([call('/v1/live/private-requests/inbox'),call('/v1/live/rooms/mine')]);
 const items=requests.requests||[];if(!items.length)inbox.append(el('p','','Nenhuma solicitação recebida.'));
 for(const item of items){const line=el('div','');line.append(el('span','', 'Solicitação '+item.id.slice(0,8)+' · '+item.requested_minutes+' min · '+item.status+' '));if(item.status==='requested'){for(const [label,action] of [['Aceitar','accept'],['Recusar','decline']]){const b=el('button','',label);b.type='button';b.addEventListener('click',async()=>{b.disabled=true;try{await call('/v1/live/private-requests/respond','POST',{requestId:item.id,action});await load()}catch(e){status.textContent=e.message;b.disabled=false}});line.append(b)}}inbox.append(line)}
 const list=ownRooms.rooms||[];if(!list.length)rooms.append(el('p','','Nenhuma sala cadastrada.'));
 const roomLabels={draft:'Preparada',scheduled:'Agendada',live:'Ao vivo',ended:'Encerrada',blocked:'Bloqueada',paused:'Pausada'};
 for(const room of list){
  const line=el('div','sc-live-actions');
  line.append(el('span','',(room.mode==='public'?'Sala pública':'Sala privada')+' · '+(roomLabels[room.status]||room.status)));
  if(['draft','scheduled','live'].includes(room.status)){
   if(eligibility.mediaEnabled){
    const start=liveButton(room.status==='live'?'Reconectar câmera':'Iniciar transmissão',async()=>{
     try{
      await stopPreview();
      await connectMedia('/v1/live/media/start',room.id,hostMedia,status,{host:true,mic:broadcastMic.checked});
     }catch(error){status.textContent=error.message}
    });
    line.append(start);
   }
   line.append(liveButton('Encerrar',async()=>{
    try{
     await call('/v1/live/rooms/end','POST',{roomId:room.id});await disconnectMedia();await load();
    }catch(error){status.textContent=error.message}
   }));
  }
  rooms.append(line);
 }
 }catch(e){status.textContent=e.message;create.disabled=true}finally{refresh.disabled=false}}
 refresh.addEventListener('click',load);create.disabled=true;create.addEventListener('click',async()=>{create.disabled=true;try{await call('/v1/live/rooms/public','POST');await load()}catch(e){status.textContent=e.message;create.disabled=false}});
 tab.addEventListener('click',load);
 window.scLoadLiveStudio=load;
 window.scCloseLiveStudio=()=>{void stopPreview();if(mediaHost)void disconnectMedia()};
 window.addEventListener('hashchange',()=>{
  if(!/^#\/(acompanhante|anunciante)(?:\/|$)/.test(location.hash))window.scCloseLiveStudio();
  if(location.hash!=='#ao-vivo'&&!mediaHost)void disconnectMedia();
 });
})();
