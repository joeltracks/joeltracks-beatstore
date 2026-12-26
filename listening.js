// Listening controls are rebuilt when the active beat or playlist changes.
(() => {
  const player = document.getElementById('player');
  const ease = 'cubic-bezier(.2,.78,.22,1)';
  function pop(element) {
    if (!element || prefersQuietMotion()) return;
    element.animate([
      {opacity:.35, transform:'scale(.74)',filter:'blur(1.5px)'},
      {opacity:1,transform:'scale(1.08)',filter:'blur(0)',offset:.69},
      {transform:'scale(1)'}
    ],{duration:185,easing:ease});
  }

  const tip = document.createElement('div');
  tip.className = 'listening-tip';
  tip.setAttribute('aria-hidden','true');
  document.body.append(tip);
  let timer, lastTip = -Infinity, target;
  function hideTip() {
    clearTimeout(timer);
    if (tip.classList.contains('visible')) lastTip = performance.now();
    tip.classList.remove('visible');
    target = null;
  }
  function showTip(control, immediate) {
    if (!control || control === target) return;
    hideTip();
    target = control;
    control.removeAttribute('title');
    timer = setTimeout(() => {
      if (!control.isConnected || modal.open) return hideTip();
      const r = control.getBoundingClientRect();
      tip.textContent = control.classList.contains('player-buy')?'Choose license':control.getAttribute('aria-label');
      const x = Math.max(10,Math.min(innerWidth-tip.offsetWidth-10,r.left+(r.width-tip.offsetWidth)/2));
      tip.style.left = x+'px';
      tip.style.top = (r.top-tip.offsetHeight-8)+'px';
      tip.classList.add('visible');
    },immediate || performance.now()-lastTip<420 ? 0 : 380);
  }
  player.addEventListener('pointerover', e => {
    if (e.pointerType==='mouse') showTip(e.target.closest('button'),false);
  });
  player.addEventListener('pointerout', e => {
    if (target && !target.contains(e.relatedTarget)) hideTip();
  });
  player.addEventListener('focusin', e => {
    if (e.target.matches('button:focus-visible')) showTip(e.target,true);
  });
  player.addEventListener('focusout',hideTip);
  window.addEventListener('resize',hideTip);
  document.addEventListener('keydown',e=>{if(e.key==='Escape')hideTip()});
  document.addEventListener('jt:dialog',hideTip);
  document.addEventListener('jt:render',hideTip);
  document.addEventListener('click',e=>{
    const button=e.target.closest('button[data-action]');
    if (!button) return;
    const action=button.dataset.action;
    if (button.closest('#player')) {
      hideTip();
      if (['shuffle','repeat','mute'].includes(action))
        pop(player.querySelector('[data-action="'+action+'"] svg'));
    }
    if (action==='favorite') pop(button.querySelector('svg'));
  });
  let playing=false;
  function playbackChange(){
    if(playing===!audio.paused)return;
    playing=!audio.paused;
    hideTip();
    pop(player.querySelector('.main-play svg'));
  }
  audio.addEventListener('play',playbackChange);
  audio.addEventListener('pause',playbackChange);

  // A drag previews the order with transforms. Commit once on release.
  let drag;
  const rows = list => [...list.querySelectorAll('.queued-track')];
  function reorder(row,index,focus=true) {
    const list=row.parentElement;
    if(!list)return;
    const items=rows(list);
    const before=items.indexOf(row);
    if (!items[index] || before===index) return;
    const id=row.dataset.queued;
    const to=beatPlaylist.queue().indexOf(items[index].dataset.queued);
    if(!beatPlaylist.move(id,to))return;
    const old=items.map(item=>item.getBoundingClientRect().top);
    list.insertBefore(row,index<before?items[index]:items[index].nextSibling);
    const now=items.map(item=>item.getBoundingClientRect().top);
    items.forEach((item,i)=>{
      if(old[i]!==now[i]&&!prefersQuietMotion()&&focus)
        item.animate([{transform:'translateY('+(old[i]-now[i])+'px)'},{transform:'none'}],{duration:190,easing:ease});
    });
    if(focus)row.querySelector('.queue-grip').focus({preventScroll:true});
    row.scrollIntoView({block:'nearest',behavior:'instant'});
    const hint=modal.querySelector('#queue-instructions');
    hint.textContent=beat(id).title+' moved to position '+(index+1)+' of '+items.length+'.';
  }
  modal.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&drag){e.preventDefault();endDrag(false);return}
    if(!e.target.closest('.queue-grip')||!['ArrowDown','ArrowUp'].includes(e.key))return;
    e.preventDefault();
    const row=e.target.closest('.queued-track');
    reorder(row,rows(row.parentElement).indexOf(row)+(e.key==='ArrowDown'?1:-1));
  });
  let ignoreClick=false;
  modal.addEventListener('click',e=>{
    const handle=e.target.closest('.queue-grip');
    const move=e.target.closest('[data-queue-shift]');
    if(!handle&&!move)return;
    if(ignoreClick && e.detail)return;
    const row=e.target.closest('.queued-track'), list=row.parentElement;
    const index=rows(list).indexOf(row);
    const controls=list.querySelector('.queue-moves');
    controls?.remove();
    if(move)return reorder(row,index+Number(move.dataset.queueShift));
    if(controls?.dataset.for===row.dataset.queued)return;
    const panel=document.createElement('div');
    panel.className='queue-moves';
    panel.dataset.for=row.dataset.queued;
    panel.innerHTML='<button type="button" data-queue-shift="-1" '+(!index?'disabled':'')+'>Move up</button>'+
      '<button type="button" data-queue-shift="1" '+(index===rows(list).length-1?'disabled':'')+'>Move down</button>';
    row.append(panel);
  });
  modal.addEventListener('pointerdown',e=>{
    const handle=e.target.closest('.queue-grip');
    if(!handle||!e.isPrimary||e.button!==0)return;
    ignoreClick=false;
    const row=handle.closest('.queued-track');
    const list=row.parentElement;
    const items=rows(list);
    if(items.length<2)return;
    handle.setPointerCapture(e.pointerId);
    drag={handle,row,list,items,pointer:e.pointerId,y:e.clientY,start:e.clientY,from:items.indexOf(row)};
  });
  function drawDrag(){
    const d=drag;
    if(!d||!d.row.isConnected)return endDrag(false);
    const edge=modal.getBoundingClientRect();
    const speed=d.y<edge.top+49?-7:d.y>edge.bottom-49?7:0;
    if(speed)modal.scrollTop+=speed;
    const offset=d.y-d.start+modal.scrollTop-d.scroll;
    const shift=Math.max(-d.from,Math.min(d.items.length-1-d.from,Math.round(offset/d.height)));
    d.index=d.from+shift;
    d.row.style.transform='translateY('+offset+'px)';
    d.items.forEach((item,i)=>{
      if(item===d.row)return;
      const move=i>d.from&&i<=d.index?-1:i<d.from&&i>=d.index?1:0;
      item.style.transform=move?'translateY('+move*d.height+'px)':'';
    });
    d.frame=speed?requestAnimationFrame(drawDrag):0;
  }
  modal.addEventListener('pointermove',e=>{
    if(!drag||e.pointerId!==drag.pointer)return;
    drag.y=e.clientY;
    if(!drag.active){
      if(Math.abs(drag.y-drag.start)<5)return;
      drag.active=true;
      drag.list.querySelector('.queue-moves')?.remove();
      drag.height=drag.row.offsetHeight;
      drag.scroll=modal.scrollTop;
      drag.row.classList.add('lifted');
      drag.list.classList.add('sorting');
    }
    if(!drag.frame)drag.frame=requestAnimationFrame(drawDrag);
  });
  function endDrag(commit){
    const d=drag;
    if(!d)return;
    drag=null;
    cancelAnimationFrame(d.frame);
    if(!d.active)return;
    ignoreClick=true;
    d.list.classList.remove('sorting');
    d.row.classList.remove('lifted');
    for(const item of d.items)item.style.transform='';
    if(commit&&d.row.isConnected)reorder(d.row,d.index,false);
  }
  modal.addEventListener('pointerup',e=>{
    if(drag?.pointer!==e.pointerId)return;
    if(drag.active){cancelAnimationFrame(drag.frame);drag.y=e.clientY;drawDrag()}
    endDrag(true);
  });
  modal.addEventListener('lostpointercapture',e=>{if(drag?.pointer===e.pointerId)endDrag(false)});
  modal.addEventListener('close',()=>endDrag(false));
})();

