// Customer beat pages and local visual cart feedback; no purchase integrations.
let previousBeatRoute='';
let beatReturn={hash:'#store',scroll:0,id:''};
let beatReturnPending=false;
let clickedArtwork;

let cartFlight;
let cartFlightAnimation;
const favoriteCountRequests=new Map();
const pendingFavoritePrefix='jt:store:favorite-pending:';
const prefersQuietMotion=()=>matchMedia('(prefers-reduced-motion: reduce)').matches;

function beatPageLink(track){
  return '<a href="'+escapeHTML(track.seo?.path||'#beat-'+encodeURIComponent(track.id))+'" data-beat-link="'+escapeHTML(track.id)+'" aria-label="View '+escapeHTML(track.title)+' beat details">'+escapeHTML(track.title)+'</a>';
}
function showBeatFavoriteCount(id,count){
  const counter=main.querySelector('[data-beat-favorite-count="'+CSS.escape(id)+'"]');
  if(!counter)return;
  const available=Number.isSafeInteger(count)&&count>=0;
  counter.dataset.count=available?String(count):'';
  const number=available?formatCount(count):'—';
  counter.firstElementChild.textContent=number;
  counter.lastElementChild.textContent=available?number+(count===1?' favorite':' favorites'):'Favorite count unavailable';
}

function queueBeatFavoriteRequest(id,send,write=false){
  const path='beats/'+encodeURIComponent(id)+'/favorite';
  const report=(count,failed)=>{
    if(favoriteCountRequests.get(id)!==request)return;
    favoriteCountRequests.delete(id);
    showBeatFavoriteCount(id,count);
    if(failed&&write)announce('Your favorites were updated on this device. The public count could not sync.');
  };
  const previous=favoriteCountRequests.get(id)||Promise.resolve();
  const request=previous.then(()=>send(path)).then(result=>report(result?.count,false),()=>report(null,true));
  favoriteCountRequests.set(id,request);
}

function pendingBeatFavorite(id){
  try{return localStorage.getItem(pendingFavoritePrefix+id);}catch{return null;}
}

function sendPendingBeatFavorite(id){
  queueBeatFavoriteRequest(id,path=>{
    const send=async()=>{
      const pending=pendingBeatFavorite(id);
      if(pending!=='true'&&pending!=='false')return accessAPI(path);
      const liked=pending==='true';
      const storageKey='jt:store:favorite-key:'+id;
      let browserKey=localStorage.getItem(storageKey);
      if(!/^[a-f0-9]{64}$/.test(browserKey||'')&&liked){
        browserKey=Array.from(crypto.getRandomValues(new Uint8Array(32)),byte=>byte.toString(16).padStart(2,'0')).join('');
        localStorage.setItem(storageKey,browserKey);
      }
      const result=await accessAPI(path,/^[a-f0-9]{64}$/.test(browserKey||'')?{browserKey,liked}:undefined);
      if(pendingBeatFavorite(id)===pending)localStorage.removeItem(pendingFavoritePrefix+id);
      return result;
    };
    return navigator.locks?navigator.locks.request('jt:favorite:'+id,send):send();
  },true);
}

function syncPublicBeatFavorite(id,liked){
  const counter=main.querySelector('[data-beat-favorite-count="'+CSS.escape(id)+'"]');
  if(counter?.dataset.count){
    showBeatFavoriteCount(id,Math.max(0,Number(counter.dataset.count)+(liked?1:-1)));
  }
  try{
    localStorage.setItem(pendingFavoritePrefix+id,String(liked));
    sendPendingBeatFavorite(id);
  }catch{announce('This browser could not save your public favorite.');}
}

