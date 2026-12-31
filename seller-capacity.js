function usageMeter(label,value,limit,unit=''){
 const percent=value/limit*100;
 const warning=percent>=95?'Critical':percent>=85?'High':percent>=70?'Watch':'Within budget';
 const amount=n=>n.toLocaleString('en-US',{maximumFractionDigits:2});
 return '<section class="panel usage-meter" data-level="'+warning+'"><h3>'+label+'</h3>'+
  '<strong>'+amount(value)+' / '+amount(limit)+unit+'</strong>'+
  '<progress aria-label="'+label+'" value="'+Math.min(percent,100)+'" max="100"></progress>'+
  '<span>'+warning+' · '+amount(percent)+'%</span></section>';
}
customElements.define('seller-capacity',class extends HTMLElement{
 async connectedCallback(){
  this.setAttribute('aria-live','polite');
  this.textContent='Checking usage…';
  try{
   const d=await sellerAPI('capacity');
   if(!this.isConnected)return;
   if(!['databaseBytes','assetBytes','sentToday','sentMonth','queued','review'].every(k=>Number.isFinite(d[k])))throw Error();
   this.innerHTML='<h2>Free tier budgets</h2><div class="usage-grid">'+
    usageMeter('Supabase database',d.databaseBytes/1e6,500,' MB')+
    usageMeter('Verified media',d.assetBytes/1e9,10,' GB')+
    usageMeter('Order & access emails today',d.sentToday,100)+
    usageMeter('Order & access emails this month',d.sentMonth,3000)+'</div>'+
    '<p>Watch at 70%, high at 85%, critical at 95%. Media estimates exclude staging files and other R2 usage. Email counts use UTC and compare saved queue records with Resend budgets.</p>'+
    '<section class="panel"><h3>Delivery queue</h3><p>'+d.queued+' pending · '+d.review+' held for review</p></section>'+
    '<h3>Provider totals</h3><p>Check these reports for actual billing and traffic across projects.</p>'+
    '<nav aria-label="Provider usage">'+Object.entries({
     Vercel:'https://vercel.com/mbugua-builders/~/usage',Supabase:'https://supabase.com/dashboard/project/pihmwsdlbmfffjmqscbo',
     Cloudflare:'https://dash.cloudflare.com/1b4bc53beb85cda4d8618ee8a695585f/r2/overview',
     Resend:'https://resend.com/emails',PostHog:'https://us.posthog.com/project/829861'
    }).map(([name,url])=>'<a class="text-link" target="_blank" rel="noopener noreferrer" href="'+url+'">'+name+icon('external',16)+'</a>').join('')+'</nav>';
  }catch{this.textContent='Usage unavailable. Refresh records to try again.';}
 }
});

