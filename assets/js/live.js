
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
const perMinute=cents=>(cents/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'})+'/min';
function confirmPrivateRequest(rate){
 return confirm('Enviar solicitação de sala privada? A sessão começa quando os dois estiverem na sala.'+(rate?' O valor é '+perMinute(rate)+', descontado do seu saldo a cada minuto iniciado.':''));
}
window.scRequestFromListing=async function(listingId,button,advertiserId){
 if(!scClient){alert('Autenticação indisponível.');return}
 const {data:{session}}=await scClient.auth.getSession();
 if(!session?.access_token){openAuth('assinante','login');return}
 if(session.user.id===advertiserId){alert('Use outra conta verificada para solicitar uma sala privada neste perfil.');return}
 button.disabled=true;
 const previous=button.textContent;
 try{
  const {rates}=await call('/v1/live/eligibility');
  const rate=rates?.private||0;
  if(!confirmPrivateRequest(rate))return;
  button.textContent='Enviando solicitação…';
  await call('/v1/live/private-requests','POST',{listingId,...(rate?{acceptRateCents:rate}:{})});
  alert('Solicitação enviada. Acompanhe em Ao Vivo, em Minhas solicitações privadas.');
 }
 catch(e){alert(e.message)}
 finally{button.disabled=false;button.textContent=previous}
};
let publicLiveCache,publicLiveExpires=0;
window.scPublicLiveListings=function(){
 if(!publicLiveCache||Date.now()>=publicLiveExpires){
  publicLiveExpires=Date.now()+15000;
  publicLiveCache=fetch(API+'/v1/live/public-availability').then(async response=>{
   if(!response.ok)throw Error('Consulta de salas indisponível');
   const data=await response.json();
   return new Set(data.listingIds);
  }).catch(error=>{publicLiveCache=null;throw error});
 }
 return publicLiveCache;
};
let sdkPromise, connectedRoom, roomChange=0;
let mediaHost=false;
let activeHost,activeViewer;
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
// Sala privada: câmera e áudio do convidado, vistos só pelo anfitrião.
const guestMedia=el('div','sc-live-guest');
async function connectMedia(endpoint,roomId,output,message,{host=false,rate=0}={}){
 await disconnectMedia();
 const change=++roomChange;
 mediaHost=host;
 let sdk,access;
 try{
  [sdk,access]=await Promise.all([mediaSdk(),call(endpoint,'POST',{roomId,...(rate?{acceptRateCents:rate}:{})})]);
 }catch(error){
  if(change!==roomChange)return;
  mediaHost=false;
  throw error;
 }
 if(change!==roomChange)return;
 const room=new sdk.Room();
 connectedRoom=room;
 const nodes=new Map();
 room.on(sdk.RoomEvent.TrackSubscribed,track=>{
  const node=track.attach();
  if(node.tagName==='VIDEO')node.playsInline=true;
  if(activeViewer?.room===room)node.muted=activeViewer.muted;
  nodes.set(track,node);(host?guestMedia:output).append(node);
 });
 room.on(sdk.RoomEvent.TrackUnsubscribed,track=>{
  const node=nodes.get(track);
  if(node){track.detach(node);node.remove();nodes.delete(track)}
 });
 // Queda curta de rede: o LiveKit refaz a conexão sozinho; a cobrança segue as regras do servidor.
 const report=text=>{if(connectedRoom===room)for(const target of new Set([message,host?stageFeedback:viewerStatus]))target.textContent=text};
 for(const event of [sdk.RoomEvent.SignalReconnecting,sdk.RoomEvent.Reconnecting])room.on(event,()=>report('Conexão instável. Reconectando…'));
 room.on(sdk.RoomEvent.Reconnected,()=>report('Conexão restabelecida.'));
 room.on(sdk.RoomEvent.Disconnected,()=>{
  for(const [track,node] of nodes){track.detach(node);node.remove()}
  nodes.clear();
  if(host)guestMedia.replaceChildren();
  if(activeHost?.room===room)activeHost.close();
  if(activeViewer?.room===room)activeViewer.close();
  if(connectedRoom===room){
   connectedRoom=null;mediaHost=false;message.textContent='A conexão com a sala foi encerrada.';
  }
 });
 try{
  output.replaceChildren();
  await room.connect(access.url,access.token);
  if(change!==roomChange){await room.disconnect();return}
  if(host){
   const camera=await room.localParticipant.setCameraEnabled(true,{facingMode:'user'});
   if(!camera?.track)throw Error('A câmera não foi publicada.');
   if(change!==roomChange){await room.disconnect();return}
   await call('/v1/live/media/activate','POST',{roomId});
  }else{
   await room.startAudio().catch(()=>{});
  }
  if(change!==roomChange){await room.disconnect();return}
  message.textContent=host?'Você está ao vivo.':'Conectado à sala.';
  return {room,sdk};
 }catch(error){
  if(connectedRoom===room){connectedRoom=null;mediaHost=false}
  await room.disconnect();
  if(change===roomChange)throw error;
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

function mountRoomChat(container,room,sdk,composerSlot){
 const topic='secret-live-chat';
 const limit=500;
 const encoder=new TextEncoder(),decoder=new TextDecoder('utf-8',{fatal:true});
 const log=el('div',composerSlot?'sc-live-chat-log sc-live-chat-overlay':'sc-live-chat-log');
 log.setAttribute('role','log');
 log.setAttribute('aria-label','Mensagens da sala');
 const form=el('form','sc-live-chat-form');
 const input=el('input');input.type='text';input.maxLength=limit;input.required=true;
 input.placeholder='Escreva uma mensagem';input.setAttribute('aria-label','Mensagem para a sala');input.autocomplete='off';
 const send=el('button','','Enviar');send.type='submit';
 const notice=el('p','sc-live-chat-status');notice.setAttribute('role','status');
 form.append(input,send);
 const chat=composerSlot?el('div','sc-live-chat-composer'):el('details','sc-live-chat');
 if(composerSlot){
  chat.append(form,notice);
  container.append(log);
  composerSlot.prepend(chat);
 }else{
  chat.open=true;
  chat.append(el('summary','','Chat da sala'),log,form,notice);
  container.append(chat);
 }

 function appendMessage(author,message){
  const row=el('p');
  row.append(el('strong','',author+': '),document.createTextNode(message));
  const atBottom=log.scrollHeight-log.scrollTop-log.clientHeight<35;
  log.append(row);
  if(log.childElementCount>100)log.firstElementChild.remove();
  if(atBottom)log.scrollTop=log.scrollHeight;
 }
 function receive(bytes,participant,_,messageTopic){
  if(messageTopic!==topic||!participant||bytes.byteLength>limit*4)return;
  let message;
  try{message=decoder.decode(bytes).trim()}catch{return}
  if(message&&message.length<=limit)appendMessage(participant.permissions?.canPublish&&!mediaHost?'Anfitrião':'Participante',message);
 }
 let closed=false;
 form.addEventListener('submit',async event=>{
  event.preventDefault();
  if(send.disabled||closed)return;
  const message=input.value.trim();
  if(!message||message.length>limit)return;
  send.disabled=true;
  input.readOnly=true;
  notice.textContent='';
  try{
   await room.localParticipant.publishData(encoder.encode(message),{reliable:true,topic});
   if(closed)return;
   appendMessage('Você',message);
   input.value='';
  }catch{
   if(!closed)notice.textContent='Não foi possível enviar. Tente novamente.';
  }finally{
   send.disabled=false;
   input.readOnly=false;
  }
 });
 room.on(sdk.RoomEvent.DataReceived,receive);
 return ()=>{
  closed=true;
  room.off(sdk.RoomEvent.DataReceived,receive);
  if(composerSlot)log.remove();
  chat.remove();
 };
}

const explorer=el('section','sc-live-panel');explorer.id='scLiveExplorer';
const es=el('p','sc-live-status','');es.setAttribute('role','status');
const publicRooms=el('div','sc-live-directory'),recentRooms=el('div','sc-live-directory'),privateRooms=el('div','sc-private-list');
const directoryStatus=el('p','sc-live-status');directoryStatus.setAttribute('role','status');
const presence=el('p','sc-life-presence','Consultando presença…');
presence.setAttribute('role','status');
// Presença na vitrine e disponibilidade de transmissão são independentes.
async function updatePresence(run){
 try{
  let total=0;
  for(let offset=0;run===directoryRun;offset+=500){
   const rows=await catalogRequest('sc_public_listings',{select:'id',published:'eq.true',is_demo:'eq.false',order:'id.asc',offset,limit:500});
   for(let start=0;start<rows.length;start+=40){
    if(run!==directoryRun)return;
    const ids=rows.slice(start,start+40).map(row=>row.id);
    const response=await fetch(catalogBase+'/rest/v1/rpc/sc_catalog_online',{method:'POST',headers:{...catalogHeaders,'Content-Type':'application/json'},body:JSON.stringify({p_ids:ids})});
    if(!response.ok)throw Error();
    const states=new Map((await response.json()).map(row=>[row.listing_id,row.is_online]));
    if(ids.some(id=>typeof states.get(id)!=='boolean'))throw Error();
    total+=ids.filter(id=>states.get(id)).length;
   }
   if(rows.length<500)break;
  }
  if(run===directoryRun)presence.textContent=total+(total===1?' pessoa online na vitrine':' pessoas online na vitrine');
 }catch{if(run===directoryRun)presence.textContent='Presença indisponível'}
}
async function enrichDirectory(items){
 const ids=items.map(item=>item.listingId);
 if(!ids.length)return;
 const profiles=await catalogRequest('sc_public_listings',{select:'id,displayed_age,neighborhood,state_code',published:'eq.true',id:'in.('+ids.join(',')+')'});
 const byId=new Map(profiles.map(row=>[row.id,row]));
 for(const item of items)Object.assign(item,byId.get(item.listingId));
}
publicRooms.classList.add('sc-broadcasts');
let directoryRun=0;
function renderDirectory(target,items,active,demo=false){
 target.replaceChildren();
 if(!items.length){
  target.append(el('p','sc-live-empty',active?'Nenhum acompanhante ao vivo agora.':'Nenhuma transmissão recente.'));
  return;
 }
 for(const item of items){
  const entry=el('article',active?'sc-live-directory-entry is-broadcasting':'sc-live-directory-entry');
  const imageFrame=el('a','sc-live-directory-photo');
  imageFrame.href='#/perfil/'+encodeURIComponent(item.listingId);
  imageFrame.setAttribute('aria-label','Ver perfil de '+item.name);
  const photo=el('img');photo.src=coverUrl(item.listingId);photo.alt='Foto de '+item.name;
  photo.width=480;photo.height=600;photo.loading='lazy';photo.decoding='async';
  photo.addEventListener('error',()=>imageFrame.replaceChildren(el('span','','Foto indisponível')),{once:true});
  imageFrame.append(photo);
  const info=el('div','sc-live-directory-info');
  const profile=el('a','sc-live-directory-name',catalogName({...item,stage_name:item.name}));profile.href='#/perfil/'+encodeURIComponent(item.listingId);
  if(demo){
   if(item.verified_badge===true){
    const badge=el('span','sc-card-verified');
    badge.setAttribute('role','img');
    badge.setAttribute('aria-label','Selo demonstrativo');
    profile.append(badge);
   }
  }else appendIdentityCheck(profile,item);
  const state=el('span',active?'sc-live-tag sc-live-tag-active':'sc-live-tag',active?'Online':'Offline');
  if(demo)state.textContent+=' · Demo';
  info.append(state,profile);
  if(active&&item.rateCents)info.append(el('span','sc-live-directory-meta',perMinute(item.rateCents)));
  const location=[item.neighborhood?.trim()||item.city,item.state_code].filter(Boolean).join(' · ');
  if(location)info.append(el('span','sc-live-directory-meta',location));
  if(!active&&item.endedAt)entry.title='Última transmissão · '+new Date(item.endedAt).toLocaleString('pt-BR');
  entry.append(imageFrame,info);
  if(demo){
   const controls=active?entry:el('div','sc-live-contacts');
   if(!active)info.append(controls);
   for(const [label,cls] of active?[['Assistir','sc-live-directory-watch'],['♡ Favoritar','sc-live-save']]:[['WhatsApp','sc-whatsapp'],['Telegram','sc-telegram']]){
    const button=el('button',cls,label);
    button.type='button';
    button.disabled=cls!=='sc-live-directory-watch';
    if(!button.disabled)button.onclick=()=>openDemoViewer(item);
    controls.append(button);
   }
  }else if(active){
   const watch=el('button','sc-live-directory-watch','Assistir');watch.type='button';
   watch.onclick=()=>window.scOpenPublicLive(item.listingId);
   const save=el('button','sc-live-save','♡ Favoritar');save.type='button';
   save.onclick=async()=>{
    save.disabled=true;
    try{
     const session=(await scClient?.auth.getSession())?.data.session;
     if(!session){openAuth('assinante','login');return}
     if(!await setCatalogFavorite(scClient,session.user.id,item.listingId,true))throw Error();
     save.textContent='♥ Favoritado';
    }catch{directoryStatus.textContent='Não foi possível favoritar o perfil.'}
    finally{save.disabled=false}
   };
   entry.append(watch,save);
  }else{
   const contacts=el('div','sc-live-contacts');
   contacts.dataset.listing=item.listingId;info.append(contacts);
  }
  target.append(entry);
 }
}
async function refreshContacts(run){
 const session=(await scClient?.auth.getSession())?.data.session;
 if(!session||run!==directoryRun)return;
 const {data,error}=await scClient.rpc('sc_is_verified_subscriber');
 if(error||data!==true||run!==directoryRun)return;
 for(const host of recentRooms.querySelectorAll('.sc-live-contacts')){
  if(run!==directoryRun)return;
  const links=await scClient.rpc('sc_public_contact_links',{p_listing_id:host.dataset.listing});
  if(!links.error&&run===directoryRun)scProfileTools.appendContacts(host,links.data||[],host.dataset.listing);
 }
}
async function refreshExamples(run){
 try{
  const profiles=await catalogRequest('sc_public_listings',{
   select:'id,stage_name,displayed_age,neighborhood,city,state_code,is_demo,verified_badge',
   published:'eq.true',is_demo:'eq.true',order:'stage_name.asc',limit:20
  });
  if(run!==directoryRun)return;
  const examples=profiles.filter(p=>p.is_demo===true).map(p=>({...p,listingId:p.id,name:p.stage_name}));
  for(const [index,grid] of exampleGrids.entries()){
   const group=examples.slice(index*10,index*10+10);
   grid.parentElement.hidden=!group.length;
   if(group.length)renderDirectory(grid,group,index===0,true);
   else grid.replaceChildren();
  }
 }catch{
  if(run===directoryRun)for(const grid of exampleGrids)grid.parentElement.hidden=true;
 }
}
async function refreshDirectory(){
 const run=++directoryRun;
 void updatePresence(run);
 void refreshExamples(run);
 if(!publicRooms.childElementCount)directoryStatus.textContent='Carregando transmissões…';
 try{
  const response=await fetch(API+'/v1/live/public-directory');
  if(!response.ok)throw Error('Não foi possível carregar a programação ao vivo.');
  const directory=await response.json();
  const items=[...directory.active,...directory.recent];
  await Promise.allSettled([window.scCatalogIdentityVerified?.(items),enrichDirectory(items)]);
  if(run!==directoryRun)return;
  renderDirectory(publicRooms,directory.active,true);
  renderDirectory(recentRooms,directory.recent,false);
  if(directory.recent.length)void refreshContacts(run).catch(()=>{});
  directoryStatus.textContent='';
 }catch{
  if(run!==directoryRun)return;
  publicRooms.replaceChildren();recentRooms.replaceChildren();
  directoryStatus.textContent='Não foi possível carregar as transmissões. Tente atualizar.';
 }
}
const viewerStage=el('section','sc-camera-preview sc-live-stage sc-live-viewer');viewerStage.hidden=true;
const viewerMedia=el('div','sc-live-viewer-media');
const viewerFrame=el('div','sc-live-video-frame');viewerFrame.append(viewerMedia);
const viewerControls=el('div','sc-live-actions sc-live-controls');
const viewerStatus=el('p','sc-live-stage-feedback');viewerStatus.setAttribute('role','status');
const viewerDialog=el('dialog','sc-live-expanded');viewerDialog.setAttribute('aria-label','Transmissão em tela cheia');

const studioPreview=createStudioPreview();
function openDemoViewer(item){
 if(!activeViewer&&!connectedRoom)studioPreview.open(item);
}
const viewerZoom=liveButton('Tela cheia',async()=>{
 if(!activeViewer||viewerDialog.open)return;
 viewerDialog.append(viewerStage);
 viewerZoom.textContent='Reduzir tela';
 viewerZoom.onclick=()=>viewerDialog.close();
 viewerDialog.showModal();
 for(const node of viewerMedia.querySelectorAll('video'))void node.play().catch(()=>{});
});
const expandViewer=viewerZoom.onclick;
viewerDialog.onclose=()=>{
 explorer.insertBefore(viewerStage,viewerDialog);
 viewerZoom.textContent='Tela cheia';
 viewerZoom.onclick=expandViewer;
 for(const node of viewerMedia.querySelectorAll('video'))void node.play().catch(()=>{});
 if(activeViewer)viewerZoom.focus();
};
const viewerSound=liveButton('Ativar som',async()=>{
 const playback=activeViewer;
 if(!playback)return;
 playback.muted=playback.room.canPlaybackAudio===true&&!playback.muted;
 for(const node of viewerMedia.querySelectorAll('audio,video'))node.muted=playback.muted;
 if(!playback.muted){
  try{await playback.room.startAudio()}catch{}
 }
 if(activeViewer===playback)playback.syncSound();
});
function mountPrivateTimer(container,room,sdk){
 const timer=el('p','sc-private-timer');
 container.append(timer);
 let elapsed=0,started=null;
 function update(){
  const now=performance.now();
  if(room.state==='connected'&&room.remoteParticipants.size>0){
   started??=now;
  }else if(started!==null){
   elapsed+=now-started;
   started=null;
  }
  const seconds=Math.floor((elapsed+(started===null?0:now-started))/1000);
  const label=[Math.floor(seconds/60),seconds%60].map(value=>String(value).padStart(2,'0')).join(':');
  timer.textContent=started===null&&seconds===0?'Aguardando os dois participantes':'Tempo da sessão · '+label;
 }
 const events=[sdk.RoomEvent.ParticipantConnected,sdk.RoomEvent.ParticipantDisconnected,sdk.RoomEvent.ConnectionStateChanged];
 for(const event of events)room.on(event,update);
 const interval=setInterval(update,1000);
 update();
 return ()=>{
  clearInterval(interval);
  for(const event of events)room.off(event,update);
  timer.remove();
 };
}
function mountContributions(parent,roomId,host){
 const box=el('details','sc-fin')
 box.append(el('summary','',host?'Contribuições recebidas':'Contribuir'))
 const content=el('div','')
 box.append(content)
 parent.append(box)
 let loaded=false
 box.ontoggle=async()=>{
  if(!box.open||loaded)return
  loaded=true
  content.textContent='Consultando…'
  try{
   const {roomContributions}=await import('./commercial-views.js?v=38-31')
   content.replaceChildren()
   await roomContributions(content,scClient,roomId,host)
   if(!content.childElementCount&&!content.textContent)content.textContent='Contribuições indisponíveis.'
  }catch{content.textContent='Contribuições indisponíveis.'}
  if(host)loaded=false
 }
 return ()=>box.remove()
}
// Consumo informado pelo servidor; nada é calculado no navegador.
function mountBilling(container,roomId,rate){
 const info=el('p','sc-private-timer','Sala paga · '+perMinute(rate));
 container.append(info);
 const money=cents=>(cents/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
 const read=async()=>(await scClient.rpc('sc_my_live_billing',{p_room_id:roomId})).data?.[0];
 const update=()=>read().then(row=>{if(row)info.textContent=perMinute(rate)+' · Consumo '+money(row.charged_cents)+' · Saldo '+money(row.balance_cents)}).catch(()=>{});
 const interval=setInterval(update,10000);
 update();
 return ()=>{
  clearInterval(interval);info.remove();
  read().then(row=>{
   if(activeViewer||!row)return;
   es.textContent=(row.end_reason==='insufficient_balance'?'Seu saldo acabou e você saiu da sala.':'Você saiu da sala.')+' Consumo: '+money(row.charged_cents)+'.';
  }).catch(()=>{});
 };
}
function showViewer(room,sdk,mode,listing,roomId,rate){
 const removeContributions=mountContributions(viewerControls,roomId,false)
 const isPublic=mode==='public';
 const removeChat=mountRoomChat(isPublic?viewerFrame:viewerStage,room,sdk,isPublic?viewerControls:null);
 const removeTimer=isPublic?null:mountPrivateTimer(viewerControls,room,sdk);
 const removeBilling=rate?mountBilling(viewerControls,roomId,rate):null;
 const privateInvite=isPublic&&listing?.listingId?liveButton('Solicitar sala privada',()=>window.scRequestFromListing(listing.listingId,privateInvite,listing.advertiserId)):null;
 if(privateInvite)viewerControls.append(privateInvite);
 const removeOwnMedia=isPublic?null:mountOwnMedia(room,sdk);
 const report=liveButton('Denunciar',async()=>{
  const reason=prompt('Descreva o motivo da denúncia (5 a 500 caracteres). A equipe fará a análise.')?.trim();
  if(reason===undefined)return;
  if(reason.length<5||reason.length>500){viewerStatus.textContent='Descreva o motivo entre 5 e 500 caracteres.';return}
  try{await call('/v1/live/reports','POST',{roomId,reason});viewerStatus.textContent='Denúncia enviada para análise.'}
  catch(error){viewerStatus.textContent=error.message}
 });
 viewerControls.append(report);
 const event=sdk.RoomEvent.AudioPlaybackStatusChanged;
 const playback={room,muted:false,syncSound(){
  const canHear=room.canPlaybackAudio===true&&!playback.muted;
  viewerSound.textContent=canHear?'Silenciar':'Ativar som';
  viewerStatus.textContent=room.canPlaybackAudio===false&&!playback.muted?'Toque em Ativar som para ouvir a transmissão.':'';
 },close(){
  room.off(event,playback.syncSound);
  removeChat();
  removeContributions();
  privateInvite?.remove();
  removeOwnMedia?.();
  report.remove();
  removeTimer?.();
  activeViewer=null;
  removeBilling?.();
  if(viewerDialog.open)viewerDialog.close();
  viewerStage.hidden=true;
  viewerStatus.textContent='';
 }};
 activeViewer=playback;
 room.on(event,playback.syncSound);
 playback.syncSound();
 viewerStage.hidden=false;
}
// Câmera e microfone do convidado começam desligados e só ligam por ação dele.
function mountOwnMedia(room,sdk){
 const {Camera,Microphone}=sdk.Track.Source,participant=room.localParticipant;
 const camera=mediaControl('camera','Minha câmera',Camera,on=>participant.setCameraEnabled(on,{facingMode:'user'}),room,viewerStatus);
 const microphone=mediaControl('microphone','Meu microfone',Microphone,on=>participant.setMicrophoneEnabled(on),room,viewerStatus);
 const video=el('video','sc-live-self');video.muted=true;video.autoplay=true;video.playsInline=true;video.hidden=true;
 video.setAttribute('aria-label','Sua câmera');
 let track;
 function sync(){
  microphone.sync();
  const next=camera.sync()?participant.getTrackPublication(Camera)?.track:null;
  if(track!==next){track?.detach(video);track=next;track?.attach(video)}
  video.hidden=!track;
 }
 const events=[sdk.RoomEvent.TrackMuted,sdk.RoomEvent.TrackUnmuted,sdk.RoomEvent.LocalTrackPublished,sdk.RoomEvent.LocalTrackUnpublished];
 for(const event of events)room.on(event,sync);
 viewerControls.append(camera.button,microphone.button);
 viewerFrame.append(video);
 return ()=>{
  for(const event of events)room.off(event,sync);
  track?.detach(video);
  camera.button.remove();microphone.button.remove();video.remove();
 };
}
async function joinViewer(roomId,mode,listing,rate=0){
 if(rate&&!confirm('Esta sala custa '+perMinute(rate)+', descontado do seu saldo a cada minuto iniciado. Entrar?')){es.textContent='';return}
 es.textContent='Conectando à transmissão…';
 try{
  const connection=await connectMedia('/v1/live/media/join',roomId,viewerMedia,es,{rate});
  if(connection&&connectedRoom===connection.room)showViewer(connection.room,connection.sdk,mode,listing,roomId,rate);
 }catch(error){es.textContent=error.message}
}
const attend=(roomId,mode,rate)=>liveButton('Assistir',()=>joinViewer(roomId,mode,null,rate));
const requestLabels={requested:'Aguardando resposta',accepted:'Aceita',declined:'Recusada',cancelled:'Cancelada',completed:'Encerrada',expired:'Expirada'};
let requestedListing;
window.scOpenPublicLive=listingId=>{
 requestedListing=listingId;
 if(location.hash==='#ao-vivo')void loadViewerRooms(true);
 else location.hash='#ao-vivo';
};
let roomListRequest=0;
async function loadViewerRooms(promptLogin=false){
 const request=++roomListRequest;
 es.textContent='Carregando salas…';
 try{
  const {data:{session}}=await scClient.auth.getSession();
  if(request!==roomListRequest)return;
  if(!session){if(promptLogin)openAuth('assinante','login');es.textContent='Entre para consultar suas salas.';return}
  const eligibility=await call('/v1/live/eligibility');
  if(request!==roomListRequest)return;
  privateRooms.replaceChildren();
  if(!eligibility.mediaEnabled){es.textContent='O provedor de transmissão ainda não está configurado.';return}
  if(!eligibility.identityVerified){es.textContent='Confirme sua identidade e maioridade para assistir.';return}
  const [open,own]=await Promise.all([call('/v1/live/media/public'),call('/v1/live/private-requests/mine')]);
  if(request!==roomListRequest)return;
  for(const request of own.requests){
   const line=el('p','sc-private-request',requestLabels[request.status]||request.status);
   if(request.status==='accepted'){
    line.textContent=request.room_live?'Sala privada ao vivo · ': 'Aceita · aguardando o acompanhante iniciar a transmissão.';
    if(request.room_live&&request.room_id)line.append(attend(request.room_id,'private',request.rate_cents_per_minute||0));
   }
   if(request.status==='accepted'&&request.room_live)privateRooms.prepend(line);
   else privateRooms.append(line);
  }
  if(!own.requests.length)privateRooms.append(el('p','','Nenhuma solicitação.'));
  es.textContent='';
  if(requestedListing&&location.hash==='#ao-vivo'){
   const listing=open.rooms.find(room=>room.listingId===requestedListing);
   requestedListing=null;
   if(listing)await joinViewer(listing.id,'public',listing,listing.rateCents||0);
   else es.textContent='Esta transmissão já encerrou.';
  }
 }catch(error){if(request===roomListRequest)es.textContent=error.message}
}
const refreshViewer=liveButton('Atualizar',async()=>{await Promise.all([refreshDirectory(),loadViewerRooms()])});
refreshViewer.classList.add('sc-nav-action');
refreshViewer.setAttribute('aria-label','Atualizar salas e solicitações');
const leave=liveButton('Sair da transmissão',async()=>{await disconnectMedia();es.textContent='Você saiu da sala.'});
viewerControls.append(viewerSound,viewerZoom,leave);
viewerStage.append(viewerFrame,viewerControls,viewerStatus);
const publicHeading=el('div','sc-live-directory-heading');
publicHeading.append(el('h2','','Transmissões ao vivo'),refreshViewer);
const onlinePanel=el('div','sc-life-panel sc-life-online');
const offlinePanel=el('div','sc-life-panel sc-life-offline');
const presenceBar=el('div','sc-life-bar');
const camera=el('span','sc-life-camera');
camera.setAttribute('aria-hidden','true');
presenceBar.append(camera,presence);
onlinePanel.append(presenceBar,publicHeading,directoryStatus,publicRooms);
offlinePanel.append(el('h2','','Transmissões recentes'),recentRooms);
const exampleGrids=[];
for(const panel of [onlinePanel,offlinePanel]){
 const group=el('div','sc-life-demo');
 group.hidden=true;
 const grid=el('div','sc-live-directory');
 if(panel===onlinePanel)grid.classList.add('sc-broadcasts');
 group.append(el('h3','','Demonstração • '+(panel===onlinePanel?'Online':'Offline')),
  el('p','','Perfis fictícios, sem transmissão ou contato. Não entram na contagem de presença.'),grid);
 exampleGrids.push(grid);
 panel.append(group);
}
explorer.append(es,viewerStage,viewerDialog,onlinePanel,offlinePanel,
 el('h2','','Minhas solicitações privadas'),privateRooms);
const livePage=document.getElementById('ao-vivo');
livePage?.append(explorer);
window.addEventListener('pagehide',()=>{void disconnectMedia()});
function loadVisibleRooms(){if(location.hash==='#ao-vivo'&&scClient)void loadViewerRooms(Boolean(requestedListing));}
let wasLive=false;
function syncLivePage(){
 const visible=location.hash==='#ao-vivo';
 livePage?.classList.toggle('hidden',!visible);
 if(visible){
  document.getElementById('home')?.classList.add('hidden');
  document.getElementById('profilePage')?.classList.add('hidden');
  document.title='Secret Life | Secret Company';
  if(!wasLive)window.scrollTo(0,0);
  void refreshDirectory();
  loadVisibleRooms();
 }else if(wasLive){
  studioPreview.close();
  ++directoryRun;presence.textContent='Consultando presença…';recentRooms.replaceChildren();publicRooms.replaceChildren();
  requestedListing=null;
  ++roomListRequest;
  if(!location.hash||['#inicio','#planos'].includes(location.hash))window.showHome?.();
 }
 wasLive=visible;
}
window.addEventListener('hashchange',syncLivePage);
window.addEventListener('sc:live-login-complete',loadVisibleRooms);
setInterval(()=>{if(location.hash==='#ao-vivo'&&document.visibilityState==='visible')void refreshDirectory()},30000);
syncLivePage();
scClient?.auth.onAuthStateChange(event=>{
 if(event==='SIGNED_IN'||event==='SIGNED_OUT'){
  ++directoryRun;presence.textContent='Consultando presença…';recentRooms.replaceChildren();publicRooms.replaceChildren();
  setTimeout(()=>{if(location.hash==='#ao-vivo')void refreshDirectory()},0);
 }
 if(event==='SIGNED_OUT'){
  studioPreview.close();
  ++roomListRequest;
  privateRooms.replaceChildren();
  if(location.hash==='#ao-vivo')es.textContent='Entre para consultar suas salas.';
  setTimeout(()=>{void disconnectMedia()},0);
 }
 if(event==='SIGNED_IN')setTimeout(loadVisibleRooms,0);
});

const panel=document.getElementById('accountPanel');if(!panel)return;
const tabs=panel.querySelector('.sc-account-tabs');if(!tabs)return;
const tab=el('button','','Secret Live');tab.type='button';tab.dataset.area='live';tab.id='sc-tab-live';tab.setAttribute('role','tab');tab.setAttribute('aria-controls','sc-view-live');tab.setAttribute('aria-selected','false');tabs.append(tab);
const view=el('div','sc-account-view');view.dataset.area='live';view.id='sc-view-live';view.setAttribute('role','tabpanel');view.setAttribute('aria-labelledby',tab.id);view.hidden=true;panel.append(view);tab.addEventListener('click',()=>scSelectArea('live'));
const box=el('section','sc-live-panel');box.id='scSecretLiveStudio';
const status=el('p','sc-live-status','Entre na sua conta para consultar permissões.');status.setAttribute('role','status');
const setup=el('div');
const actions=el('div','sc-live-actions');
const create=el('button','','Criar sala');create.type='button';create.disabled=true;
const createPaid=el('button','','Criar sala coletiva paga');createPaid.type='button';createPaid.disabled=true;createPaid.hidden=true;
const inbox=el('div'),rooms=el('div');
const refreshStudio=liveButton('Atualizar',load);
refreshStudio.classList.add('sc-nav-action');
refreshStudio.setAttribute('aria-label','Atualizar salas e solicitações do estúdio');
const previewStudio=liveButton('Prévia demonstrativa',async()=>{
 const version=loadVersion;
 const {data,error}=await scClient.auth.getUser();
 if(error||!window.scCanOpenCompanion?.(data?.user?.id)||version!==loadVersion||!box.getClientRects().length||activeHost||connectedRoom)return;
 const rows=await catalogRequest('sc_public_listings',{
  select:'id,stage_name,displayed_age,neighborhood,city,state_code',published:'eq.true',
  advertiser_id:'eq.'+data.user.id,limit:1
 }).catch(()=>[]);
 if(version!==loadVersion||!window.scCanOpenCompanion?.(data.user.id)||activeHost||connectedRoom)return;
 const own=rows[0];
 studioPreview.open(own?{...own,name:own.stage_name}:null,true);
});
actions.append(create,createPaid,refreshStudio,previewStudio);
setup.append(actions,el('h4','','Solicitações privadas'),inbox,el('h4','','Minhas salas'),rooms);

const stage=el('section','sc-camera-preview sc-live-stage');stage.hidden=true;
const hostMedia=el('button','sc-live-preview-toggle');hostMedia.type='button';
hostMedia.setAttribute('aria-label','Ampliar prévia da transmissão');
const cameraOff=el('p','sc-live-camera-off','Câmera desligada');
const controls=el('div','sc-live-actions sc-live-controls');
const stageFeedback=el('p','sc-live-stage-feedback');stageFeedback.setAttribute('role','status');
const expanded=el('dialog','sc-live-expanded');expanded.setAttribute('aria-label','Prévia ampliada da transmissão');
const minimize=el('button','sc-live-minimize','Reduzir tela');minimize.type='button';minimize.hidden=true;
const hostFrame=el('div','sc-live-video-frame sc-live-host-frame');hostFrame.append(hostMedia,cameraOff);
const enlargeHint=el('p','sc-live-enlarge','Toque no vídeo para ampliar');
stage.append(minimize,hostFrame,guestMedia,enlargeHint,controls,stageFeedback);
box.append(status,setup,stage,expanded);view.append(box);

const controlIcons={
 camera:'<rect x="2" y="6" width="14" height="12" rx="2"/><path d="m16 10 6-4v12l-6-4"/>',
 microphone:'<rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 11v1a7 7 0 0 0 14 0v-1M12 19v3"/>'
};
function mediaControl(icon,label,source,setEnabled,room,feedback=stageFeedback){
 const participant=room.localParticipant;
 const button=el('button','sc-live-device');
 const enabled=()=>{const publication=participant.getTrackPublication(source);return Boolean(publication&&!publication.isMuted)};
 function sync(){
  const on=enabled();
  button.setAttribute('aria-pressed',String(on));
  button.title=(on?'Desligar ':'Ligar ')+label.toLowerCase();
  return on;
 }
 button.type='button';
 button.setAttribute('aria-label',label);
 button.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+controlIcons[icon]+'<path class="sc-live-device-off" d="M3 3l18 18"/></svg>';
 button.onclick=async()=>{
  button.disabled=true;
  try{
   await setEnabled(!enabled());
   if(connectedRoom===room)feedback.textContent='';
  }catch(error){
   if(connectedRoom===room)feedback.textContent='Não foi possível ajustar '+label.toLowerCase()+'. '+error.message;
  }finally{sync();button.disabled=false}
 };
 sync();
 return {button,sync};
}
function showHost(room,sdk,roomId,mode){
 const {Camera,Microphone}=sdk.Track.Source;
 const participant=room.localParticipant;
 let facingMode='user',switching=false;
 const camera=mediaControl('camera','Câmera',Camera,on=>participant.setCameraEnabled(on,{facingMode}),room);
 const microphone=mediaControl('microphone','Microfone',Microphone,on=>participant.setMicrophoneEnabled(on),room);
 const video=el('video');video.muted=true;video.autoplay=true;video.playsInline=true;video.setAttribute('aria-label','Imagem da sua transmissão');
 let track;
 const turn=el('button','sc-live-turn','Trocar câmera');turn.type='button';
 async function switchCamera(){
  if(switching||!track||camera.button.disabled)return;
  const previousTrack=track;
  const previousSettings=previousTrack.mediaStreamTrack.getSettings();
  const previousFacing=previousSettings.facingMode||facingMode;
  const nextFacing=previousFacing==='environment'?'user':'environment';
  switching=true;turn.disabled=true;camera.button.disabled=true;
  stageFeedback.textContent='Trocando câmera…';
  try{
   await previousTrack.restartTrack({facingMode:nextFacing});
   const settings=previousTrack.mediaStreamTrack.getSettings();
   if((settings.facingMode&&settings.facingMode!==nextFacing)||
      (!settings.facingMode&&settings.deviceId&&settings.deviceId===previousSettings.deviceId)){
    throw Error('A outra câmera não está disponível.');
   }
   facingMode=settings.facingMode||nextFacing;
   if(connectedRoom===room)stageFeedback.textContent=facingMode==='environment'?'Câmera traseira ativa.':'Câmera frontal ativa.';
  }catch(error){
   if(connectedRoom!==room)return;
   if(previousTrack.mediaStreamTrack.readyState==='ended'){
    try{await previousTrack.restartTrack({facingMode:previousFacing})}catch{}
   }
   if(connectedRoom===room)stageFeedback.textContent='Não foi possível trocar de câmera.';
  }finally{
   switching=false;
   camera.button.disabled=false;
   if(connectedRoom===room)sync();
  }
 }
 turn.onclick=switchCamera;
 function resumePreview(){if(track)void video.play().catch(()=>{});}
 hostMedia.onclick=()=>{
  if(expanded.open||!track)return;
  expanded.append(stage);
  minimize.hidden=false;
  hostMedia.disabled=true;
  expanded.showModal();
  resumePreview();
 };
 minimize.onclick=()=>expanded.close();
 expanded.onclose=()=>{
  box.insertBefore(stage,expanded);
  minimize.hidden=true;
  hostMedia.disabled=false;
  if(connectedRoom===room){resumePreview();if(!hostMedia.hidden)hostMedia.focus()}
 };
 function sync(){
  const cameraOn=camera.sync();
  const nextTrack=cameraOn?participant.getTrackPublication(Camera)?.track:null;
  if(track!==nextTrack){
   track?.detach(video);
   track=nextTrack;
   if(track)track.attach(video);
  }
  hostMedia.hidden=!nextTrack;
  enlargeHint.hidden=!nextTrack;
  cameraOff.hidden=Boolean(nextTrack);
  turn.disabled=switching||!nextTrack||typeof nextTrack.restartTrack!=='function';
  microphone.sync();
 }
 const events=[sdk.RoomEvent.TrackMuted,sdk.RoomEvent.TrackUnmuted,sdk.RoomEvent.LocalTrackPublished,sdk.RoomEvent.LocalTrackUnpublished];
 for(const event of events)room.on(event,sync);
 hostMedia.replaceChildren(video);
 stageFeedback.textContent='';
 controls.replaceChildren(camera.button,microphone.button,turn,liveButton('Encerrar',()=>endRoom(roomId)));
 const isPublic=mode==='public';
 const removeContributions=mountContributions(controls,roomId,true);
 const liveRequests=el('div','sc-live-private-inbox');
 if(isPublic){
  const feedback=el('p','sc-live-stage-feedback');feedback.setAttribute('role','status');
  const pending=el('div');
  let transitioning=false;
  const listRequests=liveButton('Solicitações privadas',async()=>{
   try{
    const {requests}=await call('/v1/live/private-requests/inbox');
    if(connectedRoom!==room)return;
    pending.replaceChildren();
    const waiting=requests.filter(item=>item.status==='requested');
    feedback.textContent=waiting.length?'':'Nenhuma solicitação aguardando resposta.';
    for(const item of waiting){
     const accept=liveButton('Encerrar pública e aceitar',async()=>{
      if(transitioning||connectedRoom!==room||!confirm('A transmissão pública será encerrada para preparar a sala privada. Continuar?'))return;
      transitioning=true;
      try{
       await call('/v1/live/rooms/end','POST',{roomId});
       if(connectedRoom===room)await disconnectMedia();
       await call('/v1/live/private-requests/respond','POST',{requestId:item.id,action:'accept'});
       await load();
       status.textContent='Sala privada preparada. Clique em Iniciar transmissão.';
      }catch(error){(connectedRoom===room?feedback:status).textContent=error.message}
      finally{transitioning=false}
     });
     pending.append(accept);
    }
   }catch(error){if(connectedRoom===room)feedback.textContent=error.message}
  });
  liveRequests.append(feedback,pending);
  controls.append(listRequests,liveRequests);
 }
 const removeChat=mountRoomChat(isPublic?hostFrame:stage,room,sdk,isPublic?controls:null);
 const removeTimer=isPublic?null:mountPrivateTimer(controls,room,sdk);
 activeHost={room,close(){
  removeContributions();
  removeTimer?.();
  removeChat();
  for(const event of events)room.off(event,sync);
  track?.detach(video);
  activeHost=null;
  if(expanded.open)expanded.close();
  stage.hidden=true;
  setup.hidden=false;
  hostMedia.replaceChildren();
  controls.replaceChildren();
 }};
 sync();
 stage.hidden=false;
 setup.hidden=true;
}
async function endRoom(roomId){
 try{
  await call('/v1/live/rooms/end','POST',{roomId});
  if(activeHost)await disconnectMedia();
  await load();
 }catch(error){(activeHost?stageFeedback:status).textContent=error.message}
}

let starting=false;
let loadVersion=0;
async function load(){
 const version=++loadVersion;
 create.disabled=createPaid.disabled=true;
 try{
  const eligibility=await call('/v1/live/eligibility');
  if(version!==loadVersion)return;
  create.disabled=createPaid.disabled=!eligibility.canHost||!eligibility.mediaEnabled;
  createPaid.hidden=!eligibility.rates?.collective;
  if(!createPaid.hidden)createPaid.textContent='Criar sala coletiva · '+perMinute(eligibility.rates.collective);
  if(!activeHost)status.textContent=eligibility.canHost?(eligibility.mediaEnabled?'':'O provedor de transmissão ainda não está configurado.'):eligibility.identityVerified?'Identidade verificada; a autorização para transmitir ainda não está liberada.':'Verificação de identidade e maioridade pendente.';
  inbox.replaceChildren();rooms.replaceChildren();
  if(!eligibility.canHost)return;
  const [requests,ownRooms]=await Promise.all([call('/v1/live/private-requests/inbox'),call('/v1/live/rooms/mine')]);
  if(version!==loadVersion)return;
 const items=requests.requests||[];if(!items.length)inbox.append(el('p','','Nenhuma solicitação recebida.'));
 for(const item of items){const line=el('div','');line.append(el('span','', 'Solicitação '+item.id.slice(0,8)+' · '+(requestLabels[item.status]||item.status)+' '));if(item.status==='requested'){for(const [label,action] of [['Aceitar','accept'],['Recusar','decline']]){const b=el('button','',label);b.type='button';b.addEventListener('click',async()=>{b.disabled=true;try{await call('/v1/live/private-requests/respond','POST',{requestId:item.id,action});await load();if(action==='accept')status.textContent='Solicitação aceita. Clique em Iniciar transmissão na sala privada.'}catch(e){status.textContent=e.message;b.disabled=false}});line.append(b)}}inbox.append(line)}
 const list=ownRooms.rooms||[];if(!list.length)rooms.append(el('p','','Nenhuma sala cadastrada.'));
 const roomLabels={draft:'Preparada',scheduled:'Agendada',live:'Ao vivo',ended:'Encerrada',blocked:'Bloqueada',paused:'Pausada'};
 for(const room of list){
  const line=el('div','sc-live-actions');
  line.append(el('span','',(room.mode==='public'?(room.rate_cents_per_minute?'Sala coletiva':'Sala pública'):'Sala privada')+(room.rate_cents_per_minute?' · '+perMinute(room.rate_cents_per_minute):'')+' · '+(roomLabels[room.status]||room.status)));
  if(['draft','scheduled','live'].includes(room.status)){
   if(eligibility.mediaEnabled){
    const start=liveButton('Iniciar transmissão',async()=>{
     if(starting||activeHost)return;
     starting=true;
     status.textContent='Iniciando transmissão…';
     try{
      const connection=await connectMedia('/v1/live/media/start',room.id,hostMedia,status,{host:true});
      if(connection&&connectedRoom===connection.room)showHost(connection.room,connection.sdk,room.id,room.mode);
     }catch(error){status.textContent=error.message}
     finally{starting=false}
    });
    line.append(start);
   }
   line.append(liveButton('Encerrar',()=>endRoom(room.id)));
  }
  rooms.append(line);
 }
 }catch(error){
  if(version===loadVersion){status.textContent=error.message;create.disabled=createPaid.disabled=true}
 }
}
for(const [button,paid] of [[create,false],[createPaid,true]])button.addEventListener('click',async()=>{
 create.disabled=createPaid.disabled=true;
 try{await call('/v1/live/rooms/public','POST',{paid});await load()}
 catch(error){status.textContent=error.message;create.disabled=createPaid.disabled=false}
});
tab.addEventListener('click',load);
window.scLoadLiveStudio=load;
window.scCloseLiveStudio=()=>{
 if(!box.hidden&&location.hash!=='#ao-vivo')studioPreview.close()
 loadVersion++
 create.disabled=createPaid.disabled=true
 inbox.replaceChildren()
 rooms.replaceChildren()
 if(mediaHost)void disconnectMedia()
};
window.addEventListener('hashchange',()=>{
 if(!/^#\/?(acompanhante|anunciante)(?:\/|$)/.test(location.hash))window.scCloseLiveStudio();
 if(location.hash!=='#ao-vivo'&&!mediaHost)void disconnectMedia();
});
})();
