// Loaded after consent helpers, before the store's first render. Never queue private data.
(() => {
  let loading, client, lastPage, entry=true;
  // Resolve only canonical, published destinations. Never capture a visitor's path or fragment.
  function destination(){
    if(location.hash || !location.pathname.startsWith('/beats/'))return;
    const path=location.pathname;
    const track=typeof tracks!=='undefined'&&tracks.find(t=>t.status==='Published'&&!t.demo&&t.seo?.path===path);
    if(track)return {view:'beat',beat_id:track.id};
    if(typeof typePages!=='undefined'&&typePages.some(t=>t.path===path))
      return {view:'collection',collection:path.slice(7)};
  }
  const page = () => {
    if(location.hostname==='studio.joeltracks.com')return '';
    const hash = location.hash.slice(1) || 'store';
    if (location.pathname !== '/') {
      if(location.hash)return '';
      if(typeof collectionName==='function'&&collectionName())return 'collection';
      return destination()?.view||'';
    }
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
  function socialEntry(){
    const query=new URLSearchParams(location.search);
    const source=query.get('utm_source'),content=query.get('utm_content'),campaign=query.get('utm_campaign');
    if(query.get('utm_medium')!=='organic_social'||!['youtube','instagram','tiktok','pinterest','facebook'].includes(source)||
      !['full','preview','prompt','profile'].includes(content)||!/^jt_[a-f0-9]{32}$/.test(campaign))return;
    const target=destination();
    if(!target?.beat_id||campaign!=='jt_'+target.beat_id.replaceAll('-',''))return;
    return {utm_source:source,utm_medium:'organic_social',utm_campaign:campaign,utm_content:content};
  }
  const visual = () => allowed() && location.pathname==='/' && ['store','beat','licenses','blog','faqs'].includes(page()) &&
    !location.search && !document.querySelector('dialog[open]');
  function load() {
    if (!allowed()) return;
    if(loading)return loading;
    const promo=entry?socialEntry():undefined;
    loading = import('./jt-analytics.js').then(module => {
      if (allowed()) client = module.start({allowed,visual,page,promo});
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
    const target=destination();
    const beatId=target?.beat_id || (view==='beat'?location.hash.slice(6):'');
    const collection=target?.collection || (view==='collection'?location.pathname.slice(1):'');
    const key = view+':'+(beatId||collection);
    if (lastPage === key) return;
    lastPage = key;
    jtEvent('$pageview',{entry,...(beatId?{beat_id:beatId}:{}),...(collection?{collection}:{})});
    entry=false;
    if (view === 'checkout' && !location.search && cartRows().length)
      jtEvent('checkout_started',{item_count:cartRows().length});
  }
  // Cookie UI can initialize before the catalog globals in a combined script.
  let rendered=false;
  document.addEventListener('jt:render',()=>{rendered=true;sync();});
  const syncAfterRender=()=>{if(rendered)sync();};
  document.addEventListener('jt:dialog',syncAfterRender);
  document.addEventListener('jt:cookie-consent',()=>{
    if(!rendered)return;
    sync();
    if(allowed() && document.getElementById('welcome-offer-form')?.closest('dialog[open]'))
      jtEvent('welcome_offer_shown');
  });
  document.addEventListener('close',syncAfterRender,true);
  window.addEventListener('hashchange',syncAfterRender,true);
})();