// Swipe only reveals buttons. A second, intentional tap performs the action.
(() => {
  let gesture, openRow, suppressClick;
  const width=116;
  function reset(row) {
    if(!row)return;
    row.classList.remove('swiping','swipe-open');
    row.style.removeProperty('--offset');
    row.querySelector('.swipe-actions')?.remove();
    if(openRow===row)openRow=null;
  }
  function reveal(row,side){
    const id=row.dataset.track;
    const tray=document.createElement('div');
    tray.className='swipe-actions '+(side>0?'left':'right');
    if(id){
      const liked=favorites.has(id);
      tray.innerHTML=side>0
        ?buttonIcon('heart',liked?'Unfavorite':'Favorite','favorite',id,liked)+buttonIcon('queue','Add to queue','queue-add',id)
        :buttonIcon('cart','Choose license','choose',id)+buttonIcon('external','Share beat','share-beat',id);
    }else{
      const remove=row.querySelector('[data-action="remove"],[data-action="queue-remove"]');
      if(!remove)return;
      const button=remove.cloneNode(true);
      button.textContent='Remove';
      tray.append(button);
    }
    row.append(tray);
    row.classList.add('swiping');
    openRow=row;
  }
  document.addEventListener('pointerdown',e=>{
    suppressClick=false;
    if(openRow&&!e.target.closest('.swipe-actions'))reset(openRow);
    if(e.pointerType!=='touch'||!e.isPrimary||innerWidth>700||e.clientX<22||e.clientX>innerWidth-22)return;
    if(e.target.closest('button,input,.swipe-actions'))return;
    const row=e.target.closest('.track[data-track],.cart-row,.queued-track');
    if(row)gesture={row,id:e.pointerId,x:e.clientX,y:e.clientY};
  },true);
  document.addEventListener('pointermove',e=>{
    const g=gesture;
    if(!g||e.pointerId!==g.id)return;
    const dx=e.clientX-g.x, dy=e.clientY-g.y;
    if(!g.side){
      if(Math.max(Math.abs(dx),Math.abs(dy))<10)return;
      if(Math.abs(dx)<1.45*Math.abs(dy)||(!g.row.dataset.track&&dx>0)){gesture=null;return}
      g.side=Math.sign(dx);
      g.row.setPointerCapture(e.pointerId);
      reveal(g.row,g.side);
      suppressClick=true;
    }
    g.row.style.setProperty('--offset',g.side*Math.min(width,Math.max(dx*g.side,0))+'px');
  },{passive:true});
  function release(e){
    const g=gesture;
    if(!g||e.pointerId!==g.id)return;
    gesture=null;
    if(!g.side)return;
    if(e.type==='pointerup'&&(e.clientX-g.x)*g.side>46){
      g.row.classList.add('swipe-open');
      g.row.classList.remove('swiping');
      g.row.style.setProperty('--offset',g.side*width+'px');
    }else reset(g.row);
  }
  document.addEventListener('pointerup',release);
  document.addEventListener('pointercancel',release);
  document.addEventListener('click',e=>{
    if(suppressClick&&e.detail){
      e.preventDefault();e.stopImmediatePropagation();suppressClick=false;
    }
  },true);
  document.addEventListener('click',e=>{if(e.target.closest('.swipe-actions'))reset(openRow)});
  document.addEventListener('keydown',e=>{if(e.key==='Escape')reset(openRow)});
  window.addEventListener('resize',()=>reset(openRow));
  document.addEventListener('jt:render',()=>reset(openRow));
  document.addEventListener('jt:catalog',()=>reset(openRow));
})();
