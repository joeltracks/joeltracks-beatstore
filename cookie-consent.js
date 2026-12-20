// Same name and version as the server-side check on /api/activity.
const cookieChoiceName = location.protocol === 'https:' ? '__Host-jt-cookie-choice' : 'jt-cookie-choice-local';
const cookieChoiceMaxAge = 180 * 24 * 60 * 60;
const cookieNotice = document.getElementById('cookie-consent');
const cookieToggle = cookieNotice.querySelector('.cookie-toggle');
const cookiePanel = document.getElementById('cookie-settings-panel');
const cookiePolicyDetails = document.getElementById('cookie-policy-details');
let dismissedForPage = false;
let settingsTrigger = null;
let lastCookieChoice;
let cookieNoticeHeight;

function getCookieChoice() {
  if (dismissedForPage) return 'denied';
  try {
    const prefix = cookieChoiceName + '=';
    const entry = document.cookie.split(';').map(cookie => cookie.trim()).find(cookie => cookie.startsWith(prefix));
    const value = entry?.slice(prefix.length);
    if (value === 'v2.granted') return 'granted';
    if (value === 'v1.denied') return 'denied';
  } catch {
    // Blocked cookie access leaves optional features off.
  }
  return null;
}

function hasOptionalCookieConsent() {
  return getCookieChoice() === 'granted';
}

function measureCookieNotice() {
  const height = cookieNotice.offsetHeight;
  if (height === cookieNoticeHeight) return;
  cookieNoticeHeight = height;
  document.documentElement.style.setProperty('--cookie-notice-height', height + 'px');
}

function setCookiePanelOpen(open) {
  if (!open && !cookieNotice.hidden && cookiePanel.contains(document.activeElement)) {
    cookieToggle.focus({ preventScroll: true });
  }
  if (open) {
    cookiePolicyDetails.open = false;
    cookiePanel.scrollTop = 0;
  }
  cookieNotice.dataset.open = String(open);
  cookieToggle.setAttribute('aria-expanded', String(open));
  cookiePanel.inert = !open;
  cookiePanel.setAttribute('aria-hidden', String(!open));
}

function syncCookieNotice() {
  const choice = getCookieChoice();
  const hide = Boolean(choice && !settingsTrigger);
  const focusWillHide = hide && !cookieNotice.hidden && cookieNotice.contains(document.activeElement);
  cookieNotice.hidden = hide;
  if (hide) setCookiePanelOpen(false);
  if (focusWillHide) document.getElementById('main')?.focus({ preventScroll: true });
  cookieNotice.inert = hide;
  measureCookieNotice();
  if (choice !== lastCookieChoice) {
    lastCookieChoice = choice;
    document.dispatchEvent(new Event('jt:cookie-consent'));
  }
}

function restoreCookieFocus() {
  const trigger = settingsTrigger;
  const focusedInNotice = cookieNotice.contains(document.activeElement);
  settingsTrigger = null;
  setCookiePanelOpen(false);
  syncCookieNotice();
  if (trigger?.isConnected) trigger.focus({ preventScroll: true });
  else if (trigger || (focusedInNotice && cookieNotice.hidden)) {
    document.getElementById('main')?.focus({ preventScroll: true });
  }
  else if (focusedInNotice) cookieToggle.focus({ preventScroll: true });
}

function saveCookieChoice(choice) {
  dismissedForPage = false;
  try {
    const secure = location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `${cookieChoiceName}=${choice==='granted'?'v2.granted':'v1.denied'}; Path=/; Max-Age=${cookieChoiceMaxAge}; SameSite=Lax${secure}`;
  } catch {
    // Check below whether the browser accepted the preference.
  }
  if (getCookieChoice() !== choice) {
    if (choice === 'denied') {
      dismissedForPage = true;
      announce('Optional features are off for this page. Your browser could not save the choice.');
    } else {
      cookieNotice.querySelector('[role="status"]').textContent = 'Your browser could not save this choice. Optional features remain off.';
      return;
    }
  } else {
    cookieChoiceChannel?.postMessage('changed');
  }
  restoreCookieFocus();
}

