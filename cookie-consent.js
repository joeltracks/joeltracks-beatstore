// Same name and version as the server-side check on /api/activity.
const cookieChoiceName = location.protocol === 'https:' ? '__Host-jt-cookie-choice' : 'jt-cookie-choice-local';
const cookieChoiceMaxAge = 180 * 24 * 60 * 60;
const cookieNotice = document.getElementById('cookie-consent');
const cookieToggle = cookieNotice.querySelector('.cookie-toggle');
const cookiePanel = document.getElementById('cookie-settings-panel');
let dismissedForPage = false;
let settingsTrigger = null;
let lastCookieChoice;

function getCookieChoice() {
  if (dismissedForPage) return 'denied';
  try {
    const prefix = cookieChoiceName + '=';
    const entry = document.cookie.split(';').map(cookie => cookie.trim()).find(cookie => cookie.startsWith(prefix));
    const value = entry?.slice(prefix.length);
    if (value === 'v1.granted') return 'granted';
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
  document.documentElement.style.setProperty('--cookie-notice-height', cookieNotice.offsetHeight + 'px');
}

function setCookiePanelOpen(open) {
  if (!open && !cookieNotice.hidden && cookiePanel.contains(document.activeElement)) {
    cookieToggle.focus({ preventScroll: true });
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
    document.cookie = `${cookieChoiceName}=v1.${choice}; Path=/; Max-Age=${cookieChoiceMaxAge}; SameSite=Lax${secure}`;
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
document.addEventListener('click', event => {
  const settings = event.target.closest('[data-cookie-settings]');
  if (settings) {
    settingsTrigger = settings;
    cookieNotice.querySelector('[role="status"]').textContent = '';
    syncCookieNotice();
    setCookiePanelOpen(true);
    cookieToggle.focus({ preventScroll: true });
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

// The prototype stored activity counts locally. Current analytics only use consented aggregate events.
try { localStorage.removeItem('jt:store:metrics'); } catch {}
setCookiePanelOpen(false);
syncCookieNotice();

function showCookiePolicy() {
  nav(page('Cookie policy', 'How Joel Tracks uses cookies and browser storage.', `
    <div class="cookie-policy">
      <section aria-labelledby="essential-cookies">
        <h2 id="essential-cookies">Cookies that keep the site working</h2>
        <p>Cookies are small files saved by your browser. These first-party cookies remember your choice or keep a secure session active. You can decline optional cookies and still use these features.</p>
        <dl class="cookie-inventory">
          <div><dt><code>__Host-jt-cookie-choice</code></dt><dd>Remembers whether you accepted or declined optional cookies for 180 days. It stores the choice and policy version.</dd></div>
          <div><dt><code>__Host-jt-checkout</code></dt><dd>When checkout is available, keeps your quote and payment status tied to the same browser for up to 30 minutes.</dd></div>
          <div><dt><code>__Host-jt-order</code></dt><dd>Only set when an eligible buyer confirms a secure purchase-access link. It gives that browser access to the order for up to 30 minutes.</dd></div>
          <div><dt><code>__Host-jt-seller-recovery</code></dt><dd>Only set when the seller requests a password reset. It keeps recovery in the same browser for up to 10 minutes per step and cannot open the dashboard.</dd></div>
          <div><dt><code>__Host-jt-seller</code></dt><dd>Only set during seller sign-in. It lasts up to 10 minutes before authenticator verification or up to eight hours after verification, with a 30-minute inactivity limit for the verified session.</dd></div>
        </dl>
        <p>Your browser also keeps your cart, favorites, and playback volume on this device until you clear the site’s data. These preferences use local storage instead of cookies.</p>
      </section>
      <section aria-labelledby="optional-cookies">
        <h2 id="optional-cookies">Optional features</h2>
        <p>If you accept, Joel Tracks counts preview starts, listening milestones, favorite saves, cart additions, tag selections, and short search phrases, including searches that return no beats. Listening milestones count previews that play 30 seconds of audio or finish after most of the beat has played. We use these counts to understand beat activity and improve the catalog. Search reporting filters out email addresses, links, and long number strings. The reports count actions and use no analytics cookie or persistent browser identifier. The letter portal can also load its animation code from jsDelivr, which receives the network information needed to deliver the script.</p>
        <p>Declining or withdrawing consent stops future activity reporting and keeps the letter link usable without the animation. Joel Tracks currently uses no advertising or social tracking scripts. If you follow an external link, that service manages its own cookies.</p>
      </section>
      <section aria-labelledby="manage-cookies">
        <h2 id="manage-cookies">Manage your choice</h2>
        <p>You can change your choice at any time here or through Cookie settings in the footer. You can also block cookies or clear site data in your browser settings. Clearing site data resets your consent choice, cart, favorites, and any secure session stored in this browser.</p>
        <button type="button" class="btn secondary" data-cookie-settings>Cookie settings</button>
      </section>
      <p>See the <a href="#privacy">Privacy policy</a> for how we use and protect your information.</p>
      <p>For questions, <a class="text-link" href="${emailLink('Cookie policy question')}">email Joel Tracks</a>.</p>
    </div>`));
}

function showPrivacyPolicy() {
  nav(page('Privacy policy', 'Last updated December 16, 2026', `
    <div class="privacy-policy">
      <p>Joel Tracks is an independent beat store operated by Erick Gatuna Mbugua in Kenya. This policy explains how we handle personal information when you browse beats, contact us, negotiate a license or use checkout and purchase access.</p>

      <section aria-labelledby="privacy-information">
        <h2 id="privacy-information">What information we collect</h2>
        <ul>
          <li><strong>Purchases and licenses.</strong> When checkout is available, we collect your buyer name, delivery email, beat and license selections, and records of your quote and agreement acceptance. We also receive a payment reference, amount, currency and status from the payment provider.</li>
          <li><strong>Offers and messages.</strong> If you make an offer, we collect your artist or label name, preferred email, proposed price and any splits or terms you choose to share. We also keep the messages you send when you ask for help or discuss an order.</li>
          <li><strong>Purchase access.</strong> To email a secure link, we use your purchase email and order reference. Confirming the link creates a temporary browser session for that order.</li>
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
          <li><strong>Google Gmail.</strong> We use Gmail for purchase confirmations, secure access links, offer responses and customer correspondence.</li>
        </ul>
        <p>We may also disclose information when the law requires it or when necessary to handle a dispute, investigate fraud or protect the store. If you follow an external link from the blog or elsewhere on the site, that service handles your visit under its own privacy policy.</p>
      </section>

      <section aria-labelledby="privacy-cookies">
        <h2 id="privacy-cookies">Cookies, browser storage and analytics</h2>
        <p>We use necessary cookies to remember your choices and secure checkout and purchase access. Your browser stores cart and favorite preferences locally. If you allow optional features, we count actions such as beat plays, listening milestones, favorite saves, cart additions and short catalog searches. Optional animation code may load from jsDelivr. You can change your choice at any time.</p>
        <p>Read the <a href="#cookies">Cookie policy</a> for the full list.</p>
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
