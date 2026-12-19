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
    showDialog('Beat actions','', '<button type="button" class="btn" data-action="queue-add" data-id="'+escapeHTML(id)+'">Add to queue</button> <button type="button" class="btn secondary" data-action="show-queue">View queue</button>');
    return;
  }
  if (menu.matches(':popover-open')) {
    const same = beatMenuTrigger === trigger;
    closeBeatActions();
    if (same) return;
  }
  beatMenuTrigger = trigger;
  menu.querySelector('[data-action="queue-add"]').dataset.id = id;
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