let cookieChoiceChannel;
try {
  if (typeof BroadcastChannel === 'function') cookieChoiceChannel = new BroadcastChannel('jt:cookie-choice');
} catch {
  // Focus and visibility checks also pick up changes made in another tab.
}
cookieChoiceChannel?.addEventListener('message', syncCookieNotice);
window.addEventListener('focus', syncCookieNotice);
window.addEventListener('pageshow', syncCookieNotice);
document.addEventListener('visibilitychange', () => { if (!document.hidden) syncCookieNotice(); });
if (typeof ResizeObserver === 'function') new ResizeObserver(measureCookieNotice).observe(cookieNotice);
else window.addEventListener('resize', measureCookieNotice);

cookieToggle.addEventListener('click', () => {
  if (cookieNotice.dataset.open === 'true') restoreCookieFocus();
  else setCookiePanelOpen(true);
});
function openCookieSettings(trigger, showPolicy = false) {
  settingsTrigger = trigger;
  cookieNotice.querySelector('[role="status"]').textContent = '';
  syncCookieNotice();
  setCookiePanelOpen(true);
  cookiePolicyDetails.open = showPolicy;
  cookieToggle.focus({ preventScroll: true });
}
document.addEventListener('click', event => {
  const settings = event.target.closest('[data-cookie-settings]');
  if (settings) {
    openCookieSettings(settings);
    return;
  }
  const choice = event.target.closest('#cookie-consent [data-cookie-choice]')?.dataset.cookieChoice;
  if (choice === 'granted' || choice === 'denied') saveCookieChoice(choice);
});
cookieNotice.addEventListener('keydown', event => {
  if (event.key === 'Escape' && cookieNotice.dataset.open === 'true') {
    event.preventDefault();
    restoreCookieFocus();
  }
});
cookiePolicyDetails.addEventListener('click', event => {
  if (event.target.closest('a[href="#privacy"]') && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
    restoreCookieFocus();
  }
});

// The prototype stored activity counts locally. Current analytics only use consented aggregate events.
try { localStorage.removeItem('jt:store:metrics'); } catch {}
setCookiePanelOpen(false);
syncCookieNotice();

