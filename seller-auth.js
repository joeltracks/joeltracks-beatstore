// Seller credentials stay in server-side sessions; this script receives only UI state.
let sellerView={stage:'loading'};
let sellerLoading=false;
let sellerOverview=null;
let sellerError='';
let sellerSetupKey='';
let sellerChecked=false;
let sellerLoadEpoch=0;
let sellerLastCheck=0;
function sellerMessage(text){const status=document.getElementById('seller-status');if(status)status.textContent=text;}
async function sellerAPI(path,data,retry=0){
  // Let an in-flight metadata save finish on tab close. Never persist publish requests or file bytes this way.
  const challenge=data===undefined?{}:await globalThis.jtChallenge?.('seller/'+path);
  const response=await fetch('/api/seller/'+path,{method:data===undefined?'GET':'POST',keepalive:path==='beats'&&data!==undefined,credentials:'same-origin',cache:'no-store',headers:data===undefined?{}:{'Content-Type':'application/json',...challenge},body:data===undefined?undefined:JSON.stringify(data)});
  if(response.status===409&&response.headers.get('Retry-After')==='1'&&retry<2){await new Promise(resolve=>setTimeout(resolve,1000));return sellerAPI(path,data,retry+1);}
  let result;try{result=await response.json();}catch{throw new Error('Seller sign-in is temporarily unavailable.');}
  if(!response.ok){
    const error=new Error(result.error||'Please try again.');error.status=response.status;
    if(response.status===409&&result.duplicateBeat)error.duplicateBeat=result.duplicateBeat;
    throw error;
  }
  return result;
}
function recoveryPanel(stage){
  const request=stage==='recovery-request',check=stage==='recovery-code';
  const title=request?'Reset your password':check?'Check your email':'Choose a new password';
  const description=request?'We’ll send an eight-digit code to <strong>joeltracks2000@gmail.com</strong>. Have your authenticator ready.':
    check?'Enter the code sent to <strong>joeltracks2000@gmail.com</strong> in this browser within 10 minutes.':
    'Email verified. Enter your new password and the current code from your authenticator within 10 minutes.';
  const fields=request?'':check?
    '<label class="field">Email code<input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{8}" maxlength="8" required></label>':
    '<input type="hidden" name="email" value="joeltracks2000@gmail.com" autocomplete="username">'+
    '<label class="field">New password<input type="password" name="password" autocomplete="new-password" minlength="12" maxlength="256" required aria-describedby="new-password-help"></label>'+
    '<p class="access-help" id="new-password-help">Use at least 12 characters and a password you haven’t used before.</p>'+
    '<label class="field">Confirm new password<input type="password" name="confirm" autocomplete="new-password" minlength="12" maxlength="256" required></label>'+
    '<label class="field">Authenticator code<input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required></label>';
  return '<section class="access-panel seller-signin"><div class="access-symbol">'+icon('lock',26)+'</div>'+
    '<h2 tabindex="-1" id="reset-heading">'+title+'</h2><p>'+description+'</p>'+
    '<form id="seller-recovery-form" method="post">'+fields+'<button class="btn" type="submit">'+
    (request?'Send email code':check?'Verify email code':'Reset password')+' '+icon('arrow',18)+'</button></form>'+
    '<p id="seller-status" class="form-status" role="status" aria-live="polite">'+escapeHTML(sellerError)+'</p>'+
    (check?'<p class="access-help">Check your spam folder. You can request another code after one minute.</p>':'')+
    (!request?'<button class="text-link" data-seller-action="recover">Request a new code</button><br>':'')+
    '<button class="text-link" data-seller-action="back-login">Back to sign in</button></section>';
}
function showRecoveryStep(stage,message=''){
  sellerView={stage};sellerError=message;sellerChecked=true;
  renderSellerWorkspace();afterRender();
  (document.getElementById('reset-heading')||document.querySelector('#seller-login-form [name="password"]'))?.focus();
}
async function submitRecovery(form){
  const data=new FormData(form);
  const request=sellerView.stage==='recovery-request',check=sellerView.stage==='recovery-code';
  const code=data.get('code'),password=data.get('password');
  if(!request&&!check&&password!==data.get('confirm')){
    sellerMessage('The passwords don’t match. Enter the same password twice.');
    form.elements.namedItem('confirm').focus();return;
  }
  const buttons=form.closest('section').querySelectorAll('button');
  buttons.forEach(button=>button.disabled=true);
  sellerMessage(request?'Sending your code…':check?'Checking your email code…':'Resetting your password…');
  try{
    const result=await sellerAPI('recovery/'+(request?'request':check?'check':'reset'),request?{}:check?{code}:{code,password});
    form.reset();
    if(!form.isConnected)return;
    const message=result.stage==='password'?'Password changed. Sign in with your new password.'+
      (result.signedOut?'':' Sign-out on other devices could not be confirmed.'):'';
    showRecoveryStep(result.stage,message);
  }catch(error){
    if(!form.isConnected)return;
    if(error.status===401){form.reset();showRecoveryStep('recovery-request',error.message);return;}
    sellerMessage(error.message);
    buttons.forEach(button=>button.disabled=false);
    const field=form.elements.namedItem('code');
    if(field){field.value='';field.focus();}
  }
}
function sellerAuthPanel(){
  const stage=sellerView.stage;
  if(stage.startsWith('recovery-'))return recoveryPanel(stage);
  if(stage==='loading')return '<section class="access-panel"><p role="status">Checking seller access…</p></section>';
  if(stage==='unavailable')return '<section class="access-panel"><h2>Sign-in setup is being completed</h2><p>'+escapeHTML(sellerError||'Secure server configuration is required before seller sign-in opens.')+'</p><button class="btn secondary" data-seller-action="retry">Check again</button></section>';
  const password=stage==='password';
  const enroll=stage==='enroll';
  const verify=stage==='verify-enrollment'||stage==='mfa';
  return '<section class="access-panel seller-signin"><div class="access-symbol">'+icon('lock',26)+'</div><h2>'+(password?'Sign in to your workspace':enroll?'Secure your workspace':'Verify your authenticator')+'</h2><p>'+(password?'Private access for Joel Tracks. Use your seller password, then your authenticator code.':enroll?'Add Joel Tracks to your authenticator app. You’ll need its six-digit code each time you sign in.':'Enter the current six-digit code from your authenticator app.')+'</p>'+(password?'<form id="seller-login-form"><label class="field">Seller email<input type="email" name="email" value="joeltracks2000@gmail.com" autocomplete="username" readonly></label><label class="field">Password<input type="password" name="password" required maxlength="256" autocomplete="current-password"></label><button class="btn" type="submit">Continue '+icon('arrow',18)+'</button></form><jt-login-check></jt-login-check><button type="button" class="text-link" data-seller-action="recover">Forgot password?</button>':enroll?'<button class="btn" data-seller-action="enroll">Set up authenticator '+icon('arrow',18)+'</button>':'')+(stage==='verify-enrollment'?'<div class="seller-setup"><p>In your authenticator, choose <strong>Enter a setup key</strong>. Use account name <strong>Joel Tracks</strong>, choose <strong>Time based</strong>, then enter:</p><code class="seller-setup-key">'+escapeHTML(sellerSetupKey)+'</code><p class="access-help">Keep this key private. Save it securely before continuing.</p></div>':'')+(verify?'<form id="seller-mfa-form"><label class="field">Authenticator code<input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" minlength="6" maxlength="6" required aria-describedby="seller-code-help"></label><p class="access-help" id="seller-code-help">Use the current code, including any leading zeros.</p><button class="btn" type="submit">Open workspace '+icon('arrow',18)+'</button></form>':'')+'<p id="seller-status" class="form-status" role="status" aria-live="polite">'+escapeHTML(sellerError)+'</p>'+(!password?'<button class="text-link" data-seller-action="logout">Cancel and sign out</button>':'')+'</section>';
}
let sellerMenuCompact=false;
function toggleSellerMenu(button){
  const layout=button.closest('.studio-layout');
  sellerMenuCompact=layout.classList.toggle('is-compact');
  button.setAttribute('aria-expanded',String(!sellerMenuCompact));
  button.setAttribute('aria-label',sellerMenuCompact?'Expand menu':'Collapse menu');
}
function sellerDashboard(){
  if(!sellerOverview)return '<section class="access-panel"><p role="status">Loading your dashboard…</p><button class="btn secondary" data-seller-action="retry">Retry</button></section>';
  const label=sellerMenuCompact?'Expand menu':'Collapse menu';
  return '<div class="studio-layout'+(sellerMenuCompact?' is-compact':'')+'">'+
    '<aside class="studio-sidebar"><div class="studio-sidebar-inner">'+
    '<div class="sidebar-navigation-region">'+
    '<button class="seller-menu-toggle" type="button" data-seller-action="toggle-menu" aria-controls="seller-navigation" aria-expanded="'+!sellerMenuCompact+'" aria-label="'+label+'">'+
    icon('right',18)+'</button>'+
    '<nav id="seller-navigation" aria-label="Seller workspace">'+managementNavigation()+'</nav></div>'+
    '<div class="seller-session-info"><div class="seller-identity-details"><div>'+
    '<div class="seller-session-brand"><span class="avatar">'+sellerMark+'</span><strong>Joel Tracks</strong></div>'+
    '<small>joeltracks2000@gmail.com</small><span class="status-pill">Authenticator verified</span></div></div>'+
    '<button class="text-link" data-menu-label="Sign out" data-seller-action="logout">'+icon('logout',18)+'<span>Sign out</span></button></div>'+
    '</div></aside><section class="workspace">'+(route()==='studio-catalog'?sellerLibraryContent():sellerWorkspaceContent())+'</section></div>';
}
function renderSellerWorkspace(){
  if(sellerView.stage==='ready'){nav(sellerDashboard());if(route()==='studio-catalog')uploadFeedback();}
  else nav(page('Seller workspace','Private access for Joel Tracks.',sellerAuthPanel()));
  if(!sellerChecked&&!sellerLoading)loadSeller();
}
async function loadSeller({background=false}={}){
  if(sellerLoading)return;
  sellerLoading=true;const epoch=++sellerLoadEpoch;
  const previousStage=sellerView.stage;
  let redraw=!background;
  try{
    const state=await sellerAPI('session');
    if(epoch!==sellerLoadEpoch)return;
    sellerView=state;sellerChecked=true;sellerError='';sellerLastCheck=Date.now();
    redraw=redraw||state.stage!==previousStage;
    if(state.stage==='ready'&&(!background||!sellerOverview)){sellerOverview=await sellerAPI('overview');await loadSellerManagement();}
    if(state.stage!=='ready'){
      sellerManagement=null;sellerOfferEditing='';sellerOverview=null;sellerBeatData=null;sellerBeatsAttempted=false;sellerEditingId='';resetSellerFileSelection();
      if(uploadRun.active){uploadRun.stopped=true;uploadRun.xhr?.abort();uploadRun.cancelConversion?.();}
    }
  }catch(error){
    if(epoch!==sellerLoadEpoch)return;
    sellerError=error.message;sellerChecked=true;
    if(error.status===401||error.status===403){
      sellerView={stage:'password'};sellerManagement=null;sellerOfferEditing='';sellerOverview=null;sellerSetupKey='';sellerBeatData=null;sellerBeatsAttempted=false;sellerEditingId='';resetSellerFileSelection();redraw=true;
      if(uploadRun.active){uploadRun.stopped=true;uploadRun.xhr?.abort();uploadRun.cancelConversion?.();}
    }else if(background&&previousStage==='ready')sellerMessage('Connection check failed. Your work is still here; saving requires a verified session.');
    else{sellerView={stage:'unavailable'};redraw=true;}
  }finally{sellerLoading=false;if(epoch===sellerLoadEpoch&&redraw&&route().startsWith('studio')){renderSellerWorkspace();afterRender();}}
}
document.addEventListener('submit',async event=>{
  if(event.target.id==='seller-recovery-form'){event.preventDefault();await submitRecovery(event.target);return;}
  if(!['seller-login-form','seller-mfa-form'].includes(event.target.id))return;
  event.preventDefault();const form=event.target,button=form.querySelector('button');
  button.disabled=true;sellerMessage('Verifying…');
  try{
    const data=new FormData(form);
    sellerView=await sellerAPI(form.id==='seller-login-form'?'login':'verify',form.id==='seller-login-form'?{password:data.get('password')}:{code:data.get('code')});
    form.reset();sellerSetupKey='';sellerError='';sellerChecked=true;
    if(sellerView.stage==='ready'){sellerOverview=await sellerAPI('overview');await loadSellerManagement();}
    if(route().startsWith('studio')){renderSellerWorkspace();afterRender();main.focus({preventScroll:true});}
  }catch(error){
    if(!form.isConnected)return;
    sellerMessage(error.message);button.disabled=false;if(error.status===401){form.reset();}
    if(form.id==='seller-login-form')form.nextElementSibling?.restart?.();
  }
});
document.addEventListener('click',async event=>{
  const button=event.target.closest('[data-seller-action]');if(!button)return;
  if(button.dataset.sellerAction==='toggle-menu'){toggleSellerMenu(button);return;}
  button.disabled=true;const action=button.dataset.sellerAction;
  try{
    if(action==='recover'||action==='back-login'){
      if(['recovery-code','recovery-password'].includes(sellerView.stage)){
        await sellerAPI('recovery/cancel',{});
        if(!button.isConnected)return;
      }
      showRecoveryStep(action==='recover'?'recovery-request':'password');return;
    }
    if(action==='retry'){sellerChecked=false;sellerView={stage:'loading'};sellerError='';renderSellerWorkspace();return;}
    if(action==='logout'){
      await sellerAPI('logout',{});sellerLoadEpoch++;sellerView={stage:'password'};sellerManagement=null;sellerOfferEditing='';sellerOverview=null;sellerBeatData=null;sellerBeatsAttempted=false;sellerBeatError='';sellerEditingId='';resetSellerFileSelection();sellerSetupKey='';sellerError='';sellerChecked=true;renderSellerWorkspace();return;
    }
    if(action==='enroll'){
      const data=await sellerAPI('enroll',{});sellerView={stage:data.stage};sellerSetupKey=data.secret;sellerError='';renderSellerWorkspace();document.querySelector('[name="code"]')?.focus();
    }
  }catch(error){sellerMessage(error.message);button.disabled=false;}
});
// Session checks never replace an unchanged editor or discard a selected File.
// Every private API operation still checks the live owner/MFA session on the server.
function recheckSeller(force=false){
  if(!route().startsWith('studio')||sellerLoading)return;
  if(!sellerChecked){renderSellerWorkspace();return;}
  if(sellerView.stage!=='ready')return; // Keep authenticator setup/code entry intact on mobile app switches.
  if(force||Date.now()-sellerLastCheck>30000)return loadSeller({background:sellerView.stage==='ready'});
}
window.addEventListener('hashchange',()=>{
  if(route().startsWith('studio'))recheckSeller();
  else{sellerView={stage:'loading'};sellerOverview=null;sellerSetupKey='';sellerChecked=false;}
});
window.addEventListener('pageshow',event=>{if(event.persisted)recheckSeller(true);});
document.addEventListener('visibilitychange',()=>{if(!document.hidden)return recheckSeller();});
