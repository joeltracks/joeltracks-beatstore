// Public settings and anonymous action counts. No visitor identity or tracking cookie is stored.
function applyStoreSettings(settings){
  if(settings?.licenses){hydrateLicenses(settings.licenses);agreementsReviewed=false;}
  if(settings?.feature)featureSettings={beatId:settings.feature.beatId||'',label:settings.feature.label||'Featured beat',topPlayedId:settings.feature.topPlayedId||'',bestSellerId:settings.feature.bestSellerId||''};
}
const recordedActions=new Map();
function recordStoreAction(beatId,kind){
  if(!hasOptionalCookieConsent())return;
  if(!beat(beatId)||route().startsWith('studio'))return;
  const key=beatId+':'+kind,now=Date.now();if(now-(recordedActions.get(key)||0)<30000)return;recordedActions.set(key,now);
  accessAPI('activity',{id:crypto.randomUUID(),beatId,kind}).catch(()=>{});
}
document.addEventListener('click',event=>{const button=event.target.closest('[data-action="favorite"]');if(button&&favorites.has(button.dataset.id))recordStoreAction(button.dataset.id,'favorite');});

let previewListening;
// Each cumulative depth includes all earlier milestones. Send one snapshot per
// minute while playing, plus the start and any unsent progress on exit.
function flushListening(){
  if(previewListening?.pending&&hasOptionalCookieConsent())sendPreviewListening(previewListening);
}
document.addEventListener('visibilitychange',()=>{if(document.hidden)flushListening();});
globalThis.addEventListener?.('pagehide',flushListening);
function sendPreviewListening(run){
  run.pending=false;
  run.sentAt=performance.now();
  fetch('/api/preview-listening',{
    method:'POST',keepalive:true,credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({id:run.id,beatId:run.beatId,skip:Boolean(run.skip),depth:run.depth,reached30:run.reached30,completed:run.completed})
  }).catch(()=>{});
}

function recordEarlySwitch(next){
  const run=previewListening;
  if(!run||run.ended||run.beatId===next||!canRecordListening())return;
  samplePreviewListening();
  if(run.listened<10)run.skip=run.pending=true;
  flushListening();
  run.ended=true;
}

function addListeningRange(ranges,start,end){
  let i=0;
  while(i<ranges.length&&ranges[i][1]<start)i++;
  let next=i;
  while(next<ranges.length&&ranges[next][0]<=end){
    start=Math.min(start,ranges[next][0]);
    end=Math.max(end,ranges[next][1]);
    next++;
  }
  ranges.splice(i,next-i,[start,end]);
}

function canRecordListening(){
  return hasOptionalCookieConsent()&&activeTrack&&sourceURL&&!route().startsWith('studio')&&crypto.randomUUID;
}

function startPreviewListening(){
  if(!canRecordListening()){previewListening=undefined;return;}
  if(!previewListening||previewListening.beatId!==activeTrack||previewListening.url!==sourceURL||previewListening.ended){
    previewListening={id:crypto.randomUUID(),beatId:activeTrack,url:sourceURL,ranges:[],depth:0,reached30:false,completed:false,ended:false};
    globalThis.jtEvent?.('beat_played',{beat_id:activeTrack,category:beat(activeTrack)?.genre});
    sendPreviewListening(previewListening);
  }
  previewListening.sample={position:audio.currentTime,time:performance.now()};
}

function samplePreviewListening(ended=false){
  const run=previewListening;
  if(!run||run.ended)return;
  if(!canRecordListening()||run.beatId!==activeTrack||run.url!==sourceURL){previewListening=undefined;return;}
  const position=audio.currentTime,time=performance.now(),last=run.sample;
  run.sample=audio.seeking?undefined:{position,time};
  if(last&&!audio.seeking&&position>last.position){
    const elapsed=(time-last.time)/1000*Math.abs(audio.playbackRate);
    if(position-last.position<=elapsed+.25)addListeningRange(run.ranges,last.position,position);
  }
  const listened=run.ranges.reduce((sum,[start,end])=>sum+end-start,0);
  const reached30=listened>=30;
  const completed=ended&&Number.isFinite(audio.duration)&&audio.duration>0&&listened>=audio.duration*.95;
  const depth=completed?5:[.1,.25,.5,.75].filter(fraction=>audio.duration>0&&listened>=audio.duration*fraction).length;
  run.listened=listened;
  if(ended)globalThis.jtEvent?.('beat_finished',{beat_id:run.beatId,listened_seconds:Math.round(listened),completed});
  if(reached30!==run.reached30||depth>run.depth){
    run.depth=Math.max(run.depth,depth);
    run.reached30=reached30;run.completed=completed;
    run.pending=true;
  }
  if(ended||time-run.sentAt>=60000)flushListening();
  run.ended=ended;
}