window.addEventListener('online',()=>{
  try{
    for(const key of Object.keys(localStorage)){
      if(!key.startsWith(pendingFavoritePrefix))continue;
      sendPendingBeatFavorite(key.slice(pendingFavoritePrefix.length));
    }
  }catch{/* Browsers with storage disabled keep the existing in-memory favorites. */}
});
function beatLicenseAction(tierId, cartTier){
  if(tierId==='custom')return {action:'offer',symbol:'arrow',label:'Make an offer'};
  if(tierId===cartTier)return {action:'remove',symbol:'x',label:'Remove from cart'};
  return {action:'add',symbol:'plus',label:cartTier?'Update cart':'Add to cart'};
}
function beatLicensePicker(track){
  const cartTier=cartRows().find(row=>row.beatId===track.id)?.tierId||'';
  const selected=cartTier||tiers.find(item=>item.price&&available(track,item.id))?.id||'custom';
  const action=beatLicenseAction(selected,cartTier);
  const choices=tiers.map(item=>{
    const custom=item.id==='custom';
    const enabled=custom||available(track,item.id);
    return '<label class="beat-tier'+(enabled?'':' is-unavailable')+'">'+
      '<input type="radio" name="beat-license" value="'+escapeHTML(item.id)+'"'+
        (item.id===selected?' checked':'')+(enabled?'':' disabled')+'>'+
      '<span class="beat-tier-name">'+escapeHTML(item.name)+'</span>'+
      '<strong>'+escapeHTML(custom?'By offer':cash(item.price))+'</strong>'+
      '<span class="beat-tier-files">'+escapeHTML((custom?'By agreement':item.files)+(enabled?' · '+licenseBenefit(item):''))+'</span>'+
      (enabled?'':'<span class="beat-tier-files">Unavailable · missing '+escapeHTML(missingLicenseFiles(track,item))+'</span>')+
      '</label>';
  }).join('');
  return '<section class="beat-purchase-panel" aria-labelledby="beat-license-title" data-cart-tier="'+escapeHTML(cartTier)+'">'+
    '<div class="beat-license-heading"><h2 id="beat-license-title">Choose your license</h2>'+
    '<a href="#cart" class="text-link">View cart '+icon('cart',16)+'</a></div>'+
    '<fieldset class="beat-tier-grid" aria-labelledby="beat-license-title">'+choices+'</fieldset>'+
    '<button type="button" class="btn secondary beat-license-action" data-beat-cart data-action="'+action.action+
      '" data-id="'+escapeHTML(track.id)+'" data-tier="'+escapeHTML(selected)+'">'+
      '<span>'+icon(action.symbol,18)+action.label+'</span></button></section>';
}
document.addEventListener('change',event=>{
  const input=event.target;
  if(!input.matches('.beat-tier input[name="beat-license"]:checked'))return;
  const picker=input.closest('.beat-purchase-panel');
  const button=picker.querySelector('[data-beat-cart]');
  const action=beatLicenseAction(input.value,picker.dataset.cartTier);
  globalThis.jtEvent?.('license_tier_selected',{beat_id:button.dataset.id,tier:input.value,source:'beat'});
  button.dataset.action=action.action;
  button.dataset.tier=input.value;
  button.firstElementChild.innerHTML=icon(action.symbol,18)+action.label;
});

function relatedBeatCards(track){
  const related=track.relatedIds?track.relatedIds.map(beat).filter(Boolean):tracks.filter(item=>item.id!==track.id&&item.status==='Published'&&item.genre===track.genre).slice(0,3);
  if(!related.length)return '';
  const cards=related.map(item=>{
    const prices=tiers.filter(tier=>tier.price&&available(item,tier.id)).map(tier=>tier.price);
    const price=prices.length?'From '+cash(Math.min(...prices)):'By offer';
    return '<li class="related-beat"><div class="related-beat-art">'+
      '<img src="'+artURL(item)+'" alt="" width="320" height="320" loading="lazy" decoding="async">'+
      buttonIcon('play','Play '+item.title,'play',item.id)+'</div>'+
      '<div class="related-beat-info"><div><h3>'+beatPageLink(item)+'</h3><p>'+escapeHTML(item.bpm)+' BPM'+
      (item.key?' · '+escapeHTML(item.key):'')+'</p></div>'+
      '<div class="related-beat-buy"><span>'+escapeHTML(price)+'</span>'+
      buttonIcon('cart','Choose a license for '+item.title,'choose',item.id)+'</div></div></li>';
  });
  return '<section class="related-beats" aria-labelledby="related-beats-title"><h2 id="related-beats-title">Related beats</h2>'+
    '<ul class="related-beat-grid" role="list">'+cards.join('')+'</ul></section>';
}