function showPrivacyPolicy() {
  nav(page('Privacy policy', 'Last updated December 20, 2026', `
    <div class="privacy-policy">
      <p>Joel Tracks is an independent beat store operated by Erick Gatuna Mbugua in Kenya. This policy explains how we handle personal information when you browse beats, contact us, negotiate a license or use checkout and purchase access.</p>

      <section aria-labelledby="privacy-information">
        <h2 id="privacy-information">What information we collect</h2>
        <ul>
          <li><strong>Purchases and licenses.</strong> When checkout is available, we collect your buyer name, delivery email, beat and license selections, and records of your quote and agreement acceptance. We also receive a payment reference, amount, currency and status from the payment provider.</li>
          <li><strong>Offers and messages.</strong> If you make an offer, we collect your artist or label name, preferred email, proposed price and any splits or terms you choose to share. We also keep the messages you send when you ask for help or discuss an order.</li>
          <li><strong>Purchase access.</strong> To email a secure link, we use your purchase email and order reference. Confirming the link creates a temporary browser session for that order.</li>
          <li><strong>Saved carts.</strong> If you request a one-time reminder, we store your email and standard license selections to send a cart link after 24 hours. We check for purchases using that email. You can cancel in your cart or unsubscribe through the reminder. We remove reminder records seven days after sending, or after seven days if unsent. We keep a hashed address to honor unsubscribes. This does not sign you up for marketing.</li>
          <li><strong>Welcome coupons and offers.</strong> We use the email you enter to send a requested code and check first-purchase eligibility. Future discount emails require a separate opt-in and confirmation. You can unsubscribe through the link in those emails.</li>
          <li><strong>Technical information.</strong> Hosting and security services process information such as IP addresses, browser information and request logs to deliver the site and protect it from abuse.</li>
        </ul>
        <p>You can browse and preview beats without creating a shopper account. We need the information marked as required to prepare your quote, respond to an offer or find your order. Without it, we may be unable to complete that request.</p>
      </section>

      <section aria-labelledby="privacy-use">
        <h2 id="privacy-use">How we use your information</h2>
        <p>We use your details to respond to requests, negotiate and deliver licenses, confirm payments, provide files and support purchases. We also use limited information to protect the site, investigate payment or access problems, keep financial records and meet legal obligations. We rely on fulfilling your request or agreement, our legitimate interest in operating a secure store, or our legal obligations, as appropriate. Optional analytics depend on your consent.</p>
      </section>

      <section aria-labelledby="privacy-sharing">
        <h2 id="privacy-sharing">Services we use and information we share</h2>
        <ul>
          <li><strong>Vercel, Supabase and Cloudflare.</strong> These services host and run the storefront, store order and license records, and serve artwork, previews and authorized downloads.</li>
          <li><strong>Paystack.</strong> When checkout is available, we send the email and transaction information needed to start payment. You enter payment credentials on Paystack’s hosted page. Joel Tracks does not receive or store full card numbers or card security codes. Read <a href="https://paystack.com/terms">Paystack’s privacy policy</a>.</li>
          <li><strong>Google Gmail.</strong> We use Gmail for purchase confirmations, secure access links, requested coupons, subscription confirmations, offer responses and customer correspondence.</li>
        </ul>
        <p>We may also disclose information when the law requires it or when necessary to handle a dispute, investigate fraud or protect the store. If you follow an external link from the blog or elsewhere on the site, that service handles your visit under its own privacy policy.</p>
      </section>

      <section aria-labelledby="privacy-cookies">
        <h2 id="privacy-cookies">Cookies, browser storage and analytics</h2>
        <p>With your permission, PostHog in the United States uses a random per-tab identifier to measure referral sources, campaigns, listening time, license choices, cart activity, discounts and purchase completion. We use masked session recordings and heatmaps on public browsing pages to improve navigation. We exclude forms, checkout and the seller dashboard from recordings. Decline optional cookies or change your choice in Cookie settings to stop collection.</p>
        <p>We use necessary cookies to remember your choices and secure checkout and purchase access. Your browser stores cart and favorite preferences locally. If you allow optional features, we count actions such as beat plays, listening milestones, favorite saves, cart additions and short catalog searches. Optional animation code may load from jsDelivr. You can change your choice at any time.</p>
        <p>When you favorite a beat, your browser also stores a random key for that beat. We store a hashed version with the beat to count one public favorite per browser and remove it when you unlike it. Public totals show counts only. If you clear your site data, this browser loses the key needed to remove its earlier favorites.</p>
        <p>Your browser remembers whether it has shown the welcome offer so it does not repeat on every visit.</p>
        <p>Open Cookie settings to read the full cookie policy or update your choice.</p>
        <button type="button" class="btn secondary" data-cookie-settings>Cookie settings</button>
      </section>

      <section aria-labelledby="privacy-storage">
        <h2 id="privacy-storage">Where information is processed and how long we keep it</h2>
        <p>We operate from Kenya. Our database is hosted in the eastern United States, and our providers may process information in other countries. Kenyan data protection rules apply to transfers from Kenya. Contact us to ask about the safeguards that apply to a particular transfer.</p>
        <p>We keep order, payment and license records to support your agreement and meet accounting and legal obligations. We keep offer and support correspondence as needed to respond, follow up and resolve disputes. Record retention depends on the purpose and any legal obligation. Access links and browser sessions expire separately from the underlying records.</p>
        <p>We use encrypted connections, restricted access to order records and temporary links for purchased files. Please keep your order-access links private.</p>
      </section>

      <section aria-labelledby="privacy-rights">
        <h2 id="privacy-rights">Your choices and rights</h2>
        <p>You may ask how we use your information, request access or correction, or object to certain uses. Depending on applicable law, you may also be able to request deletion, restriction or a copy in a portable format. Some records may need to be kept to fulfill your agreement or meet legal obligations. You can withdraw consent for future optional analytics in Cookie settings.</p>
        <p>Email <a href="${emailLink('Privacy request')}">${contactEmail}</a> with a description of your request. We may ask you to verify your identity. You can also <a href="https://www.odpc.go.ke/file-a-complaint/">file a complaint with Kenya’s Office of the Data Protection Commissioner</a>.</p>
      </section>

      <section aria-labelledby="privacy-updates">
        <h2 id="privacy-updates">Changes to this policy</h2>
        <p>When we update this policy, we’ll post the new version here and update the date at the top of the page.</p>
      </section>
    </div>`));
}
