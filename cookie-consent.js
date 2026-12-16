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
      <p>For questions, <a class="text-link" href="${emailLink('Cookie policy question')}">email Joel Tracks</a>.</p>
    </div>`));
}
