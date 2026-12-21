// The queue is local to this tab. Keep explicitly queued beats in arrival order.
function createBeatPlaylist(random = Math.random) {
  let order = [], upcoming = [], queued = [], history = [];
  let played = new Set();
  let shuffle = false, repeat = 'off';

  function shuffled(ids) {
    const result = [...ids];
    for (let i = result.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [result[i], result[j]] = [result[j], result[i]];
    }
    return result;
  }

  function after(id, wrap = false) {
    const index = order.indexOf(id);
    return order.slice(index + 1).concat(wrap && index >= 0 ? order.slice(0, index) : []);
  }

  return {
    get shuffle() { return shuffle; },
    get repeat() { return repeat; },
    queue: () => [...queued],
    upcoming: () => upcoming.filter(id => !queued.includes(id)),
    start(ids, id) {
      order = [...new Set(ids)];
      upcoming = shuffle ? shuffled(order.filter(item => item !== id)) : after(id);
      history = [];
      played = new Set([id]);
    },
    add(id) {
      if (queued.includes(id)) return false;
      queued.push(id);
      return true;
    },
    remove(id) { queued = queued.filter(item => item !== id); },
    toggleShuffle(current) {
      shuffle = !shuffle;
      if (shuffle) {
        upcoming = shuffled(order.filter(id => !played.has(id)));
      } else {
        upcoming = after(current, true).filter(id => upcoming.includes(id));
      }
    },
    cycleRepeat() {
      repeat = repeat === 'off' ? 'all' : repeat === 'all' ? 'one' : 'off';
    },
    next(current, canPlay, automatic = false) {
      if (automatic && repeat === 'one' && canPlay(current)) return current;
      queued = queued.filter(canPlay);
      upcoming = upcoming.filter(canPlay);
      if (!queued.length && !upcoming.length && repeat === 'all') {
        const fresh = order.filter(canPlay);
        played = new Set();
        if (shuffle) {
          upcoming = shuffled(fresh);
          if(upcoming.length > 1 && upcoming[0] === current) upcoming.push(upcoming.shift());
        } else {
          const index = fresh.indexOf(current);
          upcoming = fresh.slice(index + 1).concat(fresh.slice(0, index + 1));
        }
      }
      const id = queued.shift() ?? upcoming.shift();
      if (!id) return;
      played.add(id);
      upcoming = upcoming.filter(item => item !== id);
      if (current && id !== current) history.push(current);
      return id;
    },
    previous(current, canPlay) {
      history = history.filter(canPlay);
      const id = history.pop() ?? order.slice(0, Math.max(0, order.indexOf(current))).filter(canPlay).at(-1);
      if (!id || id === current) return;
      upcoming = upcoming.filter(item => item !== id && item !== current);
      if (canPlay(current)) upcoming.unshift(current);
      return id;
    }
  };
}

const beatPlaylist = createBeatPlaylist();
let beatMenuTrigger;

function playableBeat(track) {
  return track?.status === 'Published' && typeof track.previewUrl === 'string' && /^(?:https:\/\/|\/(?!\/))/.test(track.previewUrl);
}

function startBeatPlaylist(id) {
  const list = route() === 'store' ? matchingTracks()
    : route() === 'favorites' ? tracks.filter(track => favorites.has(track.id)) : tracks;
  const source = list.some(track => track.id === id) ? list : tracks;
  beatPlaylist.start(source.filter(playableBeat).map(track => track.id), id);
}

function playAdjacent(direction, automatic = false) {
  if (!activeTrack || !sourceURL || route().startsWith('studio')) return;
  const canPlay = id => playableBeat(beat(id));
  const nextId = direction < 0 ? beatPlaylist.previous(activeTrack, canPlay) : beatPlaylist.next(activeTrack, canPlay, automatic);
  if (nextId) void playBeat(nextId, true);
  else if (!automatic && direction > 0) announce('You’re at the end of the playlist.');
}

function beatActionsButton(track) {
  return '<button class="icon-btn track-menu-toggle" type="button" data-action="beat-actions" data-id="'+escapeHTML(track.id)+
    '" aria-controls="beat-actions" aria-expanded="false" aria-label="More actions for '+escapeHTML(track.title)+'">'+icon('dots',18)+'</button>';
}

function playerPlaylistControls() {
  const repeatLabel = {off:'Repeat off',all:'Repeat playlist',one:'Repeat one'}[beatPlaylist.repeat];
  const count = beatPlaylist.queue().filter(id => playableBeat(beat(id))).length;
  return '<div class="player-playlist-tools" role="group" aria-label="Playlist controls">'+
    buttonIcon('shuffle', 'Shuffle', 'shuffle', '', beatPlaylist.shuffle)+
    buttonIcon(beatPlaylist.repeat === 'one' ? 'repeatOne' : 'repeat', repeatLabel, 'repeat', '', beatPlaylist.repeat !== 'off')+
    '<button type="button" class="icon-btn playlist-queue-button" data-action="show-queue" aria-label="Play queue'+(count?', '+count+' queued':'')+'">'+icon('queue')+
    (count?'<span class="playlist-queue-count" aria-hidden="true">'+count+'</span>':'')+'</button></div>';
}

