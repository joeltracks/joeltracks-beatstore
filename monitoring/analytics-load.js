// Loaded after consent helpers, before the store's first render. Never queue private data.
(() => {
  let loading, client, lastPage, entry=true;
  const page = () => {
    const hash = location.hash.slice(1) || 'store';
    if (location.pathname !== '/') return '';
    if (/^beat-[a-f0-9-]{36}$/i.test(hash)) return 'beat';
    if (hash === 'beat-catalog') return 'store';
    return ['store','favorites','licenses','cart','checkout','blog','faqs','contacts','terms','privacy'].includes(hash) ? hash : '';
  };
  // An explicit QA link opts this tab out, including server payment attribution.
  const internal = (() => {
    const flag = new URLSearchParams(location.search).get('jt_internal');
    try {
      if (flag === '1') sessionStorage.setItem('jt:internal','1');
      if (flag === '0') sessionStorage.removeItem('jt:internal');
      return sessionStorage.getItem('jt:internal') === '1';
    } catch { return flag === '1'; }
  })();
  const allowed = () => Boolean(!internal && page() && hasOptionalCookieConsent());
  const visual = () => allowed() && ['store','beat','licenses','blog','faqs'].includes(page()) &&
    !location.search && !document.querySelector('dialog[open]');
  function load() {
    if (!allowed()) return;
    loading ??= import('./jt-analytics.js').then(module => {
      if (allowed()) client = module.start({allowed,visual,page});
      else loading = undefined;
    }).catch(() => { loading = undefined; });
    return loading;
  }
  globalThis.jtEvent = (name, properties={}) => {
    if (!allowed()) return;
    const view = page();
    const send = () => {
      try { client?.send(name,{...properties,view}); } catch { /* Analytics must not block a purchase. */ }
    };
    if (client) send();
    else load()?.then(send);
  };
  globalThis.jtAttribution = () => {
    try { if (allowed()) return client?.attribution(); } catch {}
  };
  // Live Paystack purchases are emitted only from the verified order queue.
  const pending='jt:analytics:pending';
  globalThis.jtPayment = (reference,quote,serverTracked=false) => {
    if(!allowed())return;
    const properties={
      tiers:quote.items.map(i=>i.tierId),item_count:quote.items.length,
      welcome_applied:Boolean((quote.fx??quote).welcomeDiscountCents)
    };
    try {
      if(serverTracked)sessionStorage.removeItem(pending);
      else sessionStorage.setItem(pending,JSON.stringify({reference,properties}));
    } catch {}
    jtEvent('payment_started',properties);
  };
  globalThis.jtPaid = reference => {
    if(!allowed())return;
    try {
      const data=JSON.parse(sessionStorage.getItem(pending));
      if(!data || data.reference!==reference)return;
      sessionStorage.removeItem(pending);
      const tiers=data.properties.tiers.filter(t=>['basic','premium','unlimited','custom'].includes(t));
      const welcome_applied=data.properties.welcome_applied===true;
      jtEvent('purchase_completed',{tiers,item_count:tiers.length,welcome_applied});
      if(welcome_applied)jtEvent('welcome_coupon_redeemed');
    } catch {}
  };
  function sync() {
    if (!allowed()) {
      lastPage = undefined;
      if(!hasOptionalCookieConsent())try { sessionStorage.removeItem(pending); } catch {}
      client?.suspend(!hasOptionalCookieConsent());
      return;
    }
    client?.sync();
    const view = page();
    const key = view === 'beat' ? location.hash : view;
    if (lastPage === key) return;
    lastPage = key;
    jtEvent('$pageview',{entry,...(view === 'beat' ? {beat_id:location.hash.slice(6)} : {})});
    entry=false;
    if (view === 'checkout' && !location.search && cartRows().length)
      jtEvent('checkout_started',{item_count:cartRows().length});
  }
  document.addEventListener('jt:render',sync);
  document.addEventListener('jt:cookie-consent',sync);
  document.addEventListener('jt:dialog',sync);
  document.addEventListener('jt:cookie-consent',()=>{
    if(allowed() && document.getElementById('welcome-offer-form')?.closest('dialog[open]'))
      jtEvent('welcome_offer_shown');
  });
  document.addEventListener('close',sync,true);
  window.addEventListener('hashchange',sync,true);
})();
