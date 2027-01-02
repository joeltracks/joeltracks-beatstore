
const $ = (selector, parent=document) => parent.querySelector(selector);
const $$ = (selector, parent=document) => [...parent.querySelectorAll(selector)];
const main = $('#main');
const modal = $('#modal');
const audio = $('#audio');
const dollars = new Intl.NumberFormat('en-US', {style:'currency',currency:'USD',minimumFractionDigits:0,maximumFractionDigits:2});
const dollarsWithCents = new Intl.NumberFormat('en-US', {style:'currency',currency:'USD',minimumFractionDigits:2,maximumFractionDigits:2});
const cash = amount => (Number.isInteger(Number(amount))?dollars:dollarsWithCents).format(amount);
const remainingShare = percent => Math.round((100-percent)*100)/100;
const clock = seconds => {
  const value = Math.max(0,Math.floor(Number(seconds)||0));
  return Math.floor(value/60)+':'+String(value%60).padStart(2,'0');
};
const escapeHTML = value => String(value??'').replace(/[&<>"']/g, ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
function read(key, fallback) {
  try {return JSON.parse(localStorage.getItem('jt:store:'+key)) ?? fallback;} catch {return fallback;}
}
function save(key, value) {
  if(key==='cart'){
    value=value.filter(item=>item.tierId!=='custom');
    if(typeof updateCartReminder==='function')updateCartReminder(value);
  }
  try {localStorage.setItem('jt:store:'+key,JSON.stringify(value));}
  catch {announce('Browser storage is unavailable. Changes apply to this session.');}
}
let favorites = new Set(read('favorites',[]));
let cart = read('cart',[]);
let offers = [];
let metrics = {};
let featureSettings = read('feature',{beatId:'',label:'Featured beat'});
let recordedSales = [];
let seenEvents = read('seen-events',{offers:[],payments:[]});
let pendingSellerRefresh = false;
hydrateLicenses(read('license-settings',{}));
let tracks = [];
let typePages=[];
const activeTypePage=()=>typePages.find(item=>item.path===location.pathname);
function typeTracks(collection){
  return collection.ids.map(beat).filter(track=>track?.status==='Published');
}
function typeLinks(list,library=false){
  if(!list.length)return '';
  const heading=library?'Browse by sound, era &amp; tempo':list.some(item=>item.kind)?'Explore beat collections':'Explore type beats';
  return '<nav class="type-links'+(library?' shell':'')+'" aria-label="'+heading+'"><h2>'+heading+'</h2><div>'+
    list.map(item=>'<a class="text-link" data-type-page href="'+escapeHTML(item.path)+'">'+escapeHTML(item.heading)+icon('arrow',16)+'</a>').join('')+'</div></nav>';
}
function showTypePage(){
  const collection=activeTypePage();
  const back='<a class="text-link" href="/#beat-catalog" data-back-to-library>'+icon('back',17)+' Back to beats</a>';
  if(!collection)return nav(empty('Collection unavailable','Browse the beat library for more instrumentals.','<a href="#store">Browse beats</a>'));
  const list=typeTracks(collection);
  const similar=typePages.filter(item=>item!==collection&&item.ids.some(id=>collection.ids.includes(id)));
  nav('<div class="shell collection-back">'+back+'</div>'+page(escapeHTML(collection.heading),escapeHTML(collection.description),trackList(list)+typeLinks(similar)));
}
let sourceURL = '';
let activeTrack = '';
let playSequence = 0;
let focusedBeforeDialog;

let query = '';
const collectionPaths=new Map([['All beats','/beats'],['R&B Beats','/rnb-beats'],['Afro Beats','/afro-beats'],['Trap Beats','/trap-beats']]);
const collectionName=()=>[...collectionPaths].find(([,path])=>path===location.pathname)?.[0];
let genre = collectionName()||'All beats';
let tag = '';
let sorting = 'newest';
let shown = 12;
const compactCatalog=matchMedia('(max-width:900px)');
let catalogFiltersOpen=false;
let agreementsReviewed = false;
const offerStatuses = ['Offer received','Counter offered','Terms agreed','Declined'];
const publicPageTitles = new Map([
  ['licenses','Beat licenses'],['faqs','Frequently asked questions'],['blog','Blog'],
  ['contacts','Contact'],['privacy','Privacy policy'],['terms','Terms and conditions']
]);
const storeTitle='R&B, Afro and Trap Beats for Sale | Joel Tracks';
const storefrontBase='https://www.joeltracks.com';
const initialPath=location.pathname;
let renderedPath=initialPath;
const initialDescription=document.querySelector('meta[name="description"]').content;
function setCollectionURL(name){
  if(!collectionPaths.has(name)||location.pathname==='/access')return;
  history.replaceState(history.state,'',collectionPaths.get(name));
  renderedPath=location.pathname;
  updateSearchHead('store');
}
let writingRoom;
function updateSearchHead(current){
  const guide=current.startsWith('article-')?writingRoom?.guides.find(g=>g.slug===current.slice(8)):null;
  if(current.startsWith('article-')&&!writingRoom)return;
  const track=current.startsWith('beat-')?beat(current.slice(5)):null;
  if(current.startsWith('beat-')&&!track&&catalogStatus==='loading')return;
  const collection=current==='type-beats'?activeTypePage():null;
  const section=current==='store'?collectionName():null;
  const label=publicPageTitles.get(current);
  const path=guide?'/blog/'+guide.slug:collection?.path||track?.seo?.path||(track?'/?beat='+track.id:section?collectionPaths.get(section):current==='store'?'/':label?'/?page='+current:null);
  if(track?.seo&&!location.search.includes('paymentReference')&&location.pathname!=='/access'&&
      (location.hash||location.pathname!==path))history.replaceState(history.state,'',path);
  if(path!==initialPath)document.getElementById('page-schema')?.remove();
  let canonical=document.querySelector('link[rel="canonical"]');
  if(!path){
    canonical?.remove();
    document.title=storeTitle;
    return;
  }
  if(!canonical){
    canonical=document.createElement('link');
    canonical.rel='canonical';
    document.head.append(canonical);
  }
  canonical.href=storefrontBase+path;
  document.title=guide?guide.title+' | Joel Tracks':collection?.title||track?.seo?.title||(label?label+' | Joel Tracks':section?(section==='All beats'?'Beats':section)+' for Sale | Joel Tracks':storeTitle);
  const summary=guide?.description||collection?.description||track?.seo?.description||(section&&initialPath===path?initialDescription:section?'Listen to '+section+' by Joel Tracks. Preview full beats and compare licenses.':label?label+' from Joel Tracks.':'Browse and preview R&B, Afro and Trap beats from Joel Tracks.');
  const image=track?.artworkUrl?new URL(track.artworkUrl,location.origin).href:storefrontBase+'/assets/branding/cut-angle/social-card.jpg';
  for(const [key,value] of Object.entries({description:summary,'og:type':guide?'article':'website','og:title':document.title,'og:description':summary,'og:url':canonical.href,'og:image':image,'twitter:image':image,'og:image:alt':track?'Cover artwork for '+track.title:'Joel Tracks'})){
    const meta=document.querySelector('meta[name="'+key+'"],meta[property="'+key+'"]');
    if(meta)meta.content=value;
  }
}
const route = () => {
  const path=location.hash.slice(1);
  if(!path&&location.pathname.startsWith('/blog/'))return 'article-'+location.pathname.slice(6);
  if(!path&&activeTypePage())return 'type-beats';
  if(!path&&location.pathname.startsWith('/beats/'))return 'beat-'+expandBeatId(location.pathname.slice(-22));
  if(!path&&location.pathname==='/'){
    const params=new URLSearchParams(location.search);
    const id=params.get('beat'),page=params.get('page');
    if(id&&/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(id))return 'beat-'+id.toLowerCase();
    if(publicPageTitles.has(page))return page;
  }
  if(path.startsWith('b/'))return 'beat-'+expandBeatId(path.slice(2));
  return path==='beat-catalog'?'store':path||'store';
};
const beat = id => tracks.find(item=>item.id===id);
function licenseBenefit(item){
  if(item.id==='custom')return 'Agree on files, price and rights.';
  if(item.delivery.includes('stems'))return 'Mix individual instruments.';
  if(item.delivery.includes('wav'))return 'Record with lossless audio.';
  return 'Start writing and recording.';
}
let openPicker;
function finishPicker(outcome){
  if(!openPicker)return;
  if(outcome==='dismissed')globalThis.jtEvent?.('license_picker_dismissed',openPicker);
  openPicker=undefined;
}
function trackBulkUnlock(before){
  const {rate,count}=cartPricing();
  if(rate>before)globalThis.jtEvent?.('bulk_discount_unlocked',{discount_rate:rate,item_count:count});
}
const tier = id => tiers.find(item=>item.id===id);
function cartLicense(item) {
  const license=tier(item.tierId);
  if(item.tierId!=='custom')return license;
  const offer=offers.find(offer=>offer.id===item.offerId&&offer.revision===item.revision&&offer.status==='Terms agreed');
  return offer?{...license,price:offer.price,files:offer.delivery.join(' + ').toUpperCase(),offer}:null;
}
function available(track, tierId) {
  return licenseAvailability(track,tier(tierId)).enabled;
}
const cartRows = () => cart.filter(item=>{
  const track=beat(item.beatId);
  if(item.tierId==='custom'){
    const proposal=cartLicense(item)?.offer;
    return proposal&&proposal.beatId===track?.id&&track.publicationVersion===proposal.publicationVersion&&proposal.acceptedAt&&!proposal.ordered;
  }
  return track?.status==='Published' && available(track,item.tierId) && cartLicense(item)?.price;
});
const cartPricing = (rows=cartRows()) => calculateBulkDeal(rows.map(item=>cartLicense(item).price));
const total = () => cartPricing().totalCents/100;
function removeUnavailableCartItems() {
  const valid=cartRows();
  if(valid.length===cart.length)return;
  cart=valid;
  save('cart',cart);
  agreementsReviewed=false;
  announce('Unavailable licenses were removed from your cart. Choose another available license.');
}
audio.volume = read('volume',.75);
let dbPromise;
function database() {
  if (!dbPromise) dbPromise = new Promise((resolve,reject)=>{
    const request = indexedDB.open('jt-prototype',1);
    request.onupgradeneeded=()=>request.result.createObjectStore('beats',{keyPath:'id'});
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error);
  });
  return dbPromise;
}
async function localBeats() {
  const db = await database();
  return new Promise((resolve,reject)=>{
    const request = db.transaction('beats').objectStore('beats').getAll();
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error);
  });
}
async function storeBeat(track) {
  const db = await database();
  return new Promise((resolve,reject)=>{
    const transaction = db.transaction('beats','readwrite');
    transaction.objectStore('beats').put(track);
    transaction.oncomplete=resolve;
    transaction.onerror=()=>reject(transaction.error);
    transaction.onabort=()=>reject(transaction.error);
  });
}
const thumbnails = new Map();
function artURL(track) {
  const artwork=track.files?.cover;
  if (artwork instanceof Blob && artwork.size>0 && !thumbnails.has(artwork)) thumbnails.set(artwork,URL.createObjectURL(artwork));
  return escapeHTML(thumbnails.get(artwork) || track.artworkUrl || '/assets/branding/cut-angle/favicon.svg');
}
function cover(track, large=false) {
  const src=artURL(track);
  const small=/^\/api\/media\/[a-f0-9-]+\/[a-f0-9-]+\/artwork$/.test(src)?src+'?size=160':src;
  return '<img loading="lazy" decoding="async" class="cover'+(large?' large':'')+'" src="'+small+'" alt="" width="'+(large?53:40)+'" height="'+(large?53:40)+'">';
}
function buttonIcon(name,label,action,id='',pressed) {
  return '<button class="icon-btn" type="button" data-action="'+action+'" data-id="'+escapeHTML(id)+'" aria-label="'+escapeHTML(label)+'" title="'+escapeHTML(label)+'"'+(pressed===undefined?'':' aria-pressed="'+pressed+'"')+'>'+icon(name)+'</button>';
}
function announce(text) {
  storeNotice(text);
}
function metric(id, type, delta=1) {
  metrics[id] ||= {};
  metrics[id][type] = Math.max(0,(metrics[id][type]||0)+delta);
}
function nav(html) {main.innerHTML=html;}
function editBeat(id) {openBeatEditor(id);}
function renderRoute(change=false) {
  const studioHost=location.origin==='https://studio.joeltracks.com';
  const storeHost=[storefrontBase,'https://joeltracks.vercel.app'].includes(location.origin);
  if(studioHost&&!location.hash)history.replaceState(history.state,'','#studio');
  if(storeHost&&location.hash.startsWith('#studio')){
    location.replace('https://studio.joeltracks.com/'+location.hash);
    return;
  }
  if(studioHost&&!location.hash.startsWith('#studio')){
    location.replace('https://www.joeltracks.com/'+location.hash);
    return;
  }
  if (change) categoryTransition?.skipTransition();
  if(/^#cart-(restore|unsubscribe)=/.test(location.hash))captureCartLink();
  if(location.hash.startsWith('#offer='))capturePrivateOffer();
  if(/^#welcome-(?:confirm|unsubscribe)=/.test(location.hash))captureWelcomePreference();
  const legacyCookieLink=location.hash==='#cookies';
  if(legacyCookieLink)history.replaceState(history.state,'','#store');
  const beatTransition=prepareBeatTransition(route());
  pendingSellerRefresh=false;
  const current=route();
  if(!studioHost)updateSearchHead(current);
  renderedPath=location.pathname;
  renderHeader();
  if(current==='type-beats')showTypePage();
  else if (current==='favorites') showFavorites();
  else if(current==='cart-link')showCartLink();
  else if (current==='cart') showCart();
  else if (current==='checkout') showCheckout();
  else if (current==='licenses') showLicenses();
  else if (current==='purchases'||current==='purchases-confirm') showPurchases();
  else if (current==='offers') showBuyerOffers();
  else if (current==='welcome-email') showWelcomePreference();
  else if (current==='contacts') showContacts();
  else if (current==='privacy') showPrivacyPolicy();
  else if (current==='terms') showStoreTerms();
  else if (current==='faqs') showFaqs();
  else if (current==='blog') showBlog();
  else if (current.startsWith('article-')) showArticle(current.slice(8));
  else if (current.startsWith('beat-')) showBeatPage(current.slice(5));
  else if (current.startsWith('studio')) showStudio(current);
  else showStore();
  if (current.startsWith('studio')) audio.pause();
  renderPlayer();
  syncPlayButtons();
  afterRender();
  if(location.hash==='#beat-catalog')focusBeatCatalog();
  else if(change) {
    window.scrollTo({top:0,behavior:'instant'});
    main.focus({preventScroll:true});
  }
  finishBeatTransition(beatTransition);
  if(legacyCookieLink)openCookieSettings(main,true);
}
function page(title, subtitle, body) {
  return '<section class="shell page"><div class="page-title"><h1>'+title+'</h1>'+(subtitle?'<p>'+subtitle+'</p>':'')+'</div>'+body+'</section>';
}
function empty(title, detail, action='') {
  return '<div class="empty"><h3>'+title+'</h3><p>'+detail+'</p>'+action+'</div>';
}
function matchingTracks() {
  let list=tracks.filter(item=>item.status==='Published');
  return list.filter(track=>{
    const terms=query.toLowerCase().replace(/\btype[ -]?beats?\b/g,' ').trim().split(/\s+/).filter(Boolean);
    const haystack=[track.title,track.genre,...track.tags,track.seo?.style].join(' ').toLowerCase();
    return (genre==='All beats'||track.genre===genre) && (!tag||track.tags.includes(tag)) && terms.every(term=>haystack.includes(term));
  }).sort((a,b)=> sorting==='title'?a.title.localeCompare(b.title):sorting==='bpm'?a.bpm-b.bpm:b.created-a.created);
}
function tagButton(label) {
  return '<button type="button" class="tag" data-action="tag" data-id="'+escapeHTML(label)+'" aria-pressed="'+(tag===label)+'">#'+escapeHTML(label)+'</button>';
}
function showFavorites() {
  const list=tracks.filter(item=>favorites.has(item.id)&&item.status==='Published');
  nav(page('Favorites','Beats saved in this browser.',list.length?trackList(list):empty('No favorites yet','Tap the heart beside a beat to save it here.','<a class="btn" href="#store">Browse beats</a>')));
}
function showOffer(id) {
  const track=beat(id);
  if(!track)return;
  showDialog('Make a custom offer',escapeHTML(track.title)+' · Propose a price and artist shares. JT would receive the remainder of each split.',
    '<form id="offer-form" data-id="'+escapeHTML(id)+'" class="field-grid"><label class="field">Artist / label name<input name="party" required maxlength="100" placeholder="Demo Artist"></label><label class="field">Offer price (USD)<input type="number" name="price" min="0.01" step=".01" required></label><label class="field">Artist publishing share (%)<input type="number" name="publishing" min="0" max="100" step=".01" required value="50"></label><label class="field">Artist master share (%)<input type="number" name="master" min="0" max="100" step=".01" required></label><label class="field wide">Notes about your release<textarea name="notes" rows="3" maxlength="500"></textarea></label><div class="field wide modal-actions"><button class="btn" type="submit">Save demo offer '+icon('arrow',18)+'</button></div></form><p class="demo-note">Offers are saved to the local Seller demo. No message is sent.</p>');
}
function changeCart(id,tierId) {
  const track=beat(id);
  if(!track||!tier(tierId)?.price||!available(track,tierId))return;
  const previous=cart.find(item=>item.beatId===id);
  const priorRate=cartPricing().rate;
  const cartOrigin=captureCartOrigin(id);
  cart=cart.filter(item=>item.beatId!==id);
  cart.push({beatId:id,tierId});
  save('cart',cart);
  globalThis.jtEvent?.(previous?'license_changed':'beat_added_to_cart',{beat_id:id,tier:tierId,item_count:cartRows().length});
  finishPicker('added');
  trackBulkUnlock(priorRate);
  if(!previous)metric(id,'cart');
  if(!previous&&typeof recordStoreAction==='function')recordStoreAction(id,'cart');
  agreementsReviewed=false;
  modal.close();
  renderRoute();
  const selector=focusedBeforeDialog?.classList.contains('spotlight-buy')?'.spotlight-buy':focusedBeforeDialog?.closest('.track')?'.add-beat':focusedBeforeDialog?.closest('.cart-row')?'[data-action="change"]':'[data-action="choose"]';
  const focusTarget=$(selector+'[data-id="'+CSS.escape(id)+'"]') || $('[data-beat-cart]') || $('.cart-link');
  focusTarget?.focus({preventScroll:true});
  announce((previous?'License updated in your cart.':'Added to your cart.')+(cartPricing().rate?' '+cartPricing().rate+'% bulk discount applied.':''));
  if(!previous)document.dispatchEvent(new CustomEvent('jt:cart-add',{detail:cartOrigin}));
}
const buyer={name:''};
function agreementList() {
  const pricing=cartPricing();
  return cartRows().map((item,index)=>{
    const track=beat(item.beatId);
    const license=cartLicense(item);
    const offer=license.offer;
    const major='Major-label: '+license.major+'% artist / '+remainingShare(license.major)+'% JT.';
    const indie='Smaller indie: '+license.indie+'% artist / '+remainingShare(license.indie)+'% JT.';
    const allocation=major+' '+indie;
    const details=[
      ['Seller','JT / Joel Tracks (legal contracting name pending)'],
      ['Buyer',offer?.party||buyer.name.trim()||'Pending'],
      ['Beat',track.title+' · '+track.id],
      ...(pricing.rate?[['Listed license fee',cash(pricing.items[index].priceCents/100)+' USD'],['Bulk discount',pricing.rate+'% · −'+cash(pricing.items[index].discountCents/100)+' USD']]:[]),
      ['License fee',cash(pricing.items[index].totalCents/100)+' USD'],
      ['Files',offer?'Delivery list pending confirmation':license.files],
      ['Publishing split',(offer?offer.publishing+'% artist / '+remainingShare(offer.publishing)+'% JT':license.publishing+'% artist / '+remainingShare(license.publishing)+'% JT')+' on the new composition. Registration and administration pending.'],
      ['Master royalty split',offer?offer.master+'% artist / '+remainingShare(offer.master)+'% JT. Revenue basis pending.':allocation+' Eligibility and revenue basis pending.'],
      ...(offer?[['Offer reference',offer.id+' · Revision '+offer.revision],['Negotiation notes',offer.terms||'None recorded']]:[]),
      ['Grant and uses',license.grant||'Pending scope, exclusivity, release, performance, video, sync, monetization and transfer rights.'],
      ['Duration and limits',license.limits||'Pending term, territory, stream and download caps, and any upgrade rules.'],
      ['Additional terms',license.terms||'Pending credits, sample clearance, Content ID, royalty reporting, termination, governing law and dispute terms.'],
      ['Record','Prototype draft v'+license.version+' · effective date, order reference and assent pending.']
    ];
    return '<details class="agreement" '+(index===0?'open':'')+'><summary>'+escapeHTML(track.title)+' · '+license.name+'</summary><div class="agreement-body"><p>Draft for review. This agreement would cover the license of the beat listed below for the stated fee. The parties must confirm the grant, remaining terms and delivery conditions before any license takes effect.</p><dl>'+details.map(([label,value])=>'<dt>'+label+'</dt><dd>'+escapeHTML(value)+'</dd>').join('')+'</dl></div></details>';
  }).join('');
}
function syncPlayButtons() {
  const playing=!audio.paused && !!sourceURL;
  const toggle=$('.main-play');
  if(toggle && toggle.dataset.playing!==String(playing)){
    toggle.dataset.playing=String(playing);
    toggle.innerHTML=icon(playing?'playerPause':'playerPlay',24);
    toggle.setAttribute('aria-label',playing?'Pause current beat':'Play current beat');
  }
  $$('.track').forEach(row=>{
    const current=row.dataset.track===activeTrack && Boolean(sourceURL);
    row.classList.toggle('active',current);
    const control=$('.play-row',row);
    if(control.dataset.playing===String(current&&playing))return;
    control.dataset.playing=String(current&&playing);
    const title=beat(row.dataset.track)?.title||'beat';
    $('.cover-play-overlay',control).innerHTML=icon(current&&playing?'pause':'play',18);
    control.setAttribute('aria-label',(current&&playing?'Pause ':'Play ')+title);
  });
  for(const preview of $$('.feature-play,.showcase-play,.related-beat-art [data-action="play"]')){
    const isPlaying=preview.dataset.id===activeTrack&&playing;
    if(preview.dataset.playing===String(isPlaying))continue;
    preview.dataset.playing=String(isPlaying);
    preview.innerHTML=icon(isPlaying?'pause':'play',24);
    const label=(isPlaying?'Pause ':'Play ')+beat(preview.dataset.id).title;
    preview.setAttribute('aria-label',label);
    if(preview.hasAttribute('title'))preview.title=label;
  }
  const detailPlay=$('[data-beat-preview]');
  if(detailPlay){
    const isPlaying=detailPlay.dataset.id===activeTrack&&playing;
    detailPlay.innerHTML=icon(isPlaying?'pause':'play',18)+'<span>'+(isPlaying?'Pause beat':'Play beat')+'</span>';
    detailPlay.setAttribute('aria-label',(isPlaying?'Pause ':'Play ')+beat(detailPlay.dataset.id).title);
  }
}
async function playBeat(id, force=false) {
  const track=beat(id);
  if(!track)return;
  if(!force && activeTrack===id && sourceURL) {
    if(audio.paused) {
      try {await audio.play();}
      catch {announce('Could not play this audio.');}
    } else audio.pause();
    return;
  }
  const upload=track.files.preview||track.files.mp3||track.files.wav;
  if(!upload&&!track.demo){announce('This beat has no preview file.');return;}
  const sequence=++playSequence;
  try {
    const nextURL=upload?URL.createObjectURL(upload):renderDemoAudio(track);
    audio.pause();
    if(sourceURL)URL.revokeObjectURL(sourceURL);
    sourceURL=nextURL;
    activeTrack=id;
    audio.src=sourceURL;
    renderPlayer();
    await audio.play();
    if(sequence===playSequence)metric(id,'plays');
  } catch {
    if(sequence===playSequence)announce('Could not play this audio. Try an MP3 or PCM WAV file.');
  }
}
audio.addEventListener('play',syncPlayButtons);
audio.addEventListener('pause',syncPlayButtons);
audio.addEventListener('ended',syncPlayButtons);
audio.addEventListener('timeupdate',updateProgress);
audio.addEventListener('loadedmetadata',updateProgress);
function table(headers,rows){
  return '<div class="table-scroll" tabindex="0" role="region" aria-label="Seller data"><table class="data-table"><thead><tr>'+headers.map(item=>'<th scope="col">'+item+'</th>').join('')+'</tr></thead><tbody>'+rows.map(row=>'<tr>'+row.map(cell=>'<td>'+cell+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>';
}
function sellerOffers() {
  if(!offers.length)return empty('No custom offers','Save a Custom license offer on any beat to try negotiating here.');
  return offers.slice().reverse().map(item=>{
    const amounts='Artist publishing '+item.publishing+'% · Artist master '+item.master+'%';
    return '<article class="panel negotiation"><h2>'+escapeHTML(item.trackTitle)+' · '+cash(item.price)+'</h2><p>'+escapeHTML(item.party)+' · '+amounts+' · <span class="status-pill">'+escapeHTML(item.status)+'</span></p>'+
      (item.notes?'<p>'+escapeHTML(item.notes)+'</p>':'')+'<button class="btn secondary small" data-action="negotiate" data-id="'+escapeHTML(item.id)+'">Edit offer terms</button></article>';
  }).join('');
}
function negotiate(id) {
  const item=offers.find(offer=>offer.id===id);
  if(!item)return;
  const num=(key,label,max,min=0)=>'<label class="field">'+label+'<input type="number" name="'+key+'" min="'+min+'" '+(max?'max="'+max+'" ':'')+'step=".01" required value="'+item[key]+'"></label>';
  showDialog('Update custom offer',escapeHTML(item.trackTitle)+' · '+escapeHTML(item.party),
    '<form id="negotiate-form" data-id="'+escapeHTML(id)+'" class="field-grid">'+num('price','Offer price (USD)',null,.01)+
    '<label class="field">Offer status<select name="status">'+offerStatuses.map(status=>'<option '+(item.status===status?'selected':'')+'>'+status+'</option>').join('')+'</select></label>'+
    num('publishing','Artist publishing share (%)',100)+num('master','Artist master share (%)',100)+
    '<label class="field wide">Terms or counteroffer notes<textarea name="terms" rows="3" maxlength="800">'+escapeHTML(item.terms||'')+'</textarea></label><div class="field wide modal-actions"><button class="btn" type="submit">Save offer update</button></div></form><p class="demo-note">Terms agreed is a simulated status for reviewing the checkout flow.</p>');
}
function showBuyerOffers(){
  const content=offers.length?offers.slice().reverse().map(item=>'<article class="panel negotiation"><h2>'+escapeHTML(item.trackTitle)+' · '+cash(item.price)+'</h2><p><span class="status-pill">'+escapeHTML(item.status)+'</span></p><p>Artist publishing '+item.publishing+'% · Artist master '+item.master+'%'+(item.terms?' · '+escapeHTML(item.terms):'')+'</p>'+
    (item.status==='Terms agreed'&&beat(item.beatId)?.status==='Published'?'<button class="btn small" data-action="add-custom" data-id="'+escapeHTML(item.id)+'">Add agreed offer to cart</button>':'')+'</article>').join(''):
  empty('No offers yet','Choose Custom License on a beat to make an offer.','<a class="btn" href="#store">Browse beats</a>');
  nav(page('Custom offers','Demo offer status and your latest price and splits.',content));
}
const audioProbe=document.createElement('audio');
function durationFor(file) {
  return new Promise(resolve=>{
    const probe=audioProbe.cloneNode();
    const url=URL.createObjectURL(file);
    const timer=setTimeout(()=>finish(0),3500);
    function finish(value) {
      clearTimeout(timer);
      probe.onloadedmetadata=null;
      probe.onerror=null;
      probe.removeAttribute('src');
      URL.revokeObjectURL(url);
      resolve(value);
    }
    probe.onloadedmetadata=()=>finish(Number.isFinite(probe.duration)?Math.round(probe.duration):0);
    probe.onerror=()=>finish(0);
    probe.src=url;
  });
}
async function submitBeat(form, data) {
  const original=beat(form.dataset.id);
  const files={...original?.files};
  for(const field of ['preview','mp3','wav','stems','cover']){
    const file=data.get(field);
    if(file?.size)files[field]=file;
  }
  const status=data.get('status');
  const preview=files.preview||files.mp3||files.wav;
  const error=$('#beat-error',form);
  const submit=$('[type="submit"]',form);
  const title=data.get('title').trim();
  if(!title){error.textContent='Enter a beat title.';return;}
  if(status==='Published'&&!preview&&!original?.demo){
    error.textContent='Add a preview, MP3 or WAV file before showing a local beat in the store.';return;
  }
  submit.disabled=true;
  submit.textContent='Saving…';
  try {
    const duration=preview?await durationFor(preview):original?.duration||0;
    if(preview&&!duration){
      error.textContent='The preview could not be read. Choose a valid MP3 or PCM WAV file.';
      return;
    }
    const track={
      id:original?.id||'local-'+(crypto.randomUUID?.()||Date.now()),title,genre:data.get('genre'),bpm:Number(data.get('bpm')),
      key:data.get('key').trim(),tags:[...new Set(data.get('tags').split(',').map(tag=>tag.trim().replace(/^#+/,'').toLowerCase()).filter(Boolean))],
      cover:original?.cover||3,seed:original?.seed||1,created:original?.created||Date.now(),files,status,duration,demo:original?.demo&&!preview
    };
    await storeBeat(track);
    tracks=tracks.filter(item=>item.id!==track.id).concat(track);
    removeUnavailableCartItems();
    if(track.id===activeTrack&&sourceURL){
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      URL.revokeObjectURL(sourceURL);
      sourceURL='';
    }
    modal.close();
    renderRoute();
    ($('[data-action="edit"][data-id="'+CSS.escape(track.id)+'"]')||$('[data-action="edit"]'))?.focus({preventScroll:true});
    announce('Beat saved in this browser.');
  } catch {
    error.textContent='Browser storage could not save these files. Try a smaller file or free up browser storage.';
  } finally {
    submit.disabled=false;
    submit.textContent='Save beat';
  }
}
let coverPreviewURL='';
modal.addEventListener('close',()=>{
  if(!modal.open)finishPicker('dismissed');
  modal.classList.remove('beat-editor-dialog');
  if(focusedBeforeDialog?.isConnected)focusedBeforeDialog.focus();
  if(coverPreviewURL)URL.revokeObjectURL(coverPreviewURL);
  coverPreviewURL='';
  if(pendingSellerRefresh)renderRoute();
});
function clearFilters() {
  transitionBeatCategory('All beats', () => {
    query='';tag='';genre='All beats';setCollectionURL(genre);shown=12;
    if($('#search'))$('#search').value='';
    renderCatalog();
    $('#search')?.focus();
  });
}
function saveOffer(form,data,isCounter) {
  const values={price:Number(data.get('price')),publishing:Number(data.get('publishing')),master:Number(data.get('master'))};
  if(isCounter){
    const current=offers.find(item=>item.id===form.dataset.id);
    cart=cart.filter(item=>item.offerId!==current.id);
    save('cart',cart);
    Object.assign(current,values,{status:data.get('status'),terms:data.get('terms').trim(),revision:current.revision+1});
    agreementsReviewed=false;
    save('offers',offers);
    modal.close();
    renderRoute();
    $('[data-action="negotiate"][data-id="'+CSS.escape(current.id)+'"]')?.focus({preventScroll:true});
    announce('Offer updated in this browser.');
    return;
  }
  const track=beat(form.dataset.id);
  if(!data.get('party').trim()){
    const name=form.elements.party;
    name.setCustomValidity('Enter an artist or label name.');
    name.reportValidity();
    name.addEventListener('input',()=>name.setCustomValidity(''),{once:true});
    return;
  }
  offers.push({id:'offer-'+(crypto.randomUUID?.()||Date.now()),beatId:track.id,trackTitle:track.title,
    ...values,party:data.get('party').trim(),notes:data.get('notes').trim(),status:offerStatuses[0],revision:1});
  save('offers',offers);
  modal.close();
  location.hash='offers';
  announce('Custom offer saved in this browser.');
}
function refreshAgreements() {
  const agreements=$('#agreements');
  if(!agreements)return;
  const open=$$('details',agreements).map(el=>el.open);
  agreements.innerHTML=agreementList();
  $$('details',agreements).forEach((el,index)=>el.open=open[index]??index===0);
  agreementsReviewed=false;
  $('#reviewed').checked=false;
  $('#finish-review').disabled=true;
}
document.addEventListener('submit',event=>{
  const form=event.target;
  if(form.id==='contact-form'){
    event.preventDefault();
    const draft=Object.fromEntries(new FormData(form));
    save('contact-draft',draft);
    $('#contact-status').textContent='Enquiry draft saved in this browser.';
    return;
  }
  if(!['offer-form','negotiate-form','beat-form'].includes(form.id))return;
  event.preventDefault();
  const data=new FormData(form);
  if(form.id==='beat-form')submitBeat(form,data);
  else saveOffer(form,data,form.id==='negotiate-form');
});
// Native range controls can drop :active during a touch drag.
let seekRelease;
function showTouchSeek(event){
  const slider=event.target;
  if(slider.id!=='seek')return;
  clearTimeout(seekRelease);
  slider.classList.add('touch-seeking');
  if(event.type!=='touchstart'){
    seekRelease=setTimeout(()=>slider.classList.remove('touch-seeking'),450);
  }
}
for(const type of ['touchstart','touchend','touchcancel']){
  document.addEventListener(type,showTouchSeek,{passive:true});
}
document.addEventListener('input',event=>{
  const el=event.target;
  if(el.id==='studio-search'){studioQuery=el.value;$('#studio-library-results').innerHTML=libraryTable();}
  if(el.id==='search'){query=el.value;shown=12;renderCatalog();}
  if(el.id==='seek'){audio.currentTime=Number(el.value);updateProgress();}
  if(el.id==='volume'){
    audio.volume=Number(el.value);
    audio.muted=false;
    save('volume',audio.volume);
    updateMute();
  }
  if(el.id==='buyer-name'){buyer.name=el.value;refreshAgreements();}
});
document.addEventListener('change',event=>{
  const el=event.target;
  if(el.type==='file'&&el.files?.[0]&&el.closest('.upload-field')){
    const caption=$('small',el.closest('.upload-field'));
    if(caption)caption.textContent=el.files[0].name;
  }
  if(el.id==='studio-status'){studioStatus=el.value;$('#studio-library-results').innerHTML=libraryTable();}
  if(el.id==='dashboard-range'){dashboardRange=el.value;showStudio(route());afterRender();}
  if(el.name==='selected-license'){
    if(openPicker){
      openPicker.tier=el.value;
      globalThis.jtEvent?.('license_tier_selected',{...openPicker});
    }
    $('#license-price').textContent=cash(tier(el.value).price);
    $('#license-add').dataset.tier=el.value;
  }
  if(el.id==='sort'){sorting=el.value;shown=12;renderCatalog();}
  if(el.id==='reviewed'){agreementsReviewed=el.checked;$('#finish-review').disabled=!el.checked;}
  if(el.form?.id==='beat-form' && el.name==='cover' && el.files?.[0]){
    const preview=el.form.querySelector('#cover-preview');
    if(!preview)return;
    if(coverPreviewURL)URL.revokeObjectURL(coverPreviewURL);
    coverPreviewURL=URL.createObjectURL(el.files[0]);
    preview.innerHTML='<div class="file-preview"><img class="cover large" alt="" src="'+escapeHTML(coverPreviewURL)+'"><span>'+escapeHTML(el.files[0].name)+'</span></div>';
  }
});
function updateMute(){
  const control=$('[data-action="mute"]');
  if(!control)return;
  control.innerHTML=icon(audio.muted?'mute':'volume');
  control.setAttribute('aria-label',audio.muted?'Unmute':'Mute');
  control.title=audio.muted?'Unmute':'Mute';
}
function toggleFavorite(id, button) {
  const exists=favorites.has(id);
  if(exists)favorites.delete(id);
  else favorites.add(id);
  metric(id,'favorites',exists?-1:1);
  globalThis.jtEvent?.(exists?'beat_unfavorited':'beat_favorited',{beat_id:id});
  save('favorites',[...favorites]);
  syncPublicBeatFavorite(id,!exists);
  if(route()==='favorites') {
    showFavorites();
    ($('[data-action="favorite"]')||main)?.focus({preventScroll:true});
  }
  $$('[data-action="favorite"]').filter(control=>control.dataset.id===id).forEach(control=>{
    control.setAttribute('aria-pressed',String(!exists));
    const label=(exists?'Favorite ':'Remove from favorites: ')+beat(id).title;
    control.setAttribute('aria-label',label);
    control.title=label;
  });
  renderHeader();
}
function addCustom(id){
  const offer=offers.find(item=>item.id===id);
  if(!offer||offer.status!=='Terms agreed')return;
  const exists=cart.some(item=>item.beatId===offer.beatId);
  const cartOrigin=captureCartOrigin(offer.beatId);
  cart=cart.filter(item=>item.beatId!==offer.beatId);
  cart.push({beatId:offer.beatId,tierId:'custom',offerId:id,revision:offer.revision});
  if(!exists)globalThis.jtEvent?.('beat_added_to_cart',{beat_id:offer.beatId,tier:'custom',item_count:cartRows().length});
  if(!exists)metric(offer.beatId,'cart');
  save('cart',cart);
  agreementsReviewed=false;
  location.hash='cart';
  announce('Agreed demo offer added to cart.');
  if(!exists)requestAnimationFrame(()=>document.dispatchEvent(new CustomEvent('jt:cart-add',{detail:cartOrigin})));
}
document.addEventListener('click',event=>{
  const back=event.target.closest('a[data-back-to-library]');
  if(!back||event.defaultPrevented||event.button!==0||event.metaKey||event.ctrlKey||event.altKey||event.shiftKey)return;
  event.preventDefault();
  const steps=history.state?.jtLibrarySteps;
  if(Number.isSafeInteger(steps)&&steps>0&&steps<history.length){
    history.go(-steps);
    return;
  }
  // A shared collection URL has no previous library entry in this tab.
  history.pushState(null,'',back.href);
  renderRoute(true);
});
document.addEventListener('click',event=>{
  const link=event.target.closest('a[data-type-page],a[data-guide],.article-page a');
  if(!link||event.defaultPrevented||event.button!==0||event.metaKey||event.ctrlKey||event.altKey||event.shiftKey)return;
  if(link.origin!==location.origin)return;
  if(!typePages.some(item=>item.path===link.pathname)&&
     !writingRoom?.guides.some(item=>'/blog/'+item.slug===link.pathname)&&
     !(link.pathname==='/'&&publicPageTitles.has(new URL(link.href).searchParams.get('page'))))return;
  event.preventDefault();
  const steps=route()==='store'?1:route()==='type-beats'&&history.state?.jtLibrarySteps?history.state.jtLibrarySteps+1:0;
  history.pushState(steps&&link.hasAttribute('data-type-page')?{jtLibrarySteps:steps}:null,'',link.pathname+link.search);
  renderRoute(true);
});
document.addEventListener('click',event=>{
  const button=event.target.closest('[data-action]');
  if(!button)return;
  const {action,id='',tier:tierId}=button.dataset;
  switch(action){
    case 'menu': {
      const menu=$('#mobile-navigation');
      const open=menu.hidden;
      menu.hidden=!open;
      button.setAttribute('aria-expanded',String(open));
      button.setAttribute('aria-label',open?'Close navigation':'Open navigation');
      if(open&&!matchMedia('(prefers-reduced-motion: reduce)').matches)menu.animate([{opacity:0,transform:'translateY(-8px)'},{opacity:1,transform:'none'}],{duration:200,easing:'ease-out'});
      break;
    }
    case 'chart-metric':
      if(chartMetric===id)break;
      chartMetric=id;
      $('.main-chart').outerHTML=sampleChartPanel();
      afterRender();
      $('.metric-switch [aria-pressed="true"]').focus({preventScroll:true});
      break;
    case 'clear-library':studioQuery='';studioStatus='All';showStudio(route());break;
    case 'browse': {
      const catalog=$('#beat-catalog');
      catalog.scrollIntoView({block:'start',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
      $('#search').focus({preventScroll:true});
      break;
    }
    case 'play':playBeat(id);break;
    case 'previous':playAdjacent(-1);break;
    case 'next':playAdjacent(1);break;
    case 'share-beat':shareBeat(id);break;
    case 'beat-actions':openBeatActions(button,id);break;
    case 'queue-next':
    case 'queue-add': {
      if (modal.open) modal.close();
      closeBeatActions(true);
      const track=beat(id);
      if(!playableBeat(track)){announce('This beat’s preview is unavailable.');break;}
      if(action==='queue-next'){
        beatPlaylist.playNext(id);
        renderPlayer();
        announce(track.title+' will play next.');
        break;
      }
      const added=beatPlaylist.add(id);
      renderPlayer();
      announce(added?track.title+' added to the queue.':track.title+' is already in the queue.');
      break;
    }
    case 'show-queue':showPlayQueue();break;
    case 'queue-remove':beatPlaylist.remove(id);renderPlayer();break;
    case 'shuffle':
      beatPlaylist.toggleShuffle(activeTrack);
      renderPlayer();
      announce(beatPlaylist.shuffle?'Shuffle on.':'Shuffle off.');
      break;
    case 'repeat':
      beatPlaylist.cycleRepeat();
      renderPlayer();
      announce({off:'Repeat off.',all:'Repeating the playlist.',one:'Repeating this beat.'}[beatPlaylist.repeat]);
      break;
    case 'mute':audio.muted=!audio.muted;updateMute();break;
    case 'favorite':toggleFavorite(id,button);break;
    case 'genre':
      transitionBeatCategory(id, () => {
        genre=id;setCollectionURL(id);shown=12;renderCatalog();
        $('#categories [aria-pressed="true"]').focus({preventScroll:true});
      });
      break;
    case 'tag':
      tag=tag===id?'':id;shown=12;
      if(route()!=='store')location.hash='store';
      else {
        renderCatalog();
        const focus=$('#catalog-tags [data-id="'+CSS.escape(id)+'"]')||$('#search');
        focus?.focus({preventScroll:true});
      }
      break;
    case 'more': {
      const start=shown;shown+=12;renderCatalog();
      $$('.track')[start]?.querySelector('.play-row')?.focus();
      break;
    }
    case 'clear':clearFilters();break;
    case 'choose':case 'change': {
      const source=button.closest('#player')?'player':action==='change'?'cart':'catalog';
      if(source==='player')globalThis.jtEvent?.('player_license_clicked',{beat_id:id});
      showOptions(id,source);
      break;
    }
    case 'close':modal.close();break;
    case 'close-beat':closeBeatPage();break;
    case 'add':changeCart(id,tierId);break;
    case 'add-custom':addCustom(id);break;
    case 'offer':
      if(openPicker){
        globalThis.jtEvent?.('license_tier_selected',{...openPicker,tier:'custom'});
        finishPicker('offer');
      }
      showOffer(id);break;
    case 'remove': {
      const removal=rememberRemoval(id);
      cart=cart.filter(item=>item.beatId!==id);save('cart',cart);
      globalThis.jtEvent?.('beat_removed_from_cart',{beat_id:id,item_count:cartRows().length});
      agreementsReviewed=false;renderRoute();
      ($((button.classList.contains('spotlight-buy')?'.spotlight-buy':'.add-beat')+'[data-id="'+CSS.escape(id)+'"]')||$('[data-beat-cart]')||$('[data-action="remove"]')||$('.page .btn'))?.focus({preventScroll:true});removal();break;
    }
    case 'edit':editBeat(id);break;
    case 'negotiate':negotiate(id);break;
    case 'finish':
      if(!agreementsReviewed)return;
      showDialog('Demo review complete','You can return to the store or keep exploring the cart.','<p class="demo-note">This review is a prototype interaction. It creates no order, signature, charge or license activation.</p><div class="modal-actions"><button class="btn secondary" data-action="close">Back to review</button><a class="btn" href="#store">Back to beats '+icon('arrow',17)+'</a></div>');
      break;
  }
});
document.addEventListener('keydown',event=>{
  if(event.key!=='Escape')return;
  const menu=$('#mobile-navigation');
  if(menu&&!menu.hidden){
    menu.hidden=true;
    const trigger=$('[data-action="menu"]');
    trigger.setAttribute('aria-expanded','false');
    trigger.setAttribute('aria-label','Open navigation');
    trigger.focus();
  }
});
// Only same-path fragment changes can rely on hashchange. Crossing from a
// clean beat, collection or guide URL to /#store or /#blog fires popstate alone.
window.addEventListener('popstate',()=>{
  if(location.hash&&location.pathname===renderedPath)return;
  if(route()==='store')genre=collectionName()||'All beats';
  closeBeatActions();
  if(modal.open)modal.close();
  renderRoute(true);
});
window.addEventListener('hashchange',event=>{
  if(!location.hash)return;
  if(route()==='main'){
    history.replaceState(history.state,'',event.oldURL);
    main.focus();
    return;
  }
  if(location.pathname.startsWith('/beats/')||location.pathname.startsWith('/blog/')||collectionName()){
    history.replaceState(history.state,'','/'+location.hash);
  }
  if(location.hash&&location.pathname==='/'&&/^\?(beat|page)=[^&]+$/.test(location.search)){
    history.replaceState(history.state,'','/'+location.hash);
  }
  oldRoute=location.hash||'#store';
  closeBeatActions();
  if(modal.open)modal.close();
  if(route()!=='checkout')agreementsReviewed=false;
  renderRoute(true);
});
compactCatalog.addEventListener('change',()=>{
  const panel=$('#catalog-refinements');
  if(panel)panel.open=!compactCatalog.matches||catalogFiltersOpen;
});
let oldRoute=location.hash||'#store';
// launch.js initializes the public catalog and order-access flow.