// Security events are aggregated by UTC hour. Never render visitor identifiers.
const securityGroups = {
  catalog:'Catalog requests', media:'Artwork & audio', forms:'Public forms',
  analytics:'Analytics requests', auth:'Seller sign-in limits', payment:'Payment safeguards'
};
function securityReport(data,days){
  const now=new Date();
  const start=Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate(),now.getUTCHours())-(24*days-1)*3600000;
  const bins=Array.from({length:days===1?24:7},(_,i)=>({time:start+i*3600000*(days===1?1:24),count:0}));
  const totals=Object.fromEntries(Object.keys(securityGroups).map(k=>[k,0]));
  let deferred=0;
  for(const row of data.hours){
    const bin=bins[Math.floor((Date.parse(row.bucket)-start)/(3600000*(days===1?1:24)))];
    if(!bin)continue;
    for(const key of Object.keys(totals)){
      if(!Number.isSafeInteger(row[key])||row[key]<0)throw Error();
      totals[key]+=row[key];bin.count+=row[key];
    }
    deferred+=Number(row.deferred)||0;
  }
  const number=n=>n.toLocaleString('en-US');
  const total=bins.reduce((n,b)=>n+b.count,0);
  const max=Math.max(1,...bins.map(b=>b.count));
  const label=b=>new Date(b.time).toISOString().slice(5,16).replace('T',' ');
  const s=data.sample;
  const current=s&&Date.now()-Date.parse(s.sampled)<900000;
  const db=current&&s.db_bytes>=475000000;
  const mail=current&&(s.daily>=95||s.monthly>=2850);
  const held=Number(data.held)||0,pending=Number(data.pending)||0;
  const flagged=totals.auth+totals.payment;
  const status=!current?'Awaiting a recent sample':db?'Optional analytics and new campaigns paused':mail?'New campaigns paused':'No usage pauses';
  return '<section class="panel"><h2>System checks</h2>'+
    '<div class="security-row"><span>Security report</span><strong>'+(current?'Up to date':'Check usage data')+'</strong></div>'+
    '<div class="security-row"><span>Delivery queue</span><strong>'+number(pending)+' pending · '+number(held)+' held for review</strong></div>'+
    '<div class="security-row"><span>Sign-in and payment blocks</span><strong>'+number(flagged)+'</strong></div>'+
    (flagged||held?'<p role="status">Review '+(held?'held deliveries under Usage':'sign-in and payment alerts in Sentry')+'.</p>':'')+'</section>'+
    '<section class="panel security-trend"><div class="security-row"><h2>Blocked requests</h2>'+
    '<div role="group" aria-label="Reporting period">'+[1,7].map(n=>'<button type="button" class="btn secondary" data-period="'+n+'" aria-pressed="'+(days===n)+'">'+(n===1?'24 hours':'7 days')+'</button>').join('')+'</div></div>'+
    '<strong class="security-total">'+number(total)+'</strong><p data-bin-detail aria-live="polite">'+(total?'Select a bar to see its count.':'No blocks recorded in this period.')+'</p>'+
    '<div class="security-bars">'+bins.map((b,i)=>'<button type="button" data-bin="'+i+'" aria-label="'+label(b)+' UTC · '+number(b.count)+' blocked over '+(days===1?'1 hour':'24 hours')+'" style="--bar:'+Math.round(b.count/max*100)+'%"></button>').join('')+'</div>'+
    '<div class="security-row"><small>'+label(bins[0])+' UTC</small><small>Now</small></div>'+
    '<p>Recorded by the app, grouped by UTC hour. Counts may lag or undercount during traffic spikes and restarts. Vercel firewall blocks are separate.</p></section>'+
    '<div class="usage-grid"><section class="panel"><h2>By source</h2>'+
    Object.entries(securityGroups).map(([key,name])=>'<div class="security-row"><span>'+name+'</span><strong>'+number(totals[key])+'</strong></div>').join('')+
    '</section><section class="panel"><h2>Resource protection</h2><strong>'+status+'</strong>'+
    '<p>'+number(deferred)+' optional requests deferred in this period.</p>'+
    '<p>At 95% database usage, optional analytics and new campaigns pause. At 95% of the order email budget, new campaigns pause. Checkout and delivery stay available.</p>'+
    '<a class="text-link" href="#studio-capacity">View usage '+icon('arrow',16)+'</a></section></div>'+
    (s?'<div class="usage-grid">'+usageMeter('Database',s.db_bytes/1e6,500,' MB')+
      usageMeter('Verified media',s.media_bytes/1e9,10,' GB')+
      usageMeter('Order & access emails today',s.daily,100)+usageMeter('Order & access emails this month',s.monthly,3000)+'</div>':'')+
    '<section class="panel"><h2>Alerts</h2><p>Budget warnings at 70%, 85% and 95% go to Sentry. Media estimates cover verified files only. These are local budgets, not provider billing caps.</p>'+
    '<p>Last usage sample · '+(s?new Date(s.sampled).toUTCString():'Pending')+'</p>'+
    '<a class="text-link" href="https://joel-tracks.sentry.io/issues/" target="_blank" rel="noopener noreferrer">Review alerts '+icon('external',16)+'</a></section>';
}
customElements.define('seller-security',class extends HTMLElement{
  async connectedCallback(){
    this.textContent='Checking security activity…';
    try{
      const data=await sellerAPI('security');
      if(!this.isConnected)return;
      const render=days=>{this.innerHTML=securityReport(data,days);};
      render(1);
      const inspect=e=>{
        const bar=e.target.closest('[data-bin]');
        if(bar)this.querySelector('[data-bin-detail]').textContent=bar.getAttribute('aria-label');
      };
      this.onpointerover=inspect;
      this.addEventListener('focusin',inspect);
      this.onclick=e=>{
        const button=e.target.closest('[data-period]');
        if(!button)return inspect(e);
        render(Number(button.dataset.period));
        this.querySelector('[aria-pressed=true]').focus({preventScroll:true});
      };
    }catch{this.textContent='Security activity unavailable. Refresh records to try again.';}
  }
});
