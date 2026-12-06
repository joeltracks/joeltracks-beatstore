import { mountEffectSet } from './effects/runtime.js';

const portal = { portal: () => import('./effects/effects/portal.js') };
const main = document.getElementById('main');
let current, consent, animation, setupTimer;

function connectPortal() {
  const host = main.querySelector('.store-portal-host');
  const allowed = hasOptionalCookieConsent();
  if (host === current && consent === allowed) return;
  clearTimeout(setupTimer);
  animation?.destroy();
  animation = undefined;
  current = host;
  consent = allowed;
  if (!host || !allowed || typeof IntersectionObserver !== 'function' || typeof ResizeObserver !== 'function') return;
  // Probe frame timing after the catalog and fonts settle. The letter works as a normal link right away.
  setupTimer = setTimeout(() => {
    if (current === host && host.isConnected && hasOptionalCookieConsent()) {
      animation = mountEffectSet(portal, host, { effects: { portal: true } });
    }
  }, 400);
}

const observer = new MutationObserver(connectPortal);
observer.observe(main, { childList: true });
document.addEventListener('jt:cookie-consent', connectPortal);
connectPortal();
window.addEventListener('pagehide', event => {
  if (event.persisted) return;
  observer.disconnect();
  document.removeEventListener('jt:cookie-consent', connectPortal);
  clearTimeout(setupTimer);
  animation?.destroy();
});
