// Animate only the small piece of UI whose state changed.
function feedbackMotion(node,frames,duration=230,delay=0){
  if(!node?.animate||matchMedia('(prefers-reduced-motion: reduce)').matches)return;
  node.animate(frames,{duration,delay,fill:'backwards',easing:'cubic-bezier(.2,.75,.22,1)'});
}
function revealChange(node,delay=0){
  feedbackMotion(node,[{opacity:.3,translate:'0 8px'},{opacity:1,translate:'none'}],240,delay);
}
function confirmAction(node){
  node.classList.add('confirmed');
  revealChange(node);
}
function couponError(input,message){
  input.setAttribute('aria-invalid','true');
  message.classList.add('coupon-error');
  feedbackMotion(input,[0,-5,4,-2,0].map(x=>({translate:x+'px 0'})),270);
}

function storeNotice(text,undo){
  const stack=document.getElementById('notice');
  const item=document.createElement('div');
  item.className='notice-item';
  const label=document.createElement('span');
  label.textContent=text;
  item.append(label);
  let timer;
  function dismiss(){
    clearTimeout(timer);
    item.remove();
  }
  if(undo){
    const button=document.createElement('button');
    button.textContent='Undo';
    button.type='button';
    button.addEventListener('click',()=>{dismiss();undo()},{once:true});
    item.append(button);
  }
  function expire(){
    clearTimeout(timer);
    if(!item.matches(':focus-within')&&!(matchMedia('(hover:hover)').matches&&item.matches(':hover')))timer=setTimeout(dismiss,undo?9500:4500);
  }
  item.addEventListener('pointerenter',e=>{if(e.pointerType==='mouse')clearTimeout(timer)});
  item.addEventListener('pointerleave',expire);
  item.addEventListener('focusin',()=>clearTimeout(timer));
  item.addEventListener('focusout',expire);
  // Keep checkout controls clear on small screens.
  if(document.body.dataset.view!=='studio'&&!undo){
    stack.querySelectorAll('.notice-item:not(:has(button))').forEach(old=>old.remove());
  }
  while(stack.childElementCount>=3)stack.firstElementChild.remove();
  stack.append(item);
  revealChange(item);
  expire();
}

function cartPositions(){
  return new Map([...document.querySelectorAll('.cart-row')].map(row=>
    [row.querySelector('.cart-art').dataset.id,row.getBoundingClientRect().top]));
}
function settleCart(previous){
  for(const row of document.querySelectorAll('.cart-row')){
    const y=previous.get(row.querySelector('.cart-art').dataset.id);
    if(y===undefined)revealChange(row);
    else feedbackMotion(row,[{translate:'0 '+(y-row.getBoundingClientRect().top)+'px'},{translate:'none'}]);
  }
  revealChange(document.querySelector('.order-summary .total strong'));
}
function rememberRemoval(id){
  const index=cart.findIndex(row=>row.beatId===id);
  const item=cart[index], positions=cartPositions();
  return ()=>{
    settleCart(positions);
    if(!item)return;
    storeNotice((beat(id)?.title||'Beat')+' removed from your cart.',()=>{
      if(route()==='checkout'||cart.some(row=>row.beatId===id))return announce('Check the current selection in your cart.');
      const before=cartPositions();
      cart.splice(index,0,item);
      if(!cartRows().includes(item)){
        cart.splice(cart.indexOf(item),1);
        return announce('This license is no longer available.');
      }
      save('cart',cart);
      agreementsReviewed=false;
      renderRoute();
      settleCart(before);
      document.querySelector('.cart-link')?.focus({preventScroll:true});
      announce('Restored to your cart.');
    });
  };
}
document.addEventListener('jt:cart-add',()=>{
  feedbackMotion(document.querySelector('.cart-count'),[{scale:1},{scale:1.32},{scale:1}],280,275);
});
window.addEventListener('hashchange',()=>document.getElementById('notice').replaceChildren());


