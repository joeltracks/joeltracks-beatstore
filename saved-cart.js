// Store only standard beat/license selections locally. Reminder links never contain an email.
let cartRemindersEnabled=false, cartLink;
const standardItems=rows=>rows.filter(i=>i.tierId!=='custom').map(({beatId,tierId})=>({beatId,tierId}));
function pendingReminder(){
  const item=read('cart-reminder',null);
  return item?.expires>Date.now()?item:null;
}
function savedCartMarkup(rows){
  const items=standardItems(rows);
  if(!items.length)return '';
  const saved=JSON.stringify(standardItems(read('cart',[])))===JSON.stringify(items);
  const note=saved?'Saved in this browser':'Keep this tab open. Browser storage is unavailable.';
  return '<section class="cart-save"><p>'+note+(items.length<rows.length?' · Reopen custom offers from your private email.':'')+'</p>'+
    (pendingReminder()?'<button type="button" class="text-link" id="cancel-cart-reminder">Cancel email reminder</button>':
      cartRemindersEnabled&&items.length<=30?'<form id="cart-reminder"><label><input type="checkbox" name="remind" required> Email me one reminder in 24 hours if I haven’t purchased.</label>'+
      '<div hidden><label class="field">Email address<input name="email" type="email" autocomplete="email" required maxlength="254"></label>'+
      '<p class="access-help">Use your checkout email. Changing your cart cancels the reminder. No newsletter signup.</p>'+
      '<button class="btn secondary small">Set reminder</button></div></form>':'')+
    '<p role="status" id="cart-reminder-status"></p></section>';
}
async function cancelReminder(reminder){
  await accessAPI('cart-reminders/cancel',{token:reminder.token});
  if(read('cart-reminder',null)?.token===reminder.token)save('cart-reminder',null);
}
function updateCartReminder(rows){
  const reminder=pendingReminder();
  if(!reminder||reminder.cart===JSON.stringify(standardItems(rows)))return;
  cancelReminder(reminder).then(()=>{
    if(route()==='cart')showCart();
    announce('Cart changed. Email reminder cancelled.');
  }).catch(()=>announce('Could not cancel your reminder. Retry in the cart.'));
}
document.addEventListener('change',e=>{
  if(e.target.matches('#cart-reminder [name=remind]'))e.target.form.querySelector('div').hidden=!e.target.checked;
});
document.addEventListener('click',async e=>{
  if(e.target.id!=='cancel-cart-reminder')return;
  const reminder=pendingReminder();
  try{
    if(reminder)await cancelReminder(reminder);
    if(route()==='cart')showCart();
    announce('Reminder cancelled.');
  }catch{announce('Unable to cancel. Try again.');}
});
document.addEventListener('submit',async e=>{
  const form=e.target;
  if(form.id!=='cart-reminder')return;
  e.preventDefault();
  const button=form.querySelector('button');
  if(button.disabled||!form.elements.remind.checked)return;
  const status=document.getElementById('cart-reminder-status');
  const items=standardItems(cartRows());
  button.disabled=true;
  status.textContent='Setting reminder…';
  try{
    const {token}=await accessAPI('cart-reminders/request',{email:form.elements.email.value,items,optIn:true});
    const reminder={token,expires:Date.now()+86400000,cart:JSON.stringify(items)};
    save('cart-reminder',reminder);
    if(!pendingReminder()||JSON.stringify(standardItems(cartRows()))!==reminder.cart){
      await cancelReminder(reminder);
      throw Error('Reminder cancelled. Check your cart and browser storage.');
    }
    if(route()==='cart')showCart();
    announce('One email reminder scheduled.');
  }catch(error){status.textContent=error.message;button.disabled=false;}
});

function captureCartLink(){
  const [action,token]=location.hash.slice(6).split('=');
  cartLink={action,token};
  history.replaceState(null,'','#cart-link');
}
function showCartLink(){
  const restore=cartLink?.action==='restore';
  const label=restore?'Restore saved beats':'Stop cart reminders';
  nav(page(label,'',cartLink?'<p>'+(restore?'Available beats will be added at current prices. Your current selections take priority.':'Confirm to unsubscribe from future cart reminders.')+
    '</p><button class="btn" id="cart-link-confirm">'+label+'</button><p role="status" id="cart-link-message"></p>':'Reopen your private reminder email.'));
  const button=document.getElementById('cart-link-confirm');
  if(!button)return;
  button.disabled=restore&&catalogStatus==='loading';
  button.onclick=async()=>{
    button.disabled=true;
    const status=document.getElementById('cart-link-message');
    try{
      if(restore&&catalogStatus==='error')throw Error('Reload your original link when the library is available.');
      const result=await accessAPI('cart-reminders/'+cartLink.action,{token:cartLink.token});
      if(restore){
        let missing=0;
        for(const {beatId,tierId} of result.items){
          const track=beat(beatId);
          if(!track||!available(track,tierId)){missing++;continue;}
          if(!cart.some(i=>i.beatId===beatId))cart.push({beatId,tierId});
        }
        save('cart',cart);agreementsReviewed=false;location.hash='cart';
        announce(missing?'Some licenses are no longer available.':'Saved cart restored.');
      }else status.textContent='You’ve unsubscribed from cart reminders.';
      cartLink=undefined;
    }catch(error){status.textContent=error.message;button.disabled=false;}
  };
}
