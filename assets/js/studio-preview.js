// Prévia local V27/V29. Nenhum cliente de mídia, mensagens ou pagamentos.
function createStudioPreview(){
 const root=document.createElement('section');
 root.id='scStudioPreview';
 root.hidden=true;
 root.setAttribute('aria-label','Estúdio Secret Life demonstrativo');
 document.body.append(root);
 const icons={
  video:'M3 6h12v12H3z M15 10l6-4v12l-6-4',
  mic:'M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0z M5 11a7 7 0 0 0 14 0 M12 18v4 M9 22h6',
  sound:'M3 9h4l5-5v16l-5-5H3z M16 8q4 4 0 8 M19 5q6 7 0 14',
  rotate:'M3 11a9 9 0 0 1 16-5l2 3 M21 4v5h-5 M21 13a9 9 0 0 1-16 5l-2-3 M3 20v-5h5',
  expand:'M3 9V3h6 M15 3h6v6 M21 15v6h-6 M9 21H3v-6',
  heart:'M12 21L3 12C-2 5 7 0 12 6C17 0 26 5 21 12Z',
  gift:'M3 8h18v4H3z M5 12v9h14v-9 M12 8v13 M12 8C0 7 8-4 12 8C24 7 16-4 12 8'
 };
 const icon=k=>'<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"><path d="'+icons[k]+'"/></svg>';
 const tool=(id,title,action='')=>'<button type="button" class="tool '+id+'" title="'+title+'" aria-label="'+title+'" '+(action?'data-action="'+action+'"':'disabled')+'>'+icon(id)+'</button>';
 const metric=(label,value)=>'<div><small>'+label+'</small><strong>'+value+'</strong></div>';
 const prices={public:'0,00',collective:'3,00',private:'5,00'};
 let profile,host,privateRoom,previous,scroll,clock,start;
 function close(){
  if(root.hidden)return;
  clearInterval(clock);
  root.hidden=true;
  root.replaceChildren();
  if(location.hash===previous.hash){
   previous.node?.focus({preventScroll:true});
   window.scrollTo(0,scroll);
  }
  profile=previous=null;
 }
 function open(item,isHost=false){
  if(!root.hidden||(!isHost&&item?.is_demo!==true))return;
  previous={hash:location.hash,node:document.activeElement};
  scroll=window.scrollY;
  profile=item;
  host=isHost;
  privateRoom=false;
  root.hidden=false;
  render();
 }
 function render(){
  root.classList.toggle('host-preview',host);
  const mode=privateRoom?'privada':'pública';
  const end=host?'Encerrar transmissão':'Encerrar sessão';
  const buttons='<button class="primary" data-action="switch">'+(privateRoom?'Sala pública':'Solicitar sala privada')+'</button>';
  const requests=[184,185,186].map(id=>'<div class="request"><b>Assinante '+id+'</b><small>Solicitação de sala privada · exemplo</small><div><button class="primary" disabled>Encerrar pública e aceitar</button><button disabled>Recusar</button></div></div>').join('');
  // Marcação fixa. Nome, localização e capa são atribuídos por propriedades do DOM.
  root.innerHTML=`
   <div class="shell"><div class="studio">
    <div class="intro"><div><h1>Estúdio Secret Life</h1><strong class="person"></strong><div class="location"></div></div><button data-action="exit">Voltar</button></div>
    <div class="metrics">
     ${host?metric('Receita da sessão (demo)','R$ 0,00')+metric('Receita bruta de hoje (demo)','R$ 0,00'):metric('Saldo disponível (demo)','R$ 120,00')+metric('Consumo da sessão','R$ 0,00')}
     ${metric(host?'Tempo de transmissão':'Tempo de sessão','00:00:00')}
    </div>
    <div class="layout">
     <div class="screen">
      <div class="line"><b>● Sala ${mode} · Demo</b><small>Transmissão simulada</small></div>
      <div class="frame">
       <div class="placeholder">${icon('video')}${host?'Prévia da sua câmera':'Transmissão do profissional'}<small>${host?'Prévia sem câmera real':'Prévia sem transmissão real'}</small></div>
       ${tool('rotate','Alternar câmera')}
       ${privateRoom?'<button class="toggle" data-action="preview">Ocultar prévia</button><div class="self">'+icon('video')+' Sua câmera</div>':''}
       <div class="devices">
        ${tool('video','Câmera')}${host||privateRoom?tool('mic','Microfone'):''}${host?'':tool('sound','Áudio')}
        <small>${host||privateRoom?'Câmera frontal':'Recepção de vídeo e som'}</small>
       </div>
       ${tool('expand','Tela cheia','expand')}
      </div>
      <div class="commands">${host?'':buttons}<button data-action="exit">${end}</button></div>
      ${host?`<div class="requests"><div class="line"><h3>Solicitações privadas</h3><button disabled>Atualizar</button></div><small>Modo: Público</small><div class="queue">${requests}</div></div>`:''}
     </div>
     <div class="chat">
      <div class="line"><b>● Demonstração</b><small>Sem transmissão real</small></div>
      <div class="chatTitle"><h2>Chat ${privateRoom?'privado':'público'}</h2>${host?'':tool('heart','Favoritar')+tool('gift','Presentes')}</div>
      <div class="messages"><b>Sistema:</b> Bem-vindo ao estúdio demonstrativo.</div>
      <div class="compose"><input disabled placeholder="Mensagem" aria-label="Mensagem"><button class="primary" disabled>Enviar</button></div>
     </div>
    </div>
    ${privateRoom?'<p role="status">Sala privada simulada. Câmera e áudio desativados.</p>':''}
    <div class="rates"><span>Valor por minuto · ${privateRoom?'Privada':'Pública gratuita'}: <b>R$ ${prices[privateRoom?'private':'public']}</b> · Coletiva paga: <b>R$ ${prices.collective}</b> · ${privateRoom?'Pública gratuita':'Privada'}: <b>R$ ${prices[privateRoom?'public':'private']}</b></span><small>Prévia demonstrativa · sem transmissão, cobrança ou ${host?'receita':'presente'} real.</small></div>
   </div></div>
   <div class="foot"><div><strong>Secret Company</strong><small>Secret Live · Massoterapia e bem-estar</small></div><nav><a href="#inicio">Início</a><a href="#ao-vivo">Ao Vivo</a><a href="#planos">Planos</a></nav><small>© Secret Company</small></div>`;
  const find=selector=>root.querySelector(selector);
  find('.person').textContent=profile?profile.name+(profile.displayed_age?', '+profile.displayed_age+' anos':''):'Meu estúdio';
  if(profile?.verified_badge){
   const seal=document.createElement('span');
   seal.className='sc-card-verified';seal.title='Selo demonstrativo';
   find('.person').append(seal);
  }
  find('.location').textContent=profile?[profile.neighborhood,profile.city,profile.state_code].filter(Boolean).join(' · '):'Demonstração';
  if(profile&&!host){
   const img=new Image();
   img.alt=profile.name;
   img.onload=()=>{if(img.isConnected)find('.placeholder').hidden=true};
   img.src=coverUrl(profile.listingId);
   find('.frame').prepend(img);
  }
  clearInterval(clock);
  start=Date.now();
  const timer=find('.metrics div:last-child strong');
  clock=setInterval(()=>{timer.textContent=new Date(Date.now()-start).toISOString().slice(11,19)},1000);
  find('.intro button').focus({preventScroll:true});
  window.scrollTo(0,0);
 }
 root.onclick=e=>{
  const target=e.target.closest('[data-action],a');
  if(!target)return;
  if(target.matches('a')){close();return}
  switch(target.dataset.action){
   case 'exit':close();break;
   case 'switch':privateRoom=!privateRoom;render();break;
   case 'preview':{
    const preview=root.querySelector('.self');
    preview.hidden=!preview.hidden;
    target.textContent=preview.hidden?'Mostrar prévia':'Ocultar prévia';
    break;
   }
   case 'expand':root.querySelector('.frame').classList.toggle('expanded');break;
  }
 };
 window.addEventListener('keydown',e=>{
  if(root.hidden||e.key!=='Escape')return;
  const frame=root.querySelector('.expanded');
  if(frame)frame.classList.remove('expanded');else close();
 });
 window.addEventListener('hashchange',close);
 window.addEventListener('pagehide',close);
 return {open,close};
}