// Retain the original select and change handler as the source for supported dates.
function dateChoices(select){
  if(!select||select.hidden)return;
  const group=document.createElement('div');
  group.className='period-switch';
  group.setAttribute('role','group');
  group.setAttribute('aria-label',select.labels[0]?.textContent||'Report period');
  group.style.setProperty('--periods',select.options.length);
  const marker=document.createElement('i');
  marker.style.translate=select.selectedIndex*100+'%';
  group.append(marker);
  for(const option of select.options){
    const choice=document.createElement('button');
    choice.type='button';
    choice.textContent=option.text;
    choice.setAttribute('aria-pressed',option.selected);
    choice.onclick=()=>{
      if(option.selected)return;
      const prior=select.selectedIndex;
      select.value=option.value;
      select.dispatchEvent(new Event('change',{bubbles:true}));
      const current=document.getElementById(select.id);
      if(!current)return;
      const next=current.nextElementSibling;
      const buttons=next.querySelectorAll('button');
      buttons.forEach((el,i)=>el.setAttribute('aria-pressed',i===current.selectedIndex));
      const pill=next.querySelector('i');
      if(pill){
        pill.style.translate=current.selectedIndex*100+'%';
        feedbackMotion(pill,[{translate:prior*100+'%'},{translate:pill.style.translate}]);
      }
      buttons[current.selectedIndex]?.focus({preventScroll:true});
    };
    group.append(choice);
  }
  select.hidden=true;
  select.after(group);
}

// Move selections between the existing fixed labels. Saving still requires Save spotlights.
function spotlightControls(form){
  if(!form||form.dataset.sortable)return;
  form.dataset.sortable='true';
  const slots=[...form.querySelectorAll('[data-slot]')];
  const fields=slots.map(row=>row.querySelector('select'));
  const status=form.querySelector('#seller-feature-status');
  const label=form.elements.namedItem('label').closest('label');
  slots[0].before(label);
  form.addEventListener('change',()=>{
    status.classList.remove('confirmed');
    status.textContent='Save spotlights to update the storefront.';
  });
  function move(from,to){
    if(from===to||to<0||to>=slots.length)return;
    const values=fields.map(field=>field.value);
    values.splice(to,0,...values.splice(from,1));
    fields.forEach((field,i)=>{
      if(field.value!==values[i]){
        field.value=values[i];
        revealChange(field);
      }
    });
    status.classList.remove('confirmed');
    status.textContent='Order changed. Save spotlights to update the storefront.';
    slots[to].parentElement.querySelector('.slot-handle').focus({preventScroll:true});
  }
  slots.forEach((row,i)=>{
    const wrap=document.createElement('div');
    wrap.className='slot-control';
    row.before(wrap);
    wrap.append(row);
    const title=row.firstChild.textContent;
    function control(label,html){
      const button=document.createElement('button');
      button.type='button';
      button.setAttribute('aria-label',label+' '+title+' selection');
      button.innerHTML=html;
      wrap.append(button);
      return button;
    }
    const grip=control('Drag to reorder','⠿');
    grip.className='slot-handle';
    for(const step of [-1,1]){
      const button=control(step<0?'Move up':'Move down',step<0?'↑':'↓');
      button.disabled=!fields[i+step];
      button.onclick=()=>move(i,i+step);
    }
    grip.onkeydown=e=>{
      if(!['ArrowUp','ArrowDown'].includes(e.key))return;
      e.preventDefault();
      move(i,i+(e.key==='ArrowUp'?-1:1));
    };
    grip.onpointerdown=e=>{
      if(e.button!==0||!e.isPrimary)return;
      const centers=fields.map(field=>{
        const r=field.getBoundingClientRect();
        return r.top+r.height/2;
      });
      let target=i;
      grip.setPointerCapture(e.pointerId);
      wrap.classList.add('drag-slot');
      grip.onpointermove=event=>{
        const dy=event.clientY-e.clientY;
        target=centers.reduce((best,y,k)=>Math.abs(y-centers[i]-dy)<Math.abs(centers[best]-centers[i]-dy)?k:best,i);
        fields.forEach((field,k)=>{
          const offset=k===i?dy:k>i&&k<=target?centers[k-1]-centers[k]:k<i&&k>=target?centers[k+1]-centers[k]:0;
          field.style.translate='0 '+offset+'px';
        });
      };
      grip.onpointerup=()=>move(i,target);
      grip.onlostpointercapture=()=>{
        wrap.classList.remove('drag-slot');
        fields.forEach(field=>field.style.removeProperty('translate'));
        grip.onpointermove=grip.onpointerup=null;
      };
    };
  });
}
document.addEventListener('jt:render',()=>{
  document.querySelectorAll('#seller-chart-range,#seller-trend-period,#seller-demand-period').forEach(dateChoices);
  spotlightControls(document.getElementById('seller-feature-form'));
});
