// Public artwork rotation and the beat spotlight carousel.
let spotlightIndex=0;
let spotlightRotationPaused=false;
let disposeSpotlightRotation;
const spotlightInterval=6500;
let heroRotationPaused=false;
let disposeHeroRotation;

function heroCoverBeats(){
  const picks=[spotlightBeat(),beat(featureSettings.topPlayedId),beat(featureSettings.bestSellerId)]
    .filter(track=>track?.status==='Published'&&track.artworkUrl);
  const published=tracks.filter(track=>track.status==='Published'&&track.artworkUrl);
  const ordered=new Set(picks.map(track=>track.artworkUrl)).size>1?picks:[...picks,...published];
  const unique=new Map();
  for(const track of ordered){
    if(track?.artworkUrl&&!unique.has(track.artworkUrl))unique.set(track.artworkUrl,track);
  }
  return [...unique.values()];
}

function storeSpotlightCarousel(){
  const featured=spotlightBeat();
  if(!featured)return '';
  const cards=[
    {label:featureSettings.label,track:featured},
    {label:'Top played',track:beat(featureSettings.topPlayedId),empty:'No top played beat selected yet.'},
    {label:'Best seller',track:beat(featureSettings.bestSellerId),empty:'No best seller selected yet.'}
  ];
  const depth=cards.every(card=>card.track?.status==='Published'&&card.track.artworkUrl);
  const slides=cards.map(({label,track,empty},index)=>{
    const visible=index===spotlightIndex;
    const state=visible?'':depth?' inert data-side="'+((index+2)%3===spotlightIndex?'right':'left')+'"':' hidden inert';
    const start='<article class="showcase-slide" role="group" aria-roledescription="slide" aria-label="'+escapeHTML(label)+' · '+(index+1)+' of '+cards.length+'"'+(track?.status==='Published'?' data-spotlight-beat':'')+state+'>';
    if(!track||track.status!=='Published'){
      return start+'<div class="showcase-copy"><p class="showcase-label">'+escapeHTML(label)+'</p>'+
        '<h2>'+escapeHTML(empty)+'</h2></div></article>';
    }
    const id=escapeHTML(track.id);
    const inCart=cartRows().some(row=>row.beatId===track.id);
    return start+(track.artworkUrl?'<img class="showcase-cover" src="'+artURL(track)+'" alt="" decoding="async" loading="lazy">':'')+
      '<div class="showcase-copy"><p class="showcase-label">'+escapeHTML(label)+'</p><h2>'+beatPageLink(track)+'</h2>'+
      '<p class="showcase-meta">'+[track.genre,track.bpm?track.bpm+' BPM':'',track.key].filter(Boolean).map(escapeHTML).join(' · ')+'</p>'+
      '<div class="showcase-actions">'+
      '<button class="showcase-play" type="button" data-action="play" data-id="'+id+'" aria-label="Play '+escapeHTML(track.title)+'">'+icon('play',24)+'</button>'+
      '<button class="btn spotlight-buy" type="button" data-action="'+(inCart?'remove':'choose')+'" data-id="'+id+
      '" aria-label="'+(inCart?'Remove ':'Choose a license for ')+escapeHTML(track.title)+(inCart?' from cart':'')+'">'+
      icon(inCart?'x':'plus',17)+(inCart?'Remove':'Choose license')+'</button></div></div></article>';
  }).join('');
  const dots=cards.map(({label},index)=>'<button type="button" class="showcase-dot" data-showcase-index="'+index+
    '" aria-label="Show '+escapeHTML(label)+'"'+(index===spotlightIndex?' aria-current="true"':'')+'></button>').join('');
  return '<section class="shell beat-showcase" aria-label="Beat spotlights" aria-roledescription="carousel">'+
    '<div class="showcase-stage'+(depth?' has-depth':'')+'"><button type="button" class="showcase-arrow showcase-prev" data-showcase-step="-1" aria-label="Previous beat spotlight">'+
    icon('right',24)+'</button>'+slides+'<button type="button" class="showcase-arrow showcase-next" data-showcase-step="1" aria-label="Next beat spotlight">'+
    icon('right',24)+'</button></div><div class="showcase-pagination" aria-label="Choose a spotlight">'+dots+
    '<button type="button" class="showcase-rotation" data-showcase-rotation hidden aria-label="Pause spotlight rotation"></button></div>'+    '<p class="sr-only" data-showcase-status role="status"></p></section>';
}

