const catalogBase='https://mqtzyuusvninahljvvwf.supabase.co';
const catalogHeaders={apikey:'sb_publishable_aX8C6tmf-uACmKm1uz--iw_e9ijyhNh'};
const brazilianStates=[["AC","Acre"],["AL","Alagoas"],["AP","Amapá"],["AM","Amazonas"],["BA","Bahia"],["CE","Ceará"],["DF","Distrito Federal"],["ES","Espírito Santo"],["GO","Goiás"],["MA","Maranhão"],["MT","Mato Grosso"],["MS","Mato Grosso do Sul"],["MG","Minas Gerais"],["PA","Pará"],["PB","Paraíba"],["PR","Paraná"],["PE","Pernambuco"],["PI","Piauí"],["RJ","Rio de Janeiro"],["RN","Rio Grande do Norte"],["RS","Rio Grande do Sul"],["RO","Rondônia"],["RR","Roraima"],["SC","Santa Catarina"],["SP","São Paulo"],["SE","Sergipe"],["TO","Tocantins"]];
const stateNames=new Map(brazilianStates);
const coverUrl=id=>catalogBase+'/functions/v1/catalog-cover?listing='+encodeURIComponent(id);
const locationText=item=>[item.neighborhood,[item.city,item.state_code].filter(Boolean).join(' - ')].filter(Boolean).join(' · ');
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
 photo.loading='lazy';photo.decoding='async';photo.referrerPolicy='no-referrer';
 photo.addEventListener('error',()=>photo.remove(),{once:true});
 photo.src=coverUrl(item.id);
 frame.append(photo);
 return frame;
}
async function catalogRequest(path,params){
 const response=await fetch(catalogBase+'/rest/v1/'+path+'?'+new URLSearchParams(params),{headers:catalogHeaders});
 if(!response.ok)throw Error('Consulta indisponível');
 return response.json();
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
 const state=field('Estado'),city=field('Cidade'),neighborhood=field('Bairro');
 const button=catalogNode('button','btn','Buscar perfis');button.type='submit';form.append(button);
 const status=catalogNode('p','sc-catalog-status');status.setAttribute('role','status');
 const results=catalogNode('div','sc-catalog-results');
 const more=catalogNode('button','btn outline','Carregar mais perfis');more.type='button';more.hidden=true;
 section.append(form,catalogNode('h2','','Acompanhantes verificados'),status,results,more);
 host.prepend(section);
 const option=(name,value)=>new Option(name,value);
 const reset=(select,label,disabled=false)=>{select.replaceChildren(option(label,''));select.disabled=disabled};
 reset(state,'Todos os estados');
 for(const [code,name] of [...brazilianStates].sort((a,b)=>a[1].localeCompare(b[1],'pt-BR')))state.add(option(name,code));
 reset(city,'Selecione um estado',true);
 reset(neighborhood,'Selecione uma cidade',true);
 const normalize=value=>value.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('pt-BR');
 const municipalityCache=new Map();
 async function municipalities(code){
  if(!municipalityCache.has(code)){
   const response=await fetch('https://servicodados.ibge.gov.br/api/v1/localidades/estados/'+code+'/municipios?orderBy=nome',{signal:AbortSignal.timeout(10000)});
   if(!response.ok)throw Error('IBGE indisponível');
   municipalityCache.set(code,(await response.json()).map(item=>item.nome));
  }
  return municipalityCache.get(code);
 }
 const available=(code,town)=>catalogRequest('rpc/sc_catalog_locations',{p_state:code,...(town?{p_city:town}:{})});
 let locationSequence=0;
 state.addEventListener('change',async()=>{
  const sequence=++locationSequence,code=state.value;
  reset(city,code?'Carregando cidades…':'Selecione um estado',true);
  reset(neighborhood,'Selecione uma cidade',true);
  if(!code)return;
  const [official,local]=await Promise.allSettled([municipalities(code),available(code)]);
  if(sequence!==locationSequence)return;
  const choices=new Map();
  for(const name of official.value||[])choices.set(normalize(name),name);
  for(const item of local.value||[])choices.set(normalize(item.city),item.city);
  reset(city,'Todas as cidades',!choices.size);
  for(const name of [...choices.values()].sort((a,b)=>a.localeCompare(b,'pt-BR')))city.add(option(name,name));
  if(official.status==='rejected')status.textContent='Lista do IBGE indisponível. A cidade mostra as opções com anúncios publicados.';
  else status.textContent='';
 });
 city.addEventListener('change',async()=>{
  const sequence=++locationSequence,town=city.value;
  reset(neighborhood,town?'Carregando bairros…':'Selecione uma cidade',true);
  if(!town)return;
  try{
   const data=await available(state.value,town);
   if(sequence!==locationSequence)return;
   const names=[...new Set(data.map(item=>item.neighborhood).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'pt-BR'));
   reset(neighborhood,names.length?'Todos os bairros':'Sem bairros cadastrados',!names.length);
   for(const name of names)neighborhood.add(option(name,name));
  }catch {if(sequence===locationSequence)reset(neighborhood,'Bairros indisponíveis',true)}
 });

 const groups=new Map();
 const presenceBadges=new Map();
 let presenceRevision=0;
 async function refreshPresence(){
  const revision=++presenceRevision;
  const ids=[...presenceBadges.keys()];
  for(let start=0;start<ids.length;start+=40){
   const batch=ids.slice(start,start+40);
   try{
    const response=await fetch(catalogBase+'/rest/v1/rpc/sc_catalog_online',{method:'POST',headers:{...catalogHeaders,'Content-Type':'application/json'},body:JSON.stringify({p_ids:batch})});
    if(!response.ok)throw Error('Presença indisponível');
    const states=await response.json();
    if(revision!==presenceRevision)return;
    for(const {listing_id,is_online} of states){
     const badge=presenceBadges.get(listing_id);
     if(badge){badge.textContent=is_online?'Online':'Offline';badge.classList.toggle('is-online',is_online)}
    }
   }catch {if(revision===presenceRevision)for(const id of batch){const badge=presenceBadges.get(id);if(badge){badge.textContent='Status indisponível';badge.classList.remove('is-online')}}}
  }
 }
 setInterval(()=>{if(document.visibilityState==='visible'&&!host.closest('.hidden'))refreshPresence()},45000);
 function addProfile(item){
  const code=item.state_code||'';
  if(!groups.has(code)){
   const group=catalogNode('section','sc-state-group');
   const grid=catalogNode('div','sc-real-grid');
   const title=catalogNode('h3','',stateNames.get(code)||'Estado não informado');
   group.append(title,grid);
   results.append(group);
   groups.set(code,grid);
  }
  const card=catalogNode('article','sc-real-card');
  const link=catalogNode('a','sc-card-link');
  link.href='#/perfil/'+item.id;
  link.append(catalogPhoto(item));
  const caption=catalogNode('div','sc-card-caption');
  const district=[item.neighborhood||'Bairro não informado',item.state_code].filter(Boolean).join(' – ');
  const badge=catalogNode('span','sc-card-presence','Consultando status…');
  presenceBadges.set(item.id,badge);
  caption.append(catalogNode('strong','',item.stage_name||'Acompanhante'),catalogNode('span','sc-card-location',district),badge);
  link.append(caption);
  card.append(link);groups.get(code).append(card);
 }
 let filters={},offset=0,searchSequence=0;
 async function search(append=false){
  const sequence=++searchSequence;
  more.disabled=true;
  if(!append){
   filters={...(state.value?{state_code:'eq.'+state.value}:{}),...(city.value?{city:'eq.'+city.value}:{}),...(neighborhood.value?{neighborhood:'eq.'+neighborhood.value}:{})};
   offset=0;presenceRevision++;presenceBadges.clear();groups.clear();results.replaceChildren();more.hidden=true;
  }
  status.textContent='Buscando perfis…';
  try{
   const rows=await catalogRequest('sc_public_listings',{
    select:'id,stage_name,state_code,city,neighborhood',published:'eq.true',order:'state_code.asc.nullslast,published_at.desc,id.asc',limit:41,offset,...filters
   });
   if(sequence!==searchSequence)return;
   for(const item of rows.slice(0,40))addProfile(item);
   refreshPresence();
   offset+=Math.min(40,rows.length);more.hidden=rows.length<=40;
   status.textContent=offset?offset+' '+(offset===1?'perfil exibido':'perfis exibidos'):'Nenhum perfil publicado nesta localização.';
  }catch {if(sequence===searchSequence)status.textContent='Não foi possível carregar os perfis. Tente novamente.'}
  finally {if(sequence===searchSequence)more.disabled=false}
 }
 form.addEventListener('submit',event=>{event.preventDefault();search()});
 more.addEventListener('click',()=>search(true));
 await search();
})();