// Keep playback running when following the genre link from a beat page.
document.addEventListener('click',event=>{
  const link=event.target.closest('a[data-beat-genre]');
  if(!link||event.defaultPrevented||event.button!==0||event.metaKey||event.ctrlKey||event.altKey||event.shiftKey)return;
  const name=link.dataset.beatGenre;
  if(collectionPaths.get(name)!==link.pathname)return;
  event.preventDefault();
  query='';tag='';genre=name;shown=12;
  history.pushState(null,'',link.pathname);
  renderRoute(true);
});

function showBeatPage(encodedId){
  let id;
  try{id=decodeURIComponent(encodedId);}catch{id='';}
  const track=beat(id);
  if(!track||track.status!=='Published'){
    nav(page('Beat unavailable','',empty('This beat is not available','Return to the store to find another beat.','<a class="btn" href="#store">Browse beats</a>')));
    return;
  }
  if(!document.querySelector('.beat-page [data-beat-cart][data-id="'+CSS.escape(id)+'"]'))
    globalThis.jtEvent?.('license_picker_opened',{beat_id:id,source:'beat'});
  const genrePath=track.seo?.subtitle && collectionPaths.get(track.genre);
  const label=escapeHTML(track.genre);
  const genreLabel=genrePath?'<a href="'+genrePath+'" data-beat-genre="'+label+'">'+label+'</a>':label;
  nav('<section class="shell page beat-page" aria-labelledby="beat-title">'+
    '<div class="beat-page-top"><a href="'+escapeHTML(beatReturn.hash)+'" class="text-link" data-action="close-beat">'+icon('back',17)+' Back to beats</a>'+
    '<button type="button" class="icon-btn beat-page-close" data-action="close-beat" aria-label="Close beat details" title="Close beat details">'+icon('x',23)+'</button></div>'+
    '<div class="beat-overview"><div class="beat-summary">'+
    '<div class="beat-artwork"><img src="'+artURL(track)+'" alt="Cover artwork for '+escapeHTML(track.title)+'" width="480" height="480"></div>'+
    '<div class="beat-information"><p class="section-label">'+genreLabel+'</p><h1 id="beat-title">'+escapeHTML(track.title)+'</h1>'+
    (track.seo?.style?'<p class="beat-style">'+escapeHTML(track.seo.subtitle||track.seo.style)+'</p>':'')+
    '<p class="beat-producer">Produced by Joel Tracks</p><dl class="beat-facts">'+
    '<div><dt>Tempo</dt><dd>'+track.bpm+' BPM</dd></div><div><dt>Key</dt><dd>'+escapeHTML(track.key||'Not specified')+'</dd></div><div><dt>Length</dt><dd>'+clock(track.duration)+'</dd></div></dl>'+
    '<div class="tags beat-page-tags" aria-label="Beat tags">'+track.tags.map(tagButton).join('')+'</div>'+
    '<div class="beat-listening-actions"><button class="btn secondary" data-action="play" data-id="'+escapeHTML(id)+'" data-beat-preview aria-label="Play '+escapeHTML(track.title)+'">'+icon('play',18)+'<span>Play beat</span></button>'+
    '<div class="beat-favorite">'+buttonIcon('heart',(favorites.has(id)?'Remove from favorites: ':'Favorite ')+track.title,'favorite',id,favorites.has(id))+
    '<span class="beat-favorite-count" data-beat-favorite-count="'+escapeHTML(id)+'" role="status"><span aria-hidden="true">—</span><span class="sr-only">Loading favorite count</span></span></div>'+beatActionsButton(track)+'</div></div></div>'+
    beatLicensePicker(track)+'</div>'+relatedBeatCards(track)+typeLinks(typePages.filter(item=>item.ids.includes(track.id)))+'</section>');
  if(!favoriteCountRequests.has(id)){
    if(pendingBeatFavorite(id)!==null)sendPendingBeatFavorite(id);
    else queueBeatFavoriteRequest(id,accessAPI);
  }
}
document.addEventListener('click',event=>{
  const link=event.target.closest('[data-beat-link]');
  if(!link||event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
  if(!route().startsWith('beat-')){
    const libraryPath=collectionName()?location.pathname:null;
    beatReturn={hash:activeTypePage()?.path||libraryPath||location.hash||'#store',scroll:window.scrollY,
      id:link.dataset.beatLink,fromRow:!!link.closest(".track")};
  }
  if(link.pathname.startsWith('/beats/')){
    event.preventDefault();
    location.hash='beat-'+link.dataset.beatLink;
  }
  clickedArtwork=link.closest('.track,.showcase-slide,.related-beat')?.querySelector('img');
});
function closeBeatPage(){
  beatReturnPending=true;
  if(beatReturn.hash.startsWith('/')){
    if(beatReturn.id===route().slice(5)&&history.length>1){history.back();return;}
    history.pushState(null,'',beatReturn.hash);renderRoute(true);return;
  }
  location.hash=beatReturn.hash;
}
document.addEventListener('click',event=>{
  if(event.target.closest('a[data-action="close-beat"]'))event.preventDefault();
});
document.addEventListener('keydown',event=>{
  if(event.key==='Escape'&&route().startsWith('beat-')&&!modal.open){event.preventDefault();closeBeatPage();}
});
// Only animate a visible, decoded cover. Never copy the catalog or the audio element.
let artworkFlight;
function catalogBeatLink(id){
  const selector='[data-beat-link="'+CSS.escape(id)+'"]';
  return (!beatReturn.fromRow && main.querySelector('.showcase-slide:not([inert]) '+selector)) ||
    main.querySelector('.track '+selector) || main.querySelector(selector);
}
function beatArtwork(id,detail){
  if(detail)return main.querySelector('.beat-artwork img');
  const link=catalogBeatLink(id);
  return link?.closest('.track,.showcase-slide,.related-beat')?.querySelector('img');
}
function prepareBeatTransition(next){
  artworkFlight?.remove();
  const before=previousBeatRoute;
  previousBeatRoute=next;
  const from=before.startsWith('beat-')?'2':'1';
  const to=next.startsWith('beat-')?'2':'1';
  if(from==='2' && beatReturn.id && next===beatReturn.hash.slice(1))beatReturnPending=true;
  const clicked=clickedArtwork;
  clickedArtwork=null;
  if(!before||before===next||(to==='1'&&from==='1')||prefersQuietMotion())return null;
  const id=(to==='2'?next:before).slice(5);
  const opening=to==='2';
  const origin=opening&&clicked?.isConnected?clicked:beatArtwork(id,!opening);
  const rect=origin?.getBoundingClientRect();
  if(!origin?.naturalWidth||!rect.width||rect.bottom<0||rect.top>innerHeight)return opening?{id,opening}:null;
  return {id,rect,origin,opening};
}
function finishBeatTransition(state){
  if(beatReturnPending){
    beatReturnPending=false;
    window.scrollTo({top:beatReturn.scroll,behavior:'instant'});
    catalogBeatLink(beatReturn.id)?.focus({preventScroll:true});
  }
  if(!state)return;
  const {id,rect,origin,opening}=state;
  const target=beatArtwork(id,opening);
  if(!target)return;
  const timing={duration:340,easing:'cubic-bezier(.2,.76,.22,1)'};
  const enter=[{opacity:0,transform:'translateY(8px)'},{opacity:1,transform:'none'}];
  if(opening)main.querySelector('.beat-purchase-panel')?.animate(enter,timing);
  // The catalog uses the 160px variant of the same published artwork.
  const sameCover=origin&&(target.src===origin.src||target.src===origin.src+'?size=160'||origin.src===target.src+'?size=160');
  const end=target.getBoundingClientRect();
  if(!sameCover||!end.width||end.bottom<0||end.top>innerHeight){
    if(opening)target.animate(enter,timing);
    return;
  }
  if(opening&&!target.complete){
    target.style.background='center / cover url('+JSON.stringify(origin.src)+')';
    target.addEventListener('load',()=>target.style.removeProperty('background'),{once:true});
  }
  const image=origin.cloneNode();
  image.loading='eager';
  image.className='artwork-flight';
  image.alt='';
  Object.assign(image.style,{top:end.top+'px',left:end.left+'px',width:end.width+'px',height:end.height+'px'});
  document.body.append(image);
  artworkFlight=image;
  target.animate([{opacity:0},{opacity:0,offset:.86},{opacity:1}],timing);
  const moving=image.animate([{transform:'translate('+(rect.left-end.left)+'px,'+(rect.top-end.top)+'px) scale('+
    rect.width/end.width+','+rect.height/end.height+')'},{transform:'none'}],timing);
  moving.finished.catch(()=>{}).finally(()=>{image.remove();if(artworkFlight===image)artworkFlight=null;});
}
function captureCartOrigin(id){
  const track=beat(id);
  const image=modal.open?modal.querySelector('.license-beat img'):main.querySelector('.beat-artwork img')||main.querySelector('[data-track="'+CSS.escape(id)+'"] img');
  const imageBox=image?.getBoundingClientRect();
  const visibleImage=imageBox&&imageBox.top<innerHeight&&imageBox.bottom>0;
  const element=visibleImage?image:document.activeElement;
  const box=element?.getBoundingClientRect();
  return {src:image?.src,from:box?{x:box.left+box.width/2,y:box.top+box.height/2}:null,title:track?.title};
}
function clearCartFlight(){
  cartFlightAnimation?.cancel();cartFlightAnimation=undefined;
  cartFlight?.remove();cartFlight=undefined;
}
document.addEventListener('jt:render',clearCartFlight);
document.addEventListener('jt:cart-add',event=>{
  clearCartFlight();
  const cartIcon=document.querySelector('.cart-link > svg');
  if(!cartIcon||prefersQuietMotion())return;
  const target=cartIcon.getBoundingClientRect();
  const end={x:target.left+target.width/2,y:target.top+target.height/2};
  const origin=event.detail.from||{x:end.x-30,y:end.y+60};
  const start={x:Math.max(24,Math.min(innerWidth-24,origin.x)),y:Math.max(40,Math.min(innerHeight-40,origin.y))};
  const chip=document.createElement('span');
  chip.className='cart-flight';chip.setAttribute('aria-hidden','true');
  if(event.detail.src){const img=document.createElement('img');img.src=event.detail.src;img.alt='';chip.append(img);}
  else chip.innerHTML=icon('disc',24);
  document.body.append(chip);cartFlight=chip;
  const duration=parseFloat(getComputedStyle(chip).getPropertyValue('--cart-flight-duration'))||560;
  const transform=(x,y,scale)=>'translate3d('+x+'px,'+y+'px,0) translate(-50%,-50%) scale('+scale+')';
  cartFlightAnimation=chip.animate([
    {offset:0,opacity:0,transform:transform(start.x,start.y,.8)},
    {offset:.12,opacity:1,transform:transform(start.x,start.y-16,1)},
    {offset:.72,opacity:.9,transform:transform(end.x,end.y-30,.5)},
    {offset:1,opacity:0,transform:transform(end.x,end.y+6,.15)}
  ],{duration,easing:'cubic-bezier(.22,.6,.36,1)',fill:'both'});
  const bounce=cartIcon.animate([{transform:'translateY(0)'},{transform:'translateY(3px)',offset:.7},{transform:'translateY(0)'}],{duration:240,delay:duration-130,easing:'ease-out'});
  cartFlightAnimation.finished.then(()=>{chip.remove();if(cartFlight===chip)cartFlight=undefined;},()=>chip.remove());
  bounce.finished.catch(()=>{});
});
