
const scClient=window.supabase?.createClient("https://mqtzyuusvninahljvvwf.supabase.co","sb_publishable_aX8C6tmf-uACmKm1uz--iw_e9ijyhNh");
window.scClient=scClient;
// Versão dos termos em vigor: a mesma data exibida em termos.html. Mudou aqui, o painel pede novo aceite.
window.scTermsVersion='2027-01-02';
let authRole='assinante',authMode='login',authPanelChosen=false;function openAuth(role='assinante',mode='login'){if(scRecoveringPassword){scShowPasswordRecovery();return}authRole=role;authMode=mode;authPanelChosen=false;renderAuth();document.getElementById('authDialog').showModal();refreshAccountPanel()}function setAuthRole(role){authRole=role;authPanelChosen=true;renderAuth()}function toggleAuthMode(){authMode=authMode==='login'?'cadastro':'login';renderAuth()}function renderAuth(){const reg=authMode==='cadastro';document.getElementById('authTitle').textContent=reg?'Criar conta':'Acessar conta';document.getElementById('authSubtitle').textContent=authRole==='anunciante'?'Área do acompanhante':'Área do assinante';document.querySelectorAll('.auth-role[data-role]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.role===authRole)));document.getElementById('authNameLabel').classList.toggle('auth-hidden',!reg);document.getElementById('authName').disabled=!reg;document.getElementById('authAgeLabel').classList.toggle('auth-hidden',!reg);document.getElementById('authAge').disabled=!reg;document.getElementById('authAge').required=reg;document.getElementById('authTermsLabel').classList.toggle('auth-hidden',!reg);document.getElementById('authTerms').disabled=!reg;document.getElementById('authTerms').required=reg;document.getElementById('authSubmit').textContent=reg?'Criar conta':'Entrar';document.getElementById('authSwitch').textContent=reg?'Já tenho conta':'Criar conta';document.getElementById('authStatus').classList.add('auth-hidden');document.getElementById('authForm').reset()}function authMessage(message){const el=document.getElementById('authStatus');el.textContent=message;el.classList.remove('auth-hidden')}
function scAuthError(error,fallback='Falha na autenticação. Tente novamente.'){
 return ({
  invalid_credentials:'E-mail ou senha incorretos.',
  email_not_confirmed:'Confirme seu e-mail pelo link enviado antes de entrar.',
  user_already_exists:'Já existe uma conta com este e-mail. Entre ou recupere a senha.',
  email_exists:'Já existe uma conta com este e-mail. Entre ou recupere a senha.',
  weak_password:'Senha fraca. Use pelo menos 12 caracteres, com letras, números e símbolos.',
  same_password:'A nova senha precisa ser diferente da atual.',
  email_address_invalid:'Informe um e-mail válido.',
  over_email_send_rate_limit:'Muitos e-mails enviados. Aguarde alguns minutos e tente novamente.',
  over_request_rate_limit:'Muitas tentativas. Aguarde alguns minutos e tente novamente.',
  user_banned:'Conta suspensa. Fale com o suporte.',
  session_not_found:'Sua sessão expirou. Entre novamente.',
  signup_disabled:'Novos cadastros estão temporariamente indisponíveis.'
 })[error?.code]||(error?.name==='AuthRetryableFetchError'||error instanceof TypeError?'Sem conexão com o servidor. Verifique sua internet e tente novamente.':fallback);
}
async function submitAuthPreview(e){e.preventDefault();if(!scClient)return authMessage('Não foi possível carregar a autenticação. Atualize a página.');const button=document.getElementById('authSubmit');const email=document.getElementById('authEmail').value.trim(),password=document.getElementById('authPassword').value;button.disabled=true;try{if(authMode==='cadastro'){if(!document.getElementById('authAge').checked)return authMessage('É necessário declarar maioridade para solicitar cadastro.');if(!document.getElementById('authTerms').checked)return authMessage('É necessário aceitar os Termos de Uso e a Política de Privacidade.');const name=document.getElementById('authName').value.trim();const {error}=await scClient.auth.signUp({email,password,options:{emailRedirectTo:location.origin+location.pathname+(authRole==='anunciante'?'#/acompanhante':'#/assinante'),data:{display_name:name,terms_version:window.scTermsVersion}}});if(error)throw error;authMessage('Solicitação recebida. Verifique seu e-mail para confirmar o cadastro. O acesso a recursos adultos depende de verificação adicional.')}else{
 const requested=location.hash;
 const requestedPanel=requested.replace(/^#\/?/,'').split('/')[0];
 const restrictedPanels=['entrar','admin','desenvolvimento'];
 const destination=restrictedPanels.includes(requestedPanel)?requestedPanel:window.scGetLoginPanel();
 const {error}=await scClient.auth.signInWithPassword({email,password});
 if(error)throw error;
 document.getElementById('authLogout').classList.remove('auth-hidden');
 const dialog=document.getElementById('authDialog');
 if(dialog.open)dialog.close();
 if(requested==='#ao-vivo'&&location.hash===requested){window.dispatchEvent(new Event('sc:live-login-complete'));return}
 if(requestedPanel==='entrar'&&location.hash!==requested)return;
 if(location.hash==='#/'+destination){
  window.dispatchEvent(new Event('sc:login-complete'));
 }else{
  location.hash='#/'+destination;
 }
}}catch(err){authMessage(scAuthError(err))}finally{document.getElementById('authPassword').value='';button.disabled=false}}
window.scHasLoginPanelChoice=()=>authPanelChosen;
window.scGetLoginPanel=()=>authRole==='anunciante'?'acompanhante':'assinante';
let scRecoveringPassword=false;
function openForgotPassword(){
 const dialog=document.getElementById('scForgotDialog');
 const input=document.getElementById('scForgotEmail');
 const previous=document.getElementById('authEmail')?.value.trim();
 if(previous&&!input.value)input.value=previous;
 document.getElementById('scForgotStatus').textContent='';
 if(!dialog.open)dialog.showModal();
 input.disabled=false;
 input.focus();
}
async function requestPasswordReset(){
 if(!scClient)return document.getElementById('scForgotStatus').textContent='Autenticação indisponível.';
 const input=document.getElementById('scForgotEmail');
 const status=document.getElementById('scForgotStatus');
 const email=input.value.trim().toLowerCase();
 if(!email||!input.checkValidity()){status.textContent='Digite um e-mail válido.';input.focus();return}
 const button=document.getElementById('authResetRequest');
 button.disabled=true;
 status.textContent='Enviando solicitação…';
 try{
  const redirectTo=location.origin+'/recuperar-senha.html';
  const {error}=await scClient.auth.resetPasswordForEmail(email,{redirectTo});
  if(error)throw error;
  status.textContent='Se este e-mail estiver cadastrado, você receberá um link para redefinir a senha. Confira também o spam.';
 }catch(error){status.textContent=window.scPasswordResetErrorMessage(error)}
 finally{button.disabled=false}
}
function scShowPasswordRecovery(){
 scRecoveringPassword=true;
 const dialog=document.getElementById('authDialog');
 if(!dialog.open)dialog.showModal();
 document.getElementById('authForm').classList.add('auth-hidden');
 document.getElementById('authRoleTabs').classList.add('auth-hidden');
 document.getElementById('accountPanel').classList.add('auth-hidden');
 document.getElementById('authRecoveryFields').classList.remove('auth-hidden');
 document.getElementById('authTitle').textContent='Criar nova senha';
 document.getElementById('authSubtitle').textContent='Escolha uma senha de pelo menos 12 caracteres.';
 authMessage('Defina e confirme sua nova senha.');
}
async function saveRecoveredPassword(){
 if(!scRecoveringPassword)return authMessage('Abra o link de recuperação enviado ao seu e-mail.');
 const a=document.getElementById('authNewPassword'),b=document.getElementById('authConfirmPassword');
 if(a.value.length<12)return authMessage('Use uma senha com pelo menos 12 caracteres.');
 if(a.value!==b.value)return authMessage('As senhas não coincidem.');
 const button=document.getElementById('authSaveRecovery');
 if(button)button.disabled=true;
 try{
  const {error}=await scClient.auth.updateUser({password:a.value});
  if(error)throw error;
  a.value='';b.value='';
  scRecoveringPassword=false;
  document.getElementById('authRecoveryFields').classList.add('auth-hidden');
  await scClient.auth.signOut();
  authRole='assinante';authMode='login';renderAuth();
  document.getElementById('authForm').classList.remove('auth-hidden');
  document.getElementById('authRoleTabs').classList.remove('auth-hidden');
  history.replaceState(null,'',location.pathname+'#/assinante');
  authMessage('Senha alterada com sucesso. Entre com sua nova senha.');
 }catch(e){authMessage(scAuthError(e,'Não foi possível salvar. Solicite um novo link.'))}
 finally{if(button)button.disabled=false}
}
function scUpdateHeader(logged){
 for(const link of document.querySelectorAll('#scSiteHeader a[href="#/entrar"]'))link.textContent=logged?'Conta':'Entrar';
}
async function refreshAccountPanel(){
 if(!scClient)return;
 const {data:{user},error}=await scClient.auth.getUser();
 const logged=!!user&&!error;
 scUpdateHeader(logged);
 if(!logged)document.getElementById('staffDashboard').classList.add('auth-hidden');
 document.getElementById('accountPanel').classList.toggle('auth-hidden',!logged);document.getElementById('authForm').classList.toggle('auth-hidden',logged);document.getElementById('authRoleTabs').classList.toggle('auth-hidden',logged);document.getElementById('authTitle').textContent=logged?'Minha conta':authMode==='cadastro'?'Criar conta':'Acessar conta';document.getElementById('authSubtitle').textContent=logged?'Área pessoal · Secret Company':authRole==='anunciante'?'Área do acompanhante':'Área do assinante';if(!logged)return;document.getElementById('accountEmail').textContent=user.email||'';const {data:profile,error:profileError}=await scClient.from('member_profiles').select('display_name,account_type,advertiser_status').eq('user_id',user.id).maybeSingle();document.getElementById('accountRole').textContent=profileError?'Perfil temporariamente indisponível':profile?.account_type==='advertiser'?'Acompanhante: '+profile.advertiser_status:'Assinante · conta ativa';document.getElementById('accountDisplayName').value=profile?.display_name||'';const {data:application}=await scClient.from('advertiser_applications').select('status').eq('user_id',user.id).maybeSingle();const hasApplication=!!application;document.getElementById('advertiserApply').classList.toggle('auth-hidden',hasApplication);document.getElementById('advertiserStatus').textContent=hasApplication?('Solicitação de acompanhante: '+({pending:'em análise',approved:'aprovada',rejected:'não aprovada'}[application.status]||application.status)):'Solicite análise para criar seu perfil de acompanhante. A solicitação não libera anúncios nem conteúdo adulto.';document.getElementById('advertiserWorkspace').classList.toggle('auth-hidden',!hasApplication);document.getElementById('advertiserAppeal').classList.toggle('auth-hidden',application?.status!=='rejected');if(application?.status==='rejected')scLoadOwnAppeals();if(hasApplication&&window.scCanOpenCompanion?.(user.id)){await loadAdvertiserDraft(user.id);if(window.scCanOpenCompanion(user.id))await loadPrivateGallery(user.id)}
 const dashboard=document.getElementById('staffDashboard');
 dashboard.classList.add('auth-hidden');
 if(!/^#\/admin(?:\/|$)/.test(location.hash))return;
 const staff=await scClient.rpc('sc_is_staff');
 const assurance=await scClient.auth.mfa.getAuthenticatorAssuranceLevel();
 if(!/^#\/admin(?:\/|$)/.test(location.hash))return;
 if(staff.error||staff.data!==true||assurance.error||assurance.data?.currentLevel!=='aal2'){
  scClearStaffQueues();
  window.scV4Show?.(null);
  document.getElementById('scWorkspaceStatus').textContent='Não foi possível confirmar o acesso administrativo. Recarregue a página.';
  return;
 }
 dashboard.classList.remove('auth-hidden');
 await loadStaffDashboard();
}
function renderAdvertiserApproval(box,userId,inDocuments=false,subscriber=false){
 const guidance=document.createElement('p');
 guidance.textContent=inDocuments?'Confira a frente e o verso do documento e confirme os dois itens abaixo.':'Revise a frente e o verso em Documentos para revisar. Depois, confirme os dois itens abaixo.';
 const checks=[
  ['Verifiquei documentalmente a idade (18+)','p_age_verified'],
  ['Verifiquei documentalmente a identidade','p_identity_verified']
 ].map(([text,key])=>{
  const label=document.createElement('label');
  label.style.display='block';
  const input=document.createElement('input');
  input.type='checkbox';
  label.append(input,document.createTextNode(' '+text));
  return {key,label,input};
 });
 const approve=document.createElement('button');
 approve.type='button';
 approve.className='auth-role';
 approve.textContent=subscriber?'Aprovar verificação':inDocuments?'Aprovar documentos':'Aprovar acompanhante';
 const feedback=document.createElement('p');
 feedback.setAttribute('role','status');
 approve.onclick=async()=>{
  if(checks.some(({input})=>!input.checked)){
   feedback.textContent='Confirme a idade e a identidade depois de conferir os documentos.';
   return;
  }
  approve.disabled=true;
  try{
   const args={p_user_id:userId,...Object.fromEntries(checks.map(({key,input})=>[key,input.checked]))};
   if(subscriber)await staffAction('sc_admin_decide_identity_verification',{...args,p_decision:'approved'},feedback);
   else if(inDocuments)await staffAction('sc_admin_approve_documents',args,feedback);
   else await staffAction('sc_review_advertiser',{...args,p_decision:'approved'},feedback);
  }finally{approve.disabled=false}
 };
 box.append(guidance,...checks.map(({label})=>label),approve,feedback);
}
async function scRequireReviewAccess(){
 const {data,error}=await scClient.auth.getUser();
 const id=data?.user?.id;
 if(error||!id)throw {code:'42501'};
 const mfa=await scClient.auth.mfa.getAuthenticatorAssuranceLevel();
 if(mfa.error||mfa.data?.currentLevel!=='aal2')throw {code:'42501'};
 const staff=await scClient.rpc('sc_is_staff');
 if(staff.error||staff.data!==true)throw {code:'42501'};
}
function scReviewError(error){
 return ({
  '42501':'Acesso negado. Verifique a permissão administrativa e confirme o segundo fator.',
  '40001':'Os dados mudaram ou o consentimento foi retirado. Atualize o painel e revise novamente.',
  PGRST202:'Função administrativa indisponível. Tente novamente mais tarde.',
  P0002:'Anúncio indisponível para publicação. Atualize o painel.',
  '22023':'Dados inválidos. Recarregue a revisão.'
 })[error?.code]||'Não foi possível confirmar a operação. Atualize o painel antes de tentar novamente.';
}
function scVerificationError(error){
 return ({
  'advertiser review required':'Esta conta já tem um cadastro de acompanhante em andamento. Revise pela fila de documentos de acompanhante.',
  'submitted verification required':'O assinante ainda precisa concluir o envio dos documentos no próprio painel.',
  'age and identity confirmation required':'Confirme a idade e a identidade depois de conferir os documentos.',
  'front and back required':'A frente e o verso do documento precisam estar disponíveis para aprovação.',
  'invalid decision':'Decisão inválida. Atualize o painel e tente novamente.',
  'not authorized':'Confirme o segundo fator no painel administrativo e tente de novo.'
 })[error?.message]||(error?.code==='42501'?'Acesso negado. Verifique a permissão administrativa e confirme o segundo fator.':'Não foi possível confirmar a operação. Atualize o painel antes de tentar novamente.');
}
const scReviewsInProgress=new Set();
async function scReviewDecision(button,feedback,fn,args,success,alternative){
 const id=args.p_user_id;
 const pane=button.closest('#staffProfilesPane, #staffQueuePane');
 pane?.querySelector('.sc-review-result')?.remove();
 if(button.disabled||scReviewsInProgress.has(id))return;
 scReviewsInProgress.add(id);
 button.disabled=true;
 if(alternative)alternative.disabled=true;
 feedback.setAttribute('role','status');
 feedback.textContent='Processando decisão…';
 try{
  await scRequireReviewAccess();
  if(!button.isConnected)return;
  const {error}=await scClient.rpc(fn,args);
  if(error)throw error;
  feedback.textContent=success;
  let result=success;
  try{await loadStaffDashboard()}
  catch{result+=' Não foi possível atualizar as filas. Recarregue o painel.'}
  if(pane){
   let message=pane.querySelector('.sc-review-result');
   if(!message){
    message=document.createElement('p');message.className='sc-review-result';
    message.setAttribute('role','status');pane.prepend(message);
   }
   message.textContent=result;
  }else{document.getElementById('staffStatus').textContent=result}
 }catch(error){
  feedback.textContent=scReviewError(error);
 }finally{scReviewsInProgress.delete(id)}
}
function scReviewMessage(host){
 const message=document.createElement('p');
 message.setAttribute('role','status');host.append(message);
 return message;
}
function scSensitiveReview(card,id){
 const open=document.createElement('button');
 open.type='button';open.className='auth-role';open.textContent='Consultar atributos para revisão';
 const panel=document.createElement('div');
 card.append(open,panel);
 open.onclick=async()=>{
  open.disabled=true;panel.replaceChildren();
  const status=scReviewMessage(panel);status.textContent='Consultando pendências…';
  try{
   await scRequireReviewAccess();
   const {data:rows,error}=await scClient.rpc('sc_admin_pending_sensitive_attributes',{p_user_id:id});
   if(error)throw error;
   if(!panel.isConnected)return;
   if(!Array.isArray(rows)||rows.length>1||(rows.length===1&&rows[0]?.user_id!==id)){
    status.textContent='Não foi possível validar os dados da revisão. Consulte novamente.';return;
   }
   status.textContent='Nenhum atributo pendente com consentimento.';
   const [data]=rows;
   if(!data)return;
   for(const [field,label] of [['race_color','Raça/cor'],['profile_category','Categoria do perfil']]){
    const value=data[field+'_pending_value'];
    if(typeof value!=='string'||!value.trim()||!data[field+'_consented_at'])continue;
    status.textContent='Revise cada valor antes de aprovar ou rejeitar.';
    const row=document.createElement('p');row.style.whiteSpace='pre-wrap';row.style.overflowWrap='anywhere';
    row.textContent=label+': '+value;
    const publish=document.createElement('button');
    publish.type='button';publish.className='auth-role';publish.textContent='Aprovar e publicar · '+label;
    const reject=document.createElement('button');
    reject.type='button';reject.className='auth-role';reject.textContent='Rejeitar · '+label;
    panel.append(row,publish,reject);
    const feedback=scReviewMessage(panel);
    const args={p_user_id:id,p_field:field,p_expected_value:value};
    publish.onclick=()=>{
     if(confirm('Publicar o valor revisado de '+label+'?'))return scReviewDecision(publish,feedback,
      'sc_admin_publish_sensitive_attribute',args,'Atributo aprovado e publicado.',reject);
    };
    reject.onclick=()=>{
     if(confirm('Rejeitar o valor pendente de '+label+'? O valor publicado será mantido.'))return scReviewDecision(reject,feedback,
      'sc_admin_reject_sensitive_attribute',args,'Valor pendente de '+label+' rejeitado. O valor publicado foi mantido.',publish);
    };
   }
  }catch(error){status.textContent=scReviewError(error)}
  finally{open.disabled=false}
 };
}
// Staff reviews the exact public snapshot before publishing a revision.
function renderStaffRevisionApproval(host,draft,button,onApprove){
 const fields=[['Nome artístico','stage_name'],['Idade exibida','displayed_age'],['Cidade','city'],['UF','state_code'],['Bairro','neighborhood'],['Descrição','bio']];
 const complete=typeof draft?.updated_at==='string'&&draft.updated_at.length>0&&fields.every(([,key])=>Object.prototype.hasOwnProperty.call(draft,key));
 button.disabled=true;
 if(!complete){
  const warning=document.createElement('p');warning.setAttribute('role','status');warning.textContent='Não foi possível carregar a versão para revisão. Atualize o painel.';host.append(warning,button);return;
 }
 const details=document.createElement('details');details.open=true;
 const summary=document.createElement('summary');summary.textContent='Dados desta revisão para publicação';details.append(summary);
 for(const [label,key] of fields){
  const row=document.createElement('p');const name=document.createElement('strong');name.textContent=label+': ';
  const value=document.createElement('span');value.textContent=draft[key]==null||draft[key]===''?'—':String(draft[key]);value.style.whiteSpace='pre-wrap';value.style.overflowWrap='anywhere';row.append(name,value);details.append(row);
 }
 const label=document.createElement('label');label.style.display='block';
 const check=document.createElement('input');check.type='checkbox';label.append(check,document.createTextNode(' Revisei os dados acima desta versão.'));
 check.onchange=()=>{button.disabled=!check.checked};
 button.onclick=()=>{if(check.checked&&!button.disabled){onApprove();if(button.disabled)check.disabled=true}};
 host.append(details,label,button);
}
async function scLoadStaffQueues(){
 const status=document.getElementById('staffStatus'),apps=document.getElementById('staffApplications'),media=document.getElementById('staffMedia');
 const summary=document.getElementById('scQueueSummary');
 summary.replaceChildren();
 document.getElementById('scAdminMetrics')?.replaceChildren();
 apps.textContent=media.textContent=status.textContent='Carregando solicitações…';
 const [a,d,m]=await Promise.all([
  scClient.from('advertiser_applications').select('user_id,status,submitted_at').eq('status','pending').order('submitted_at',{ascending:true}).limit(60),
  scClient.from('advertiser_drafts').select('user_id,stage_name,city,review_status').limit(1000),
  scClient.from('advertiser_media').select('id,user_id,storage_path,review_status,media_type').eq('review_status','pending').order('created_at',{ascending:true}).limit(60)
 ]);
 if(a.error||d.error){apps.textContent=media.textContent=status.textContent='Não foi possível carregar as filas. Atualize a visão geral.';return}
 const pendingApps=a.data.filter(x=>x.status==='pending').length;
 const approvedDrafts=await scClient.from('advertiser_drafts').select('user_id,stage_name,displayed_age,city,state_code,neighborhood,bio,review_status,updated_at').in('review_status',['submitted','under_review']).limit(60);
 const submittedIds=(approvedDrafts.data||[]).map(x=>x.user_id);
 const readyApps=submittedIds.length?await scClient.from('advertiser_applications').select('user_id,status').eq('status','approved').in('user_id',submittedIds):{data:[]};
 const publishedListings=submittedIds.length?await scClient.from('sc_public_listings').select('advertiser_id,published').eq('published',true).in('advertiser_id',submittedIds):{data:[]};
 if(approvedDrafts.error||readyApps.error||publishedListings.error){apps.textContent=media.textContent=status.textContent='Não foi possível consultar os perfis enviados. Atualize a visão geral.';return}
 apps.replaceChildren();media.replaceChildren();
 const queue=[...a.data,...readyApps.data];status.textContent=queue.length?'Pendências de cadastro e perfil carregadas.':'Nenhum cadastro ou perfil para revisar.';
 let metrics=document.getElementById('scAdminMetrics');if(!metrics){metrics=document.createElement('div');metrics.id='scAdminMetrics';metrics.className='sc-metrics';status.after(metrics)}metrics.replaceChildren();
 for(const [label,value] of [['Cadastros pendentes',pendingApps],['Mídias para revisar',m.error?'—':m.data.length],['Perfis para revisar',readyApps.data.length]]){const item=document.createElement('div');item.className='sc-metric';const num=document.createElement('strong');num.textContent=String(value);const caption=document.createElement('span');caption.textContent=label;item.append(num,caption);metrics.append(item)}
 summary.className='sc-overview-box';
 const heading=document.createElement('h3');heading.textContent='Fila de moderação';summary.append(heading);
 const row=document.createElement('div');row.className='sc-overview-row';
 const detail=document.createElement('div');
 const first=queue[0];
 if(first){
  const draft=d.data.find(item=>item.user_id===first.user_id);
  const title=document.createElement('b');title.textContent=draft?.stage_name||'Cadastro de acompanhante';
  const hint=document.createElement('small');hint.textContent=first.status==='pending'?'Cadastro pendente':'Perfil enviado para revisão';
  detail.append(title,hint);
 }else detail.textContent='Fila em dia.';
 const review=document.createElement('button');review.type='button';review.className='sc-v4-action';
 review.textContent='Revisar';review.onclick=()=>window.scV4Select('admin','anuncios');
 row.append(detail,review);summary.append(row);
 if(!queue.length) apps.textContent='Nenhum cadastro ou perfil para revisar.';
 if(m.error){
  media.textContent='Não foi possível carregar as mídias. Atualize a visão geral.';
  status.textContent+=' Mídias indisponíveis.';
 }else if(!m.data.length){const empty=document.createElement('p');empty.className='account-subtitle';empty.textContent='Nenhum arquivo aguardando análise.';media.append(empty)}
 for(const app of queue){
  const draft=approvedDrafts.data.find(x=>x.user_id===app.user_id)||d.data.find(x=>x.user_id===app.user_id),published=publishedListings.data?.some(x=>x.advertiser_id===app.user_id),box=document.createElement('div');box.className='account-interest';
  const title=document.createElement('h4');title.textContent=(draft?.stage_name||'Acompanhante sem rascunho')+' · '+(draft?.city||'Cidade não informada');box.append(title);const detail=document.createElement('p');detail.textContent='Cadastro: '+({approved:'Aprovado',pending:'Pendente',rejected:'Rejeitado'}[app.status]||app.status)+' · Perfil: '+({approved:'Aprovado',draft:'Rascunho',submitted:'Enviado',under_review:'Em análise',rejected:'Rejeitado'}[draft?.review_status]||'Não criado');box.append(detail);
  if(app.status!=='approved')renderAdvertiserApproval(box,app.user_id);
  const feedback=scReviewMessage(box);
  if(app.status==='approved'&&draft&&['submitted','under_review'].includes(draft.review_status)){
   const approve=document.createElement('button');
   approve.type='button';approve.className='auth-role';
   approve.textContent=published?'Aprovar e publicar atualização':'Aprovar perfil';
   if(published){
    renderStaffRevisionApproval(box,draft,approve,()=>scReviewDecision(approve,feedback,
     'sc_admin_publish_advertiser_revision',{p_user_id:app.user_id,p_expected_draft_updated:draft.updated_at},
     'Atualização aprovada e publicada.'));
   }else{
    approve.onclick=()=>scReviewDecision(approve,feedback,'sc_review_draft',
     {p_user_id:app.user_id,p_decision:'approved'},'Perfil aprovado. Publicação pendente.');
    box.append(approve);
   }
  }
  const reject=document.createElement('button');
  reject.type='button';reject.className='auth-role';
  reject.textContent=app.status==='approved'?'Rejeitar perfil':'Rejeitar cadastro';
  reject.onclick=()=>{
   if(!window.confirm('Confirmar a rejeição?'))return;
   const args={p_user_id:app.user_id,p_decision:'rejected'};
   if(app.status==='approved')return scReviewDecision(reject,feedback,'sc_review_draft',args,'Perfil rejeitado.');
   staffAction('sc_review_advertiser',args,feedback);
  };
  box.append(reject);apps.append(box)
 }
 for(const item of m.error?[]:m.data){
 const box=document.createElement('div');box.className='account-interest';
 const title=document.createElement('p');
 title.textContent=galleryLabels[item.media_type]+' · '+(d.data.find(row=>row.user_id===item.user_id)?.stage_name||'Sem nome artístico');
 box.append(title);
 const feedback=scReviewMessage(box);
 const approve=galleryAction('Aprovar',async()=>{
  await staffAction('sc_review_media',{p_id:item.id,p_decision:'approved'},feedback);
 });
 approve.disabled=true;
 renderGalleryPreview(box,item,()=>{approve.disabled=false});
 box.append(approve,galleryAction('Rejeitar',async()=>{
  await staffAction('sc_review_media',{p_id:item.id,p_decision:'rejected'},feedback);
 }));
 media.append(box);
}}
let approvedSearch=0;
async function scLoadAdminListings(){
 const host=document.getElementById('staffListings');
 if(!host)return;
 const run=++approvedSearch;
 const term=document.getElementById('staffProfileSearch').value.trim();
 host.textContent='Buscando perfis aprovados…';
 let lookup=scClient.from('advertiser_applications').select('user_id,status').eq('status','approved')
  .order('reviewed_at',{ascending:false}).limit(50);
 if(term){
  let match=scClient.from('advertiser_drafts').select('user_id').limit(100);
  if(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(term)){
   lookup=lookup.eq('user_id',term);
  }else{
   const pattern='%'+term.replace(/[\\%_*]/g,value=>'\\'+value)+'%';
   const found=await Promise.all([match.ilike('stage_name',pattern),scClient.from('advertiser_drafts').select('user_id').ilike('city',pattern).limit(100)]);
   if(run!==approvedSearch)return;
   if(found.some(result=>result.error)){host.textContent='Não foi possível buscar os perfis.';return}
   const matches=[...new Set(found.flatMap(result=>result.data.map(row=>row.user_id)))];
   if(!matches.length){host.textContent='Nenhum perfil aprovado encontrado.';return}
   lookup=lookup.in('user_id',matches);
  }
 }
 const apps=await lookup;
 if(run!==approvedSearch)return;
 if(apps.error){host.textContent='Não foi possível consultar perfis aprovados.';return}
 const ids=apps.data.map(row=>row.user_id);
 if(!ids.length){host.textContent='Nenhum perfil aprovado encontrado.';return}
 const [drafts,identities,media,listings]=await Promise.all([
   scClient.from('advertiser_drafts').select('user_id,stage_name,displayed_age,city,state_code,neighborhood,bio,review_status,updated_at').in('user_id',ids),
  scClient.from('sc_identity_reviews').select('user_id,age_verified,identity_verified,verified_at').in('user_id',ids),
  scClient.from('advertiser_media').select('user_id').eq('review_status','approved').in('user_id',ids),
  scClient.from('sc_public_listings').select('advertiser_id,published').in('advertiser_id',ids)
 ]);
 if(run!==approvedSearch)return;
 if([drafts,identities,media,listings].some(result=>result.error)){host.textContent='Não foi possível consultar a situação dos anúncios.';return}
 host.replaceChildren();
 if(ids.length===50)host.textContent='Até 50 perfis exibidos. Refine a busca para localizar um cadastro.';
 for(const id of ids){
  const app=apps.data.find(x=>x.user_id===id),draft=drafts.data.find(x=>x.user_id===id),identity=identities.data.find(x=>x.user_id===id),listing=listings.data.find(x=>x.advertiser_id===id);
  const okApp=app?.status==='approved',okDraft=draft?.review_status==='approved',okId=!!(identity?.age_verified&&identity?.identity_verified&&identity?.verified_at),okPhoto=media.data.some(x=>x.user_id===id);
  const ready=okApp&&okDraft&&okId&&okPhoto;
  const card=document.createElement('div');card.className='account-interest';const h=document.createElement('h4');h.textContent=(draft?.stage_name||'Cadastro sem nome')+' · '+(draft?.city||'Cidade não informada');card.append(h);
  const status=document.createElement('p');status.textContent='Publicação: '+(listing?.published?'PUBLICADO':'não publicado');card.append(status);
  const checklist=document.createElement('p');checklist.textContent='Perfil: '+({approved:'aprovado',rejected:'rejeitado',submitted:'enviado',under_review:'em análise',draft:'rascunho'}[draft?.review_status]||'pendente')+' · '+[['Cadastro',okApp],['Identidade 18+',okId],['Fotografia',okPhoto]].map(([label,ok])=>label+': '+(ok?'aprovado':'pendente')).join(' · ');card.append(checklist);
  const button=document.createElement('button');button.type='button';button.className='auth-role';button.textContent=listing?.published?'Retirar anúncio':'Publicar anúncio';button.disabled=!listing?.published&&!ready;
  button.addEventListener('click',async()=>{const publishing=!listing?.published;if(!confirm(publishing?'Publicar este anúncio após confirmar a revisão?':'Retirar este anúncio do catálogo público?'))return;button.disabled=true;status.textContent='Registrando decisão…';try{const {error}=await scClient.rpc('sc_admin_set_listing',{p_user_id:id,p_publish:publishing});if(error)throw error;await loadStaffDashboard()}catch(e){status.textContent='Falha: '+e.message;button.disabled=false}});
  const revoke=document.createElement('button');
  revoke.type='button';revoke.className='auth-role';revoke.textContent='Revogar aprovação';
  revoke.onclick=async()=>{
   if(!confirm('Revogar a aprovação deste cadastro e retirar seu anúncio da vitrine? O histórico será preservado.'))return;
   revoke.disabled=true;button.disabled=true;status.textContent='Revogando aprovação…';
   try{
    const {error}=await scClient.rpc('sc_review_advertiser',{p_user_id:id,p_decision:'rejected'});
    if(error)throw error;
   }catch{status.textContent='Não foi possível revogar a aprovação. Atualize o painel.';revoke.disabled=false;button.disabled=!listing?.published&&!ready;return}
   await loadStaffDashboard();
   host.prepend(document.createTextNode('Aprovação revogada. '));
  };
  card.append(button);
   if(listing?.published&&draft&&['submitted','under_review'].includes(draft.review_status)){
   const publishRevision=document.createElement('button');
   publishRevision.type='button';publishRevision.className='auth-role';publishRevision.textContent='Atualizar publicação';
   const feedback=scReviewMessage(card);
   renderStaffRevisionApproval(card,draft,publishRevision,()=>{
     if(confirm('Aplicar ao anúncio público a versão revisada e aprovada?'))return scReviewDecision(publishRevision,feedback,'sc_admin_publish_advertiser_revision',{p_user_id:id,p_expected_draft_updated:draft.updated_at},'Atualização aprovada e publicada.');
   });
  }
  if(listing?.published)scSensitiveReview(card,id);
  card.append(revoke);host.append(card);
 }
}
async function scLoadOwnAppeals(){
 const output=document.getElementById('appealStatus');if(!output)return;
 const {data:{user}}=await scClient.auth.getUser();if(!user)return;const {data,error}=await scClient.from('sc_advertiser_appeals').select('status,decision_note,created_at').eq('advertiser_id',user.id).order('created_at',{ascending:false}).limit(3);
 const labels={submitted:'em análise',accepted:'aceito para nova análise',denied:'negado'};
 output.textContent=error?'Não foi possível consultar recursos.':data.length?data.map(x=>'Recurso '+new Date(x.created_at).toLocaleDateString('pt-BR')+': '+(labels[x.status]||'status indisponível')+(x.decision_note?' · '+x.decision_note:'')).join(' | '):'Nenhuma contestação registrada.';
 document.getElementById('appealSubmit').disabled=!!data?.some(x=>x.status==='submitted');
}
async function scSubmitAppeal(){
 const input=document.getElementById('appealReason'),button=document.getElementById('appealSubmit'),output=document.getElementById('appealStatus');
 if(input.value.trim().length<20){output.textContent='Informe pelo menos 20 caracteres.';return}
 button.disabled=true;
 try{const {data:{user},error:authError}=await scClient.auth.getUser();if(authError||!user)throw Error('Entre novamente.');
 const {error}=await scClient.from('sc_advertiser_appeals').insert({advertiser_id:user.id,reason:input.value.trim()});if(error)throw error;
 input.value='';await scLoadOwnAppeals();
 }catch(e){output.textContent=e.message;button.disabled=false}
}
const prontoApi='https://secret-live-api-preview.up.railway.app/v1/verification/prontoid/';
const prontoBusy=new Set();
const prontoUnavailable='Verificação automática indisponível. Tente atualizar mais tarde. A análise documental manual continua disponível.';
function prontoResult(row,age){
 if(!row)return 'Nenhuma verificação automática registrada.';
 const expiry=Date.parse(row.expires_at??row.expiresAt);
 if(row.status==='pending'&&expiry<=Date.now())return 'Sessão expirada.';
 if(row.status==='approved'){
  if(row.age_verified!==true||row.liveness_passed!==true)return 'Resultado inconclusivo.';
  if(age)return 'Maioridade confirmada. A identidade civil não foi verificada por esta selfie.';
  return row.identity_verified===true&&row.face_match_passed===true?'Identidade e maioridade confirmadas.':'Resultado inconclusivo.';
 }
 return ({pending:'Verificação pendente. Atualize o resultado após concluir.',rejected:'Verificação não aprovada.',expired:'Sessão expirada.',inconclusive:'Resultado inconclusivo.'})[row.status]||'Resultado indisponível.';
}
function prontoElement(parent,tag,text){
 const node=document.createElement(tag);
 node.textContent=text;
 if(tag==='button'){node.type='button';node.className='auth-role'}
 if(tag==='output')node.setAttribute('role','status');
 parent.append(node);
 return node;
}
function scProntoPanel(role){
 const panel=document.getElementById('scVerificationPanel');
 const age=role==='assinante',kind=age?'subscriber_age':'companion_kyc';
 document.getElementById('scPronto')?.remove();
 const box=document.createElement('div');
 box.id='scPronto';panel.prepend(box);
 prontoElement(box,'h4',age?'Maioridade pelo ProntoID':'Identidade pelo ProntoID');
 prontoElement(box,'p',age?'Use uma selfie com prova de vida para verificar se você tem 18 anos ou mais.':'Use documento e selfie com prova de vida. A verificação não aprova o anúncio.');
 const start=prontoElement(box,'button',age?'Verificar maioridade':'Verificar identidade');
 const refresh=prontoElement(box,'button','Atualizar resultado');
 const status=prontoElement(prontoElement(box,'p',''),'output','');
 prontoElement(box,'hr','');
 let owner;
 async function request(create){
  if(!box.isConnected||refresh.disabled||(create&&start.disabled))return;
  refresh.disabled=start.disabled=true;
  status.textContent=create?'Preparando verificação…':'Consultando resultado…';
  let lock;
  try{
   const {data:{session}}=await scClient.auth.getSession();
   if(!session||!box.isConnected)throw Error();
   owner??=session.user.id;
   if(owner!==session.user.id)throw Error();
   const key=owner+'/'+kind;
   if(prontoBusy.has(key)){status.textContent='Solicitação em andamento. Atualize o resultado.';return}
   if(create){lock=key;prontoBusy.add(key)}
   const response=await fetch(prontoApi+(create?(age?'age':'kyc')+'/session':'status'),{
    method:create?'POST':'GET',headers:{Authorization:'Bearer '+session.access_token},
    cache:'no-store',redirect:'error',signal:AbortSignal.timeout(20000)
   });
   if(create&&response.status===409){
    status.textContent='Já existe uma verificação. Atualize o resultado.';return;
   }
   if(response.status!==(create?201:200))throw Error();
   const data=await response.json();
   const current=await scClient.auth.getSession();
   if(!box.isConnected||current.data.session?.user.id!==owner)return;
   if(create){
    const url=new URL(data.verificationUrl);
    if(data.kind!==kind||!data.id||!(Date.parse(data.expiresAt)>Date.now())||
       url.protocol!=='https:'||url.username||url.password||url.port||
       !/(^|\.)prontoid\.com$/i.test(url.hostname))throw Error();
    status.textContent='Abrindo ProntoID…';
    try{sessionStorage.setItem('scProntoReturn',JSON.stringify({owner,role,until:Date.parse(data.expiresAt)}))}catch{}
    location.assign(url.href);
    return;
   }
   const row=data.statuses.find(item=>item.kind===kind);
   status.textContent=prontoResult(row,age);
   if(!row||['expired','rejected','inconclusive'].includes(row.status)||
      (row.status==='pending'&&Date.parse(row.expires_at??row.expiresAt)<=Date.now())){
    start.disabled=false;
    if(row)start.textContent=age?'Verificar maioridade novamente':'Verificar identidade novamente';
   }
  }catch{status.textContent=prontoUnavailable}
  finally{if(lock)prontoBusy.delete(lock);refresh.disabled=false}
 }
 start.onclick=()=>request(true);
 refresh.onclick=()=>request(false);
 request(false);
}
window.addEventListener('pageshow',event=>{
 if(event.persisted)document.querySelector('#scPronto button:last-of-type')?.click();
});
function scProntoAdmin(root){
 const box=prontoElement(root,'section','');
 box.className='account-interest';
 prontoElement(box,'h3','Central de verificações');
 const filter=prontoElement(prontoElement(box,'label','Filtrar por perfil '),'select','');
 prontoElement(filter,'option','Assinantes').value='subscriber_age';
 prontoElement(filter,'option','Acompanhantes').value='companion_kyc';
 const code=prontoElement(prontoElement(box,'label','Código completo da conta (UUID) '),'input','');
 code.style.maxWidth='100%';
 const consult=prontoElement(box,'button','Consultar verificação');
 const result=prontoElement(prontoElement(box,'p',''),'output','');
 code.oninput=filter.onchange=()=>{result.textContent=''};
 consult.onclick=async()=>{
  const id=code.value.trim(),kind=filter.value,age=kind==='subscriber_age';
  if(!/^[a-f\d]{8}(-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(id)){
   result.textContent='Informe o código completo da conta.';return;
  }
  consult.disabled=code.disabled=filter.disabled=true;
  result.textContent='Consultando…';
  try{
   const {data,error}=await scClient.rpc('sc_admin_prontoid_status',{p_user_id:id});
   if(error)throw error;
   const row=data.find(item=>item.kind===kind);
   const completed=row?.completed_at??row?.completedAt;
   const expiry=row?.expires_at??row?.expiresAt;
   const date=completed||expiry;
   const when=date?(completed?'Conclusão em ':'Validade até ')+new Date(date).toLocaleString('pt-BR'):'';
   result.textContent=[id.slice(0,8),age?'Maioridade por selfie e prova de vida':'Identidade por documento e selfie',when,prontoResult(row,age)].filter(Boolean).join(' · ');
  }catch{result.textContent='Consulta indisponível. Confira a autenticação administrativa e tente novamente.'}
  finally{consult.disabled=code.disabled=filter.disabled=false}
 };
}
async function scLoadIdentityDocuments(){
 const root=document.getElementById('staffIdentityDocuments');
 root.replaceChildren();
 scProntoAdmin(root);
 await Promise.all([false,true].map(async subscriber=>{
  const heading=document.createElement('h3'),host=document.createElement('div');
  heading.textContent=subscriber?'Assinantes · identidade e maioridade':'Acompanhantes · documentos';
  host.textContent='Consultando documentos…';root.append(heading,host);
  try{await scDocumentQueue(host,subscriber)}
  catch{host.textContent='Falha na consulta. Atualize as filas na visão geral.'}
 }));
}
async function scDocumentQueue(host,subscriber){
 const requests=await scClient.rpc(subscriber?'sc_admin_identity_verification_queue':'sc_admin_document_queue');
 if(requests.error){host.textContent=scVerificationError(requests.error);return}
 if(!requests.data.length){host.textContent='Nenhum documento aguardando revisão.';return}
 const {data,error}=await scClient.from('sc_identity_documents').select('user_id,document_side,storage_path,created_at').in('user_id',requests.data.map(row=>row.user_id)).order('created_at',{ascending:false}).limit(100);
 if(error){host.textContent='Documentos indisponíveis: '+error.message;return}
 if(!data.length){host.textContent='Nenhum documento recebido.';return}
 host.replaceChildren();
 const grouped=new Map();for(const doc of data){if(!grouped.has(doc.user_id))grouped.set(doc.user_id,[]);grouped.get(doc.user_id).push(doc)}
 for(const [id,docs] of grouped){
  const card=document.createElement('div');card.className='account-interest';
  const title=document.createElement('h4');title.textContent='Verificação documental · '+id.slice(0,8);card.append(title);
  for(const side of ['front','back']){
   const doc=docs.find(x=>x.document_side===side);const button=document.createElement('button');button.type='button';button.className='auth-role';button.textContent=side==='front'?'Consultar frente':'Consultar verso';button.disabled=!doc;
   button.addEventListener('click',async()=>{const tab=window.open('about:blank','_blank');if(tab)tab.opener=null;button.disabled=true;try{const {data:link,error:linkError}=await scClient.storage.from('secret-identity-documents').createSignedUrl(doc.storage_path,60);if(linkError||!link?.signedUrl)throw linkError||Error('Link indisponível');if(tab)tab.location.replace(link.signedUrl);else{const anchor=document.createElement('a');anchor.href=link.signedUrl;anchor.target='_blank';anchor.rel='noopener noreferrer';anchor.click()}}catch(e){if(tab)tab.close();alert(e.message)}finally{button.disabled=false}});
   card.append(button);
  }
  if(docs.some(doc=>doc.document_side==='front')&&docs.some(doc=>doc.document_side==='back'))renderAdvertiserApproval(card,id,true,subscriber);
  else card.append(Object.assign(document.createElement('p'),{textContent:'A frente e o verso precisam estar disponíveis para aprovação.'}));
  if(subscriber){
   const reject=document.createElement('button');
   reject.type='button';reject.className='auth-role';reject.textContent='Rejeitar verificação';
   card.append(reject);
   const feedback=scReviewMessage(card);
   reject.onclick=async()=>{
    if(!confirm('Rejeitar esta verificação? O assinante poderá reenviar os documentos.'))return;
    await staffAction('sc_admin_decide_identity_verification',{
     p_user_id:id,p_decision:'rejected',p_age_verified:false,p_identity_verified:false
    },feedback);
   };
  }
  host.append(card);
 }
}
async function scLoadAdminAppeals(){
 const host=document.getElementById('staffAppeals');if(!host)return;host.replaceChildren();
 const {data,error}=await scClient.from('sc_advertiser_appeals').select('id,advertiser_id,reason,created_at').eq('status','submitted').order('created_at',{ascending:true}).limit(100);
 if(error){host.textContent='Recursos indisponíveis: '+error.message;return}
 if(!data.length){host.textContent='Nenhuma contestação pendente.';return}
 for(const item of data){
  const card=document.createElement('div');card.className='account-interest';const h=document.createElement('h4');h.textContent='Contestação · '+new Date(item.created_at).toLocaleString('pt-BR');card.append(h);
  const reason=document.createElement('p');reason.textContent=item.reason;card.append(reason);
  const note=document.createElement('textarea');note.maxLength=1000;note.placeholder='Justificativa da decisão (mínimo 10 caracteres)';note.setAttribute('aria-label','Justificativa do recurso');card.append(note);
  const output=document.createElement('p');output.setAttribute('role','status');card.append(output);
  for(const [label,decision] of [['Aceitar para nova análise','accepted'],['Negar recurso','denied']]){
   const b=document.createElement('button');b.type='button';b.className='auth-role';b.textContent=label;b.addEventListener('click',async()=>{
    if(note.value.trim().length<10){output.textContent='Justificativa muito curta.';return}
    if(!confirm('Registrar decisão do recurso?'))return;b.disabled=true;
    try{const {error}=await scClient.rpc('sc_admin_decide_appeal',{p_appeal_id:item.id,p_decision:decision,p_note:note.value.trim()});if(error)throw error;await scLoadAdminAppeals()}catch(e){output.textContent=e.message;b.disabled=false}
   });card.append(b);
  }
  host.append(card);
 }
}
async function scLoadModerationCases(){
 const host=document.getElementById('staffModerationCases');if(!host)return;host.replaceChildren();
 const {data,error}=await scClient.from('sc_moderation_cases').select('id,advertiser_id,reason,status,created_at').in('status',['open','reviewing']).order('created_at',{ascending:false}).limit(100);
 if(error){host.textContent='Denúncias indisponíveis: '+error.message;return}
 if(!data.length){host.textContent='Nenhuma denúncia aguardando análise.';return}
 for(const item of data){
  const card=document.createElement('div');card.className='account-interest';const h=document.createElement('h4');h.textContent='Denúncia · '+new Date(item.created_at).toLocaleString('pt-BR');card.append(h);
  const description=document.createElement('p');description.textContent=item.reason;card.append(description);
  const ref=document.createElement('p');ref.textContent='Referência interna: '+item.advertiser_id.slice(0,8);card.append(ref);
  const note=document.createElement('textarea');note.maxLength=1000;note.placeholder='Justificativa da decisão (mínimo 10 caracteres)';note.setAttribute('aria-label','Justificativa da decisão');card.append(note);
  const result=document.createElement('p');result.setAttribute('role','status');card.append(result);
  for(const [label,decision] of [['Suspender acompanhante e retirar anúncio','resolved'],['Arquivar denúncia','dismissed']]){
   const button=document.createElement('button');button.type='button';button.className='auth-role';button.textContent=label;
   button.addEventListener('click',async()=>{if(note.value.trim().length<10){result.textContent='Informe uma justificativa de pelo menos 10 caracteres.';return}if(!confirm('Confirma esta decisão administrativa?'))return;button.disabled=true;result.textContent='Registrando decisão…';try{const {error}=await scClient.rpc('sc_admin_resolve_case',{p_case_id:item.id,p_decision:decision,p_note:note.value.trim()});if(error)throw error;await Promise.all([scLoadModerationCases(),scLoadAdminListings()])}catch(e){result.textContent=e.message;button.disabled=false}});
   card.append(button);
  }
  host.append(card);
 }
}
let staffRefresh;
function scClearStaffQueues(){
 approvedSearch++;
 for(const id of ['staffStatus','scQueueSummary','scAdminMetrics','staffAlerts','staffReports','staffApplications','staffMedia','staffListings','staffModerationCases','staffComments','staffAppeals','staffIdentityDocuments','staffSupportSubscribers','staffSupportAdvertisers','staffSupportHistoryResults']){
  document.getElementById(id)?.replaceChildren();
 }
 document.querySelectorAll('#scPanel-admin .sc-review-result').forEach(el=>el.remove());
 const search=document.getElementById('staffProfileSearch');
 if(search)search.value='';
}
function loadStaffDashboard(){
 if(staffRefresh)return staffRefresh;
 const groups=[
  [scLoadStaffQueues,'staffStatus','staffApplications','staffMedia'],
  [scLoadAdminListings,'staffListings'],[scLoadModerationCases,'staffModerationCases'],
  [scProfileTools.moderation,'staffComments'],[scProfileTools.reports,'staffReports'],[scProfileTools.alerts,'staffAlerts'],[scLoadAdminAppeals,'staffAppeals'],[scLoadIdentityDocuments,'staffIdentityDocuments'],
  [scProfileTools.supportCenter,'staffSupportSubscribers','staffSupportAdvertisers']
 ];
 staffRefresh=Promise.all(groups.map(async ([load,...ids])=>{
  try{
   if(load!==scLoadStaffQueues)document.getElementById(ids[0]).textContent='Carregando…';
   await load();
  }
  catch{
   for(const id of ids)document.getElementById(id).textContent='Não foi possível carregar esta fila. Atualize a visão geral.';
   if(load===scLoadStaffQueues)document.getElementById('scAdminMetrics')?.replaceChildren();
  }
 })).finally(()=>{staffRefresh=null});
 return staffRefresh;
}
async function staffAction(fn,args,feedback=document.getElementById('staffStatus')){
 const pane=feedback.closest('.sc-v4-section');
 const standalone=fn==='sc_admin_decide_identity_verification';
 const controls=standalone?[...feedback.closest('.account-interest').querySelectorAll('button:not(:disabled)')]:[];
 controls.forEach(button=>button.disabled=true);
 pane?.querySelector('.sc-review-result')?.remove();
 feedback.textContent='Processando decisão…';
 try{
  if(standalone){
   await scRequireReviewAccess();
   if(!feedback.isConnected)return;
  }
  const {error}=await scClient.rpc(fn,args);
  if(error)throw error;
  await loadStaffDashboard();
  if(pane){
   const result=scReviewMessage(pane);result.className='sc-review-result';
   result.textContent=standalone?(args.p_decision==='approved'?'Verificação aprovada.':'Verificação rejeitada.'):'Decisão registrada.';pane.querySelector('h2')?.after(result);
  }
 }catch(error){
  if(standalone){feedback.textContent=scVerificationError(error);return}
  const approvalMessages={
   'age and identity confirmation required':'Confirme a idade e a identidade depois de conferir os documentos.',
   'submitted verification required':'O acompanhante ainda precisa concluir o envio da verificação de idade e identidade no próprio painel.',
   'front and back required':'A frente e o verso do documento precisam estar disponíveis para revisão.',
   'not authorized':'Confirme o segundo fator no painel administrativo e tente de novo.'
  };
  feedback.textContent=['sc_review_advertiser','sc_admin_approve_documents'].includes(fn)&&approvalMessages[error.message]
   ?approvalMessages[error.message]:'Não foi possível concluir: '+error.message;
 }finally{controls.forEach(button=>button.disabled=false)}
}
const draftFields={draftStageName:'stage_name',draftAge:'displayed_age',draftCity:'city',draftState:'state_code',draftNeighborhood:'neighborhood',draftBio:'bio',draftAvailability:'availability',draftContact:'contact_preference'};
let persistedDraft=null;
let loadedDraft=null;
let editingDraft=false;
let draftBusy=false;
let draftLoaded=false;
let draftOwner=null;
let draftPublished=false;
let draftLoadVersion=0;
function readDraftFields(){
 return Object.fromEntries(Object.entries(draftFields).map(([id,key])=>[key,document.getElementById(id).value.trim()]));
}
function setDraftEditing(editing){
 editingDraft=editing;
 for(const id of Object.keys(draftFields))document.getElementById(id).disabled=!editing||draftBusy;
 document.getElementById('draftSave').disabled=!editing||draftBusy;
 syncDraftSubmit();
}
document.getElementById('draftEdit').addEventListener('click',()=>{
 if(!draftLoaded||draftBusy)return;
 setDraftEditing(true);
 document.getElementById('draftStageName').focus();
});
function syncDraftSubmit(){
 const submit=document.getElementById('draftSubmit');
 submit.hidden=!loadedDraft||loadedDraft.review_status!=='draft';
 submit.disabled=draftBusy||submit.hidden||!persistedDraft||
  Object.entries(readDraftFields()).some(([key,value])=>persistedDraft[key]!==value);
}
document.getElementById('advertiserDraftForm').addEventListener('input',syncDraftSubmit);
async function loadAdvertiserDraft(userId,{force=false}={}){
 if(!force&&draftOwner===userId&&(editingDraft||draftBusy))return;
 const version=++draftLoadVersion;
 draftOwner=userId;
 draftPublished=false;
 document.getElementById('scOwnerTools')?.remove();
 const message=document.getElementById('draftMessage');
 const edit=document.getElementById('draftEdit');
 persistedDraft=null;
 loadedDraft=null;
 draftLoaded=false;
 edit.disabled=true;
 setDraftEditing(false);
 const {data,error}=await scClient.from('advertiser_drafts').select('stage_name,displayed_age,city,state_code,neighborhood,bio,availability,contact_preference,review_status,updated_at').eq('user_id',userId).maybeSingle();
 const listing=data&&!error?await scClient.from('sc_public_listings').select('id').eq('advertiser_id',userId).eq('published',true).maybeSingle():null;
 if(version!==draftLoadVersion)return;
 draftPublished=!!listing?.data;
 if(draftPublished)scProfileTools.owner(userId);
 draftLoaded=!error&&!listing?.error;
 edit.disabled=!draftLoaded||draftBusy;
 loadedDraft=data;
 for(const [id,key] of Object.entries(draftFields)){
  const field=document.getElementById(id);
  if(id==='draftCity')scProfileTools.cities(data?.state_code||'',data?.city||'');
  field.value=data?.[key]??(key==='contact_preference'?'platform':'');
 }
 if(data&&!error)persistedDraft=readDraftFields();
 syncDraftSubmit();
 const statuses={submitted:'enviado para análise',under_review:'em análise',approved:'aprovado',rejected:'rejeitado'};
 message.textContent=error||listing?.error?'Não foi possível carregar o perfil. Recarregue a página e tente novamente.':
  draftPublished?'Alterações são publicadas ao salvar. Mudar a idade envia toda a edição para análise. Fotos e vídeos sempre precisam de aprovação.':
  !data?'Clique em Editar, preencha os dados e salve seu perfil.':
  data.review_status==='draft'?'Rascunho salvo. Envie o perfil para análise.':
  data.review_status==='approved'?'Perfil aprovado. A publicação de alterações depende de nova análise e aprovação.':
  data.review_status==='rejected'?'Perfil rejeitado. Edite os dados, salve e envie novamente para análise.':
  'Perfil '+(statuses[data.review_status]||'com status indisponível')+'.';
}
async function scSubmitAdvertiserDraft(){
 const button=document.getElementById('draftSubmit'),edit=document.getElementById('draftEdit'),message=document.getElementById('draftMessage');
 if(button.disabled||!confirm('Enviar o perfil salvo para análise?'))return;
 draftBusy=true;edit.disabled=true;setDraftEditing(editingDraft);
 try{
  const {data:{user},error:authError}=await scClient.auth.getUser();
  if(authError||!user)throw Error('Sessão expirada. Entre novamente.');
  const {error}=await scClient.rpc('sc_submit_advertiser_draft');if(error)throw error;
  await loadAdvertiserDraft(user.id,{force:true});
  if(['submitted','under_review'].includes(loadedDraft?.review_status))message.textContent='Perfil enviado para análise. A publicação depende de aprovação.';
  window.dispatchEvent(new Event('sc:companion-status-changed'));
 }catch(e){message.textContent='Não foi possível enviar: '+e.message}
 finally{draftBusy=false;edit.disabled=!draftLoaded;setDraftEditing(editingDraft)}
}
async function saveAdvertiserDraft(event){
 event.preventDefault();
 const button=document.getElementById('draftSave'),edit=document.getElementById('draftEdit'),message=document.getElementById('draftMessage');
 if(button.disabled)return;
 draftBusy=true;edit.disabled=true;setDraftEditing(editingDraft);
 try{
  const {data:{user},error:authError}=await scClient.auth.getUser();
  if(authError||!user)throw Error('Sessão expirada. Entre novamente.');
  if(user.id!==draftOwner||!draftLoaded)throw Error('Reabra o painel antes de editar.');
  const fields=readDraftFields();
  if(!Number.isInteger(Number(fields.displayed_age))||Number(fields.displayed_age)<18||Number(fields.displayed_age)>120)throw Error('Informe a idade entre 18 e 120 anos.');
  if(!fields.state_code)throw Error('Selecione o estado.');
  if(fields.neighborhood.length<2)throw Error('Informe o bairro.');
  if(fields.stage_name.length<2||fields.city.length<2)throw Error('Informe nome artístico e cidade com pelo menos dois caracteres.');
  if(loadedDraft&&Object.keys(fields).every(key=>fields[key]===persistedDraft?.[key])){
   message.textContent='Nenhuma alteração para salvar.';
   return;
  }
  const direct=draftPublished&&fields.displayed_age===persistedDraft?.displayed_age;
  if(direct){
   await scProfileTools.savePublished(fields,persistedDraft,user.id);
  }else if(loadedDraft){
   const {error}=await scClient.rpc('sc_save_advertiser_revision',{
    p_expected_update:loadedDraft.updated_at,p_expected_status:loadedDraft.review_status,
    p_stage_name:fields.stage_name,p_age:Number(fields.displayed_age),p_city:fields.city,
    p_state:fields.state_code,p_neighborhood:fields.neighborhood,p_bio:fields.bio,
    p_availability:fields.availability,p_contact:fields.contact_preference
   });
   if(error?.code==='40001')throw Error('O perfil foi atualizado enquanto você editava. Recarregue a página antes de salvar novamente.');
   if(error)throw error;
  }else{
   const {error}=await scClient.from('advertiser_drafts').insert({...fields,user_id:user.id});
   if(error)throw error;
  }
  await loadAdvertiserDraft(user.id,{force:true});
   if(direct&&draftLoaded)message.textContent='Alterações salvas. Fotos e vídeos continuam sujeitos à aprovação.';
   else if(loadedDraft?.review_status==='submitted'||loadedDraft?.review_status==='under_review')message.textContent='Alterações salvas e enviadas para nova análise. A publicação depende da aprovação da equipe.';
  window.dispatchEvent(new Event('sc:companion-status-changed'));
 }catch(error){message.textContent=error.message||'Não foi possível salvar o perfil.'}
 finally{
  draftBusy=false;
  edit.disabled=!draftLoaded;
  setDraftEditing(editingDraft);
 }
}
const galleryBucket='advertiser-gallery-private';
const galleryMaxBytes=5*1024*1024;
const galleryFormats={
 'image/jpeg':['image','jpg'],'image/png':['image','png'],'image/webp':['image','webp'],
 'video/mp4':['video','mp4'],'video/webm':['video','webm'],
 'audio/mpeg':['audio','mp3'],'audio/mp4':['audio','m4a'],'audio/wav':['audio','wav']
};
const galleryLabels={image:'Foto',video:'Vídeo',audio:'Áudio'};
const galleryStatuses={pending:'Aguardando análise',approved:'Aprovado',rejected:'Rejeitado'};

function galleryAction(label,handler){
 const button=document.createElement('button');
 button.type='button';button.className='auth-role';button.textContent=label;
 button.onclick=async()=>{
  button.disabled=true;
  try{await handler()}finally{button.disabled=false}
 };
 return button;
}

function renderGalleryPreview(parent,item,onReady=()=>{}){
 const host=document.createElement('div');host.className='sc-gallery-preview';
 const feedback=document.createElement('p');feedback.setAttribute('role','status');
 const label=galleryLabels[item.media_type];
 const open=galleryAction(item.media_type==='image'?'Ver foto':'Reproduzir '+label.toLowerCase(),async()=>{
  feedback.textContent='Carregando…';
  const {data,error}=await scClient.storage.from(galleryBucket).createSignedUrl(item.storage_path,600).catch(()=>({error:true}));
  if(error||!data?.signedUrl){feedback.textContent='Não foi possível carregar o arquivo.';return}
  const player=document.createElement({image:'img',video:'video',audio:'audio'}[item.media_type]);
  if(item.media_type==='image')player.alt='Foto da galeria privada';
  else{player.controls=true;player.preload='metadata';player.setAttribute('aria-label',label+' da galeria privada');}
  if(item.media_type==='video')player.playsInline=true;
  player.addEventListener(item.media_type==='image'?'load':'loadedmetadata',()=>onReady(),{once:true});
  player.addEventListener('error',()=>{feedback.textContent='Arquivo indisponível ou formato incompatível. Abra novamente para tentar.'},{once:true});
  host.replaceChildren(player);
  player.src=data.signedUrl;
  feedback.textContent='';
 });
 parent.append(host,open,feedback);
 if(item.media_type==='image')open.click();
}

async function loadPrivateGallery(userId){
 const list=document.getElementById('galleryPrivateList'),message=document.getElementById('galleryMessage');
 const {data,error}=await scClient.from('advertiser_media')
  .select('id,storage_path,media_type,review_status,display_order,is_cover,visibility')
  .eq('user_id',userId).order('display_order').order('created_at',{ascending:false});
 list.replaceChildren();
 if(error){message.textContent='Galeria indisponível: '+error.message;return}
 message.textContent=data.length?data.length+' arquivo(s) na galeria.':'Nenhum arquivo enviado.';
 for(const [index,item] of data.entries()){
  const card=document.createElement('article');card.className='sc-gallery-item';
  const title=document.createElement('p');title.textContent=galleryLabels[item.media_type]+' · '+galleryStatuses[item.review_status]+(item.visibility==='private'?' · Privada':' · Pública');
  card.append(title);
  renderGalleryPreview(card,item);
  const controls=document.createElement('div');controls.className='sc-gallery-actions';
  if(item.media_type==='image'&&item.visibility==='public'){
   const cover=galleryAction(item.is_cover?'Foto principal ✓':'Definir principal',()=>setGalleryCover(item.id));
   cover.disabled=!!item.is_cover;controls.append(cover);
  }
  const up=galleryAction('Subir',()=>moveGalleryPhoto(item.id,-1));
  const down=galleryAction('Descer',()=>moveGalleryPhoto(item.id,1));
  up.disabled=index===0;down.disabled=index===data.length-1;
  controls.append(up,down);
  controls.append(galleryAction('Excluir',()=>removeAdvertiserMedia(item)));
  card.append(controls);list.append(card);
 }
}

async function setGalleryCover(id){const msg=document.getElementById('galleryMessage');try{const {data:{user}}=await scClient.auth.getUser();if(!user)throw Error('Sessão expirada');const {error:clearError}=await scClient.from('advertiser_media').update({is_cover:false}).eq('user_id',user.id).eq('is_cover',true);if(clearError)throw clearError;const {error}=await scClient.from('advertiser_media').update({is_cover:true}).eq('id',id).eq('user_id',user.id);if(error)throw error;await loadPrivateGallery(user.id);msg.textContent='Foto principal atualizada. A publicação continua sujeita à aprovação.'}catch(e){msg.textContent=e.message}}
async function moveGalleryPhoto(id,direction){const msg=document.getElementById('galleryMessage');try{const {data:{user}}=await scClient.auth.getUser();if(!user)throw Error('Sessão expirada');const {data,error}=await scClient.from('advertiser_media').select('id,display_order,created_at').eq('user_id',user.id).order('display_order',{ascending:true}).order('created_at',{ascending:false});if(error)throw error;const index=data.findIndex(x=>x.id===id),next=index+direction;if(index<0||next<0||next>=data.length)return;const ordered=data.map(x=>x.id);[ordered[index],ordered[next]]=[ordered[next],ordered[index]];for(let i=0;i<ordered.length;i++){const {error:updateError}=await scClient.from('advertiser_media').update({display_order:i+1}).eq('id',ordered[i]).eq('user_id',user.id);if(updateError)throw updateError}await loadPrivateGallery(user.id);msg.textContent='Ordem da galeria atualizada.'}catch(e){msg.textContent=e.message}}
async function uploadAdvertiserMedia(){
 const input=document.getElementById('galleryFile'),button=document.getElementById('galleryUpload'),message=document.getElementById('galleryMessage');
 const file=input.files[0];
 if(!file){message.textContent='Selecione um arquivo.';return}
 const mime=file.type==='audio/x-wav'?'audio/wav':file.type==='audio/x-m4a'?'audio/mp4':file.type;
 const format=Object.hasOwn(galleryFormats,mime)&&galleryFormats[mime];
 if(!format||!file.size||file.size>galleryMaxBytes){message.textContent='Selecione um formato aceito com até 5 MB.';return}
 const [kind,extension]=format;
 const visibility=document.getElementById('galleryVisibility').value;
 if(!visibility){message.textContent='Escolha a visibilidade do arquivo.';return}
 if(visibility==='private'&&kind==='audio'){message.textContent='A galeria privada aceita somente fotos e vídeos.';return}
 button.disabled=true;input.disabled=true;message.textContent='Enviando arquivo…';
 try{
  const {data:{user},error:authError}=await scClient.auth.getUser();
  if(authError||!user)throw Error('Entre novamente.');
  const path=user.id+'/'+crypto.randomUUID()+'.'+extension;
  const bucket=scClient.storage.from(galleryBucket);
  const {error:uploadError}=await bucket.upload(path,file,{contentType:mime,upsert:false});
  if(uploadError)throw uploadError;
  const {error:metadataError}=await scClient.from('advertiser_media')
   .insert({user_id:user.id,storage_path:path,mime_type:mime,media_type:kind,visibility});
  if(metadataError){
   await bucket.remove([path]);
   throw metadataError;
  }
  input.value='';document.getElementById('galleryVisibility').value='';
  await loadPrivateGallery(user.id);
  message.textContent='Arquivo enviado para análise.';
 }catch(error){message.textContent='Não foi possível enviar: '+error.message}
 finally{button.disabled=false;input.disabled=false}
}

async function removeAdvertiserMedia(item){
 if(!confirm('Excluir este arquivo da galeria?'))return;
 const message=document.getElementById('galleryMessage');
 try{
  const {data:{user}}=await scClient.auth.getUser();
  if(!user)throw Error('Sessão expirada.');
  const {error}=await scClient.from('advertiser_media').delete().eq('id',item.id).eq('user_id',user.id);
  if(error)throw error;
  const {error:storageError}=await scClient.storage.from(galleryBucket).remove([item.storage_path]);
  await loadPrivateGallery(user.id);
  message.textContent=storageError?'Arquivo removido da galeria. A limpeza no armazenamento ficou pendente.':'Arquivo removido.';
 }catch(error){message.textContent=error.message}
}
async function loadVerificationStatus(userId){
 const el=document.getElementById('verificationStatus'),button=document.getElementById('verificationRequestButton'),resubmit=document.getElementById('verificationResubmitButton');
 if(!userId){const {data:{user},error:authError}=await scClient.auth.getUser();if(authError||!user){el.textContent='Entre novamente.';return}userId=user.id}
 const {data,error}=await scClient.from('identity_verification_requests').select('status').eq('user_id',userId).maybeSingle();
 if(error){el.textContent=error.message;return}
 button.disabled=!!data;
 resubmit?.classList.toggle('auth-hidden',data?.status!=='rejected');
 document.getElementById('scDocumentUpload').classList.toggle('auth-hidden',!data||data.status!=='pending');
 if(data?.status==='pending')await scLoadPendingDocuments(userId);
 el.textContent=data?'Solicitação de verificação: '+({pending:'recebida, aguardando fluxo documental',under_review:'em análise',approved:'aprovada',rejected:'não aprovada — reenvie os documentos para nova análise'}[data.status]||data.status):'Nenhuma solicitação de verificação registrada.';
}
function resetVerification(){
 document.getElementById('scPronto')?.remove();
 const button=document.getElementById('verificationRequestButton');if(button)button.disabled=false;
 document.getElementById('verificationResubmitButton')?.classList.add('auth-hidden');
 const status=document.getElementById('verificationStatus');if(status)status.textContent='';
 document.getElementById('scDocumentUpload')?.classList.add('auth-hidden');
 const front=document.getElementById('scDocumentFront'),back=document.getElementById('scDocumentBack');
 if(front)front.value='';
 if(back)back.value='';
 const docStatus=document.getElementById('scDocumentStatus');if(docStatus)docStatus.textContent='';
 document.getElementById('scDocumentExisting')?.replaceChildren();
}
async function resubmitIdentityVerification(){
 const button=document.getElementById('verificationResubmitButton'),el=document.getElementById('verificationStatus');
 button.disabled=true;
 try{
  const {error}=await scClient.rpc('sc_resubmit_identity_verification');
  if(error)throw error;
  await loadVerificationStatus();
 }catch(err){el.textContent=err.message}
 finally{button.disabled=false}
}
async function scLoadPendingDocuments(userId){
 const host=document.getElementById('scDocumentExisting');if(!host)return;host.replaceChildren();
 const {data,error}=await scClient.from('sc_identity_documents').select('id,document_side,storage_path').eq('user_id',userId);
 if(error){host.textContent='Não foi possível consultar os documentos enviados.';return}
 for(const side of ['front','back']){
  const item=data.find(x=>x.document_side===side),p=document.createElement('p');p.textContent=(side==='front'?'Frente':'Verso')+': '+(item?'arquivo recebido':'aguardando arquivo');
  if(item){const remove=document.createElement('button');remove.type='button';remove.className='auth-role';remove.textContent='Remover e substituir';remove.onclick=async()=>{
   if(!confirm('Remover este documento antes de concluir a solicitação?'))return;remove.disabled=true;
   const {error:storageError}=await scClient.storage.from('secret-identity-documents').remove([item.storage_path]);
   if(storageError){alert(storageError.message);remove.disabled=false;return}
   const {error:dbError}=await scClient.from('sc_identity_documents').delete().eq('id',item.id).eq('user_id',userId);
   if(dbError){alert('Arquivo removido, mas houve falha no registro. Contate o suporte.');return}
   await scLoadPendingDocuments(userId);
  };p.append(' ',remove)}
  host.append(p);
 }
}
async function scUploadIdentityDocuments(){
 const button=document.getElementById('scDocumentSubmit'),output=document.getElementById('scDocumentStatus');button.disabled=true;output.textContent='Validando documentos…';
 const bucket=scClient.storage.from('secret-identity-documents');
 try{
  const {data:{user},error:authError}=await scClient.auth.getUser();if(authError||!user)throw Error('Entre novamente.');
  const files=[['front',document.getElementById('scDocumentFront').files[0]],['back',document.getElementById('scDocumentBack').files[0]]];
  const {data:existing,error:existingError}=await scClient.from('sc_identity_documents').select('document_side,storage_path').eq('user_id',user.id);
  if(existingError)throw existingError;
  for(const [side,file] of files){
   if(existing?.some(x=>x.document_side===side))continue;
   if(!file)throw Error('Selecione '+(side==='front'?'a frente':'o verso')+' do documento.');
   if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>5242880||file.size===0)throw Error('Use JPEG, PNG ou WebP de até 5 MB.');
  }
  for(const [side,file] of files){
   if(existing?.some(x=>x.document_side===side))continue;
   const ext={'image/jpeg':'jpg','image/png':'png','image/webp':'webp'}[file.type],path=user.id+'/'+crypto.randomUUID()+'-'+side+'.'+ext;
   output.textContent='Enviando '+(side==='front'?'frente':'verso')+'…';
   const {error:uploadError}=await bucket.upload(path,file,{contentType:file.type,upsert:false});
   if(uploadError)throw uploadError;
   const {error:dbError}=await scClient.from('sc_identity_documents').insert({user_id:user.id,document_side:side,storage_path:path});
   if(dbError){await bucket.remove([path]);throw dbError}
  }
  const {error:submitError}=await scClient.rpc('sc_submit_identity_documents');
  if(submitError)throw submitError;
  output.textContent='Frente e verso recebidos. Solicitação encaminhada para revisão administrativa.';
  document.getElementById('scDocumentFront').value='';document.getElementById('scDocumentBack').value='';
  await loadVerificationStatus(user.id);
 }catch(e){output.textContent='Não foi possível concluir: '+e.message.replace(/\.$/,'')+'. Se houve envio parcial, tente novamente com os mesmos documentos.'}
 finally{button.disabled=false}
}
async function requestIdentityVerification(){const button=document.getElementById('verificationRequestButton'),el=document.getElementById('verificationStatus');button.disabled=true;try{const {data:{user},error:authError}=await scClient.auth.getUser();if(authError||!user)throw Error('Entre novamente.');const {error}=await scClient.from('identity_verification_requests').insert({user_id:user.id});if(error)throw error;await loadVerificationStatus(user.id);window.dispatchEvent(new Event('sc:companion-status-changed'))}catch(err){el.textContent=err.message;button.disabled=false}}
async function applyAsAdvertiser(){if(!scClient)return;const button=document.getElementById('advertiserApply'),message=document.getElementById('advertiserMessage');button.disabled=true;try{const {data:{user},error:authError}=await scClient.auth.getUser();if(authError||!user)throw Error('Faça login novamente.');const {error}=await scClient.from('advertiser_applications').insert({user_id:user.id});if(error)throw error;message.textContent='Solicitação registrada. A equipe deverá verificar sua idade e identidade antes de qualquer aprovação.';await refreshAccountPanel()}catch(err){message.textContent=err.code==='23505'?'Já existe uma solicitação para esta conta.':err.message||'Não foi possível registrar a solicitação.'}finally{button.disabled=false}}
async function saveAccountName(){if(!scClient)return;const button=document.getElementById('accountSave'),status=document.getElementById('accountStatus'),name=document.getElementById('accountDisplayName').value.trim();button.disabled=true;try{const {data:{user},error:userError}=await scClient.auth.getUser();if(userError||!user)throw Error('Sessão expirada. Entre novamente.');const {error}=await scClient.from('member_profiles').update({display_name:name}).eq('user_id',user.id);if(error)throw error;status.textContent='Nome atualizado com sucesso.'}catch(err){status.textContent=err.message||'Não foi possível salvar.'}finally{button.disabled=false}}
async function logoutSecretCompany(){
 if(!scClient)return;
 const {error}=await scClient.auth.signOut().catch(()=>({error:true}));
 if(error){
  const message='Não foi possível sair. Tente novamente.';
  const notice=document.getElementById('scWorkspaceStatus');
  if(notice)notice.textContent=message;
  authMessage(message);return;
 }
 authMessage('Sessão encerrada.');
 document.getElementById('authLogout').classList.add('auth-hidden');
 window.scV4Show?.(null);location.hash='#inicio';
 await refreshAccountPanel();
}
if(scClient){
 const syncSession=session=>{
  scUpdateHeader(!!session);
  document.getElementById('authLogout').classList.toggle('auth-hidden',!session);
  // The admin route refreshes the account after checking staff and AAL2.
  if(!scRecoveringPassword&&!/^#\/admin(?:\/|$)/.test(location.hash))setTimeout(refreshAccountPanel,0);
 };
 scClient.auth.getSession().then(({data})=>syncSession(data?.session));
 scClient.auth.onAuthStateChange((event,session)=>{
  if(event==='PASSWORD_RECOVERY'){scShowPasswordRecovery();return}
  if(event==='SIGNED_OUT'){
   draftLoadVersion++;draftPublished=false;draftOwner=null;draftLoaded=false;
   try{sessionStorage.removeItem('scProntoReturn')}catch{}
   document.getElementById('scPanel-admin')?.classList.add('auth-hidden');
   resetVerification();
   scClearStaffQueues();
   staffRefresh?.then(scClearStaffQueues);
   window.dispatchEvent(new Event('sc:session-ended'));
  }
  if(event==='SIGNED_IN'||event==='SIGNED_OUT')syncSession(session);
 });
}


// V3.8: organizar a conta sem alterar as políticas de acesso do Supabase.
let scActiveArea='conta';
function scSelectArea(area){const panel=document.getElementById('accountPanel');if(!panel)return;const btn=panel.querySelector('.sc-account-tabs button[data-area="'+area+'"]');if(!btn||btn.hidden)area='conta';scActiveArea=area;panel.querySelectorAll('.sc-account-view').forEach(view=>{view.hidden=view.dataset.area!==area});panel.querySelectorAll('.sc-account-tabs button').forEach(b=>{b.setAttribute('aria-selected',String(b.dataset.area===area));b.tabIndex=b.dataset.area===area?0:-1})}
function scInitAccountAreas(){const panel=document.getElementById('accountPanel');if(!panel||panel.querySelector('.sc-account-tabs'))return;const tabs=document.createElement('nav');tabs.className='sc-account-tabs';tabs.setAttribute('aria-label','Seções da minha conta');const areas=[['conta','Minha conta'],['anuncio','Meu anúncio'],['fotos','Fotografias']];const views={};for(const [id,label] of areas){const b=document.createElement('button');b.type='button';b.dataset.area=id;b.textContent=label;b.setAttribute('aria-selected','false');b.addEventListener('click',()=>scSelectArea(id));b.setAttribute('role','tab');b.id='sc-tab-'+id;b.setAttribute('aria-controls','sc-view-'+id);tabs.append(b);const v=document.createElement('div');v.className='sc-account-view';v.dataset.area=id;v.id='sc-view-'+id;v.setAttribute('role','tabpanel');v.setAttribute('aria-labelledby',b.id);v.hidden=true;views[id]=v}const heading=panel.querySelector('h3');tabs.setAttribute('role','tablist');tabs.addEventListener('keydown',event=>{if(!['ArrowRight','ArrowLeft','Home','End'].includes(event.key))return;const buttons=[...tabs.querySelectorAll('button:not([hidden])')];const current=buttons.indexOf(document.activeElement);if(current<0)return;event.preventDefault();const index=event.key==='Home'?0:event.key==='End'?buttons.length-1:(current+(event.key==='ArrowRight'?1:-1)+buttons.length)%buttons.length;buttons[index].click();buttons[index].focus()});heading.after(tabs);for(const id of ['conta','anuncio','fotos'])panel.append(views[id]);const interest=panel.querySelector('.account-interest');const workspace=document.getElementById('advertiserWorkspace');const staff=document.getElementById('staffDashboard');const gallery=workspace?.querySelector('#galleryFile')?.closest('.account-interest');for(const node of [...panel.children]){if(node===heading||node===tabs||Object.values(views).includes(node)||node.classList.contains('auth-note'))continue;if(node===interest||node===workspace||node===staff)continue;views.conta.append(node)}if(interest)views.anuncio.append(interest);if(workspace){views.anuncio.append(workspace);if(gallery)views.fotos.append(gallery)}if(staff){let shell=document.getElementById('scAdminWorkspace');if(!shell){shell=document.createElement('section');shell.id='scAdminWorkspace';shell.className='auth-hidden';shell.setAttribute('aria-label','Painel administrativo Secret Company');shell.innerHTML='<h2>Administração · Secret Company</h2><p>Área restrita à equipe autorizada.</p>';document.querySelector('main')?.append(shell)}shell.append(staff)}scSelectArea('conta')}
function scSyncAccountAreas(){const panel=document.getElementById('accountPanel');if(!panel||!panel.querySelector('.sc-account-tabs'))return;const workspace=document.getElementById('advertiserWorkspace'),staff=document.getElementById('staffDashboard');const advertiser=!!workspace&&!workspace.classList.contains('auth-hidden');const available={conta:true,anuncio:advertiser,live:advertiser,fotos:advertiser,admin:false};panel.querySelectorAll('.sc-account-tabs button').forEach(b=>b.hidden=!available[b.dataset.area]);if(!available[scActiveArea])scActiveArea='conta';scSelectArea(scActiveArea)}
scInitAccountAreas();
const scOriginalRefresh=refreshAccountPanel;
refreshAccountPanel=async function(){await scOriginalRefresh();scSyncAccountAreas();window.dispatchEvent(new Event('sc:account-refreshed'))};

const names=['Lucas','Rafael','Diego','Bruno','Henrique','André','Carlos','Vinícius','Thiago','Pedro','Gabriel','Daniel','Mateus','Nicolas','Otávio','Felipe','Caio','Samuel','Igor','Victor'];
const cities=['São Paulo','São Paulo','São Paulo','São Paulo'];
const profiles=names.map((name,i)=>({id:i+1,name,city:cities[i%4],age:[28,27,29,26,25,27,27,26,28,29][i%10],rank:20-i,featured:i<6,online:i%3===0}));
const other=['Eduardo','Davi','Leandro','Marcos','Renato','Vinícius'].map((name,i)=>({id:21+i,name,city:cities[(i+1)%4],age:27+i,rank:0,featured:false,online:false}));
const photos=["photo-1500648767791-00dcc994a43e","photo-1535713875002-d1d0cf377fde","photo-1506794778202-cad84cf45f1d","photo-1507003211169-0a1dd7228f2d","photo-1504257432389-52343af06ae3","photo-1527980965255-d3b416303d12"];function photo(p,offset=0){return 'https://images.unsplash.com/'+photos[(p.id-1+offset+photos.length)%photos.length]+'?w=900&q=85&fit=crop'}
let selected=null,activeTab='sobre';
function card(p){return '<article class="profile" role="button" tabindex="0" onclick="openProfile('+p.id+')" onkeydown="if(event.key===String.fromCharCode(69,110,116,101,114))openProfile('+p.id+')" aria-label="Abrir perfil de '+p.name+'"><div class="portrait" style="background-image:url('+photo(p)+')">'+(p.featured?'<span class="rank">♛ '+p.rank+'</span>':'')+'</div><div class="profile-body"><h3>'+p.name+', '+p.age+'</h3><p>'+p.city+'</p><span class="statusline">● '+(p.id%4===0?'Ao vivo (demo)':'Online (demo)')+'</span></div></article>'}
function render(){const q=document.querySelector('#search').value.trim().toLocaleLowerCase('pt-BR'),city=document.querySelector('#city').value,tier=document.querySelector('#tier').value;const filter=p=>(!q||(p.name+' '+p.city).toLocaleLowerCase('pt-BR').includes(q))&&(!city||p.city===city)&&(!tier||(tier==='alto'?p.rank>=15:p.rank>0&&p.rank<15));const f=profiles.filter(p=>p.rank>=15).filter(filter),o=[...profiles.filter(p=>p.rank<15),...other].filter(filter);document.querySelector('#featured').innerHTML=f.map(card).join('');document.querySelector('#others').innerHTML=o.map(card).join('');document.querySelector('#empty').classList.toggle('hidden',f.length+o.length>0)}
function showHome(){document.getElementById('explorar')?.classList.add('hidden');document.getElementById('ao-vivo')?.classList.add('hidden');document.querySelector('#home').classList.remove('hidden');document.querySelector('#profilePage').classList.add('hidden');document.title='Secret Company | Experiências exclusivas'}
function openProfile(id){selected=[...profiles,...other].find(p=>p.id===id);if(!selected)return;document.querySelector('#home').classList.add('hidden');document.querySelector('#profilePage').classList.remove('hidden');document.querySelector('#detailName').textContent=selected.name+', '+selected.age;document.querySelector('.detail-photo').style.backgroundImage='url('+photo(selected)+')';document.querySelector('.detail-photo').textContent='';document.querySelector('.detail-photo').setAttribute('aria-label','Fotografia ilustrativa de '+selected.name+', perfil fictício');document.querySelector('#detailTier').textContent=selected.rank?'Destaque '+selected.rank:'Perfil';document.querySelector('#detailMeta').textContent=selected.city+' • SP • Perfil demonstrativo';document.querySelectorAll('.tabs button').forEach((b,i)=>{b.classList.toggle('active',i===0);b.setAttribute('aria-selected',String(i===0))});activeTab='sobre';updateTab();window.scrollTo(0,0);document.title=selected.name+' | Secret Company'}
function tab(t,el){activeTab=t;document.querySelectorAll('.tabs button').forEach(b=>{b.classList.remove('active');b.setAttribute('aria-selected','false')});el.classList.add('active');el.setAttribute('aria-selected','true');updateTab()}
function gallery(){return '<div class="gallery-demo"><div role="img" aria-label="Foto ilustrativa única do perfil" style="background-image:url('+photo(selected)+')"></div><div class="placeholder" aria-label="Foto adicional indisponível"><span>◇</span><small>Em preparação</small></div><div class="placeholder" aria-label="Foto adicional indisponível"><span>◇</span><small>Em preparação</small></div><div class="locked" aria-label="Conteúdo Premium bloqueado"><span>♛</span><small>Conteúdo exclusivo</small></div></div>'}
function premiumPanel(){return '<div class="profile-premium"><div class="premium-mark">♛</div><div><h3>Acesso Premium</h3><p>Galerias exclusivas e recursos adicionais dos Destaques 15–20. Assinaturas ainda indisponíveis; salas privadas serão contratadas separadamente.</p><button class="btn" onclick="demo(\'Assinatura Premium\')">Conhecer Premium</button></div></div>'}

function updateTab(){const premium=selected&&selected.rank>=15;const about='<div class="profile-about"><h3>Sobre mim</h3><p class="profile-summary">Discrição, boa companhia e novas experiências. Este texto é ilustrativo; o perfil ainda não pertence a um acompanhante real.</p><div class="specs"><span>♛ '+(premium?'Destaque Premium':'Perfil')+'</span><span>⌖ '+selected.city+'</span><span>18+ demonstrativo</span></div><span class="verified-demo">Identidade não verificada — perfil de demonstração</span><h3>Galeria</h3>'+gallery()+(premium?premiumPanel():'')+'</div>';const contents={sobre:about,galeria:'<div class="profile-gallery"><h3>Galeria</h3>'+gallery()+(premium?'<div class="lock"><strong>Conteúdo Premium bloqueado</strong><p>Prévia ilustrativa. A assinatura e a biblioteca de mídia ainda não estão disponíveis.</p><button class="btn" onclick="demo(\'Assinatura Premium\')">Conhecer Premium</button></div>':'<p>Galeria demonstrativa sem conteúdo real.</p>')+'</div>',aovivo:'<div class="profile-gallery"><h3>Experiências ao vivo</h3><p class="experience-intro">Conheça as modalidades planejadas. Nenhuma transmissão está ativa nesta demonstração.</p><div class="experience-grid"><div class="experience-card"><span class="symbol">◉</span><span class="flag">Acesso público · planejado</span><h4>Sala pública</h4><p>Transmissão aberta para assinantes elegíveis, sujeita a moderação, consentimento e verificação de maioridade.</p><button class="btn outline demo-action" onclick="demo(\'Sala pública\')">Ver demonstração</button></div><div class="experience-card"><span class="symbol">♛</span><span class="flag">Acesso pago · planejado</span><h4>Sala em grupo</h4><p>Sessão com acesso individual pago e capacidade limitada. Não está incluída automaticamente na assinatura Premium.</p><button class="btn outline demo-action" onclick="demo(\'Sala em grupo\')">Consultar modalidade</button></div><div class="experience-card"><span class="symbol">◇</span><span class="flag">Reserva privada · planejada</span><h4>Sala privada</h4><p>Sessão individual mediante aceite do acompanhante e cobrança separada. Sem gravação automática.</p><button class="btn outline demo-action" onclick="demo(\'Sala privada\')">Solicitar demonstração</button></div></div><div class="demo-note">Prévia conceitual: não há vídeo, participantes, pagamentos ou reservas reais.</div></div>',planos:'<div class="profile-gallery"><h3>Planos e acesso</h3><p class="experience-intro">A assinatura da plataforma e as experiências privadas são produtos diferentes.</p><div class="experience-grid"><div class="experience-card"><span class="symbol">♛</span><span class="flag">Assinatura · preço a definir</span><h4>Premium</h4><p>Desbloqueio de conteúdos e recursos definidos para os Destaques 15–20. Não inclui automaticamente salas privadas.</p><button class="btn demo-action" onclick="demo(\'Plano Premium\')">Conhecer Premium</button></div><div class="experience-card"><span class="symbol">◇</span><span class="flag">Pagamento avulso · preço a definir</span><h4>Experiência privada</h4><p>Reserva individual sujeita à disponibilidade, consentimento do acompanhante e confirmação separada.</p><button class="btn outline demo-action" onclick="demo(\'Experiência privada\')">Consultar experiência</button></div></div><div class="demo-note">Não há contratação, cobrança nem preço definitivo nesta versão.</div></div>',avaliacoes:'<div class="profile-gallery"><h3>Avaliações</h3><div class="review-empty"><strong>Sem avaliações publicadas</strong><p>Este é um perfil fictício. Não exibimos notas ou depoimentos inventados.</p></div><div class="demo-note">No produto futuro, avaliações dependerão de regras de autenticidade, privacidade e moderação.</div></div>'};document.querySelector('#tabContent').innerHTML=contents[activeTab]}

function demo(name){const messages={'Acesso de usuário':'O acesso de assinantes e acompanhantes será desenvolvido com autenticação segura e verificação de maioridade. Não há login ativo nesta prévia.','Cadastro de acompanhante':'O futuro cadastro exigirá confirmação de maioridade, identidade, consentimento e análise do perfil. Nenhum dado pessoal é coletado nesta demonstração.','Chat':'O chat entre usuários ainda não está disponível. Nenhuma mensagem é enviada.','Sala pública':'Transmissões públicas estão planejadas, mas não existe câmera ou sala ativa.','Sala em grupo':'O acesso em grupo dependerá de disponibilidade, consentimento, moderação e pagamento avulso. Nenhuma reserva é criada.','Sala privada':'A sessão privada dependerá do aceite do acompanhante e de pagamento separado. Não existe transmissão ativa.','Solicitar sala privada':'Solicitações privadas ainda não estão disponíveis. Nenhuma reserva é enviada.','Assinatura Premium':'A assinatura Premium ainda não está à venda. Ela não inclui automaticamente salas privadas.','Plano Premium':'O preço e os recursos da assinatura ainda serão definidos. Nenhuma cobrança é realizada.','Experiência privada':'Esta experiência será contratada separadamente, após aceite e confirmação de disponibilidade.','Sala Pública':'Nenhuma transmissão está ativa.','Sala em Grupo':'Nenhuma transmissão está ativa.','Sala Privada':'Nenhuma transmissão está ativa.'};const dialog=document.getElementById('demoDialog');document.getElementById('demoTitle').textContent=name;document.getElementById('demoDescription').textContent=(messages[name]||'Este recurso ainda está em desenvolvimento. Nenhuma operação real será executada.');if(typeof dialog.showModal==='function')dialog.showModal();else alert(dialog.querySelector('#demoDescription').textContent)}
document.querySelectorAll('#search,#city,#tier').forEach(el=>el.addEventListener(el.tagName==='INPUT'?'input':'change',render));render();