/* Real published listing detail: never mix preview profiles with verified records. */
(function(){
const endpoint='https://mqtzyuusvninahljvvwf.supabase.co/rest/v1/sc_public_listings';
const key='sb_publishable_aX8C6tmf-uACmKm1uz--iw_e9ijyhNh';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const page=document.createElement('section');page.id='scRealProfilePage';page.className='sc-real-section hidden';page.setAttribute('aria-label','Perfil do acompanhante');
const back=document.createElement('button');back.type='button';back.className='btn outline';back.textContent='Voltar à pesquisa';back.addEventListener('click',()=>{location.hash='#explorar';window.scCloseRealListing()});
const portrait=catalogNode('div','sc-profile-portrait');const heading=document.createElement('h1');const city=document.createElement('p');const bio=document.createElement('p');const note=document.createElement('p');note.textContent='Perfil publicado após revisão. Recursos privados dependem de autenticação e verificação.';
const actions=document.createElement('div');actions.className='sc-live-actions';
const request=document.createElement('button');request.type='button';request.className='btn outline';request.textContent='Solicitar sessão privada';
const report=document.createElement('button');report.type='button';report.className='btn outline';report.textContent='Denunciar anúncio';
actions.append(request,report);const profileHeader=catalogNode('div','sc-profile-header');const identity=catalogNode('div','sc-profile-identity');identity.append(heading,city,catalogNode('span','sc-profile-verified','Perfil verificado'),actions);profileHeader.append(portrait,identity);const about=catalogNode('section','sc-profile-about');about.append(catalogNode('h2','','Sobre mim'),bio,note);page.append(back,profileHeader,about);
document.querySelector('main.container')?.append(page);
window.scCloseRealListing=()=>{page.classList.add('hidden');const home=document.getElementById('home');if(home)home.classList.remove('hidden');document.getElementById('profilePage')?.classList.add('hidden');document.title='Secret Company | Explorar'};
window.scOpenRealListing=async(id)=>{if(!uuid.test(id))return;const home=document.getElementById('home');if(home)home.classList.add('hidden');document.getElementById('profilePage')?.classList.add('hidden');page.classList.remove('hidden');heading.textContent='Carregando perfil…';city.textContent='';bio.textContent='';portrait.replaceChildren();actions.hidden=true;location.hash='#/perfil/'+id;try{const response=await fetch(endpoint+'?select=id,stage_name,city,state_code,neighborhood,bio&published=eq.true&id=eq.'+encodeURIComponent(id)+'&limit=1',{headers:{apikey:key}});if(!response.ok)throw Error('Perfil indisponível');const records=await response.json();const item=records[0];if(!item){heading.textContent='Perfil não encontrado';return}heading.textContent=item.stage_name||'Acompanhante';city.textContent=locationText(item);portrait.append(catalogPhoto(item));bio.textContent=item.bio||'';actions.hidden=false;request.onclick=()=>window.scRequestFromListing?.(item.id,request);report.onclick=()=>window.scReportListing?.(item.id,report);document.title=heading.textContent+' | Secret Company'}catch(e){heading.textContent='Não foi possível carregar o perfil';bio.textContent=e.message}window.scrollTo(0,0)};
window.addEventListener('hashchange',()=>{const match=location.hash.match(/^#\/perfil\/([0-9a-f-]+)$/i);if(match){if(page.classList.contains('hidden'))window.scOpenRealListing(match[1])}else if(!page.classList.contains('hidden'))window.scCloseRealListing()});
const match=location.hash.match(/^#\/perfil\/([0-9a-f-]+)$/i);if(match)window.scOpenRealListing(match[1]);
})();
