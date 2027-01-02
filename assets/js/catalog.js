const catalogBase='https://mqtzyuusvninahljvvwf.supabase.co';
const catalogHeaders={apikey:'sb_publishable_aX8C6tmf-uACmKm1uz--iw_e9ijyhNh'};
const brazilianStates=[["AC","Acre"],["AL","Alagoas"],["AP","Amapá"],["AM","Amazonas"],["BA","Bahia"],["CE","Ceará"],["DF","Distrito Federal"],["ES","Espírito Santo"],["GO","Goiás"],["MA","Maranhão"],["MT","Mato Grosso"],["MS","Mato Grosso do Sul"],["MG","Minas Gerais"],["PA","Pará"],["PB","Paraíba"],["PR","Paraná"],["PE","Pernambuco"],["PI","Piauí"],["RJ","Rio de Janeiro"],["RN","Rio Grande do Norte"],["RS","Rio Grande do Sul"],["RO","Rondônia"],["RR","Roraima"],["SC","Santa Catarina"],["SP","São Paulo"],["SE","Sergipe"],["TO","Tocantins"]];
const stateNames=new Map(brazilianStates);
// #66: publicação e presença não comprovam identidade. Não consultar dados privados.
function hasVerifiedIdentity(item){return item.identity_verified===true}
function appendIdentityCheck(parent,item){
 if(!hasVerifiedIdentity(item))return;
 const check=catalogNode('span','sc-card-verified');
 check.setAttribute('role','img');
 check.setAttribute('aria-label','Perfil verificado');
 check.title='Perfil verificado';
 parent.append(check);
}
const catalogName=item=>[item.stage_name||'Acompanhante',Number.isInteger(item.displayed_age)?item.displayed_age:null].filter(value=>value!==null).join(', ');
const coverUrl=id=>catalogBase+'/functions/v1/catalog-cover?listing='+encodeURIComponent(id);
const locationText=item=>[item.neighborhood,[item.city,item.state_code].filter(Boolean).join(' - ')].filter(Boolean).join(' · ');
function catalogLiveLink(listingId){
 const link=catalogNode('a','btn outline sc-catalog-live-link hidden','◉ Câmera ao vivo');
 link.href='#ao-vivo';link.hidden=true;
 link.onclick=event=>{
  if(!window.scOpenPublicLive)return;
  event.preventDefault();
  window.scOpenPublicLive(listingId);
 };
 return link;
}
async function updateCatalogLive(links){
 try{
  const active=await window.scPublicLiveListings?.();
  if(active)for(const [id,link] of links){link.hidden=!active.has(id);link.classList.toggle('hidden',link.hidden)}
 }catch{for(const link of links.values()){link.hidden=true;link.classList.add('hidden')}}
}
const catalogNode=(tag,cls,value)=>{
 const node=document.createElement(tag);
 if(cls)node.className=cls;
 if(value)node.textContent=value;
 return node;
};
function catalogPhoto(item){
 const frame=catalogNode('div','sc-real-cover-frame');
 const photo=catalogNode('img','sc-real-cover');
 photo.alt='Foto principal de '+item.stage_name;
 photo.width=480;photo.height=600;
 photo.loading='lazy';photo.decoding='async';photo.referrerPolicy='no-referrer';
 photo.addEventListener('error',()=>{
  const fallback=catalogNode('span','sc-cover-unavailable','Foto indisponível');
  photo.replaceWith(fallback);
 },{once:true});
 photo.src=coverUrl(item.id);
 frame.append(photo);
 return frame;
}
async function catalogRequest(path,params){
 const response=await fetch(catalogBase+'/rest/v1/'+path+'?'+new URLSearchParams(params),{headers:catalogHeaders});
 if(!response.ok)throw Error('Consulta indisponível');
 return response.json();
}
// A RPC alterna o estado. Uma ação de salvar repetida não deve remover um favorito.
async function catalogFavorites(client,userId){
 const result=await client.rpc('sc_my_favorites');
 if(result.error?.code!=='PGRST202')return result;
 const legacy=await client.from('sc_subscriber_favorites').select('listing_id,created_at').eq('user_id',userId);
 return {...legacy,legacy:true};
}
async function setCatalogFavorite(client,userId,id,desired){
 const state=await catalogFavorites(client,userId);
 if(state.error||!Array.isArray(state.data))throw Error('Não foi possível consultar os favoritos.');
 if(state.data.some(row=>row.listing_id===id)===desired)return desired;
 if(state.legacy){
  const table=client.from('sc_subscriber_favorites');
  const result=await (desired?table.upsert({user_id:userId,listing_id:id},{onConflict:'user_id,listing_id',ignoreDuplicates:true}):
   table.delete().eq('user_id',userId).eq('listing_id',id));
  if(result.error)throw Error('Não foi possível atualizar os favoritos.');
  return desired;
 }
 const result=await client.rpc('sc_toggle_favorite',{p_listing_id:id});
 if(result.error||typeof result.data!=='boolean')throw Error('Não foi possível atualizar os favoritos.');
 return result.data;
}
async function catalogIdentityVerified(rows){
 const items=Array.isArray(rows)?rows:[];
 for(const item of items)item.identity_verified=false;
 for(let start=0;start<items.length;start+=40){
  const batch=items.slice(start,start+40).map(item=>item.listingId||item.id).filter(Boolean);
  if(!batch.length)continue;
  try{
   const response=await fetch(catalogBase+'/rest/v1/rpc/sc_catalog_identity_verified',{method:'POST',headers:{...catalogHeaders,'Content-Type':'application/json'},body:JSON.stringify({p_ids:batch})});
   if(!response.ok)continue;
   const verified=new Map((await response.json()).map(row=>[row.listing_id,row.identity_verified===true]));
   for(const item of items){const id=item.listingId||item.id;if(verified.has(id))item.identity_verified=verified.get(id);}
  }catch{}
 }
 return items;
}
window.scCatalogIdentityVerified=catalogIdentityVerified;

