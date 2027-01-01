// Real seller management. Archived prototype sales/data are never loaded.
let sellerManagement=null,sellerManagementError='',sellerManagementLoading=false;
let sellerMetric='plays',sellerRange=30,sellerCurrency='USD',sellerLicenseEditing='basic',sellerOfferEditing='',sellerPurchaseSearch='';
const managementNav=[['studio','Overview','overview'],['studio-catalog','Beat library & files','disc'],['studio-stats','Analytics','chart'],['studio-seo','SEO','search'],['studio-capacity','Usage','gauge'],['studio-security','Security','lock'],['studio-audience','Audience','mail'],['studio-payments','Payments','wallet'],['studio-offers','Custom offers','inbox'],['studio-feature','Featured beat','star'],['studio-licenses','Licenses','file']];
function managementNavigation(){return managementNav.map(([id,label,mark])=>'<a href="#'+id+'" data-menu-label="'+label+'" '+(route()===id?'aria-current="page"':'')+'>'+icon(mark,18)+'<span>'+label+'</span>'+(['studio-payments','studio-offers'].includes(id)?'<span data-admin-badge="'+(id==='studio-payments'?'payments':'offers')+'">'+managementBadge(id==='studio-payments'?'payments':'offers')+'</span>':'')+'</a>').join('')+'<a href="#store" data-menu-label="View storefront">'+icon('external',18)+'<span>View storefront</span></a>';}
function managementBadge(kind){const count=sellerManagement?.unread?.[kind]||0;return count?'<span class="side-count" aria-label="'+count+' unread">'+count+'</span>':'';}
function managementMoney(cents,currency='USD'){return new Intl.NumberFormat('en-US',{style:'currency',currency}).format(Number(cents||0)/100);}
function managementTable(headings,rows){return rows.length?'<div class="table-wrap"><table><thead><tr>'+headings.map(v=>'<th>'+escapeHTML(v)+'</th>').join('')+'</tr></thead><tbody>'+rows.map(row=>'<tr>'+row.map(cell=>'<td>'+cell+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>':empty('No records yet','Real records will appear here as activity is recorded.');}
function managementStat(label,value,detail,money=false){return '<article><span>'+escapeHTML(label)+metricInfo(label)+'</span><strong data-count="'+Number(value||0)+'"'+(money?' data-money="true"':'')+'>'+(money?cash(value||0):formatCount(value||0))+'</strong><small>'+escapeHTML(detail)+'</small></article>';}
function managementStats(){const d=sellerManagement,usd=(d.paymentGroups||[]).find(p=>p.currency==='USD'&&p.status==='paid');return '<div class="dashboard-stats">'+managementStat('License revenue',(usd?.cents||0)/100,'Paid USD orders',true)+managementStat('Plays',d.totals?.plays,'Recorded playback starts')+managementStat('Licenses sold',(d.salesByBeat||[]).reduce((n,b)=>n+Number(b.count),0),'Paid purchases only')+managementStat('Favorite saves',d.totals?.favorites,'Recorded save actions')+'</div>';}
function managementChart(){
 const label=sellerMetric==='plays'?'Plays':'Paid USD revenue';
 return '<section class="panel seller-analytics-panel" aria-labelledby="seller-overview-chart-title"><div class="panel-heading"><div><h2 id="seller-overview-chart-title">'+label+' over time</h2><p class="access-help">Daily totals in UTC. Today’s total is in progress.</p></div><div class="admin-chart-controls seller-demand-filters" role="group" aria-label="Overview chart settings"><button type="button" class="btn secondary small" data-admin-metric="plays" aria-pressed="'+(sellerMetric==='plays')+'">Plays</button><button type="button" class="btn secondary small" data-admin-metric="cents" aria-pressed="'+(sellerMetric==='cents')+'">Revenue</button><label class="sr-only" for="seller-chart-range">Chart period</label><select id="seller-chart-range"><option value="7" '+(sellerRange===7?'selected':'')+'>7 days</option><option value="30" '+(sellerRange===30?'selected':'')+'>30 days</option></select></div></div>'+
   sellerOverviewPlot(sellerManagement.activity||[],sellerRange,sellerMetric)+'</section>';
}
function managementPlayedBeats(){
 const beats=(sellerManagement.perBeat||[]).filter(beat=>Number(beat.plays)>0)
   .sort((a,b)=>b.plays-a.plays||a.title.localeCompare(b.title));
 return '<section class="panel seller-analytics-panel" aria-labelledby="seller-played-beats-title"><div class="panel-heading"><div><h2 id="seller-played-beats-title">Beats played</h2><p class="access-help">All-time recorded plays by beat.</p></div></div>'+
   (beats.length?managementTable(['Beat','Plays'],beats.map(beat=>[escapeHTML(beat.title),formatCount(beat.plays)])):'<p class="seller-analytics-empty">No plays have been recorded yet.</p>')+'</section>';
}
function managementPayments(){
 const groups=['paid','pending','refunded'].map((status,i)=>({status,color:['var(--accent)','#ffc48a','#bba9ef'][i],cents:Number((sellerManagement.paymentGroups||[]).find(g=>g.currency===sellerCurrency&&g.status===status)?.cents||0)}));
 const total=groups.reduce((n,g)=>n+g.cents,0);let offset=0;
 const arcs=groups.map(g=>{const percent=total?g.cents/total*100:0;const arc='<circle class="payment-arc" cx="90" cy="90" r="65" pathLength="100" fill="none" stroke="'+g.color+'" stroke-width="15" stroke-dasharray="'+percent+' '+(100-percent)+'" stroke-dashoffset="'+(-offset)+'"/>';offset+=percent;return arc;}).join('');
 const payments=(sellerManagement.payments||[]).filter(p=>p.currency===sellerCurrency);
 const tally=(sellerManagement.salesByBeat||[]).filter(b=>Number(b.count)>0&&b.title.toLowerCase().includes(sellerPurchaseSearch.toLowerCase()));
 return '<section class="panel"><h2>Payment status</h2><p class="access-help">Recorded amounts by status. Processing is not connected yet; this is not an available-balance statement.</p><div class="admin-payment-chart"><svg viewBox="0 0 180 180" role="img" aria-label="'+escapeHTML(sellerCurrency)+' payments by status"><circle cx="90" cy="90" r="65" fill="none" stroke="var(--line)" stroke-width="15"/>'+arcs+'<text x="90" y="86" text-anchor="middle" fill="currentColor" font-size="16">'+escapeHTML(managementMoney(total,sellerCurrency))+'</text><text x="90" y="108" text-anchor="middle" fill="currentColor" font-size="11">Recorded amount</text></svg><ul class="admin-payment-legend">'+groups.map(g=>'<li><span><i style="background:'+g.color+'"></i>'+escapeHTML(g.status[0].toUpperCase()+g.status.slice(1))+'</span><strong>'+escapeHTML(managementMoney(g.cents,sellerCurrency))+'</strong></li>').join('')+'</ul></div></section><section class="panel"><h2>Recent transactions</h2>'+managementTable(['Order / beat','Amount','Status'],payments.map(p=>['<strong>'+escapeHTML(p.reference)+'</strong><small class="table-sub">'+(p.items||[]).map(i=>escapeHTML(i.title)+' · '+escapeHTML(i.license)).join('<br>')+'</small>',escapeHTML(managementMoney(p.cents,p.currency)),escapeHTML(p.status)]))+'</section><section class="panel"><div class="panel-heading"><div><h2>Purchases by beat</h2><p class="access-help">At least one paid sale is required. Pending and refunded orders are excluded.</p></div><label class="field">Find a beat<input id="seller-purchase-search" type="search" value="'+escapeHTML(sellerPurchaseSearch)+'"></label></div>'+ (tally.length?managementTable(['Beat','Paid purchases'],tally.map(b=>[escapeHTML(b.title)+(b.id?'':'<small class="table-sub">Older record · no beat ID</small>'),formatCount(b.count)])):empty('No recorded sales match','Only beats with a paid purchase appear here.'))+'</section>';
}
function managementOfferList(){
  return (sellerManagement.offers||[]).map(o=>{
    const open=!o.acceptedAt&&o.status!=='Declined';
    const action=open?'<button class="btn secondary small" type="button" data-admin-action="offer-edit" data-id="'+escapeHTML(o.id)+'">Review &amp; reply</button>':'';
    return '<article class="panel"><div class="panel-heading"><div><span class="subtle-label">'+escapeHTML(o.acceptedAt?'Buyer accepted':o.delivery?'Awaiting buyer acceptance':o.status)+(o.unread?' · New':'')+'</span><h2>'+escapeHTML(o.title)+'</h2><p>'+escapeHTML(o.artist)+' · '+cash(o.price)+'</p></div>'+action+'</div><p class="offer-contact"><span class="subtle-label">Buyer contact email</span><a href="mailto:'+escapeHTML(encodeURIComponent(o.email))+'">'+icon('mail',17)+' '+escapeHTML(o.email)+'</a></p><p class="access-help">Artist publishing: '+(o.publishing===null?'To negotiate':Number(o.publishing)+'%')+' · Artist master: '+(o.master===null?'To negotiate':Number(o.master)+'%')+' · Revision '+Number(o.revision)+'</p><p class="access-help">'+escapeHTML(o.delivery?.join(' + ').toUpperCase())+'</p><p class="admin-prewrap">'+escapeHTML(o.terms)+'</p><small class="admin-reference">'+escapeHTML(o.reference)+'</small></article>';
  }).join('')||empty('No custom offers yet','Submitted offers will appear here with an unread notification.');
}
function managementOfferEditor(){
  const o=(sellerManagement.offers||[]).find(o=>o.id===sellerOfferEditing);
  if(!o)return '';
  const beat=(sellerManagement.catalog||[]).find(b=>b.id===o.beatId);
  const accept='<option value="accept">'+(o.delivery?'Reissue terms for acceptance':'Accept offer')+'</option>';
  const files=['mp3','wav','stems'].map(file=>{
    const available=beat?.fileAvailability?.[file];
    return '<label class="staging-assent"><input name="delivery" type="checkbox" value="'+file+'" '+(available?(o.delivery?.includes(file)?'checked':''):'disabled')+'> '+file.toUpperCase()+(available?'':' · Unavailable')+'</label>';
  }).join('');
  return '<section class="panel"><h2>Reply about '+escapeHTML(o.title)+'</h2>'+
    '<form id="seller-offer-form" data-publication="'+escapeHTML(beat?.publicationVersion)+'" data-id="'+escapeHTML(o.id)+'" data-version="'+o.revision+'">'+
    '<p class="offer-contact"><span class="subtle-label">Buyer contact email · '+escapeHTML(o.artist)+'</span><a href="mailto:'+escapeHTML(encodeURIComponent(o.email))+'">'+icon('mail',17)+' '+escapeHTML(o.email)+'</a></p>'+
    '<p class="access-help">A private link lets the buyer review and accept these terms. A new proposal replaces the previous link.</p>'+
    '<div class="field-grid"><label class="field">Decision<select required name="decision"><option value="">Choose a response</option>'+accept+'<option value="counter">Propose new terms</option><option value="decline">Decline offer</option></select></label>'+
    '<label class="field">Price (USD)<input readonly name="price" type="number" min="0.01" max="1000000" step=".01" required value="'+o.price+'"></label>'+
    ['publishing','master'].map(k=>'<label class="field">Artist '+k+' share (%)<input readonly name="'+k+'" type="number" min="0" max="100" step=".01" placeholder="Open to negotiation" value="'+(o[k]??'')+'"></label>').join('')+
    '</div><div class="offer-contract" hidden><fieldset><legend>Files included</legend>'+files+'</fieldset>'+
    '<p class="access-help">Previous message</p><p class="admin-prewrap">'+escapeHTML(o.terms)+'</p>'+
    '<label class="field">Full custom license terms<textarea name="terms" rows="9" maxlength="4000">'+escapeHTML(o.delivery?o.terms:'')+'</textarea></label>'+
    '<p class="access-help">These are the full terms for the buyer’s contract. The beat, price, files and splits are added automatically. No standard tier text is included.</p></div>'+
    '<div class="offer-actions"><button class="btn" type="submit" disabled>Email decision</button><button class="text-link" type="button" data-admin-action="offer-close">Cancel</button></div><p class="form-status" role="status" id="seller-offer-status"></p></form></section>';
}
document.addEventListener('change',event=>{
  const select=event.target;
  if(select.form?.id!=='seller-offer-form'||select.name!=='decision')return;
  const form=select.form;
  const issuing=['counter','accept'].includes(select.value);
  form.querySelector('.offer-contract').hidden=!issuing;
  form.elements.terms.required=issuing;
  form.querySelectorAll('input[type=number]').forEach(field=>{
    field.readOnly=select.value!=='counter'&&field.defaultValue!=='';
    field.required=issuing;
    if(field.readOnly)field.value=field.defaultValue;
  });
  const button=form.querySelector('[type="submit"]');
  button.disabled=!select.value;
  button.textContent=({accept:'Accept and email buyer',counter:'Email new terms',decline:'Decline and email buyer',confirm:'Confirm and email buyer'})[select.value]||'Email decision';
});
function managementFeature(){
  const settings=sellerManagement.settings.feature;
  const catalog=sellerManagement.catalog||[];
  const selectBeat=(field,label,placeholder)=>'<label class="field" data-slot>'+label+'<select name="'+field+'">'+
    '<option value="">'+placeholder+'</option>'+catalog.map(beat=>'<option value="'+escapeHTML(beat.id)+'"'+
    (beat.id===settings[field]?' selected':'')+'>'+escapeHTML(beat.title)+'</option>').join('')+'</select></label>';
  return '<section class="panel"><h2>Storefront spotlights</h2><form id="seller-feature-form" data-version="'+settings.version+'">'+
    selectBeat('beatId','Featured beat','Newest published beat')+
    '<label class="field">Featured slide label<select name="label">'+['Featured beat','Beat of the month','Top played','Top seller']
      .map(label=>'<option '+(label===settings.label?'selected':'')+'>'+label+'</option>').join('')+'</select></label>'+
    selectBeat('topPlayedId','Top played','Choose a published beat')+
    selectBeat('bestSellerId','Best seller','Choose a published beat')+
    '<p class="access-help">You choose the beats for all three slides. The hero cycles their cover artwork when at least two distinct covers are available, and uses other published covers when needed.</p>'+
    '<button class="btn" type="submit">Save spotlights</button><p id="seller-feature-status" role="status" class="form-status"></p></form></section>';
}
function managementLicenses(){
 const settings=sellerManagement.settings.licenses,t=settings[sellerLicenseEditing]||settings.basic,custom=t.id==='custom';
 const number=(name,label,max,min=0)=>'<label class="field">'+label+'<input name="'+name+'" type="number" min="'+min+'" max="'+max+'" step=".01" required value="'+t[name]+'"></label>';
 return '<div class="tabs" aria-label="License tiers">'+Object.values(settings).map(item=>'<button class="tab" type="button" data-admin-license="'+item.id+'" aria-pressed="'+(item.id===t.id)+'">'+escapeHTML(item.name)+'</button>').join('')+'</div><section class="panel"><h2>'+escapeHTML(t.name)+'</h2><p class="access-help">Draft version '+t.version+'. Saving updates the storefront pricing and terms. Contract drafts need review by a qualified lawyer in the applicable jurisdiction. Custom licenses remain offer based.</p><form id="seller-license-form" data-id="'+t.id+'" data-version="'+t.version+'"><div class="field-grid">'+(custom?'':number('price','Price (USD)',1000000,.01)+'<fieldset class="wide delivery-options"><legend>Delivery files</legend>'+['mp3','wav','stems'].map(k=>'<label><input type="checkbox" name="delivery" value="'+k+'" '+(t.delivery.includes(k)?'checked':'')+'> '+k.toUpperCase()+'</label>').join('')+'</fieldset>'+number('publishing','Artist publishing share (%)',100)+number('major','Major-label artist master share (%)',100)+number('indie','Smaller indie artist master share (%)',100)+'<p class="access-help wide">JT receives the remainder of each split.</p>')+[['grant','Grant and permitted uses'],['limits','Duration, territory and limits'],['terms','Additional terms']].map(([k,label])=>'<label class="field wide">'+label+'<textarea name="'+k+'" maxlength="4000" rows="6">'+escapeHTML(t[k])+'</textarea></label>').join('')+'</div><button class="btn" type="submit">Save license settings</button><p id="seller-license-status" class="form-status" role="status"></p></form></section>';
}
function managementLiveContent(){
 if(route()==='studio-payments')return managementPayments();
 if(route()==='studio-offers')return managementOfferList();
 if(route()==='studio-stats')return managementStats()+sellerTrendPanel()+sellerSearchDemandPanel()+sellerBeatActivityPanel();
 return managementStats()+managementChart()+managementPlayedBeats()+'<section class="panel"><h2>Recent orders</h2>'+managementTable(['Order','Amount','Status'],(sellerManagement.payments||[]).slice(0,5).map(p=>[escapeHTML(p.reference),escapeHTML(managementMoney(p.cents,p.currency)),escapeHTML(p.status)]))+'</section>';
}
function sellerWorkspaceContent(){
 const routeId=route(),title=managementNav.find(([id])=>id===routeId)?.[1]||'Overview';
 const heading='<div class="seller-page-heading"><div class="page-title"><p class="section-label">Your workspace</p><h1>'+title+'</h1><p>Private seller tools · saved records</p></div>'+(routeId==='studio'?'<a class="btn" href="#studio-catalog" data-upload-action="open-new">'+icon('upload',18)+' Upload a beat</a>':'<button class="btn secondary" data-admin-action="refresh" type="button">Refresh records</button>')+'</div>';
 if(routeId==='studio-security')return heading+'<seller-security></seller-security>';
 if(routeId==='studio-capacity')return heading+'<seller-capacity></seller-capacity>';
 if(routeId==='studio-seo')return heading+'<seller-seo></seller-seo>';
 if(routeId==='studio-audience')return heading+sellerAudiencePanel();
 if(!sellerManagement)return heading+'<section class="panel"><p role="status">'+escapeHTML(sellerManagementError||'Loading management tools…')+'</p><button class="btn secondary" type="button" data-admin-action="refresh">Retry</button></section>';
 if(routeId==='studio-feature')return heading+managementFeature();
 if(routeId==='studio-licenses')return heading+managementLicenses();
 const currencies=[...new Set(['USD',...(sellerManagement.paymentGroups||[]).map(g=>g.currency)])];
 return heading+(routeId==='studio-payments'?'<div class="admin-report-tools"><label class="field">Report currency<select id="seller-currency">'+currencies.map(c=>'<option '+(c===sellerCurrency?'selected':'')+'>'+escapeHTML(c)+'</option>').join('')+'</select></label><button type="button" class="text-link" data-admin-action="seen" data-kind="payments">Mark sale notifications as read</button></div>':routeId==='studio-offers'?'<p>Offer price and splits are proposals, not completed purchases.</p><button class="text-link" type="button" data-admin-action="seen" data-kind="offers">Mark offers as read</button>'+managementOfferEditor():'')+'<div id="seller-live-report">'+managementLiveContent()+'</div><p role="status" class="form-status" id="seller-management-status">'+escapeHTML(sellerManagementError)+'</p>';
}
async function loadSellerManagement({render=false}={}){
 if(sellerManagementLoading||sellerView.stage!=='ready')return;sellerManagementLoading=true;
 try{const data=await sellerAPI('dashboard'),changed=JSON.stringify(data)!==JSON.stringify(sellerManagement);
  if(sellerManagement&&route().startsWith('studio')){
    for(const [key,label] of [['payments','payment'],['offers','offer']]){
      const delta=(data.unread?.[key]||0)-(sellerManagement.unread?.[key]||0);
      if(delta>0)announce(delta+' new '+label+(delta===1?'':'s'));
    }
  }
  sellerManagement=data;sellerManagementError='';if(data.settings&&typeof applyStoreSettings==='function')applyStoreSettings(data.settings);
  if(route()==='studio-stats'&&(render||changed)&&refreshSellerAnalytics()){
    const status=document.getElementById('seller-management-status');if(status)status.textContent='';
  }
  else if(render&&route().startsWith('studio')&&route()!=='studio-catalog'){renderSellerWorkspace();afterRender();}
  else if(changed&&!sellerOfferEditing){const report=document.getElementById('seller-live-report');if(report){report.innerHTML=managementLiveContent();afterRender();}}
  if(route()==='studio-stats'){
    void loadSellerSearchDemand({quiet:!render});
    void loadSellerBeatTrends({quiet:!render});
  }
  document.querySelectorAll('[data-admin-badge]').forEach(el=>el.innerHTML=managementBadge(el.dataset.adminBadge));
 }catch(error){sellerManagementError=error.message;if(error.status===401||error.status===403)throw error;const status=document.getElementById('seller-management-status');if(status)status.textContent=error.message;}
 finally{sellerManagementLoading=false;}
}
document.addEventListener('click',async event=>{
 const button=event.target.closest('[data-admin-action],[data-admin-license],[data-admin-metric]');if(!button)return;
 if(button.dataset.adminLicense){sellerLicenseEditing=button.dataset.adminLicense;renderSellerWorkspace();return;}
 if(button.dataset.adminMetric){
  if(sellerMetric===button.dataset.adminMetric)return;
  sellerMetric=button.dataset.adminMetric;
  renderSellerWorkspace();afterRender();
  document.querySelector('[data-admin-metric][aria-pressed="true"]')?.focus({preventScroll:true});
  return;
 }
 const action=button.dataset.adminAction;
 try{
  if(action==='refresh'){await loadSellerManagement({render:true});return;}
  if(action==='offer-edit'){sellerOfferEditing=button.dataset.id;renderSellerWorkspace();
    const form=document.getElementById('seller-offer-form');
    form?.scrollIntoView({block:'start'});form?.elements.decision.focus({preventScroll:true});return;}
  if(action==='offer-close'){sellerOfferEditing='';renderSellerWorkspace();return;}
  if(action==='seen'){await sellerAPI('seen',{kind:button.dataset.kind});await loadSellerManagement({render:true});}
 }catch(error){sellerMessage(error.message);}
});
document.addEventListener('change',event=>{const el=event.target;if(el.id==='seller-currency'){sellerCurrency=el.value;renderSellerWorkspace();afterRender();}if(el.id==='seller-chart-range'){sellerRange=Number(el.value);renderSellerWorkspace();afterRender();document.getElementById(el.id)?.focus({preventScroll:true});}});
document.addEventListener('input',event=>{if(event.target.id==='seller-purchase-search'){sellerPurchaseSearch=event.target.value;const report=document.getElementById('seller-live-report');if(report){const start=event.target.selectionStart;report.innerHTML=managementPayments();const input=document.getElementById('seller-purchase-search');input?.focus({preventScroll:true});input?.setSelectionRange(start,start);}}});
document.addEventListener('submit',async event=>{
 const form=event.target;if(!['seller-feature-form','seller-license-form','seller-offer-form'].includes(form.id))return;event.preventDefault();const data=new FormData(form),button=form.querySelector('[type="submit"]'),status=form.querySelector('[role="status"]');button.disabled=true;status.classList.remove('confirmed');status.textContent='Saving…';
 try{const number=k=>Number(data.get(k)),optional=k=>data.get(k)===''?null:number(k);let path,body;
  if(form.id==='seller-feature-form'){path='settings/feature';body={beatId:data.get('beatId'),topPlayedId:data.get('topPlayedId'),bestSellerId:data.get('bestSellerId'),label:data.get('label'),version:Number(form.dataset.version)};}
  else if(form.id==='seller-license-form'){path='settings/license';body={id:form.dataset.id,version:Number(form.dataset.version),price:number('price'),publishing:number('publishing'),major:number('major'),indie:number('indie'),delivery:data.getAll('delivery'),grant:data.get('grant'),limits:data.get('limits'),terms:data.get('terms')};}
  else{path='offers/'+form.dataset.id;body={revision:Number(form.dataset.version),price:number('price'),publishing:optional('publishing'),master:optional('master'),decision:data.get('decision'),terms:data.get('terms'),delivery:data.getAll('delivery'),publicationVersion:form.dataset.publication};
    if(body.decision!=='decline'&&!body.delivery.length){status.textContent='Select at least one available file.';return;}
    status.textContent='Saving and emailing the buyer…';form.querySelectorAll('input:enabled,textarea,select,button').forEach(el=>{el.dataset.sending='';el.disabled=true;});}
  const result=await sellerAPI(path,body);if(result.version)form.dataset.version=result.version;if(result.revision)form.dataset.version=result.revision;
  if(form.id==='seller-offer-form'){
    const offer=sellerManagement.offers.find(o=>o.id===form.dataset.id);
    if(offer)Object.assign(offer,body.decision==='decline'?{}:{price:body.price,publishing:body.publishing,master:body.master,terms:body.terms,delivery:body.delivery},{status:result.status,revision:result.revision,unread:false});
    if(sellerOfferEditing===form.dataset.id)sellerOfferEditing='';
    if(route()==='studio-offers'){
      renderSellerWorkspace();
      const report=document.getElementById('seller-live-report');
      const notice=document.createElement('p');
      notice.className='form-status';notice.setAttribute('role','status');
      report.before(notice);
      notice.textContent=(result.status==='Declined'?'Declined':'Awaiting buyer acceptance')+'. '+(result.delivery==='submitted'?'Gmail accepted the email to '+offer.email+'.':'Decision saved. Email delivery is unconfirmed. Check Gmail Sent before contacting '+offer.email+' directly.');
      notice.scrollIntoView({block:'nearest'});
    }
    await loadSellerManagement();return;
  }
  await loadSellerManagement();status.textContent='Saved.';if(form.id==='seller-feature-form'){confirmAction(status);announce('Spotlights saved.');}if(typeof refreshPublishedCatalog==='function'&&form.id!=='seller-offer-form')await refreshPublishedCatalog();
 }catch(error){status.textContent=error.message;}finally{button.disabled=false;if(form.id==='seller-offer-form')form.querySelectorAll('[data-sending]').forEach(el=>{delete el.dataset.sending;el.disabled=false;});}
});
// Only changed reporting panels refresh. Upload, license and negotiation forms are never polled/redrawn.
setInterval(()=>{if(!document.hidden&&!document.activeElement?.matches('input,select,textarea')&&sellerView.stage==='ready'&&['studio','studio-stats','studio-payments','studio-offers'].includes(route())&&!sellerOfferEditing)loadSellerManagement().catch(()=>{sellerChecked=false;loadSeller();});},30000);