audio.addEventListener('playing',startPreviewListening);
audio.addEventListener('timeupdate',()=>{if(!audio.paused)samplePreviewListening();});
audio.addEventListener('seeking',()=>{if(previewListening)previewListening.sample=undefined;});
audio.addEventListener('seeked',()=>{
  if(previewListening&&!audio.paused&&!previewListening.ended)previewListening.sample={position:audio.currentTime,time:performance.now()};
});
audio.addEventListener('pause',()=>{
  samplePreviewListening();
  flushListening();
  if(previewListening && !audio.ended)globalThis.jtEvent?.('beat_paused',{beat_id:previewListening.beatId,listened_seconds:Math.round(previewListening.listened||0)});
  if(previewListening)previewListening.sample=undefined;
});
audio.addEventListener('ended',()=>samplePreviewListening(true));
audio.addEventListener('emptied',()=>{
  flushListening();
  if(typeof previewAttempt!=='undefined'&&previewAttempt?.retried&&previewListening?.beatId===activeTrack){
    previewListening.sample=undefined;
  }else previewListening=undefined;
});
document.addEventListener('jt:cookie-consent',()=>{
  if(!hasOptionalCookieConsent())previewListening=undefined;
  else if(!audio.paused&&!audio.seeking)startPreviewListening();
});

const searchDemandCategory={'All beats':'all','R&B Beats':'rnb','Afro Beats':'afro','Trap Beats':'trap'};
const recentSearchDemand=new Map();
let pendingSearchDemand, activeSearch, resultPlay;

function sendSearchOutcome(event){
  fetch('/api/search-demand',{
    method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json'},
    body:JSON.stringify(event)
  }).catch(()=>{});
}

