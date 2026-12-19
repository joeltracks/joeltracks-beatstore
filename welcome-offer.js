// The catalog enables this popup only when the coupon service is ready.
const welcomeOfferSeenKey = 'jt:store:welcome-offer-seen';
let welcomeOfferAvailable = false;
let welcomeOfferSeen = false;
let welcomePreference;
try { welcomeOfferSeen = localStorage.getItem(welcomeOfferSeenKey) === '1'; } catch {}

function maybeShowWelcomeOffer() {
  const view = route();
  if (!welcomeOfferAvailable || modal.open || document.hidden ||
      (view !== 'store' && !view.startsWith('beat-'))) return;
  const url = new URL(location.href);
  const requested = url.searchParams.get('welcome') === '1';
  if (welcomeOfferSeen && !requested) return;

  showDialog('Welcome to Joel Tracks', '', `
    <form id="welcome-offer-form" class="welcome-offer-form">
      <p class="welcome-offer-headline"><strong>25% OFF</strong> <span>your first purchase</span></p>
      <label class="field" for="welcome-offer-email">Your email
        <input id="welcome-offer-email" name="email" type="email" autocomplete="email" maxlength="254" required>
      </label>
      <label class="welcome-offer-opt-in">
        <input type="checkbox" name="marketingOptIn">
        <span>Send me future discounts and offers by email. You can unsubscribe at any time.</span>
      </label>
      <p class="access-help privacy-note">We’ll use this email to send your code. See our ${privacyFormLink}.</p>
      <button class="btn" type="submit">Email my code</button>
      <p class="form-status" role="status"></p>
    </form>`);
  welcomeOfferSeen = true;
  globalThis.jtEvent?.('welcome_offer_shown');
  try { localStorage.setItem(welcomeOfferSeenKey, '1'); } catch {}
  // Consume the explicit link so a refresh respects the first-visit preference.
  if (requested) {
    url.searchParams.delete('welcome');
    history.replaceState(history.state, '', url.href);
  }
}

document.addEventListener('jt:render', maybeShowWelcomeOffer);
document.addEventListener('visibilitychange', maybeShowWelcomeOffer);
function captureWelcomePreference() {
  const match=location.hash.match(/^#welcome-(confirm|unsubscribe)=([a-f0-9]{64})$/);
  welcomePreference=match&&{action:match[1],token:match[2]};
  history.replaceState(history.state,'',location.pathname+'#welcome-email');
}

function showWelcomePreference() {
  if(!welcomePreference){
    nav(page('Email preferences','', '<p>Open the email preferences link in your Joel Tracks message.</p>'));
    return;
  }
  const confirm=welcomePreference.action==='confirm';
  nav(page('Email preferences','', '<section class="access-panel"><h2>'+(confirm?'Confirm future offers':'Unsubscribe from future offers')+
    '</h2><button class="btn" type="button" id="welcome-preference">'+(confirm?'Confirm subscription':'Unsubscribe')+
    '</button><p class="form-status" role="status"></p></section>'));
  const button=document.getElementById('welcome-preference');
  const status=button.nextElementSibling;
  button.addEventListener('click',async()=>{
    button.disabled=true;
    try{
      const {action,token}=welcomePreference;
      await accessAPI('welcome-offer/'+action,{token});
      welcomePreference=undefined;
      status.textContent=confirm?'You’re subscribed to Joel Tracks offers.':'You’re unsubscribed from Joel Tracks offers.';
    }catch(error){status.textContent=error.message;button.disabled=false;}
  });
}

document.addEventListener('submit', async event => {
  const form = event.target;
  if (form.id !== 'welcome-offer-form') return;
  event.preventDefault();
  const submit = form.querySelector('[type="submit"]');
  if (submit.disabled || !form.reportValidity()) return;
  const data = new FormData(form);
  const controls = [form.elements.email, form.elements.marketingOptIn, submit];
  const status = form.querySelector('[role="status"]');
  controls.forEach(control => { control.disabled = true; });
  status.textContent = 'Requesting your code…';
  try {
    await accessAPI('welcome-offer', {
      email: data.get('email').trim(),
      marketingOptIn: data.has('marketingOptIn')
    });
    globalThis.jtEvent?.('welcome_coupon_requested');
    status.textContent = 'Check your inbox. If this email is eligible, your code will arrive shortly.';
  } catch (error) {
    status.textContent = error.message;
    controls.forEach(control => { control.disabled = false; });
  }
});
