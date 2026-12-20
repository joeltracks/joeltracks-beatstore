// Build injects the public site key. Only request Cloudflare code on a protected submission.
(() => {
  const sitekey = document.currentScript.dataset.sitekey;
  const actions = new Map([
    ['cart-reminders/request','cart_reminder'],
    ['welcome-offer','welcome'], ['offers','offer'], ['access/request','purchase_access'],
    ['seller/login','seller_login'], ['seller/recovery/request','seller_recovery']
  ]);
  let loading, busy = false;
  function load() {
    if (window.turnstile) return Promise.resolve();
    return loading ??= new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      script.onload = () => window.turnstile ? resolve() : reject();
      script.onerror = reject;
      document.head.append(script);
    }).catch(() => {
      loading = undefined;
      throw new Error('Verification could not load. Check your connection and retry.');
    });
  }

  globalThis.jtChallenge = async path => {
    const action = actions.get(path);
    if (!action) return {};
    if (busy) throw new Error('Please finish the current verification.');
    busy = true;
    const dialog = document.createElement('dialog');
    dialog.setAttribute('aria-label','Security check');
    dialog.style.cssText='width:min(348px,96vw);height:auto;padding:16px;border:1px solid #444;border-radius:14px;background:#141414;color:white';
    dialog.innerHTML = '<p role="status">Checking your browser…</p><div></div><button type="button" class="btn secondary">Cancel</button>';
    document.body.append(dialog);
    let widget, timer;
    try {
      dialog.showModal();
      const token = await new Promise((resolve,reject) => {
        const fail = () => reject(new Error('Verification failed. Please try again.'));
        const cancel = () => reject(new Error('Verification cancelled.'));
        dialog.oncancel = cancel;
        dialog.querySelector('button').onclick = cancel;
        timer = setTimeout(fail, 90000);
        load().then(() => {
          if (!dialog.open) return;
          widget = window.turnstile.render(dialog.querySelector('div'), {
            sitekey, action, theme:'dark', size:dialog.clientWidth < 334 ? 'compact' : 'normal',
            callback:resolve, 'error-callback':fail, 'expired-callback':fail, 'timeout-callback':fail,
            retry:'never', 'response-field':false
          });
        }).catch(reject);
      });
      return {'X-JT-Turnstile':token};
    } finally {
      clearTimeout(timer);
      busy = false;
      if (widget !== undefined) window.turnstile.remove(widget);
      dialog.close();
      dialog.remove();
    }
  };
})();