function recordSearchDemand(kind,value){
  if(!hasOptionalCookieConsent()||route()!=='store'||!['ready','empty'].includes(catalogStatus)||document.hidden||!crypto.randomUUID)return;
  const term=value.normalize('NFKC').trim().replace(/^#/u,'').replace(/\s+/gu,' ').toLowerCase();
  if(term.length<2||term.length>56||term.split(' ').length>6||
    !/^[\p{L}\p{N}]+(?:[ &'’\-]+[\p{L}\p{N}]+)*$/u.test(term)||(term.match(/[\p{N}]/gu)?.length??0)>6)return;

  const category=searchDemandCategory[genre];
  const noResults=kind==='search'&&matchingTracks().length===0;
  const key=JSON.stringify([kind,term,category,noResults]);
  const now=Date.now();
  for(const [entry,receipt] of recentSearchDemand)if(now-receipt.time>=30000)recentSearchDemand.delete(entry);
  let receipt=recentSearchDemand.get(key);
  if(!receipt){
    if(recentSearchDemand.size>=150)return;
    receipt={time:now,event:{id:crypto.randomUUID(),kind,term,genre:category,noResults,played:false}};
    recentSearchDemand.set(key,receipt);
    sendSearchOutcome(receipt.event);
  }
  if(kind==='search')activeSearch={receipt,query:value,tag};
}

// Capture only a deliberate library result play, before playBeat changes the audio source.
document.addEventListener('click',event=>{
  const button=event.target.closest('[data-action="play"]');
  if(!button)return;
  resultPlay=undefined;
  if(!button.closest('#results')||route()!=='store'||!hasOptionalCookieConsent()||!query.trim())return;
  const id=button.dataset.id;
  if(activeTrack===id&&sourceURL&&!audio.paused)return;
  if(pendingSearchDemand){
    clearTimeout(pendingSearchDemand);pendingSearchDemand=undefined;
    recordSearchDemand('search',query);
  }
  if(!activeSearch||activeSearch.query!==query||activeSearch.tag!==tag)return;
  const {event:search,time}=activeSearch.receipt;
  if(search.played||search.noResults||search.genre!==searchDemandCategory[genre]||Date.now()-time>=600000)return;
  if(matchingTracks().some(track=>track.id===id))resultPlay={id,search,at:Date.now()};
},true);
audio.addEventListener('playing',()=>{
  const intent=resultPlay;
  resultPlay=undefined;
  if(!intent||intent.id!==activeTrack||intent.search!==activeSearch?.receipt.event||
    !hasOptionalCookieConsent()||route()!=='store'||Date.now()-intent.at>15000)return;
  intent.search.played=true;
  sendSearchOutcome(intent.search);
});
audio.addEventListener('error',()=>{resultPlay=undefined;});
window.addEventListener('hashchange',()=>{
  activeSearch=resultPlay=undefined;
  clearTimeout(pendingSearchDemand);pendingSearchDemand=undefined;
});

document.addEventListener('input',event=>{
  if(event.target.id!=='search')return;
  activeSearch=resultPlay=undefined;
  clearTimeout(pendingSearchDemand);pendingSearchDemand=undefined;
  if(event.isComposing||!hasOptionalCookieConsent()||!query.trim())return;
  const term=query;
  pendingSearchDemand=setTimeout(()=>{pendingSearchDemand=undefined;if(query===term)recordSearchDemand('search',term);},1200);
});
document.addEventListener('keydown',event=>{
  if(event.target.id!=='search'||event.key!=='Enter'||event.isComposing)return;
  clearTimeout(pendingSearchDemand);pendingSearchDemand=undefined;
  recordSearchDemand('search',query);
});
document.addEventListener('click',event=>{
  const button=event.target.closest('button[data-action="tag"]');
  if(button&&button.dataset.id===tag)recordSearchDemand('tag',tag);
});
document.addEventListener('jt:cookie-consent',()=>{
  if(!hasOptionalCookieConsent()){clearTimeout(pendingSearchDemand);pendingSearchDemand=undefined;recentSearchDemand.clear();activeSearch=resultPlay=undefined;}
});


function customOfferForm(id){
  const track=beat(id);
  if(!track&&!tracks.length){showDialog('Custom licensing','', '<p>Choose a published beat to make an offer, or email JT about your project.</p><a class="btn" href="'+emailLink('Custom license enquiry')+'">Email JT</a>');return;}
  const requiredMark='<span aria-hidden="true"> *</span>';
  const options=track?'':`<label class="field wide"><span>Beat${requiredMark}</span>
    <select name="beatId" required><option value="">Choose a beat</option>${tracks.map(t=>'<option value="'+escapeHTML(t.id)+'">'+escapeHTML(t.title)+'</option>').join('')}</select>
  </label>`;
  showDialog('Make an offer',track?'Discuss a custom license for '+escapeHTML(track.title):'Custom license',`
    <form id="custom-offer-form" data-id="${escapeHTML(track?.id||'')}">
      <p class="access-help"><em>(Fields marked with * are required)</em></p>
      <div class="field-grid">
        ${options}
        <label class="field"><span>Artist / label name${requiredMark}</span><input name="artist" required maxlength="100" autocomplete="name"></label>
        <label class="field"><span>Preferred contact email${requiredMark}</span><input name="email" type="email" required maxlength="254" autocomplete="email"></label>
        <label class="field"><span>Offer price (USD)${requiredMark}</span><input name="price" type="number" min=".01" max="1000000" step=".01" required></label>
        <label class="field"><span>Artist publishing share (%)${requiredMark}</span><input name="publishing" type="number" min="0" max="100" step=".01" required></label>
        <label class="field"><span>Artist master share (%)${requiredMark}</span><input name="master" type="number" min="0" max="100" step=".01" required></label>
        <label class="field wide">Release plans and requested terms<textarea name="terms" maxlength="4000" rows="5"></textarea></label>
      </div>
      <p class="access-help">Use the address where you want to receive your offer, license and files. This submits a negotiation proposal. It does not reserve the beat, accept a license or make a purchase.</p>
      <p class="access-help privacy-note">We use these details to respond to your offer. See our ${privacyFormLink}.</p>
      <button class="btn" type="submit">Send offer</button>
      <p id="custom-offer-status" class="form-status" role="status"></p>
    </form>`);
}
document.addEventListener('submit',async event=>{
  const form=event.target;if(form.id!=='custom-offer-form')return;event.preventDefault();const data=new FormData(form),button=form.querySelector('button[type="submit"]'),status=document.getElementById('custom-offer-status');form.querySelectorAll('input,textarea,select,button').forEach(el=>el.disabled=true);status.textContent='Submitting your offer…';
  try{const result=await accessAPI('offers',{beatId:form.dataset.id||data.get("beatId"),artist:data.get('artist'),email:data.get('email'),price:Number(data.get('price')),publishing:Number(data.get('publishing')),master:Number(data.get('master')),terms:data.get('terms')});status.textContent='Offer received. Reference: '+result.reference+'. JT can now review it. No payment or license has been created.';button.textContent='Offer received';}
  catch(error){status.textContent=error.message;form.querySelectorAll('input,textarea,select,button').forEach(el=>el.disabled=false);}
});