function catalogDistanceKm(from,to){
 const radians=degrees=>degrees*Math.PI/180;
 const deltaLat=radians(to[0]-from[0]),deltaLon=radians(to[1]-from[1]);
 const value=Math.sin(deltaLat/2)**2+Math.cos(radians(from[0]))*Math.cos(radians(to[0]))*Math.sin(deltaLon/2)**2;
 return 6371*2*Math.asin(Math.sqrt(Math.min(1,value)));
}
function catalogDistanceLabel(km){
 if(km<2)return 'Até 2 km';
 if(km<5)return '2 a 5 km';
 if(km<10)return '5 a 10 km';
 const step=km<50?10:25;
 const lower=Math.floor(km/step)*step;
 return lower+' a '+(lower+step)+' km';
}

(async function(){
 const host=document.getElementById('explorar');
 if(!host)return;
 host.classList.add('sc-production-catalog');
 const section=catalogNode('section','sc-real-section');section.id='scPublicListings';
 const form=catalogNode('form','sc-location-filters');
 const field=(label)=>{
  const wrap=catalogNode('label','',label);
  const select=catalogNode('select');
  wrap.append(select);form.append(wrap);
  return select;
 };
 const nameLabel=catalogNode('label','','Buscar Perfil');
 const nameInput=catalogNode('input');nameInput.type='search';nameInput.placeholder='Nome artístico';nameInput.maxLength=70;
 nameLabel.append(nameInput);form.append(nameLabel);
 form.setAttribute('aria-label','Buscar perfil por nome e localização');
 const state=field('Estado *'),city=field('Cidade *'),neighborhood=field('Bairro');
 state.required=true;city.required=true;
 function category(label,values){
  const select=field(label);
  select.add(new Option('Todos',''));
  for(const value of values)select.add(new Option(value,value));
  return select;
 }
 // #52: protected attributes remain unavailable in public search until reviewed.
 const ethnicity=field('Etnia');
 ethnicity.add(new Option('Indisponível',''));ethnicity.disabled=true;
 ethnicity.setAttribute('aria-label','Etnia — indisponível por privacidade');
 ethnicity.title='Filtro indisponível por privacidade';
 const bodyType=category('Tipo de corpo',['Magro','Atlético','Musculoso','Mediano','Corpulento']);
 const specialty=scProfileTools.filter(form);
 const button=catalogNode('button','btn','Buscar');button.type='submit';form.append(button);
 const refresh=catalogNode('button','sc-nav-action','Atualizar');refresh.type='button';
 refresh.setAttribute('aria-label','Atualizar resultados da busca');
 refresh.addEventListener('click',async()=>{refresh.disabled=true;try{await search()}finally{refresh.disabled=false}});
 const status=catalogNode('p','sc-catalog-status');status.setAttribute('role','status');
 const results=catalogNode('div','sc-catalog-results');
 const more=catalogNode('button','btn outline','Carregar mais perfis');more.type='button';more.hidden=true;
 const nearbyControls=catalogNode('div','sc-nearby-controls');
 const nearby=catalogNode('button','btn outline','Perto de mim');nearby.type='button';
 nearby.setAttribute('aria-pressed','false');
 const radiusLabel=catalogNode('label','','Raio aproximado');
 const radius=catalogNode('select');
 for(const value of [5,10,25,50,100])radius.add(new Option('Até '+value+' km',value));
 radius.add(new Option('Qualquer distância',''));
 radius.value='50';radiusLabel.hidden=true;radiusLabel.append(radius);
 const guidance=catalogNode('p','sc-nearby-guidance');guidance.setAttribute('role','status');
 // Status e selo não ficam na tabela de anúncios: a busca confere cada perfil antes de paginar.
 const toggles=[['Somente online','sc_catalog_online','is_online'],['Somente verificados','sc_catalog_identity_verified','identity_verified']].map(([label,fn,field])=>{
  const toggle=catalogNode('button','btn outline',label);toggle.type='button';
  toggle.setAttribute('aria-pressed','false');
  toggle.onclick=()=>{toggle.setAttribute('aria-pressed',String(toggle.getAttribute('aria-pressed')!=='true'));search()};
  return {toggle,fn,field};
 });
 const activeToggles=()=>toggles.filter(({toggle})=>toggle.getAttribute('aria-pressed')==='true');
 async function applyToggles(rows,sequence){
  for(const {fn,field} of activeToggles()){
   const kept=[];
   for(let start=0;start<rows.length;start+=40){
    if(sequence!==searchSequence)return [];
    const batch=rows.slice(start,start+40);
    const response=await fetch(catalogBase+'/rest/v1/rpc/'+fn,{method:'POST',headers:{...catalogHeaders,'Content-Type':'application/json'},body:JSON.stringify({p_ids:batch.map(row=>row.id)})});
    if(!response.ok)throw Error('Consulta indisponível');
    const yes=new Set((await response.json()).filter(row=>row[field]===true).map(row=>row.listing_id));
    kept.push(...batch.filter(row=>yes.has(row.id)));
   }
   rows=kept;
  }
  return rows;
 }
 nearbyControls.append(nearby,radiusLabel,...toggles.map(({toggle})=>toggle),refresh,guidance);
 section.append(form,catalogNode('p','sc-catalog-status','Alguns filtros estão temporariamente indisponíveis por privacidade.'),nearbyControls,catalogNode('h2','','Explorar perfis'),status,results,more);
 const searchHeading=host.querySelector('.sc-explore-heading');
 section.prepend(searchHeading);
 host.append(section);
 const option=(name,value)=>new Option(name,value);
 const reset=(select,label,disabled=false)=>{select.replaceChildren(option(label,''));select.disabled=disabled};
 reset(state,'Selecione');
 for(const [code,name] of [...brazilianStates].sort((a,b)=>a[1].localeCompare(b[1],'pt-BR')))state.add(option(name,code));
 reset(city,'Escolha a UF',true);
 reset(neighborhood,'Escolha a cidade',true);
 const normalize=value=>value.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('pt-BR');
 const municipalityCache=new Map();
 const centersCache=new Map();
 let position=null,locationRequest=0,nearbyRows=[];
 function centers(code){
  if(!stateNames.has(code))return Promise.resolve(new Map());
  if(!centersCache.has(code)){
   centersCache.set(code,fetch('/assets/municipality-centers/'+code+'.json')
    .then(response=>{if(!response.ok)throw Error('Referências indisponíveis');return response.json()})
    .then(data=>new Map(Object.entries(data).map(([name,point])=>[normalize(name),point])))
    .catch(error=>{centersCache.delete(code);throw error}));
  }
  return centersCache.get(code);
 }
 function clearNearby(searchAgain=true){
  locationRequest++;position=null;nearbyRows=[];
  nearby.disabled=false;nearby.textContent='Perto de mim';
  nearby.setAttribute('aria-pressed','false');radiusLabel.hidden=true;guidance.textContent='';
  if(searchAgain)search();
 }
 nearby.addEventListener('click',()=>{
  if(position){clearNearby();return}
  if(!navigator.geolocation){guidance.textContent='Localização indisponível neste navegador.';return}
  const request=++locationRequest;
  nearby.disabled=true;guidance.textContent='Aguardando permissão do navegador…';
  navigator.geolocation.getCurrentPosition(({coords})=>{
   if(request!==locationRequest)return;
   position=[coords.latitude,coords.longitude];
   nearby.disabled=false;nearby.textContent='Desativar proximidade';
   nearby.setAttribute('aria-pressed','true');radiusLabel.hidden=false;
   guidance.textContent='Distância em linha reta até o ponto de referência da cidade do perfil.';
   search();
  },error=>{
   if(request!==locationRequest)return;
   nearby.disabled=false;
   guidance.textContent=error.code===1?'Permissão de localização negada. Use os filtros de cidade e bairro.':'Não foi possível obter sua localização. Tente novamente.';
  },{enableHighAccuracy:false,timeout:12000,maximumAge:60000});
 });
 radius.addEventListener('change',()=>search());
 async function municipalities(code){
  if(!municipalityCache.has(code)){
   const response=await fetch('https://servicodados.ibge.gov.br/api/v1/localidades/estados/'+code+'/municipios?orderBy=nome',{signal:AbortSignal.timeout(10000)});
   if(!response.ok)throw Error('IBGE indisponível');
   municipalityCache.set(code,(await response.json()).map(item=>item.nome));
  }
  return municipalityCache.get(code);
 }
 scProfileTools.location(brazilianStates,municipalities);
 const available=(code,town)=>catalogRequest('rpc/sc_catalog_locations',{p_state:code,...(town?{p_city:town}:{})});
 let locationSequence=0;
 state.addEventListener('change',async()=>{
  const sequence=++locationSequence,code=state.value;
  reset(city,code?'Carregando cidades…':'Escolha a UF',true);
  reset(neighborhood,'Escolha a cidade',true);
  if(!code)return;
  const [official,local]=await Promise.allSettled([municipalities(code),available(code)]);
  if(sequence!==locationSequence)return;
  const choices=new Map();
  for(const name of official.value||[])choices.set(normalize(name),name);
  for(const item of local.value||[])choices.set(normalize(item.city),item.city);
  reset(city,choices.size?'Selecione':'Sem cidades',!choices.size);
  for(const name of [...choices.values()].sort((a,b)=>a.localeCompare(b,'pt-BR')))city.add(option(name,name));
  if(official.status==='rejected')status.textContent='Lista do IBGE indisponível. A cidade mostra as opções com anúncios publicados.';
  else status.textContent='';
 });
 city.addEventListener('change',async()=>{
  const sequence=++locationSequence,town=city.value;
  reset(neighborhood,town?'Carregando bairros…':'Escolha a cidade',true);
  if(!town)return;
  try{
   const data=await available(state.value,town);
   if(sequence!==locationSequence)return;
   const names=[...new Set(data.map(item=>item.neighborhood).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'pt-BR'));
   reset(neighborhood,names.length?'Todos':'Sem bairros cadastrados',!names.length);
   for(const name of names)neighborhood.add(option(name,name));
  }catch {if(sequence===locationSequence)reset(neighborhood,'Bairros indisponíveis',true)}
 });

 const groups=new Map();
 const presenceBadges=new Map(),showcaseBadges=new Map(),showcaseProfiles=new Map();
 // Keep the backend's original ranking as the tie-breaker across refreshes.
 const initialRank=new WeakMap();
 function orderShowcase(){
  for(const id of ['scHomeFeaturedProfiles','scHomeProfiles']){
   const grid=document.getElementById(id);
   if(!grid)continue;
   const cards=Array.from(grid.children);
   const priority=new Map(cards.map(card=>[card,card.querySelector('.sc-card-presence.is-online')?0:1]));
   cards.sort((a,b)=>priority.get(a)-priority.get(b)||initialRank.get(a)-initialRank.get(b));
   const active=document.activeElement;
   const restore=grid.contains(active);
   cards.forEach((card,index)=>{
    if(grid.children[index]!==card)grid.insertBefore(card,grid.children[index]);
   });
   if(restore&&document.activeElement!==active)active.focus({preventScroll:true});
  }
 }
 function renderHomeOnline(){
  orderShowcase();
  const output=document.getElementById('scHomeLiveCount');
  if(!output)return;
  const badges=[...showcaseBadges.values()];
  const online=badges.filter(badge=>badge.classList.contains('is-online')).length;
  const unknown=badges.some(badge=>!badge.classList.contains('is-online')&&!badge.classList.contains('is-offline'));
  if(unknown||!badges.length){
   output.textContent=unknown?'Status online indisponível':'Nenhum perfil online na vitrine';
   output.dataset.state=unknown?'unavailable':'empty';
   return;
  }
  output.textContent=online===1?'1 pessoa online na vitrine':online+' pessoas online na vitrine';
  output.dataset.state=online?'live':'empty';
 }
 let presenceRevision=0;
 async function refreshPresence(){
  for(const container of [results,document.getElementById('scHomeProfiles'),document.getElementById('scHomeFeaturedProfiles')]){
   const liveLinks=new Map([...container?.querySelectorAll('[data-live-listing]')||[]].map(link=>[link.dataset.liveListing,link]));
   if(liveLinks.size)void updateCatalogLive(liveLinks);
  }
  const revision=++presenceRevision;
  const ids=[...new Set([...presenceBadges.keys(),...showcaseBadges.keys()])];
  for(let start=0;start<ids.length;start+=40){
   const batch=ids.slice(start,start+40);
   try{
    const response=await fetch(catalogBase+'/rest/v1/rpc/sc_catalog_online',{method:'POST',headers:{...catalogHeaders,'Content-Type':'application/json'},body:JSON.stringify({p_ids:batch})});
    if(!response.ok)throw Error('Presença indisponível');
    const states=await response.json();
    if(revision!==presenceRevision)return;
    const reported=new Map(states.map(row=>[row.listing_id,row.is_online]));
    for(const listing_id of batch){
     const is_online=reported.get(listing_id);
     for(const badge of [presenceBadges.get(listing_id),showcaseBadges.get(listing_id)]){
     if(badge&&typeof is_online!=='boolean'){
      badge.textContent='Status indisponível';badge.classList.remove('is-online','is-offline');continue;
     }
     if(badge){badge.textContent=is_online?'Online':'Offline';badge.classList.toggle('is-online',is_online);badge.classList.toggle('is-offline',!is_online)}
     }
    }
   }catch {if(revision===presenceRevision)for(const id of batch)for(const badge of [presenceBadges.get(id),showcaseBadges.get(id)]){if(badge){badge.textContent='Status indisponível';badge.classList.remove('is-online','is-offline')}}}
  }
  if(revision===presenceRevision)renderHomeOnline();
 }
 const refreshVisiblePresence=()=>{
  if(document.visibilityState==='visible'&&(!host.closest('.hidden')||!document.getElementById('home')?.classList.contains('hidden'))&&!document.body.classList.contains('sc-workspace-route')){void refreshPresence();}
 };
 window.addEventListener('hashchange',refreshVisiblePresence);
 setInterval(refreshVisiblePresence,45000);
 document.addEventListener('visibilitychange',refreshVisiblePresence);
 function addProfile(item){
  const code=position?'nearby':item.state_code||'';
  if(!groups.has(code)){
   const group=catalogNode('section','sc-state-group');
   const grid=catalogNode('div','sc-real-grid');
   const title=catalogNode('h3','',code==='nearby'?'Mais próximos':stateNames.get(code)||'Estado não informado');
   group.append(title,grid);
   results.append(group);
   groups.set(code,grid);
  }
  groups.get(code).append(profileCard(item,presenceBadges));
 }
 function profileCard(item,badges,showcase=false){
  const card=catalogNode('article','sc-real-card');
  const photo=catalogPhoto(item);
  const caption=catalogNode('div','sc-card-caption');
  const district=[item.neighborhood?.trim()||item.city?.trim()||'Bairro não informado',item.state_code].filter(Boolean).join(' ');
  const badge=catalogNode('span','sc-card-presence',item.is_demo?'Demonstração':'Consultando status…');
  if(!item.is_demo)badges.set(item.id,badge);
  const distance=Number.isFinite(item.distanceKm)?'≈ '+catalogDistanceLabel(item.distanceKm):'';
  caption.append(catalogNode('strong','',catalogName(item)),catalogNode('span','sc-card-location',district),badge);
  if(distance)caption.append(catalogNode('span','sc-card-distance',distance));
  appendIdentityCheck(caption.querySelector('strong'),item);
  if(showcase){
   initialRank.set(card,showcaseProfiles.size);
   caption.querySelector('.sc-card-location').textContent=[item.neighborhood?.trim()||item.city?.trim(),item.state_code].filter(Boolean).join(' · ')||'Local não informado';
   const link=catalogNode('a','sc-home-card-link');
   link.href='#/perfil/'+item.id;
   const position=item.home_featured_position;
   if(Number.isInteger(position)&&position>=1&&position<=100){
    const rank=catalogNode('span','sc-home-featured-label','Destaque');
    rank.setAttribute('aria-label','Perfil em destaque');
    photo.append(rank);
   }
   const live=catalogNode('span','sc-home-card-live hidden','◉ Ao vivo');
   live.dataset.liveListing=item.id;live.hidden=true;
   caption.append(live);
   link.append(photo,caption);
   card.append(link);
   return card;
  }
  const link=catalogNode('a','sc-result-link');
  link.href='#/perfil/'+item.id;
  link.setAttribute('aria-label','Ver perfil de '+item.stage_name);
  const live=catalogLiveLink(item.id);live.dataset.liveListing=item.id;
  link.append(photo,caption);card.append(link,live);return card;
 }
 let filters={},offset=0,searchSequence=0;
 async function findAll(filters,sequence){
  const rows=[];
  let pageOffset=0;
  while(sequence===searchSequence){
   const page=await catalogRequest('sc_public_listings',{
    select:'id,published,stage_name,displayed_age,state_code,city,neighborhood,is_demo',published:'eq.true',order:'state_code.asc.nullslast,published_at.desc,id.asc',limit:500,offset:pageOffset,...filters
   });
   rows.push(...page);
   if(page.length<500)break;
   pageOffset+=500;
  }
  return sequence===searchSequence?rows:[];
 }
 async function findNearby(filters,sequence,origin){
  const rows=await findAll(filters,sequence);
  if(sequence!==searchSequence)return [];
  const codes=[...new Set(rows.map(row=>row.state_code).filter(Boolean))];
  const datasets=new Map(await Promise.all(codes.map(async code=>[code,await centers(code)])));
  const max=radius.value?Number(radius.value):Infinity;
  return rows.flatMap(item=>{
   const cityName=item.city?.replace(/\s*[-–]\s*[A-Z]{2}$/,'').trim();
   const point=cityName&&datasets.get(item.state_code)?.get(normalize(cityName));
   if(!point)return [];
   const distanceKm=catalogDistanceKm(origin,point);
   return distanceKm<=max?[{...item,distanceKm}]:[];
  }).sort((a,b)=>a.distanceKm-b.distanceKm||a.id.localeCompare(b.id));
 }
 async function search(append=false){
  if(!append&&(!state.value||!city.value)){
   status.textContent='Selecione o estado e a cidade para buscar perfis.';
   return;
  }
  const sequence=++searchSequence;
  more.disabled=true;
  if(!append){
   filters={...(state.value?{state_code:'eq.'+state.value}:{}),...(city.value?{city:'eq.'+city.value}:{}),...(neighborhood.value?{neighborhood:'eq.'+neighborhood.value}:{})};
   const name=nameInput.value.replace(/[^\p{L}\p{N} .'-]/gu,' ').trim();
   if(name)filters.stage_name='ilike.*'+name+'*';
   if(bodyType.value)filters.body_type='eq.'+bodyType.value;
   offset=0;presenceRevision++;presenceBadges.clear();groups.clear();results.replaceChildren();more.hidden=true;
  }
  status.textContent='Buscando perfis…';
  try{
   if(!append&&specialty.value&&!specialty.disabled){
    const {data,error}=await window.scClient.rpc('sc_catalog_specialty_match',{p_specialty_id:specialty.value});
    if(sequence!==searchSequence)return;
    if(error){
     // #57: 42501 = elegibilidade exigida (login + verificação), distinto de 22023 = opção
     // inválida/desativada. A opção já deveria estar desabilitada para quem não é elegível,
     // mas a sessão pode mudar entre a renderização do filtro e o envio da busca.
     if(error.code==='42501'){status.textContent='Esta especialidade exige login e verificação de identidade. Entre e verifique sua conta para buscar por ela.';return}
     if(error.code==='22023'){status.textContent='Opção de especialidade indisponível. Atualize a página e tente novamente.';return}
     throw error;
    }
    if(!data.length){status.textContent='Nenhum perfil com essa especialidade.';return}
    filters.advertiser_id='in.('+data.map(row=>row.advertiser_id).join(',')+')';
   }
   const listed=position||activeToggles().length;
   if(listed&&!append){
    const found=position?await findNearby(filters,sequence,position):await findAll(filters,sequence);
    const matches=await applyToggles(found,sequence);
    if(sequence!==searchSequence)return;
    nearbyRows=matches;
   }
   if(sequence!==searchSequence)return;
   const rows=listed?nearbyRows.slice(offset,offset+41):await catalogRequest('sc_public_listings',{
    select:'id,published,stage_name,displayed_age,state_code,city,neighborhood,is_demo',published:'eq.true',order:'state_code.asc.nullslast,published_at.desc,id.asc',limit:41,offset,...filters
   });
   if(sequence!==searchSequence)return;
   await catalogIdentityVerified(rows.slice(0,40));
   if(sequence!==searchSequence)return;
   for(const item of rows.slice(0,40))addProfile(item);
   refreshPresence();
   offset+=Math.min(40,rows.length);more.hidden=rows.length<=40;
   status.textContent=offset?offset+' '+(offset===1?'perfil exibido':'perfis exibidos'):(activeToggles().length?'Nenhum perfil atende a esses filtros agora.':position?'Nenhum perfil com distância disponível dentro desse raio.':'Nenhum perfil publicado nesta localização.');
  }catch {if(sequence===searchSequence)status.textContent='Não foi possível carregar os perfis. Tente novamente.'}
  finally {if(sequence===searchSequence)more.disabled=false}
 }
 const homeSearch=document.getElementById('scHomeSearch');
 function placeSearch(){
  if(homeSearch&&(!location.hash||location.hash==='#inicio'))homeSearch.append(form);
  else searchHeading.after(form);
 }
 window.addEventListener('hashchange',placeSearch);
 placeSearch();
 form.addEventListener('submit',event=>{
  event.preventDefault();
  if(!state.value||!city.value||!form.reportValidity())return;
  if(form.parentElement===homeSearch&&window.matchMedia('(max-width:680px)').matches){
   nameInput.value='';bodyType.value='';clearNearby(false);
  }
  if(location.hash!=='#explorar')location.hash='#explorar';
  void search();
 });
 more.addEventListener('click',()=>search(true));
 initShowcase();
 await search();
 function initShowcase(){
  const grid=document.getElementById('scHomeProfiles');
  const featured=document.getElementById('scHomeFeaturedProfiles');
  const featuredStatus=document.getElementById('scHomeFeaturedStatus');
  const feedback=document.getElementById('scHomeProfilesStatus');
  const more=document.getElementById('scHomeMore');
  if(!grid||!featured||!feedback||!more)return;
  const pageSize=40;
  const fields='id,published,stage_name,displayed_age,state_code,city,neighborhood,is_demo';
  const shown=new Set();
  let nextOffset=0;
  const nextFeatured=catalogNode('button','sc-nav-action','Mais destaques')
  nextFeatured.type='button'
  nextFeatured.hidden=true
  featured.after(nextFeatured)
  const displayed=new Set()
  let featuredOffset=0
  async function loadFeatured(){
   nextFeatured.disabled=true
   try{
    const query=window.scClient.rpc('sc_public_home_featured')
    const {data:slots,error}=await query.range(featuredOffset,featuredOffset+20)
    if(error||!Array.isArray(slots))throw Error('Destaques indisponíveis')
    const batch=slots.slice(0,20)
    const items=batch.length?await catalogRequest('sc_public_listings',{
     select:fields+',home_featured_position',published:'eq.true',id:'in.('+batch.map(x=>x.listing_id).join(',')+')'
    }):[]
    await catalogIdentityVerified(items)
    const byId=new Map(items.map(item=>[item.id,item]))
    for(const slot of batch){
     const item=byId.get(slot.listing_id)
     if(!item||displayed.has(item.id))continue
     displayed.add(item.id)
     showcaseProfiles.set(item.id,item)
     featured.append(profileCard(item,showcaseBadges,true))
    }
    featuredOffset+=batch.length
    nextFeatured.hidden=slots.length<=20
    if(featuredStatus)featuredStatus.textContent=displayed.size?'':'Nenhum destaque ativo no momento.'
    if(items.length)void refreshPresence()
   }finally{nextFeatured.disabled=false}
  }
  nextFeatured.onclick=()=>loadFeatured().catch(()=>{if(featuredStatus)featuredStatus.textContent='Falha ao consultar as próximas vagas.'})
  async function loadRegular(){
   more.disabled=true;
   try{
    const rows=await catalogRequest('sc_public_listings',{
     select:fields,published:'eq.true',or:'(home_featured_position.is.null,home_featured_until.lte.'+new Date().toISOString()+')',order:'published_at.desc,id.asc',offset:nextOffset,limit:pageSize+1
    });
    await catalogIdentityVerified(rows.slice(0,pageSize));
    for(const item of rows.slice(0,pageSize)){
     if(shown.has(item.id))continue;
     showcaseProfiles.set(item.id,item);
     grid.append(profileCard(item,showcaseBadges,true));
     shown.add(item.id);
    }
    nextOffset+=Math.min(pageSize,rows.length);
    more.hidden=rows.length<=pageSize;
    feedback.textContent=shown.size?'':'Nenhum acompanhante publicado nesta seção.';
    if(shown.size)void refreshPresence();
    else if(!showcaseProfiles.size)renderHomeOnline();
   }catch{
    feedback.textContent='Não foi possível carregar os acompanhantes. Tente novamente.';
    more.hidden=false;
   }finally{more.disabled=false}
  }
  more.addEventListener('click',loadRegular);
  void loadFeatured().catch(()=>{if(featuredStatus)featuredStatus.textContent='Não foi possível carregar os destaques. Atualize a página.'});
  void loadRegular();
 }
})();

/* Published profile */
(function(){
 const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
 const page=catalogNode('section','sc-real-section hidden');page.id='scRealProfilePage';
 page.setAttribute('aria-label','Perfil do acompanhante');
 const back=document.querySelector('#scSiteHeader .sc-profile-back');
 const header=catalogNode('div','sc-profile-header');
 const portrait=catalogNode('div','sc-profile-portrait');
 const identity=catalogNode('div','sc-profile-identity');
 const heading=catalogNode('h1');
 const highlight=catalogNode('span','sc-profile-highlight');highlight.hidden=true;
 const verified=catalogNode('span','sc-profile-verified','✔ Perfil verificado');
 const titleRow=catalogNode('div','sc-profile-title-row');
 const identityVerified=catalogNode('span','sc-profile-identity-check');
 identityVerified.hidden=true;identityVerified.setAttribute('aria-label','Perfil verificado');identityVerified.title='Perfil verificado';identityVerified.setAttribute('role','img');
 titleRow.append(heading,identityVerified);
 const city=catalogNode('p','sc-profile-location');
 const presence=catalogNode('p','sc-profile-presence');
 identity.append(highlight,titleRow,city,presence);
 header.append(portrait,identity);

 const actions=catalogNode('div','sc-profile-actions');
 const chat=catalogNode('button','btn','Chamar no chat');
 const request=catalogNode('button','btn outline','Solicitar sala privada');
 const favorite=catalogNode('button','btn outline sc-favorite','Favoritar');
 for(const button of [chat,request,favorite])button.type='button';
 favorite.setAttribute('aria-pressed','false');
 chat.classList.add('sc-chat');
 request.className='sc-private';
 const contacts=catalogNode('div','sc-external');
 actions.append(chat,contacts,request);
 identity.append(actions);
 header.append(favorite);
 const feedback=catalogNode('p','sc-profile-feedback');feedback.setAttribute('role','status');
 const links=catalogNode('nav','sc-profile-sections');links.setAttribute('aria-label','Seções do perfil');
 const aboutLink=catalogNode('button','', 'Sobre');
 const photoLink=catalogNode('button','', 'Galeria');
 for(const button of [aboutLink,photoLink])button.type='button';
 const liveTab=catalogNode('a','sc-profile-section-link','Ao vivo');liveTab.href='#ao-vivo';
 links.append(aboutLink,photoLink,liveTab);
 const about=catalogNode('section','sc-profile-about');
 const bio=catalogNode('p');
 const report=catalogNode('button','sc-profile-report','Denunciar anúncio');report.type='button';
 const aboutIntro=catalogNode('div','sc-profile-about-intro');
 const attributes=catalogNode('div','sc-profile-attributes');attributes.hidden=true;
 const bodyChip=catalogNode('span','sc-profile-attribute');attributes.append(bodyChip);
 aboutIntro.append(catalogNode('h2','','Sobre mim'),bio,attributes);
 const trust=catalogNode('aside','sc-profile-trust');
 trust.append(verified);
 const summary=catalogNode('div','sc-profile-summary');
 summary.append(aboutIntro,trust);
 const galleryPreview=catalogNode('section','sc-profile-gallery-preview');
 const galleryHeading=catalogNode('div','sc-profile-gallery-heading');
 const openGallery=catalogNode('button','sc-nav-action sc-profile-view-gallery','Ver galeria');openGallery.type='button';
 const mediaCount=catalogNode('span','sc-media-count');
 galleryHeading.append(catalogNode('h2','','Galeria'),mediaCount,openGallery);
 const galleryPreviewButton=catalogNode('button','sc-profile-preview-photo');galleryPreviewButton.type='button';galleryPreviewButton.setAttribute('aria-label','Abrir foto principal na galeria');
 galleryPreview.append(galleryPreviewButton,galleryHeading);
 const planCard=catalogNode('section','sc-profile-premium-card');
 about.classList.add('sc-profile-overview');
 const planCopy=catalogNode('div','sc-profile-premium-copy');planCopy.append(catalogNode('h2','','Acesso Premium'),catalogNode('p','','Conheça os planos e os recursos disponíveis.'));
 const planAction=catalogNode('a','btn','Conhecer planos');planAction.href='#planos';
 planCard.append(planCopy,planAction);
 about.append(summary,galleryPreview,planCard);
 const photoPanel=catalogNode('section','sc-profile-about');
 photoPanel.append(catalogNode('h2','','Galeria'));
 function showPhoto(show){
  if(!show)photoPanel.querySelectorAll('video').forEach(video=>video.pause());
  about.hidden=show;photoPanel.hidden=!show;
  if(show)extras.openGallery();else extras.resetGallery();
  aboutLink.setAttribute('aria-pressed',String(!show));photoLink.setAttribute('aria-pressed',String(show));
 }
 aboutLink.onclick=()=>showPhoto(false);
 photoLink.onclick=()=>showPhoto(true);
 function openProfileGallery(){showPhoto(true);photoLink.focus()}
 openGallery.onclick=openProfileGallery;galleryPreviewButton.onclick=openProfileGallery;
 const extras=scProfileTools.publicProfile(page,aboutIntro,photoPanel,contacts,mediaCount);
 page.append(header,feedback,links,about,photoPanel,extras.comments,report);
 document.querySelector('main.container')?.append(page);

 // Uma visualização por perfil em cada sessão do navegador.
 function trackView(id){
  const key='scViewed:'+id;
  try{if(sessionStorage.getItem(key))return;sessionStorage.setItem(key,'1')}catch{return}
  window.scClient?.rpc('sc_track_profile_view',{p_listing_id:id}).then(({error})=>{if(error)try{sessionStorage.removeItem(key)}catch{}});
 }
 let activeId,version=0,presenceTimer;
 let liveRevision=0;
 async function refreshLive(id,revision){
  const check=++liveRevision;
  let live=false;
  try{live=(await window.scPublicLiveListings?.())?.has(id)===true}catch{}
  if(check!==liveRevision||revision!==version)return;
  liveTab.textContent=live?'Assistir ao vivo':'Ao vivo';
  liveTab.onclick=live?event=>{
   if(!window.scOpenPublicLive)return;
   event.preventDefault();window.scOpenPublicLive(id);
  }:null;
 }
 function availability(online){
  const known=typeof online==='boolean';
  presence.classList.toggle('is-online',online===true);
  presence.classList.toggle('is-offline',online===false);
  presence.textContent=known?(online?'Online agora':'Offline'):'Status indisponível';
  request.hidden=!known;
  request.disabled=!online;
  request.textContent=online?'Solicitar sala privada':'Sala privada  |  Disponível quando online';
 }
 async function refreshPresence(id,revision){
  void refreshLive(id,revision);
  try{
   const response=await fetch(catalogBase+'/rest/v1/rpc/sc_catalog_online',{
    method:'POST',headers:{...catalogHeaders,'Content-Type':'application/json'},body:JSON.stringify({p_ids:[id]})
   });
   if(!response.ok)throw Error('Presença indisponível');
   const [entry]=await response.json();
   if(revision!==version)return;
   availability(entry?.is_online);
  }catch{if(revision===version)availability(null)}
 }
 function showFavorite(saved){
  favorite.setAttribute('aria-pressed',String(saved));
  favorite.textContent=saved?'Favoritado':'Favoritar';
 }
 async function withUser(button,revision,operation){
  button.disabled=true;feedback.textContent='';
  try{
   const client=window.scClient;
   if(!client)throw Error('Autenticação indisponível.');
   const {data:{session}}=await client.auth.getSession();
   if(revision!==version)return;
   if(!session){feedback.textContent='Entre na sua conta para continuar.';window.openAuth?.('assinante','login');return}
   await operation(client,session.user.id);
  }catch(error){if(revision===version)feedback.textContent=error.message||'Não foi possível concluir.'}
  finally{if(revision===version)button.disabled=false}
 }
 window.scCloseRealListing=()=>{
  extras.clear();activeId=null;version++;clearInterval(presenceTimer);
  page.classList.add('hidden');document.getElementById('home')?.classList.remove('hidden');
  document.getElementById('profilePage')?.classList.add('hidden');document.title='Secret Company | Explorar';
 };
 window.scOpenRealListing=async(id)=>{
  if(!uuid.test(id)||id===activeId)return;
  const fromLive=location.hash==='#ao-vivo'||!document.getElementById('ao-vivo')?.classList.contains('hidden');
  if(!activeId&&back){
   const fromSearch=location.hash==='#explorar'||!document.getElementById('explorar')?.classList.contains('hidden');
   back.href=fromLive?'#ao-vivo':fromSearch?'#explorar':'#inicio';
   back.textContent=fromLive?'Voltar à Secret Life':fromSearch?'Voltar à busca':'Voltar à vitrine';
  }
  extras.clear();activeId=id;const revision=++version;
  favorite.hidden=true;report.hidden=true;request.hidden=true;
  liveTab.onclick=null;liveTab.textContent='Ao vivo';
  page.classList.remove('sc-featured-profile');
  photoPanel.querySelectorAll('video').forEach(video=>video.pause());
  clearInterval(presenceTimer);
  document.getElementById('home')?.classList.add('hidden');document.getElementById('profilePage')?.classList.add('hidden');
  page.classList.remove('hidden');heading.textContent='Carregando perfil…';
  city.textContent='';presence.textContent='';presence.classList.remove('is-online');feedback.textContent='';
  portrait.replaceChildren();photoPanel.querySelector('.sc-real-cover-frame')?.remove();galleryPreviewButton.replaceChildren();
 trust.hidden=identityVerified.hidden=true;attributes.hidden=true;bodyChip.textContent='';
  highlight.hidden=true;actions.hidden=true;links.hidden=true;about.hidden=true;photoPanel.hidden=true;
  const hash='#/perfil/'+id;if(location.hash!==hash)location.hash=hash;
  window.scrollTo(0,0);
  try{
   const [item]=await catalogRequest('sc_public_listings',{
    select:'id,published,advertiser_id,stage_name,displayed_age,city,state_code,neighborhood,bio,body_type,home_featured_position,home_featured_until,is_demo',published:'eq.true',id:'eq.'+id,limit:1
   });
   if(revision!==version)return;
   if(!item){heading.textContent='Perfil não encontrado';return}
   const demo=item.is_demo===true;
   if(!demo)await catalogIdentityVerified([item]);
   if(revision!==version)return;
   heading.textContent=catalogName(item);city.textContent=locationText(item);
   const position=item.home_featured_position;
   const featured=Number.isInteger(position)&&position>=1&&position<=100&&
    (!item.home_featured_until||Date.parse(item.home_featured_until)>Date.now());
   highlight.hidden=!featured;
   highlight.textContent=featured?'Destaque':'';
   page.classList.toggle('sc-featured-profile',featured);
   portrait.append(catalogPhoto(item));photoPanel.append(catalogPhoto(item));if(!demo)extras.load(item);
   galleryPreviewButton.append(catalogPhoto(item));
   trust.hidden=identityVerified.hidden=!hasVerifiedIdentity(item);
   const bodyType=typeof item.body_type==='string'?item.body_type.trim():'';
   attributes.hidden=!bodyType;bodyChip.textContent=bodyType?'Tipo físico: '+bodyType:'';
   bio.textContent=item.bio||'Apresentação ainda não informada.';
   planCard.hidden=demo;
   if(demo){
    presence.classList.remove('is-offline');
    presence.textContent='Demonstração • Perfil fictício';
    chat.onclick=request.onclick=favorite.onclick=report.onclick=null;
    links.hidden=false;showPhoto(false);
    document.title=heading.textContent+' | Demonstração';
    return;
   }
   favorite.hidden=false;report.hidden=false;
   trackView(id);
   actions.hidden=false;links.hidden=false;showPhoto(false);
   chat.disabled=false;favorite.disabled=false;showFavorite(false);
   chat.onclick=()=>withUser(chat,revision,async(client,userId)=>{
    if(userId===item.advertiser_id)throw Error('Este é seu próprio perfil.');
    const {error}=await client.from('sc_conversations').upsert({
     subscriber_id:userId,advertiser_id:item.advertiser_id,listing_id:id
    },{onConflict:'subscriber_id,listing_id',ignoreDuplicates:true});
    if(error)throw Error('Não foi possível abrir a conversa.');
    if(revision===version){window.scOpenConversation=id;location.hash='#/assinante/mensagens'}
   });
   favorite.onclick=()=>withUser(favorite,revision,async(client,userId)=>{
    const saved=await setCatalogFavorite(client,userId,id,favorite.getAttribute('aria-pressed')!=='true');
    if(revision===version)showFavorite(saved);
   });
   request.onclick=()=>window.scRequestFromListing?.(item.id,request,item.advertiser_id);
   report.onclick=()=>window.scReportListing?.(id,report);
   const client=window.scClient;
   if(client)client.auth.getSession().then(async({data:{session}})=>{
    if(!session||revision!==version)return;
    const {data,error}=await catalogFavorites(client,session.user.id);
    if(!error&&revision===version&&!favorite.disabled)showFavorite(data.some(row=>row.listing_id===id));
   }).catch(()=>{});
   refreshPresence(id,revision);
   presenceTimer=setInterval(()=>{if(document.visibilityState==='visible')refreshPresence(id,revision)},45000);
   document.title=heading.textContent+' | Secret Company';
  }catch{if(revision===version)heading.textContent='Não foi possível carregar o perfil'}
 };
 function syncProfile(){
  const match=location.hash.match(/^#\/perfil\/([0-9a-f-]+)$/i);
  if(match)window.scOpenRealListing(match[1]);
  else if(activeId)window.scCloseRealListing();
 }
 window.addEventListener('hashchange',syncProfile);
 syncProfile();
})();

(function(){
 const page=document.getElementById('explorar');
 if(!page)return;
 let wasOpen=false;
 function syncExplorePage(){
  const open=location.hash==='#explorar';
  page.classList.toggle('hidden',!open);
  if(open){
   document.getElementById('home')?.classList.add('hidden');
   document.getElementById('profilePage')?.classList.add('hidden');
   document.title='Explorar | Secret Company';
   if(!wasOpen)window.scrollTo(0,0);
  }else if(wasOpen&&['','#inicio','#planos'].includes(location.hash))window.showHome?.();
  wasOpen=open;
 }
 window.addEventListener('hashchange',syncExplorePage);
 syncExplorePage();
})();
