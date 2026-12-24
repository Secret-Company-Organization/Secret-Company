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
 function filter(form){
  const label=el(form,'label','Especialidades','sc-search-specialty');
  const select=el(label,'select');
  select.add(new Option('Carregando…',''));select.disabled=true;
  // #52: unified reference labels, not declarations about any person.
  // Only the server's approved taxonomy can supply a selectable ID.
  const unavailable=[
   'Brotheragem','Beijo na boca','Podo (trampling, footjob, dirty feet)','BDSM','Ator pornô',
   'Homem Trans','Atendo em dupla','Atendo mulheres','Atendo Casais'
  ];
  // Stable IDs keep the compact labels independent of spelling changes in the RPC.
  const labels=new Map([
   ['cartoes','Aceito cartões'],['massoterapia','Massoterapia'],['venda_conteudo','Venda de conteúdo'],
   ['atendimento_24h','24 horas'],['viajo_ate_voce','Viajo até você'],['vou_a_sua_casa','A Domicílio']
  ]);
  const render=items=>{
   const approved=new Set();
   for(const item of Array.isArray(items)?items:[]){
    if(labels.has(item?.id)&&typeof item.label==='string'&&item.label.trim())approved.add(item.id);
   }
   select.replaceChildren(new Option('Todos',''));
   const add=(text,id='')=>{
    const option=new Option(id?text:text+' — indisponível',id);
    option.disabled=!id;
    select.add(option);
   };
   for(const text of unavailable)add(text);
   for(const id of approved)add(labels.get(id),id);
   for(const [id,text] of labels)if(!approved.has(id))add(text);
   select.disabled=false;
   select.title='Apenas as opções habilitadas estão disponíveis para pesquisa.';
  };
  options().then(render).catch(()=>render([]));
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
 async function gallery(panel,item){
  const host=el(panel,'div','','sc-approved-media');
  const url=catalogBase+'/functions/v1/catalog-gallery?listing='+encodeURIComponent(item.id);
  try{
   const result=await fetch(url,{cache:'no-store'});
   if(!result.ok)throw Error();
   const rows=await result.json();
   if(!host.isConnected)return;
   for(const row of rows){
    if(row.isCover||!row.id)continue;
    const video=row.mediaType==='video';
    const media=el(host,video?'video':'img');
    if(video){media.controls=true;media.preload='none';media.playsInline=true;media.setAttribute('aria-label','Vídeo do perfil')}
    else{media.loading='lazy';media.alt='Foto de '+item.stage_name}
    media.onerror=()=>media.replaceWith(document.createTextNode('Mídia indisponível.'));
    media.src=url+'&media='+encodeURIComponent(row.id);
   }
   if(!host.childElementCount)host.textContent='Nenhuma outra mídia disponível.';
  }catch{host.textContent='Não foi possível carregar o restante da galeria.'}
 }
 function publicProfile(page,about,panel){
  const comments=el(page,'section','','sc-profile-about sc-comments');
  const details=el(about,'div','','sc-tools-row');
  about.firstElementChild.after(details);
  let current,revision=0;
  comments.hidden=true;
  function clear(){
   current=null;revision++;
   details.replaceChildren();comments.replaceChildren();comments.hidden=true;
   panel.querySelector('.sc-approved-media')?.remove();
  }
  async function render(){
   const item=current,run=++revision;
   details.replaceChildren();comments.replaceChildren();
   if(!item)return;
   comments.hidden=false;
   el(comments,'h2','Comentários de assinantes');
   const list=el(comments,'div','Carregando comentários…');
   const form=el(comments,'div','','sc-tools-row');
   const args={p_listing_id:item.id};
   const user=await window.scClient?.auth.getSession().then(r=>r.data.session?.user).catch(()=>null);
   if(run!==revision)return;
   rpc('sc_public_profile_comments',args).then(rows=>{
    list.textContent=rows.length?'':'Ainda não há comentários publicados.';
    for(const row of rows){
     const entry=el(list,'article');
     el(entry,'strong','Assinante verificado · '+new Date(row.created_at).toLocaleDateString('pt-BR'));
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
     for(const {channel,link} of links){
      const wa=channel==='whatsapp';
      if(!wa&&channel!=='telegram')continue;
      if(typeof link!=='string'||!(wa?/^https:\/\/wa\.me\/\d{8,15}$/:/^https:\/\/t\.me\/[a-z_][a-z0-9_]{4,31}$/i).test(link))continue;
      const a=el(details,'a',wa?'WhatsApp':'Telegram','sc-nav-action');
      a.href=link;a.rel='noopener noreferrer';a.target='_blank';
     }
    }).catch(()=>{});
    if(user.id===item.advertiser_id)return;
    const input=el(el(form,'label','Seu comentário · até 600 caracteres, sujeito a moderação'),'textarea');
    input.maxLength=600;input.rows=3;
    action(form,'Enviar comentário',async button=>{
     const body=input.value.trim();
     if(!body)return 'Escreva um comentário antes de enviar.';
     await rpc('sc_submit_profile_comment',{p_advertiser_id:item.advertiser_id,p_body:body});
     button.remove();input.value='';input.disabled=true;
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
   revision++;details.replaceChildren();comments.replaceChildren();
   setTimeout(render,0);
  });
  return {comments,clear,load(item){current=item;gallery(panel,item);render()}};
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
   for(const item of items)chip(group,item,mine.some(r=>r.specialty_id===item.id&&r.status==='approved'),async(id,on)=>{
    try{
     await check();
     await rpc('sc_set_advertiser_specialty',{p_specialty_id:id,p_declared:on});
     msg.textContent=on?'Especialidade salva.':'Especialidade removida.';
    }catch(e){msg.textContent=explain(e);return false}
   });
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
    el(card,'p',row.body);
    for(const [decision,label] of [['approved','Aprovar'],row.report_count>0?['removed','Remover']:['rejected','Rejeitar']]){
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
 return {location:locationFields,filter,publicProfile,owner,moderation,savePublished};
})();