function queueMarkup() {
  const valid = ids => ids.map(beat).filter(playableBeat);
  const queued = valid(beatPlaylist.queue());
  const upcoming = valid(beatPlaylist.upcoming());
  return '<h3>Queued beats</h3>'+
    (queued.length?'<ol class="playlist-list">'+queued.map(track=>'<li><span>'+escapeHTML(track.title)+'</span>'+
      buttonIcon('x','Remove '+track.title+' from queue','queue-remove',track.id)+'</li>').join('')+'</ol>':'<p>The queue is empty.</p>')+
    '<h3>Up next in the playlist</h3>'+
    (upcoming.length?'<ol class="playlist-list">'+upcoming.map(track=>'<li>'+escapeHTML(track.title)+'</li>').join('')+'</ol>':'<p>No more beats in this playlist.</p>');
}

function showPlayQueue() {
  closeBeatActions(true);
  showDialog('Play queue','Queued beats play before the rest of the playlist.', '<div id="playlist-contents" class="playlist-contents">'+queueMarkup()+'</div>');
}

function refreshPlayQueue() {
  const list = document.getElementById('playlist-contents');
  if (!list || !list.closest('dialog').open) return;
  const focused = document.activeElement;
  const controls = [...list.querySelectorAll('[data-action="queue-remove"]')];
  const index = controls.indexOf(focused);
  list.innerHTML = queueMarkup();
  if (index < 0) return;
  const remaining = list.querySelectorAll('[data-action="queue-remove"]');
  (remaining[Math.min(index, remaining.length - 1)] || list.closest('dialog').querySelector('[data-action="close"]'))?.focus({preventScroll:true});
}

function updateBeatActionsPosition() {
  const menu = document.getElementById('beat-actions');
  if (!menu.showPopover || !menu.matches(':popover-open')) return;
  if (!beatMenuTrigger?.isConnected) { closeBeatActions(); return; }
  const anchor = beatMenuTrigger.getBoundingClientRect();
  const {width,height} = menu.getBoundingClientRect();
  if (anchor.bottom < 0 || anchor.top > innerHeight) { closeBeatActions(); return; }
  menu.style.left = Math.max(8, Math.min(anchor.right - width, innerWidth - width - 8))+'px';
  menu.style.top = Math.max(8, anchor.bottom + height + 8 <= innerHeight ? anchor.bottom + 4 : anchor.top - height - 4)+'px';
}

function openBeatActions(trigger, id) {
  const menu = document.getElementById('beat-actions');
  if (!menu.showPopover) {
    showDialog('Beat actions','', '<button type="button" class="btn" data-action="queue-add" data-id="'+escapeHTML(id)+'">Add to queue</button> <button type="button" class="btn secondary" data-action="show-queue">View queue</button> <button class="btn secondary" data-action="share-beat" data-id="'+escapeHTML(id)+'">Share</button>');
    return;
  }
  if (menu.matches(':popover-open')) {
    const same = beatMenuTrigger === trigger;
    closeBeatActions();
    if (same) return;
  }
  beatMenuTrigger = trigger;
  menu.querySelector('[data-action="queue-add"]').dataset.id = id;
  menu.querySelector('[data-action="share-beat"]').dataset.id = id;
  trigger.setAttribute('aria-expanded','true');
  menu.hidden = false;
  menu.showPopover({source:trigger});
  updateBeatActionsPosition();
  menu.querySelector('button').focus({preventScroll:true});
}

function closeBeatActions(restoreFocus = false) {
  const menu = document.getElementById('beat-actions');
  menu.hidePopover?.();
  if (menu.showPopover) menu.hidden = true;
  beatMenuTrigger?.setAttribute('aria-expanded','false');
  if (restoreFocus) beatMenuTrigger?.focus({preventScroll:true});
  beatMenuTrigger = undefined;
}

// Native light dismissal ran before the trigger click and reopened the menu.
// Leave taps on the trigger to openBeatActions so it can toggle the same row.
document.addEventListener('pointerdown', event => {
  if (beatMenuTrigger && !beatMenuTrigger.contains(event.target) &&
      !document.getElementById('beat-actions').contains(event.target)) closeBeatActions();
}, true);
document.addEventListener('keydown', event => {
  if (beatMenuTrigger && event.key === 'Escape') {
    event.preventDefault();
    closeBeatActions(true);
  }
});
document.addEventListener('jt:dialog', () => closeBeatActions());
window.addEventListener('scroll',updateBeatActionsPosition,{passive:true});
window.addEventListener('resize',updateBeatActionsPosition);
document.addEventListener('jt:render',updateBeatActionsPosition);

// Base64url keeps all 128 UUID bits, so links survive catalog changes.
function beatSharePath(id){
  if(!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id))return '#beat-'+encodeURIComponent(id);
  const bytes=id.replaceAll('-','').match(/../g).map(pair=>parseInt(pair,16));
  return '#b/'+btoa(String.fromCharCode(...bytes)).slice(0,22).replaceAll('+','-').replaceAll('/','_');
}
function expandBeatId(code){
  if(!/^[A-Za-z0-9_-]{21}[AQgw]$/.test(code))return '';
  const bytes=atob(code.replaceAll('-','+').replaceAll('_','/')+'==');
  const hex=Array.from(bytes,c=>c.charCodeAt(0).toString(16).padStart(2,'0')).join('');
  return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-');
}

