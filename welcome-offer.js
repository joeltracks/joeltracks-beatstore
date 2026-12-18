// The catalog enables this popup only when the coupon service is ready.
const welcomeOfferSeenKey = 'jt:store:welcome-offer-seen';
let welcomeOfferAvailable = false;
let welcomeOfferSeen = false;
try { welcomeOfferSeen = localStorage.getItem(welcomeOfferSeenKey) === '1'; } catch {}

function maybeShowWelcomeOffer() {
  const view = route();
  if (!welcomeOfferAvailable || welcomeOfferSeen || modal.open || document.hidden ||
      (view !== 'store' && !view.startsWith('beat-'))) return;

  welcomeOfferSeen = true;
  try { localStorage.setItem(welcomeOfferSeenKey, '1'); } catch {}
  showDialog('Welcome to Joel Tracks', 'Take 25% off your first purchase.', `
    <form id="welcome-offer-form" class="welcome-offer-form">
      <label class="field" for="welcome-offer-email">Your email
        <input id="welcome-offer-email" name="email" type="email" autocomplete="email" maxlength="254" required>
      </label>
      <label class="welcome-offer-opt-in">
        <input type="checkbox" name="marketingOptIn">
        <span>Send me future discounts and offers by email. I can unsubscribe anytime.</span>
      </label>
      <p class="access-help privacy-note">We’ll use this email to send your code. See our ${privacyFormLink}.</p>
      <div class="welcome-offer-actions">
        <button class="btn" type="submit">Email my code</button>
        <button class="btn secondary" type="button" data-action="close">Continue browsing</button>
      </div>
      <p class="form-status" role="status"></p>
    </form>`);
}

document.addEventListener('jt:render', maybeShowWelcomeOffer);
document.addEventListener('visibilitychange', maybeShowWelcomeOffer);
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
    status.textContent = 'Check your inbox. If this email is eligible, your code will arrive shortly.';
  } catch (error) {
    status.textContent = error.message;
    controls.forEach(control => { control.disabled = false; });
  }
});
