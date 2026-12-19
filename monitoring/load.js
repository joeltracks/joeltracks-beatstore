// This local bootstrap is included only in builds with a browser DSN.
function loadMonitoring() {
  if (!hasOptionalCookieConsent()) return;
  document.removeEventListener('jt:cookie-consent', loadMonitoring);
  import('./jt-monitor.js').catch(() => {});
}
document.addEventListener('jt:cookie-consent', loadMonitoring);
loadMonitoring();