function shareBeat(id){
  const track=beat(id);
  if(!track)return;
  closeBeatActions(true);
  const url=location.origin+'/'+beatSharePath(id);
  const title=track.title+' · Joel Tracks';
  showDialog('Share beat',escapeHTML(title),
    '<div class="beat-share"><a class="btn secondary" target="_blank" rel="noopener noreferrer" href="https://wa.me/?text='+encodeURIComponent(title+' '+url)+'">'+icon('whatsapp',32)+'WhatsApp</a>'+
    '<button class="btn secondary" type="button" id="instagram-share">'+icon('instagram',32)+'Instagram</button></div>'+
    '<textarea class="share-url" readonly rows="2" aria-label="Beat link">'+escapeHTML(url)+'</textarea>'+
    '<button class="btn" type="button" id="copy-beat" aria-live="polite">Copy link</button>');
  const link=modal.querySelector('.share-url');
  const copyButton=modal.querySelector('#copy-beat');
  async function copy(){
    try{await navigator.clipboard.writeText(url);copyButton.textContent='Copied';}
    catch{link.select();copyButton.textContent='Copy manually';}
    setTimeout(()=>{copyButton.textContent='Copy link';},2000);
  }
  copyButton.onclick=copy;
  modal.querySelector('#instagram-share').onclick=async function(){
    if(navigator.share){
      try{await navigator.share({title,url});return;}catch(e){if(e.name==='AbortError')return;}
    }
    await copy();
    this.outerHTML='<a class="btn secondary" href="https://www.instagram.com/direct/inbox/" target="_blank" rel="noopener noreferrer">'+icon('instagram',32)+'Open Instagram</a>';
  };
}

// Decode only the active preview at a low sample rate. Keep peaks, never the audio buffer.
const waveformCache=new Map();
let waveformRequest;
async function drawBeatWaveform(track){
  const wrap=document.querySelector('#player .seek-wrap');
  const bar=wrap?.querySelector('.seek-track');
  if(!bar)return;
  const key=track.previewUrl;
  const tooltip=document.createElement('output');
  tooltip.className='wave-time';
  tooltip.setAttribute('aria-hidden','true');
  wrap.append(tooltip);
  wrap.onpointermove=e=>{
    const box=wrap.getBoundingClientRect();
    const ratio=Math.max(0,Math.min(1,(e.clientX-box.left)/box.width));
    tooltip.textContent=clock(ratio*Number(wrap.querySelector('input').max));
    tooltip.style.left=(ratio*100)+'%';
  };
  if(waveformRequest?.key!==key)waveformRequest?.controller.abort();
  let peaks=waveformCache.get(key);
  if(!peaks){
    if(navigator.connection?.saveData||track.duration>900||!window.OfflineAudioContext)return;
    if(!waveformRequest||waveformRequest.key!==key){
      const controller=new AbortController();
      const promise=decodeWaveform(key,controller.signal).finally(()=>{
        if(waveformRequest?.controller===controller)waveformRequest=undefined;
      });
      waveformRequest={key,controller,promise};
    }
    try{peaks=await waveformRequest.promise;}catch{return;}
  }
  if(!bar.isConnected)return;
  const canvas=document.createElement('canvas');
  const width=Math.max(1,Math.round(bar.clientWidth));
  canvas.width=width*2;canvas.height=64;
  const ctx=canvas.getContext('2d');
  const bars=Math.max(1,Math.floor(width/3));
  for(let i=0;i<bars;i++){
    const height=Math.max(4,Math.round(peaks[Math.floor(i*peaks.length/bars)]*62));
    ctx.fillRect(i*canvas.width/bars,32-height/2,4,height);
  }
  bar.style.maskImage='url('+canvas.toDataURL()+')';
  bar.classList.add('wave-ready');
}
async function decodeWaveform(url,signal){
  const response=await fetch(url,{signal,credentials:'omit',priority:'low'});
  if(!response.ok||Number(response.headers.get('Content-Length'))>20000000)throw Error();
  const bytes=await response.arrayBuffer();
  if(bytes.byteLength>20000000||signal.aborted)throw Error();
  const decoded=await new OfflineAudioContext(1,1,8000).decodeAudioData(bytes);
  const samples=decoded.getChannelData(0);
  const peaks=new Float32Array(480);
  for(let i=0;i<peaks.length;i++){
    const end=Math.floor((i+1)*samples.length/peaks.length);
    for(let j=Math.floor(i*samples.length/peaks.length);j<end;j+=4)
      peaks[i]=Math.max(peaks[i],Math.abs(samples[j]));
  }
  const max=Math.max(.001,...peaks);
  const values=peaks.map(v=>v/max);
  if(waveformCache.size>=30)waveformCache.delete(waveformCache.keys().next().value);
  waveformCache.set(url,values);
  return values;
}
