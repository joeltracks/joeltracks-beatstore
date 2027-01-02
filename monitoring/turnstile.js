// Build injects the public site key. Seller login verifies inline, other forms on submit.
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

  let login;
  // Bind to the actual login element, including remounts during navigation and recovery.
  customElements.define('jt-login-check',class extends HTMLElement {
    connectedCallback(){this.restart();}
    disconnectedCallback(){this.check?.dispose();}
    restart(){if(this.isConnected)mountLogin(this);}
  });
  function mountLogin(host){
    login?.dispose();
    host.className='seller-check';
    host.innerHTML='<span role="status">Loading security check…</span><div></div>';
    const status=host.firstChild;
    let widget,token,waiting,consumed=false;
    const state=host.check=login={
      dispose(){
        if(host.check!==state)return;
        host.check=undefined;
        if(login===state)login=undefined;
        waiting?.reject(new Error('Verification cancelled.'));
        if(widget!==undefined)window.turnstile.remove(widget);
        host.replaceChildren();
      },
      async take(){
        if(consumed){
          host.restart();
          return login.take();
        }
        let timer;
        try{
          const value=token||await new Promise((resolve,reject)=>{
            waiting={resolve,reject};
            timer=setTimeout(()=>reject(new Error('Verification timed out. Please try again.')),90000);
          });
          if(!host.isConnected)throw new Error('Verification cancelled.');
          consumed=true;
          return {'X-JT-Turnstile':value};
        }finally{
          clearTimeout(timer);
          waiting=undefined;
        }
      }
    };
    function fail(){
      if(login!==state)return;
      token=undefined;
      consumed=true;
      waiting?.reject(new Error('Verification failed. Please try again.'));
      status.innerHTML='Security check unavailable. <button type="button" class="text-link">Retry</button>';
      status.querySelector('button').onclick=()=>host.restart();
      return true;
    }
    load().then(()=>{
      if(login!==state||!host.isConnected)return;
      status.textContent='';
      widget=window.turnstile.render(host.lastChild,{
        sitekey,action:actions.get('seller/login'),theme:'dark',size:host.clientWidth<300?'compact':'normal',
        'response-field':false,retry:'never','refresh-expired':'auto',
        callback:value=>{token=value;waiting?.resolve(value);},
        'expired-callback':()=>{token=undefined;},'error-callback':fail,'timeout-callback':fail
      });
    }).catch(fail);
  };

  globalThis.jtChallenge = async path => {
    const action = actions.get(path);
    if (!action) return {};
    if (busy) throw new Error('Please finish the current verification.');
    busy = true;
    if(path==='seller/login'){
      try{
        if(!login)throw new Error('Reload the seller sign-in page and try again.');
        return await login.take();
      }finally{busy=false;}
    }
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