function selectStoreSpotlight(carousel,nextIndex,{direction=1,announce=true}={}){
  const slides=[...carousel.querySelectorAll('.showcase-slide')];
  if(nextIndex===spotlightIndex||!slides[nextIndex])return;
  const previous=slides[spotlightIndex];
  const next=slides[nextIndex];
  const quiet=matchMedia('(prefers-reduced-motion: reduce)').matches;
  // Cancel any animations left by rapid navigation before resetting the stack.
  const depth=carousel.querySelector(".has-depth");
  for(const slide of slides){
    slide.getAnimations().forEach(animation=>animation.cancel());
    slide.hidden=!depth&&slide!==next;
    slide.inert=slide!==next;
  }
  spotlightIndex=nextIndex;
  carousel.querySelectorAll('[data-showcase-index]').forEach((dot,index)=>{
    if(index===nextIndex)dot.setAttribute('aria-current','true');
    else dot.removeAttribute('aria-current');
  });
  if(announce)carousel.querySelector('[data-showcase-status]').textContent=next.getAttribute('aria-label');
  syncPlayButtons();
  if(depth){
    slides.forEach((slide,i)=>{
      const side=i===nextIndex?'':(i+2)%3===nextIndex?'right':'left';
      if(side)slide.dataset.side=side;
      else delete slide.dataset.side;
      if(quiet)return;
      const timing={duration:390,easing:'cubic-bezier(.2,.76,.26,1)'};
      const edge=sign=>'translateX('+(sign*99)+'%) scale(.90)';
      if(slide===next)slide.animate([{transform:edge(direction),opacity:.42},{transform:'none',opacity:1}],timing);
      else if(slide===previous)slide.animate([{transform:'none',opacity:1},{transform:edge(-direction),opacity:.42}],timing);
      else slide.animate([{opacity:0},{opacity:0,offset:.5},{opacity:.42}],timing);
    });
    return;
  }
  if(quiet)return;
  previous.hidden=false;
  const timing={duration:360,easing:'cubic-bezier(.2,.75,.25,1)'};
  const outgoing=previous.animate([
    {transform:'translateX(0) scale(1)',opacity:1},
    {transform:'translateX('+(-100*direction)+'%) scale(.94)',opacity:.18}
  ],timing);
  next.animate([{transform:'translateX('+(100*direction)+'%)',opacity:.65},{transform:'translateX(0)',opacity:1}],timing);
  outgoing.finished.then(()=>{if(previous.inert)previous.hidden=true;},()=>{});
}

function connectSpotlightRotation(){
  disposeSpotlightRotation?.();
  disposeSpotlightRotation=undefined;
  const carousel=main.querySelector('.beat-showcase');
  if(!carousel)return;

  const slides=[...carousel.querySelectorAll('.showcase-slide')];
  const available=slides.map((slide,index)=>slide.hasAttribute('data-spotlight-beat')?index:-1).filter(index=>index!==-1);
  const button=carousel.querySelector('[data-showcase-rotation]');
  const motion=matchMedia('(prefers-reduced-motion: reduce)');
  const mouse=matchMedia('(hover: hover)');
  const events=new AbortController();
  const options={signal:events.signal};
  let timer;
  let inView=false;

  function canAdvance(){
    const focusInside=carousel.contains(document.activeElement)&&document.activeElement!==button;
    return carousel.isConnected&&!button.hidden&&!motion.matches&&!spotlightRotationPaused&&inView&&!document.hidden&&
      !focusInside&&!(mouse.matches&&carousel.matches(':hover'));
  }

  function schedule(){
    clearTimeout(timer);
    button.hidden=available.length<2||motion.matches||typeof IntersectionObserver!=='function';
    const label=spotlightRotationPaused?'Resume spotlight rotation':'Pause spotlight rotation';
    if(button.getAttribute('aria-label')!==label||!button.firstElementChild){
      button.setAttribute('aria-label',label);
      button.innerHTML=icon(spotlightRotationPaused?'play':'pause',15);
    }
    if(!canAdvance())return;
    timer=setTimeout(()=>{
      if(!canAdvance())return;
      const next=available[(available.indexOf(spotlightIndex)+1)%available.length];
      selectStoreSpotlight(carousel,next,{announce:false});
      schedule();
    },spotlightInterval);
  }

  carousel.addEventListener('click',event=>{
    const control=event.target.closest('[data-showcase-step],[data-showcase-index],[data-showcase-rotation],.showcase-slide a,.showcase-slide button');
    if(!control)return;
    if(control===button){
      spotlightRotationPaused=!spotlightRotationPaused;
      schedule();
      return;
    }

    // A manual choice holds the selected beat across subsequent storefront renders.
    spotlightRotationPaused=true;
    schedule();
    if(control.hasAttribute('data-showcase-step')){
      const direction=Number(control.dataset.showcaseStep);
      selectStoreSpotlight(carousel,(spotlightIndex+direction+slides.length)%slides.length,{direction});
    }else if(control.hasAttribute('data-showcase-index')){
      const next=Number(control.dataset.showcaseIndex);
      selectStoreSpotlight(carousel,next,{direction:next<spotlightIndex?-1:1});
    }
  },options);
  for(const event of ['mouseenter','mouseleave','focusin','focusout']){
    carousel.addEventListener(event,()=>queueMicrotask(schedule),options);
  }
  document.addEventListener('visibilitychange',schedule,options);
  motion.addEventListener('change',schedule,options);
  const observer=typeof IntersectionObserver==='function'?new IntersectionObserver(([entry])=>{
    inView=entry.isIntersecting;
    schedule();
  },{threshold:.25}):null;
  observer?.observe(carousel);
  disposeSpotlightRotation=()=>{
    observer?.disconnect();
    events.abort();
    clearTimeout(timer);
  };
  schedule();
}
document.addEventListener('jt:render',connectSpotlightRotation);

