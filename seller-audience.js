// Keep contact details in this authenticated view only. No local storage or analytics.
function sellerAudiencePanel() {
  queueMicrotask(() => {
    const panel = document.getElementById('seller-audience');
    if (panel && !panel.dataset.loading) loadAudience(panel);
  });
  return '<div id="seller-audience" class="audience"><p role="status">Loading audience…</p></div>';
}

async function loadAudience(panel, initial = 'Subscribers', notice = '') {
  panel.dataset.loading = 'true';
  const esc = escapeHTML;
  const date = value => new Date(value).toLocaleDateString('en-GB', {day:'numeric',month:'short',year:'numeric'});
  let response;
  try { response = await sellerAPI('audience'); }
  catch { panel.innerHTML = '<p role="alert">Audience unavailable. Refresh records to try again.</p>'; return; }
  if (!panel.isConnected) return;
  const {subscribers,leads,orders,campaigns} = response.report;
  const active = subscribers.filter(s => s.status === 'Confirmed');
  const buyers = new Map();
  for (const order of orders) {
    if (!buyers.has(order.email)) buyers.set(order.email, []);
    buyers.get(order.email).push(order);
  }
  const coupons = leads.filter(l => l.source === 'Welcome coupon');
  const converted = coupons.filter(l => l.converted).length;
  const rate = coupons.length ? Number((100*converted/coupons.length).toFixed(1))+'%' : '—';
  const cards = [
    ['Subscribers',active.length,'Confirmed for offers'],
    ['Customers',buyers.size,'At least one paid order'],
    ['Leads',new Set(leads.map(l=>l.email)).size,'Coupon or custom offer'],
    ['Coupon conversion',rate,converted+' of '+coupons.length+' purchased']
  ];
  const now = new Date();
  const months = Array.from({length:6}, (_,i)=>new Date(now.getFullYear(),now.getMonth()-5+i,1));
  const contacts = new Map();
  for (const row of [...leads,...subscribers,...orders]) {
    const when = Date.parse(row.acquired || row.requested || row.date);
    contacts.set(row.email,Math.min(contacts.get(row.email)??Infinity,when));
  }
  const growth = months.map((m,i)=>Array.from(contacts.values()).filter(d=>d>=m && d<(months[i+1]||Infinity)).length);
  const max = Math.max(...growth,1);
  const tabs = ['Subscribers','Customers','Leads','Campaigns'];
  panel.innerHTML = '<div class="dashboard-stats">'+cards.map(([name,n,note])=>
    '<article><span>'+name+'</span><strong>'+n+'</strong><small>'+note+'</small></article>').join('')+
    '</div><section class="panel"><h2>New contacts</h2><p class="access-help">Each email counts once, in its earliest recorded month across leads, subscriptions and paid orders.</p>'+
    '<div class="audience-growth">'+months.map((m,i)=>'<div><strong>'+growth[i]+'</strong><svg viewBox="0 0 40 80" aria-hidden="true"><rect x="2" width="36" rx="3" y="'+(80-80*growth[i]/max)+'" height="'+80*growth[i]/max+'"/></svg>'+m.toLocaleString('en',{month:'short'})+'</div>').join('')+
    '</div><p class="access-help">Conversion counts a paid order after coupon issue under the same email, even without redemption.</p></section>'+
    '<section class="panel"><div class="audience-tabs">'+tabs.map(name=>'<button class="btn secondary small" data-view="'+name+'">'+name+'</button>').join('')+
    '</div><p role="status">'+esc(notice)+'</p><div class="audience-body"></div></section>';
  const body = panel.querySelector('.audience-body');
  const status = panel.querySelector('[role=status]');
  const table = (labels,rows,blank) => rows.length ? managementTable(labels,rows) : '<p class="access-help">'+blank+'</p>';
  function show(name) {
    panel.querySelectorAll('[data-view]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.view===name)));
    if (name==='Campaigns') return compose();
    body.innerHTML = '<div class="audience-tools"><label class="field">Search by email<input type="search" autocomplete="off"></label>'+
      (name==='Subscribers'?'<button class="btn secondary small" data-export '+(active.length?'':'disabled')+'>Export confirmed CSV</button>':'')+
      '</div><div class="audience-results"></div>';
    const search = body.querySelector('input');
    const results = body.querySelector('.audience-results');
    const match = email => email.toLowerCase().includes(search.value.trim().toLowerCase());
    function render() {
      const blank = search.value ? 'No matching addresses.' : 'No '+name.toLowerCase()+' yet.';
      if (name==='Subscribers') results.innerHTML = table(['Email','Status','Requested','Confirmed'],
        subscribers.filter(s=>match(s.email)).map(s=>[esc(s.email),esc(s.status),date(s.requested),s.status==='Confirmed'?date(s.confirmed):'—']),blank);
      if (name==='Leads') results.innerHTML = '<p class="access-help">Shown by source. Only confirmed subscribers receive campaigns.</p>'+
        table(['Email','Source','First recorded','Coupon conversion'],leads.filter(l=>match(l.email)).map(l=>[esc(l.email),esc(l.source),date(l.acquired),l.converted===null?'—':l.converted?'Purchased':'No purchase']),blank);
      if (name==='Customers') results.innerHTML = table(['Email & purchase history','Paid orders','Total spent'],
        Array.from(buyers).filter(([email])=>match(email)).map(([email,list])=>{
          const totals = new Map();
          const history = list.map(o=>{
            totals.set(o.currency,(totals.get(o.currency)||0)+Number(o.cents));
            return '<p>'+date(o.date)+' · '+esc(o.reference)+'<br>'+esc(o.items||'')+' · '+esc(managementMoney(o.cents,o.currency))+'</p>';
          }).join('');
          return ['<details><summary>'+esc(email)+'</summary>'+history+'</details>',list.length,
            Array.from(totals,([currency,n])=>esc(managementMoney(n,currency))).join('<br>')];
        }),blank);
    }
    search.oninput = render;
    render();
    const download = body.querySelector('[data-export]');
    if (download) download.onclick = async () => {
      download.disabled = true;
      try {
        const fresh = (await sellerAPI('audience')).report.subscribers.filter(s=>s.status==='Confirmed');
        if (!fresh.length) {status.textContent='No confirmed subscribers to export.';return;}
        const csv = ['Email,Confirmed UTC',...fresh.map(s=>'"'+s.email.replace(/^(?=[=+@-])/,"'").replaceAll('"','""')+'",'+new Date(s.confirmed).toISOString())].join('\r\n');
        const a = document.createElement('a');
        a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));
        a.download='joel-tracks-subscribers.csv';
        a.click();
        setTimeout(()=>URL.revokeObjectURL(a.href),1000);
      } catch {status.textContent='Export failed. Refresh and try again.';}
      finally {download.disabled=false;}
    };
  }
  function compose() {
    body.innerHTML = '<form class="audience-compose"><h2>New campaign</h2><p class="access-help">'+
      (response.enabled ? active.length+' confirmed subscribers. Only confirmed subscribers receive promotions.' : 'Campaign sending is unavailable in this environment.')+
      '</p><label class="field">Subject<input required maxlength="120" name="subject" placeholder="New beats from Joel Tracks"></label>'+
      '<label class="field">Message<textarea name="message" required rows="6" maxlength="1800"></textarea></label>'+
      '<button class="btn secondary">Preview email</button></form><div class="audience-review" hidden></div>'+
      '<h3>Campaign history</h3>'+table(['Campaign','Sent','Skipped','Check Gmail','Queued'],campaigns.map(c=>[
        esc(c.subject)+'<small class="table-sub">'+date(c.created)+'</small>',c.sent,c.skipped,c.review,
        c.queued+(c.queued && response.enabled?' <button class="text-link" data-resume="'+esc(c.id)+'">Resume</button>':'')
      ]),'No campaigns sent yet.')+'<p class="access-help">Skipped contacts opted out or changed subscriptions. Check Gmail for any uncertain sends. They won’t retry automatically.</p>';
    const form = body.querySelector('form'), review = body.querySelector('.audience-review');
    function preview(id,subject,message,count) {
      form.hidden=true;
      review.hidden=false;
      review.innerHTML='<h3>'+esc(subject)+'</h3>'+(message?'<p class="admin-prewrap">'+esc(message)+'</p><small>Joel Tracks · 248 Egerton, 20115, Kenya<br>Unsubscribe link included</small>':'')+
        '<p>Keep this page open while sending. You can resume queued messages later.</p>'+
        '<button class="btn" data-confirm '+(!count||!response.enabled?'disabled':'')+'>'+(id?'Resume for ':'Send to ')+count+' subscriber'+(count===1?'':'s')+'</button> <button class="btn secondary" data-back>'+(id?'Cancel':'Edit')+'</button>';
      review.querySelector('[data-back]').onclick=()=>{review.hidden=true;form.hidden=false;};
      review.querySelector('[data-confirm]').onclick=async()=>{
        const key=id||crypto.randomUUID();
        panel.querySelectorAll('button').forEach(b=>b.disabled=true);
        let notice='Campaign processed. Check the counts below.';
        try {
          if (!id) await sellerAPI('audience/start',{id:key,subject,message,count});
          for(let i=0;i<count && panel.isConnected;i++){
            review.textContent='Sending message '+(i+1)+' of '+count+'…';
            const result=await sellerAPI('audience/next',{id:key});
            if(result.done) break;
            if(!result.sent){notice='Sending paused. Check Gmail before resuming queued messages.';break;}
          }
        } catch {notice='Sending interrupted. Check campaign history before trying again.';}
        if(panel.isConnected) await loadAudience(panel,'Campaigns',notice);
      };
      review.scrollIntoView({block:'nearest'});
    }
    body.querySelectorAll('[data-resume]').forEach(button=>button.onclick=()=>{
      const c=campaigns.find(c=>c.id===button.dataset.resume);
      preview(c.id,c.subject,'',c.queued);
    });
    form.onsubmit=e=>{
      e.preventDefault();
      const subject=form.elements.subject.value.trim(), message=form.elements.message.value.trim();
      if(subject && message) preview(null,subject,message,active.length);
      else status.textContent='Enter a subject and message.';
    };
  }
  panel.querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>{status.textContent='';show(b.dataset.view);});
  show(initial);
}
