import { mountEffects } from './init.js';

const toggles = [...document.querySelectorAll('[data-demo-toggle]')];
const effects = Object.fromEntries(toggles.map(toggle => [toggle.value, toggle.checked]));
const runtime = mountEffects(document, {
  effects,
  onError: (id, error) => console.warn(`[${id}] Showing still artwork.`, error)
});
for (const toggle of toggles) {
  toggle.addEventListener('change', () => runtime.setEnabled(toggle.value, toggle.checked));
}
window.addEventListener('pagehide', event => { if (!event.persisted) runtime.destroy(); });
