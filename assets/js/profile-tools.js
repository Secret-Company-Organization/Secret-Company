const scProfileTools=(()=>{
 const el=(parent,tag,text='',cls='')=>{
  const node=document.createElement(tag);
  node.className=cls;node.textContent=text;
  if(tag==='button')node.type='button';
  if(tag==='output')node.setAttribute('role','status');
  parent.append(node);
  return node;
 };
 async function rpc(name,args={}){
  const {error,data}=await window.scClient.rpc(name,args);
  if(error)throw error;
  return data;
 }
 async function requireOwner(userId){
  const {data}=await window.scClient.auth.getSession();
  if(!userId||data.session?.user.id!==userId)throw {code:'42501'};
 }
 const options=()=>rpc('sc_catalog_specialty_options');
 const explain=e=>({
  '42501':'Sua conta não tem permissão para esta ação.',
  '23505':'Já existe um envio seu para este item.',
  '22023':'Confira os dados informados.'
 })[e?.code]||'Serviço indisponível. Tente novamente mais tarde.';
 function action(host,label,run){
  const button=el(host,'button',label,'sc-nav-action');
  const msg=el(host,'output');
  button.onclick=async()=>{
   if(button.disabled)return;
   button.disabled=true;msg.textContent='Aguarde…';
   try{msg.textContent=await run(button)}
   catch(e){msg.textContent=explain(e)}
   finally{button.disabled=false}
  };
  return button;
 }
 function chip(host,item,on,change){
  const button=el(host,'button',item.label,'sc-specialty');
  button.setAttribute('aria-pressed',String(on));
  button.onclick=async()=>{
   const next=button.getAttribute('aria-pressed')!=='true';
   button.disabled=true;
   try{
    if(await change(item.id,next)!==false)button.setAttribute('aria-pressed',String(next));
   }finally{button.disabled=false}
  };
 }
 // #52/#57: vida sexual (brotheragem/beijo_na_boca/podo/bdsm/ator_porno) e identidade de
 // gênero autodeclarada (homem_trans) exigem consentimento específico e destacado, nunca
 // o toggle padrão de chip() — ver contrato da PR #57 e memory/CLAUDE_LOG.md. Os três itens
 // de serviço/logística (atendo_em_dupla/atendo_mulheres/atendo_casais) são access_tier
 // 'eligible_only' no backend mas não exigem esse consentimento extra, então continuam no
 // toggle padrão. Mantida desabilitada para uso real até validação jurídica (LGPD art. 11).
 const SENSITIVE_SPECIALTY_IDS=new Set(['brotheragem','beijo_na_boca','podo','bdsm','ator_porno','homem_trans']);
 const SENSITIVE_DECLARATIONS_ENABLED=false;
 function sensitiveSpecialty(host,item,declared,check){
  const row=el(host,'div','','sc-tools-row');
  el(row,'strong',item.label);
  el(row,'p','Informação sensível. Seu consentimento é específico para este item, nunca pré-marcado, e pode ser revogado a qualquer momento.');
  const consentLabel=el(row,'label','Eu entendo e consinto expressamente em declarar esta informação');
  const consent=el(consentLabel,'input');consent.type='checkbox';consentLabel.prepend(consent);
  const confirm=el(row,'button','Confirmar declaração','sc-nav-action');
  const note=el(row,'output');
  confirm.disabled=true;
  if(declared){consent.checked=true;consent.disabled=true;note.textContent='Já declarado.'}
  else if(SENSITIVE_DECLARATIONS_ENABLED){
   consent.onchange=()=>{confirm.disabled=!consent.checked};
   confirm.onclick=async()=>{
    confirm.disabled=true;
    try{
     await check();
     await rpc('sc_set_advertiser_specialty',{p_specialty_id:item.id,p_declared:true,p_sensitive_consent:true});
     note.textContent='Declaração enviada para moderação.';consent.disabled=true;
    }catch(e){note.textContent=explain(e);confirm.disabled=!consent.checked}
   };
  }else{consent.disabled=true;note.textContent='Disponível após validação jurídica.'}
 }
 function filter(form){
  const label=el(form,'label','Especialidades','sc-search-specialty');
  const select=el(label,'select');
  select.add(new Option('Carregando…',''));select.disabled=true;
  // #52: rótulos reescritos para caber no select compacto (o nativo não encolhe abaixo do
  // texto da opção mais longa, o que força um overflow horizontal real em telas estreitas);
  // os demais vêm literalmente da RPC (sc_catalog_specialty_options), já na ordem final
  // aprovada por Max, com access_tier indicando quais exigem login+verificação para a busca.
  const compact=new Map([['atendimento_24h','24 horas'],['podo','Podo']]);
  async function eligible(){
   try{
    const {data}=await window.scClient.auth.getSession();
    if(!data.session)return false;
    return await rpc('sc_is_verified_subscriber')===true;
   }catch{return false}
  }
  async function render(){
   let items=[];
   try{items=await options()}catch{}
   const canSeeRestricted=await eligible();
   select.replaceChildren(new Option('Todos',''));
   for(const item of Array.isArray(items)?items:[]){
    if(!item||typeof item.id!=='string'||typeof item.label!=='string'||!item.label.trim())continue;
    const restricted=item.access_tier==='eligible_only'&&!canSeeRestricted;
    const text=compact.get(item.id)||item.label;
    const choice=new Option(restricted?text+' 🔒':text,item.id);
    choice.disabled=restricted;
    if(restricted)choice.title='Requer login e verificação de identidade.';
    select.add(choice);
   }
   select.disabled=false;
   select.title=select.options.length>1?'Algumas opções exigem login e verificação de identidade para buscar por elas.':'Opções de especialidade indisponíveis no momento.';
  }
  render();
  // sc:account-refreshed fires after every SIGNED_IN/SIGNED_OUT sync (app.js), not just the
  // narrow login-to-panel case sc:login-complete covers; sc:session-ended fires on sign-out too.
  window.addEventListener('sc:account-refreshed',render);
  window.addEventListener('sc:session-ended',render);
  return select;
 }
 function locationFields(states,municipalities){
  const state=document.getElementById('draftState'),city=document.getElementById('draftCity');
  state.replaceChildren(new Option('Selecione o estado',''));
  for(const [code,name] of states)state.add(new Option(name,code));
  let seq=0;
  async function update(code,current=''){
   const run=++seq;
   city.replaceChildren(new Option(code?'Carregando cidades…':'Selecione o estado',''));
   if(current)city.add(new Option(current,current,true,true));
   if(!code)return;
   try{
    const names=await municipalities(code);
    if(run!==seq)return;
    city.replaceChildren(new Option('Selecione a cidade',''));
    for(const name of names)city.add(new Option(name,name));
    if(current&&!names.includes(current))city.add(new Option(current,current));
    city.value=current;
   }catch{if(run===seq)city.options[0].textContent='Selecione novamente a UF para tentar de novo'}
  }
  state.onchange=()=>update(state.value);
  scProfileTools.cities=update;
 }
 function appendContacts(contacts,links,listingId){
  for(const {channel,link} of links){
   const wa=channel==='whatsapp';
   if(!wa&&channel!=='telegram')continue;
   if(typeof link!=='string'||!(wa?/^https:\/\/wa\.me\/\d{8,15}$/:/^https:\/\/t\.me\/[a-z_][a-z0-9_]{4,31}$/i).test(link))continue;
   const a=el(contacts,'a',wa?'WhatsApp':'Telegram','sc-nav-action sc-'+channel);
   a.href=link;a.rel='noopener noreferrer';a.target='_blank';
   if(listingId)a.onclick=()=>{rpc('sc_track_contact_click',{p_listing_id:listingId}).catch(()=>{})};
  }
 }
 function stars(parent,value){
  const node=el(parent,'p','★'.repeat(value)+'☆'.repeat(5-value));
  node.setAttribute('role','img');node.setAttribute('aria-label',value+' de 5 estrelas');
 }
 function publicProfile(page,about,panel,contacts,count){
  const comments=el(page,'section','','sc-profile-about sc-comments');
  const details=el(about,'div','','sc-tools-row');
  about.firstElementChild.after(details);
  let current,revision=0,request;
  const urls=new Set();
  function resetGallery(){
   request?.abort();request=null;
   panel.querySelectorAll('[data-gallery-host]').forEach(node=>node.remove());
   for(const url of urls)URL.revokeObjectURL(url);
   urls.clear();count.textContent='';
  }
  async function openGallery(){
   if(!current||request)return;
   request=new AbortController();
   const {signal}=request;
   const url=catalogBase+'/functions/v1/catalog-gallery?listing='+encodeURIComponent(current.id);
   const host=el(panel,'div','Carregando galeria…','sc-approved-media');
   host.dataset.galleryHost='';
   host.setAttribute('role','status');
   try{
    const session=(await window.scClient?.auth.getSession())?.data.session;
    if(signal.aborted)return;
    if(!session?.access_token||(await rpc('sc_is_verified_subscriber'))!==true){
     host.textContent='Galeria exclusiva para assinantes verificados.';return;
    }
    if(signal.aborted)return;
    const privateSlot=el(panel,'div');
    privateSlot.dataset.galleryHost='';
    const listing=current.id;
    import('./private-gallery.js?v=38-31').then(({privateGallery})=>{
     if(!signal.aborted)return privateGallery(privateSlot,window.scClient,session.user.id,listing,signal);
    }).catch(()=>{privateSlot.textContent='Galeria privada indisponível.'});
    const options={signal,cache:'no-store',headers:{Authorization:'Bearer '+session.access_token}};
    const result=await fetch(url,options);
    if(!result.ok)throw Error();
    const rows=(await result.json()).filter(row=>!row.isCover&&row.id);
    if(signal.aborted)return;
    count.textContent=rows.length?(rows.length+1)+' mídias':'1 foto';
    host.textContent=rows.length?'':'Nenhuma outra mídia disponível.';
    for(const row of rows){
     const video=row.mediaType==='video';
     const button=el(host,'button',video?'Carregar vídeo':'Carregar foto','sc-nav-action');
     button.type='button';
     button.onclick=async()=>{
      button.disabled=true;
      try{
       const latest=(await window.scClient.auth.getSession()).data.session;
       if(!latest?.access_token||latest.user.id!==session.user.id||signal.aborted)throw Error();
       const response=await fetch(url+'&media='+encodeURIComponent(row.id),{
        ...options,headers:{Authorization:'Bearer '+latest.access_token}
       });
       if(!response.ok)throw Error();
       const blob=await response.blob();
       if(signal.aborted)return;
       const media=document.createElement(video?'video':'img');
       if(video){media.controls=true;media.playsInline=true;media.setAttribute('aria-label','Vídeo do perfil')}
       else media.alt='Foto de '+current.stage_name;
       const src=URL.createObjectURL(blob);urls.add(src);
       media.onerror=()=>media.replaceWith(document.createTextNode('Mídia indisponível.'));
       media.src=src;button.replaceWith(media);
      }catch{button.textContent='Mídia indisponível. Tentar novamente';button.disabled=false}
     };
    }
   }catch{
    if(signal.aborted)return;
    host.textContent='Não foi possível carregar o restante da galeria.';
    const retry=el(host,'button','Tentar novamente','sc-nav-action');retry.type='button';
    retry.onclick=()=>{resetGallery();openGallery()};
   }
  }
  comments.hidden=true;
  function clear(){
   current=null;revision++;count.textContent='';
   contacts.replaceChildren();details.replaceChildren();comments.replaceChildren();comments.hidden=true;
   resetGallery();
  }
  async function render(){
   const item=current,run=++revision;
   contacts.replaceChildren();details.replaceChildren();comments.replaceChildren();
   if(!item)return;
   comments.hidden=false;
   el(comments,'h2','Comentários de assinantes');
   const average=el(comments,'p');average.hidden=true;
   const list=el(comments,'div','Carregando comentários…');
   const form=el(comments,'div','','sc-tools-row');
   const args={p_listing_id:item.id};
   const user=await window.scClient?.auth.getSession().then(r=>r.data.session?.user).catch(()=>null);
   if(run!==revision)return;
   rpc('sc_public_profile_comments',args).then(rows=>{
    list.textContent=rows.length?'':'Ainda não há comentários publicados.';
    const rated=rows.filter(row=>row.rating);
    if(rated.length){
     average.hidden=false;
     average.textContent='Nota média '+(rated.reduce((sum,row)=>sum+row.rating,0)/rated.length).toLocaleString('pt-BR',{minimumFractionDigits:1,maximumFractionDigits:1})+' de 5 · '+rated.length+(rated.length===1?' avaliação':' avaliações');
    }
    for(const row of rows){
     const entry=el(list,'article');
     el(entry,'strong','Assinante verificado · '+new Date(row.created_at).toLocaleDateString('pt-BR'));
     if(row.rating)stars(entry,row.rating);
     el(entry,'p',row.body);
     if(user)action(entry,'Denunciar',async()=>{
      const reason=prompt('Motivo da denúncia (até 300 caracteres)')?.trim();
      if(!reason)return '';
      if(reason.length>300)return 'Use até 300 caracteres.';
      await rpc('sc_report_profile_comment',{p_comment_id:row.id,p_reason:reason});
      return 'Denúncia enviada para análise.';
     });
    }
   }).catch(()=>list.textContent='Comentários indisponíveis no momento.');
   Promise.all([options(),catalogRequest('sc_advertiser_specialties',{select:'specialty_id',user_id:'eq.'+item.advertiser_id,status:'eq.approved'})]).then(([items,rows])=>{
    if(run!==revision)return;
    for(const option of items)if(rows.some(row=>row.specialty_id===option.id))el(details,'span',option.label,'sc-specialty');
   }).catch(()=>{});
   if(!user){form.textContent='Entre como assinante verificado para comentar.';return}
   try{
    const verified=await rpc('sc_is_verified_subscriber');
    if(run!==revision)return;
    if(verified!==true){form.textContent='Comentários disponíveis para assinantes verificados.';return}
    rpc('sc_public_contact_links',args).then(links=>{
     if(run!==revision)return;
     appendContacts(contacts,links,item.id);
    }).catch(()=>{});
    if(user.id===item.advertiser_id)return;
    const editor=el(form,'details');
   el(editor,'summary','Escrever comentário','sc-nav-action');
   const input=el(el(editor,'label','Seu comentário · até 600 caracteres, sujeito a moderação'),'textarea');
    input.maxLength=600;input.rows=3;
    const rating=el(el(editor,'label','Nota (opcional)'),'select','','sc-v4-field');
    rating.add(new Option('Sem nota',''));
    for(let n=5;n;n--)rating.add(new Option(n+(n===1?' estrela':' estrelas'),n));
    action(editor,'Enviar comentário',async button=>{
     const body=input.value.trim();
     if(!body)return 'Escreva um comentário antes de enviar.';
     await rpc('sc_submit_profile_comment',{p_advertiser_id:item.advertiser_id,p_body:body,...(rating.value?{p_rating:Number(rating.value)}:{})});
     button.remove();input.value='';input.disabled=rating.disabled=true;
     return 'Comentário enviado para moderação.';
    });
   }catch{form.textContent='Não foi possível confirmar sua permissão para comentar.'}
  }
  let signedIn;
  window.scClient?.auth.onAuthStateChange((event,session)=>{
   const next=session?.user?.id;
   if(next!==signedIn){
    if(signedIn)document.getElementById('scOwnerTools')?.remove();
    signedIn=next;
   }
   if(!current||!['SIGNED_IN','SIGNED_OUT'].includes(event))return;
   revision++;contacts.replaceChildren();details.replaceChildren();comments.replaceChildren();
   resetGallery();
   setTimeout(()=>{render();if(!panel.hidden)openGallery()},0);
  });
  return {comments,clear,openGallery,resetGallery,load(item){current=item;render()}};
 }
 async function owner(userId){
  document.getElementById('scOwnerTools')?.remove();
  const root=document.createElement('section');
  root.id='scOwnerTools';root.className='account-interest';
  document.getElementById('advertiserDraftForm').after(root);
  const contacts=el(root,'div'),group=el(root,'div','','sc-specialties');
  el(contacts,'h4','Contatos opcionais');
  el(contacts,'p','Somente assinantes verificados podem acessar os links do anúncio publicado. Revogar remove o contato.');
  async function check(){
   await requireOwner(userId);
   if(!root.isConnected)throw {code:'42501'};
  }
  rpc('sc_my_contact_channels').then(rows=>{
   for(const channel of ['whatsapp','telegram']){
    const row=rows.find(r=>r.channel===channel),wa=channel==='whatsapp';
    const line=el(contacts,'div','','sc-tools-row');
    const field=el(el(line,'label',wa?'WhatsApp · DDI e número, só dígitos':'Telegram · usuário sem @'),'input');
    field.value=row?.published_handle||'';
    field.maxLength=wa?15:32;
    const label=el(line,'label','Autorizo a divulgação deste contato');
    const consent=el(label,'input');consent.type='checkbox';label.prepend(consent);
    consent.checked=!!row?.consented_at;
    let active=consent.checked;
    const save=action(line,'Salvar contato',async()=>{
     const handle=field.value.trim();
     if(!consent.checked)return 'Autorize a divulgação para salvar. Para remover, use Revogar.';
     if(!(wa?/^\d{8,15}$/:/^[a-z_][a-z0-9_]{4,31}$/i).test(handle))return wa?'Informe de 8 a 15 dígitos.':'Use de 5 a 32 letras, números ou sublinhados, sem iniciar com número.';
     revoke.disabled=field.disabled=consent.disabled=true;
     try{
      await check();
      if(!active){
       await rpc('sc_set_advertiser_contact_consent',{p_channel:channel,p_consent:true});
       active=true;revoke.hidden=false;
      }
      await check();
      await rpc('sc_set_advertiser_contact_channel',{p_channel:channel,p_handle:handle});
      return 'Contato salvo.';
     }finally{revoke.disabled=field.disabled=consent.disabled=false}
    });
    const revoke=action(line,'Revogar',async()=>{
     save.disabled=true;
     try{
      await check();
      await rpc('sc_set_advertiser_contact_consent',{p_channel:channel,p_consent:false});
      field.value='';active=consent.checked=false;revoke.hidden=true;
      return 'Contato removido.';
     }finally{save.disabled=false}
    });
    revoke.hidden=!active;
   }
  }).catch(()=>el(contacts,'p','Contatos indisponíveis no momento.'));
  el(group,'h4','Especialidades');
  const msg=el(group,'output','Consultando opções…');
  try{
   const [items,mine]=await Promise.all([options(),rpc('sc_my_advertiser_specialties')]);
   msg.textContent=items.length?'Selecione para publicar no anúncio ou desmarque para remover.':'Nenhuma opção disponível.';
   const sensitiveItems=[];
   for(const item of items){
    const declared=mine.some(r=>r.specialty_id===item.id&&r.status==='approved');
    if(SENSITIVE_SPECIALTY_IDS.has(item.id)){sensitiveItems.push([item,declared]);continue}
    chip(group,item,declared,async(id,on)=>{
     try{
      await check();
      await rpc('sc_set_advertiser_specialty',{p_specialty_id:id,p_declared:on});
      msg.textContent=on?'Especialidade salva.':'Especialidade removida.';
     }catch(e){msg.textContent=explain(e);return false}
    });
   }
   if(sensitiveItems.length){
    el(group,'h5','Itens sensíveis');
    el(group,'p','Exigem consentimento específico e destacado; a declaração fica indisponível para uso real até a validação jurídica.');
    for(const [item,declared] of sensitiveItems)sensitiveSpecialty(group,item,declared,check);
   }
  }catch(e){msg.textContent=explain(e)}
 }
 async function moderation(){
  const host=document.getElementById('staffComments');
  host.replaceChildren();
  const box=el(host,'section');
  el(box,'h3','Comentários para análise');
  try{
   await scRequireReviewAccess();
   const rows=await rpc('sc_admin_comment_queue');
   if(!rows.length)el(box,'p','Nenhum comentário aguardando análise.');
   for(const row of rows){
    const card=el(box,'article','','account-interest');
    el(card,'strong','Perfil '+row.advertiser_id.slice(0,8)+' · Denúncias: '+row.report_count);
    if(row.rating)stars(card,row.rating);
    el(card,'p',row.body);
    for(const reason of row.report_reasons||[])el(card,'p','Motivo da denúncia: '+reason);
    for(const [decision,label] of [['approved',row.status==='approved'?'Manter publicado':'Aprovar'],row.status==='approved'?['removed','Remover']:['rejected','Rejeitar']]){
     action(card,label,async()=>{
      const controls=card.querySelectorAll('button');
      controls.forEach(button=>button.disabled=true);
      try{
       await scRequireReviewAccess();
       if(!card.isConnected)throw {code:'42501'};
       await rpc('sc_admin_decide_comment',{p_comment_id:row.id,p_decision:decision});
      }finally{controls.forEach(button=>button.disabled=false)}
      card.replaceChildren('Decisão registrada.');
      return '';
     });
    }
   }
  }catch(e){el(box,'p',explain(e))}
 }
 // Denúncias de conversas e de salas: leitura sob demanda e decisão com justificativa.
 async function reports(){
  const host=document.getElementById('staffReports');
  host.replaceChildren();
  await scRequireReviewAccess();
  for(const [title,prefix,queue,statuses] of [
   ['Denúncias e pedidos pelo site','sc_admin_resolve_public_report','sc_admin_public_reports_queue',null],
   ['Denúncias de conversas','sc_admin_resolve_conversation_report','sc_admin_conversation_reports_queue',['open','reviewing']],
   ['Denúncias de transmissões','sc_admin_resolve_live_report','sc_admin_live_reports_queue',['pending','reviewing']]
  ]){
   const box=el(host,'section');
   el(box,'h3',title);
   let rows;
   try{rows=statuses?(await Promise.all(statuses.map(p_status=>rpc(queue,{p_status})))).flat():await rpc(queue)}
   catch(e){el(box,'p',explain(e));continue}
   if(!rows.length)el(box,'p','Nenhuma denúncia aguardando análise.');
   for(const row of rows){
    const card=el(box,'article','','account-interest');
    el(card,'strong',new Date(row.created_at).toLocaleString('pt-BR')+' · '+(row.protocol?(PUBLIC_REPORTS[row.kind]||'Outro assunto')+' · Protocolo '+row.protocol:row.room_id?'Sala '+row.room_id.slice(0,8):'Conversa '+row.conversation_id.slice(0,8)));
    if(row.target)el(card,'p','Referência: '+row.target);
    el(card,'p',row.reason);
    if(row.protocol)el(card,'p',row.contact_email?'Responder para: '+row.contact_email:'Sem e-mail para resposta.');
    if(row.conversation_id){
     const thread=el(card,'div');
     action(card,'Ver mensagens',async()=>{
      await scRequireReviewAccess();
      const messages=await rpc('sc_admin_conversation_report_messages',{p_report_id:row.id,p_limit:50});
      thread.replaceChildren();
      for(const message of messages.reverse())el(thread,'p',(message.sender_id===row.reporter_id?'Denunciante: ':'Denunciado: ')+message.body);
      return messages.length?'':'Nenhuma mensagem nesta conversa.';
     });
    }
    const note=el(card,'textarea');note.maxLength=1000;note.rows=3;
    note.placeholder='Justificativa da decisão (mínimo 10 caracteres)';note.setAttribute('aria-label','Justificativa da decisão');
    for(const [decision,label] of [['resolved','Denúncia procedente'],['dismissed','Arquivar denúncia']])action(card,label,async()=>{
     const text=note.value.trim();
     if(text.length<10)return 'Informe uma justificativa de pelo menos 10 caracteres.';
     await scRequireReviewAccess();
     if(!card.isConnected)throw {code:'42501'};
     await rpc(prefix,{p_report_id:row.id,p_decision:decision,p_note:text});
     card.replaceChildren('Decisão registrada.');alerts();
     return '';
    });
   }
  }
 }
 const PUBLIC_REPORTS={minor_safety:'Urgente: suspeita de menor de idade',exploitation:'Urgente: exploração ou coação',non_consensual:'Imagem sem autorização',impersonation:'Perfil falso ou golpe',data_protection:'Dados pessoais (LGPD)',copyright:'Direitos autorais',other:'Outro assunto'};
 const ALERTS={public_reports:['Denúncias e pedidos pelo site','denuncias'],applications:['Cadastros para analisar','anuncios'],media:['Mídias para analisar','midias'],moderation_cases:['Denúncias de perfis','denuncias'],appeals:['Recursos','denuncias'],comments:['Comentários','denuncias'],conversation_reports:['Denúncias de conversas','denuncias'],live_reports:['Denúncias de transmissões','denuncias'],support:['Chamados de suporte','inicio'],refunds:['Estornos pendentes','financeiro'],payouts:['Repasses pendentes','financeiro']};
 async function alerts(){
  const host=document.getElementById('staffAlerts');
  let rows;
  try{rows=await rpc('sc_admin_pending_alerts')}
  catch(e){host.replaceChildren();el(host,'p',explain(e));return}
  host.replaceChildren();
  host.className='sc-overview-box';
  el(host,'h3','Alertas');
  const totals={anuncios:0,midias:0,denuncias:0,financeiro:0};
  if(!rows.length)el(host,'p','Nenhuma pendência no momento.');
  for(const row of rows){
   const [label,section]=ALERTS[row.kind]||[row.kind,'inicio'];
   if(section in totals)totals[section]+=Number(row.pending);
   const line=el(host,'div','','sc-overview-row'),info=el(line,'div');
   el(info,'b',label+': '+row.pending);
   el(info,'small','Mais antigo: '+new Date(row.oldest_at).toLocaleString('pt-BR'));
   el(line,'button','Abrir','sc-v4-action').onclick=()=>section==='inicio'?document.getElementById('staffSupportPane').scrollIntoView():window.scV4Select?.('admin',section);
  }
  for(const [section,count] of Object.entries(totals))window.scV4Badge?.('admin',section,count);
 }
 setInterval(()=>{
  if(document.visibilityState==='visible'&&document.getElementById('staffAlerts')?.childElementCount)alerts();
 },60000);
 const SUPPORT_STATUS_LABEL={awaiting_reply:'Aguardando resposta',answered:'Respondida'};
 function supportTicketCard(box,row,reload){
  const card=el(box,'article','','account-interest');
  el(card,'strong',(row.display_name||'Sem nome')+' · '+row.short_id+' · '+row.subject);
  el(card,'p','Desde '+new Date(row.created_at).toLocaleString('pt-BR')+(row.thread_count>0?' · reaberto pelo solicitante':''));
  const toggle=el(card,'button','Responder','sc-nav-action');
  const body=el(card,'div');body.hidden=true;
  toggle.onclick=async()=>{
   if(!body.hidden){body.hidden=true;return}
   body.hidden=false;body.replaceChildren();
   el(body,'p','Carregando conversa…');
   try{
    await scRequireReviewAccess();
    const thread=await rpc('sc_admin_support_thread',{p_ticket_id:row.id});
    body.replaceChildren();
    for(const m of thread)el(body,'p',(m.sender_role==='staff'?'Equipe: ':'Solicitante: ')+m.body);
    const textarea=document.createElement('textarea');textarea.maxLength=3000;textarea.rows=4;textarea.className='sc-v4-field';textarea.setAttribute('aria-label','Resposta ao chamado');body.append(textarea);
    action(body,'Enviar',async()=>{
     const value=textarea.value.trim();
     if(value.length<1)return 'Escreva uma resposta.';
     await scRequireReviewAccess();
     await rpc('sc_admin_support_reply',{p_ticket_id:row.id,p_body:value});
     card.remove();reload();
     return 'Resposta enviada.';
    });
   }catch(e){body.replaceChildren();el(body,'p',explain(e))}
  };
 }
 async function supportCenter(){
  const subBox=document.getElementById('staffSupportSubscribers');
  const advBox=document.getElementById('staffSupportAdvertisers');
  subBox.replaceChildren();advBox.replaceChildren();
  try{
   await scRequireReviewAccess();
   const [subs,advs]=await Promise.all([
    rpc('sc_admin_support_queue',{p_source_role:'subscriber'}),
    rpc('sc_admin_support_queue',{p_source_role:'advertiser'})
   ]);
   el(subBox,'h4','Assinantes ('+subs.length+' pendente'+(subs.length===1?'':'s')+')');
   if(!subs.length)el(subBox,'p','Nenhuma solicitação pendente.');
   for(const row of subs)supportTicketCard(subBox,row,supportCenter);
   el(advBox,'h4','Acompanhantes ('+advs.length+' pendente'+(advs.length===1?'':'s')+')');
   if(!advs.length)el(advBox,'p','Nenhuma solicitação pendente.');
   for(const row of advs)supportTicketCard(advBox,row,supportCenter);
  }catch(e){subBox.replaceChildren();el(subBox,'p',explain(e));advBox.replaceChildren()}
 }
 async function supportHistory(event){
  event.preventDefault();
  const form=event.target;
  const box=document.getElementById('staffSupportHistoryResults');
  box.replaceChildren();el(box,'p','Buscando…');
  try{
   await scRequireReviewAccess();
   const role=form.staffSupportHistoryRole.value||null;
   const status=form.staffSupportHistoryStatus.value||null;
   const name=form.staffSupportHistoryName.value.trim()||null;
   const since=form.staffSupportHistorySince.value?new Date(form.staffSupportHistorySince.value+'T00:00:00').toISOString():null;
   const until=form.staffSupportHistoryUntil.value?new Date(form.staffSupportHistoryUntil.value+'T23:59:59').toISOString():null;
   const rows=await rpc('sc_admin_support_history',{p_source_role:role,p_status:status,p_name:name,p_since:since,p_until:until});
   box.replaceChildren();
   if(!rows.length){el(box,'p','Nenhum chamado encontrado para estes filtros.');return}
   const roleLabel={subscriber:'Assinante',advertiser:'Acompanhante'};
   for(const row of rows){
    const card=el(box,'article','','account-interest');
    el(card,'strong',(row.display_name||'Sem nome')+' · '+row.short_id+' · '+(roleLabel[row.source_role]||'Não identificado'));
    el(card,'p',row.subject+' — '+(SUPPORT_STATUS_LABEL[row.status]||row.status));
    el(card,'p',new Date(row.created_at).toLocaleString('pt-BR')+' · '+row.thread_count+' resposta(s)');
   }
  }catch(e){box.replaceChildren();el(box,'p',explain(e))}
 }
 async function savePublished(fields,previous,userId){
  const changed=key=>fields[key]!==previous[key];
  const basic=['stage_name','city','state_code','neighborhood','availability','contact_preference'].some(changed);
  if(basic){
   try{
    await requireOwner(userId);
    await rpc('sc_set_advertiser_self_service_fields',{
     p_stage_name:fields.stage_name,p_city:fields.city,p_state:fields.state_code,
     p_neighborhood:fields.neighborhood,p_availability:fields.availability,p_contact:fields.contact_preference
    });
   }catch(e){throw Error(e.code==='22023'?'Confira os dados do perfil e a combinação de estado e município.':explain(e))}
  }
  if(changed('bio')){
   try{await requireOwner(userId);await rpc('sc_set_advertiser_bio',{p_bio:fields.bio})}
   catch(e){throw Error((basic?'Dados salvos. A descrição não foi atualizada. ':'')+explain(e))}
  }
 }
 window.addEventListener('sc:session-ended',()=>document.getElementById('scOwnerTools')?.remove());
 return {appendContacts,location:locationFields,filter,publicProfile,owner,moderation,reports,alerts,savePublished,supportCenter,supportHistory};
})();