function connectHeroRotation(){
  disposeHeroRotation?.();
  disposeHeroRotation=undefined;
  const backdrop=main.querySelector('.store-portal-backdrop');
  const control=main.querySelector('[data-hero-pause]');
  if(!backdrop||!control)return;
  if(typeof IntersectionObserver!=='function'||typeof Image.prototype.decode!=='function'||typeof Element.prototype.animate!=='function'){
    control.hidden=true;
    return;
  }
  const covers=heroCoverBeats();
  const motion=matchMedia('(prefers-reduced-motion: reduce)');
  const hero=backdrop.parentElement;
  const holdDuration=6500;
  const fadeDuration=1200;
  let index=0,timer,visible=false,disposed=false,busy=false,retryNotBefore=0;
  let current=backdrop.querySelector('img');
  let zoom,incomingZoom,fade;
  const canRotate=()=>!disposed&&visible&&!document.hidden&&!heroRotationPaused&&!motion.matches;
  const grow=image=>image.animate([{scale:'1'},{scale:'1.09'}],{
    duration:holdDuration+fadeDuration,fill:'forwards'
  });

  function schedule(){
    clearTimeout(timer);
    control.hidden=motion.matches;
    const label=heroRotationPaused?'Resume artwork rotation':'Pause artwork rotation';
    if(control.getAttribute('aria-label')!==label){
      control.setAttribute('aria-label',label);
      control.innerHTML=icon(heroRotationPaused?'play':'pause',16);
    }
    if(motion.matches){
      zoom?.cancel();
      zoom=undefined;
      incomingZoom?.cancel();
      incomingZoom=undefined;
      if(fade&&fade.playState!=='finished')fade.finish();
      return;
    }
    if(!canRotate()){
      for(const animation of [zoom,incomingZoom,fade]){
        if(animation?.playState==='running')animation.pause();
      }
      return;
    }
    zoom??=grow(current);
    for(const animation of [zoom,incomingZoom,fade]){
      if(animation?.playState==='paused')animation.play();
    }
    if(!busy){
      const remaining=holdDuration-(Number(zoom.currentTime)||0);
      timer=setTimeout(rotate,Math.max(0,remaining,retryNotBefore-Date.now()));
    }
  }

  async function rotate(){
    if(!canRotate())return;
    busy=true;
    const next=new Image();
    next.alt='';
    next.decoding='async';
    const nextIndex=(index+1)%covers.length;
    let completed=false;
    // Keep the current cover visible while fetching and decoding its replacement.
    next.src=covers[nextIndex].artworkUrl;
    try{
      await next.decode();
      if(!canRotate()||parseFloat(hero.style.getPropertyValue('--jt-portal-progress'))>0)return;
      backdrop.append(next);
      incomingZoom=grow(next);
      // Fading the new cover over the opaque old one avoids a dip to black.
      fade=next.animate([{opacity:0},{opacity:1}],{duration:fadeDuration,easing:'ease-in-out',fill:'both'});
      await fade.finished;
      zoom?.cancel();
      current.remove();
      current=next;
      zoom=incomingZoom;
      incomingZoom=undefined;
      index=nextIndex;
      completed=true;
    }catch{
      incomingZoom?.cancel();
      incomingZoom=undefined;
      next.remove();
      if(canRotate())index=nextIndex;
    }finally{
      fade?.cancel();
      fade=undefined;
      busy=false;
      // Give missing images and an active portal time before trying another cover.
      retryNotBefore=completed?0:Date.now()+holdDuration;
      if(!disposed)schedule();
    }
  }
  const observer=new IntersectionObserver(entries=>{
    visible=entries[0].isIntersecting;
    schedule();
  },{threshold:.15});
  observer.observe(hero);
  control.onclick=()=>{heroRotationPaused=!heroRotationPaused;schedule();};
  motion.addEventListener('change',schedule);
  document.addEventListener('visibilitychange',schedule);
  disposeHeroRotation=()=>{
    disposed=true;
    clearTimeout(timer);
    zoom?.cancel();
    incomingZoom?.cancel();
    fade?.cancel();
    observer.disconnect();
    motion.removeEventListener('change',schedule);
    document.removeEventListener('visibilitychange',schedule);
  };
  schedule();
}
document.addEventListener('jt:render',connectHeroRotation);
