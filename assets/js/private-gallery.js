// As permissões e o prazo são decididos no servidor. Nenhuma URL de Storage é exposta.
const states={pending:'Aguardando aprovação',accepted:'Acesso autorizado',revoked:'Acesso revogado',declined:'Pedido recusado',expired:'Acesso expirado'}
const when=value=>new Date(value).toLocaleString('pt-BR',{dateStyle:'short',timeStyle:'short'})
function add(parent,tag,text,cls=''){
 const node=document.createElement(tag)
 node.className=cls
 node.textContent=text
 parent.append(node)
 return node
}
function action(parent,label,run){
 const button=add(parent,'button',label,'sc-nav-action')
 button.type='button'
 button.onclick=async()=>{
  button.disabled=true
  try{await run()}finally{button.disabled=false}
 }
 return button
}
async function session(client,owner){
 const {data,error}=await client.auth.getSession()
 if(error||!owner||data.session?.user?.id!==owner||!data.session.access_token)throw Error()
 return data.session.access_token
}
async function rpc(client,owner,name,args={}){
 await session(client,owner)
 const {data,error}=await client.rpc(name,args)
 if(error)throw error
 await session(client,owner)
 return data
}
export async function privateGallery(parent,client,owner,listing,signal){
 const root=add(parent,'section','','sc-approved-media')
 add(root,'h3','Galeria privada')
 const message=add(root,'p','Verificando acesso…')
 message.role='status'
 const controls=add(root,'div','','sc-tools-row')
 const media=add(root,'div','','sc-approved-media')
 const args={p_listing_id:listing}
 const urls=new Set()
 let revision=0,timer,expiry,checking=false
 const live=run=>!signal.aborted&&root.isConnected&&revision===run
 function reset(){
  revision++
  clearInterval(timer)
  clearTimeout(expiry)
  controls.replaceChildren()
  media.replaceChildren()
  for(const url of urls)URL.revokeObjectURL(url)
  urls.clear()
 }
 signal.addEventListener('abort',reset,{once:true})
 window.addEventListener('pagehide',reset,{signal})
 function unavailable(){
  reset()
  message.textContent='Galeria indisponível. Verifique a sessão e a autorização.'
  action(controls,'Verificar acesso',refresh)
 }
 async function read(id){
  const token=await session(client,owner)
  const url=new URL('/functions/v1/catalog-gallery',client.supabaseUrl)
  url.searchParams.set('scope','private')
  url.searchParams.set('listing',listing)
  if(id)url.searchParams.set('media',id)
  const res=await fetch(url,{signal,cache:'no-store',redirect:'error',headers:{Authorization:'Bearer '+token}})
  if(!res.ok)throw Error()
  const data=id?await res.blob():await res.json()
  await session(client,owner)
  return data
 }
 async function verify(){
  if(!await rpc(client,owner,'sc_is_verified_subscriber'))throw Error()
  const [row]=await rpc(client,owner,'sc_private_gallery_access',args)
  return row
 }
 async function refresh(){
  reset()
  const run=revision
  message.textContent='Verificando acesso…'
  try{
   const row=await verify()
   if(!live(run))return
   const state=row?.status
   message.textContent=states[state]||'Apenas com autorização do perfil.'
   if(state!=='accepted'){
    if(state!=='pending')action(controls,'Solicitar acesso',async()=>{
     try{
      await rpc(client,owner,'sc_request_private_gallery',args)
      if(live(run))await refresh()
     }catch{if(live(run))unavailable()}
    })
    action(controls,'Atualizar acesso',refresh)
    return
   }
   message.textContent+=' até '+when(row.expires_at)
   async function recheck(){
    if(checking||!live(run))return
    checking=true
    try{
     const current=await verify()
     if(live(run)&&(current?.status!=='accepted'||current.expires_at!==row.expires_at))await refresh()
    }catch{if(live(run))unavailable()}finally{checking=false}
   }
   const remaining=Date.parse(row.expires_at)-Date.now()
   if(!Number.isFinite(remaining)||remaining<=0)throw Error()
   if(remaining<=2147483647)expiry=setTimeout(refresh,remaining)
   timer=setInterval(recheck,10000)
   const rows=await read()
   if(!live(run))return
   if(!rows.length)add(media,'p','Nenhuma mídia privada disponível.')
   for(const item of rows){
    if(!item.id||!['image','video'].includes(item.mediaType))continue
    const video=item.mediaType==='video'
    const button=action(media,video?'Carregar vídeo privado':'Carregar foto privada',async()=>{
     try{
      const blob=await read(item.id)
      if(!live(run))return
      if(!blob.type.startsWith(item.mediaType+'/')||Date.parse(row.expires_at)<=Date.now())throw Error()
      const node=document.createElement(video?'video':'img')
      if(video){node.controls=true;node.playsInline=true}
      else node.alt='Foto da galeria privada'
      node.src=URL.createObjectURL(blob)
      urls.add(node.src)
      button.replaceWith(node)
     }catch{if(live(run))unavailable()}
    })
   }
  }catch{if(live(run))unavailable()}
 }
 document.addEventListener('visibilitychange',()=>{
  if(document.hidden){reset();message.textContent='Galeria pausada.'}
  else if(root.isConnected)void refresh()
 },{signal})
 await refresh()
}

export async function galleryRequests(parent,client){
 const box=add(parent,'section','','sc-fin')
 add(box,'h3','Solicitações de galeria privada')
 const list=add(box,'div','')
 const owner=(await client.auth.getUser()).data?.user?.id
 let revision=0
 async function refresh(){
  const run=++revision
  list.textContent='Consultando solicitações…'
  try{
   const rows=await rpc(client,owner,'sc_my_private_gallery_requests')
   if(!box.isConnected||run!==revision)return
   list.textContent=rows.length?'':'Nenhuma solicitação.'
   for(const row of rows){
    const card=add(list,'div','','fin-banner')
    add(card,'strong',states[row.status]+' · '+when(row.requested_at))
    add(card,'small','Pedido '+row.id)
    if(row.status==='accepted')add(card,'p','Até '+when(row.expires_at))
    if(!['pending','accepted'].includes(row.status))continue
    const form=add(card,'fieldset','','fin-form')
    const feedback=add(card,'p','')
    feedback.role='status'
    let hours
    function decide(label,choice){
     action(form,label,async()=>{
      if(choice==='accept'&&!hours.reportValidity())return
      const args={p_request:row.id,p_action:choice}
      if(choice==='accept')args.p_hours=hours.valueAsNumber
      if(!confirm(label+' este pedido'+(args.p_hours?' por '+args.p_hours+' horas':'')+'?'))return
      form.disabled=true
      try{
       await rpc(client,owner,'sc_respond_private_gallery',args)
       if(box.isConnected)await refresh()
      }catch{feedback.textContent='Decisão não confirmada. Atualize as solicitações.'}
     })
    }
    if(row.status==='pending'){
     hours=add(add(form,'label','Duração em horas (1 a 720)'),'input','')
     hours.type='number';hours.min=1;hours.max=720;hours.required=true
     decide('Aceitar','accept')
     decide('Recusar','decline')
    }else decide('Revogar','revoke')
   }
  }catch{list.textContent='Solicitações indisponíveis.'}
 }
 action(box,'Atualizar solicitações',refresh)
 await refresh()
}
