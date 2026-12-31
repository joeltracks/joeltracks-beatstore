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
