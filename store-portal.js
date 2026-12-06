import { mountEffectSet } from './effects/runtime.js';

const portal = { portal: () => import('./effects/effects/portal.js') };
const main = document.getElementById('main');
let current, animation, setupTimer;

function connectPortal() {
  const host = main.querySelector('.store-portal-host');
  if (host === current) return;
  clearTimeout(setupTimer);
  animation?.destroy();
  animation = undefined;
  current = host;
  if (!host || typeof IntersectionObserver !== 'function' || typeof ResizeObserver !== 'function') return;
  // Probe frame timing after the catalog and fonts settle. The letter works as a normal link right away.
  setupTimer = setTimeout(() => {
    if (current === host && host.isConnected) animation = mountEffectSet(portal, host, { effects: { portal: true } });
  }, 400);
}

const observer = new MutationObserver(connectPortal);
observer.observe(main, { childList: true });
connectPortal();
window.addEventListener('pagehide', event => {
  if (event.persisted) return;
  observer.disconnect();
  clearTimeout(setupTimer);
  animation?.destroy();
});
