// Public launch preparation: no demo seed data, simulated sales or local seller access.
let catalogStatus = 'loading';
let purchaseServiceAvailable = false;
let purchaseStatus;
let purchaseOrder = null;
let purchaseLoad = false;
let accessToken = '';
let stagingProvider;
let checkoutTest = false;
let checkoutOpen = false;
let stagingQuote;
let stagingQuoteCoupon='';
let stagingCartKey;
const contactEmail = 'hello@joeltracks.com';
const instagramURL = 'https://www.instagram.com/prodbyjo_el/';
const emailLink = (subject='') => 'mailto:' + contactEmail + (subject ? '?subject=' + encodeURIComponent(subject) : '');
const privacyFormLink = '<a href="/#privacy" target="_blank" rel="noopener noreferrer">Privacy policy<span class="sr-only"> (opens in a new tab)</span></a>';

async function accessAPI(path, data) {
  const response = await fetch('/api/' + path, {
    method: data === undefined ? 'GET' : 'POST', credentials: 'same-origin', cache: 'no-store',
    headers: data === undefined ? {} : { 'Content-Type': 'application/json', ...await globalThis.jtChallenge?.(path) },
    body: data === undefined ? undefined : JSON.stringify(data)
  });
  let result;
  try { result = await response.json(); } catch { throw new Error('This service is temporarily unavailable. Please contact JT.'); }
  if (!response.ok) throw new Error(result.error || 'Please try again or contact JT.');
  return result;
}
function catalogEmptyState() {
  if (catalogStatus === 'loading') return empty('Loading the beat library', 'Your next session starts here.');
  if (catalogStatus === 'error') return empty('The beat library is unavailable', 'Please try again shortly, or contact JT about a beat.', '<a class="btn secondary" href="#contacts">Contact JT</a>');
  if (tracks.length) return empty('No matching beats', 'Try another title, tag or category.', '<button class="btn secondary" data-action="clear">Clear filters</button>');
  return empty('The next release is on its way', 'Contact JT for beat enquiries and custom licensing.', '<a class="btn secondary" href="#contacts">Talk to JT '+icon('arrow',18)+'</a>');
}
function showPurchases() {
  if (route() === 'purchases-confirm') {
    nav(page('Your purchase is one step away', 'Confirm access to view your files and license agreement.',
      '<section class="access-panel"><div class="access-symbol">'+icon('lock',26)+'</div><h2>Open your secure order</h2><p>This link can be used once. Opening it does not make a purchase or accept new license terms.</p><button class="btn" id="confirm-access" type="button" '+(!accessToken?'disabled':'')+'>Continue to my purchase '+icon('arrow',18)+'</button><p id="access-status" class="form-status" role="status" aria-live="polite">'+(!accessToken?'This link is no longer available. Request a new one below.':'')+'</p><a class="text-link" href="#purchases">Request another link</a></section>'));
    return;
  }
  if (purchaseOrder) {
    const amount = new Intl.NumberFormat('en-US',{style:'currency',currency:purchaseOrder.currency}).format(purchaseOrder.totalCents/100);
    const agreements = purchaseOrder.agreements ?? [];
    const licenseLinks = agreements.length ? '<h2>Your licenses</h2><ul class="purchase-files">'+agreements.map(agreement=>
      '<li>'+icon('file',20)+'<span>'+escapeHTML(agreement.title)+' · '+escapeHTML(agreement.license)+'</span>'+
      '<div class="purchase-license-actions"><a class="btn secondary" href="'+escapeHTML(agreement.url)+'">View license<span class="sr-only"> for '+escapeHTML(agreement.title)+'</span></a>'+
      (agreement.pdfUrl?'<a class="btn secondary" href="'+escapeHTML(agreement.pdfUrl)+'" download>Download PDF<span class="sr-only"> for '+escapeHTML(agreement.title)+'</span></a>':'')+'</div></li>'
    ).join('')+'</ul>' : '';
    nav(page('Your purchase', 'Files and agreements for your paid order.',
      '<section class="access-panel purchase-panel"><div class="panel-heading"><div><span class="section-label">'+escapeHTML(purchaseOrder.reference)+'</span><h2>Ready for your session</h2></div><strong>'+escapeHTML(amount)+'</strong></div><ul class="purchase-items">'+purchaseOrder.items.map(item=>'<li><h3>'+escapeHTML(item.title)+'</h3><p>'+escapeHTML(item.license)+'</p></li>').join('')+'</ul><h2>Your files</h2>'+(purchaseOrder.files.length?'<ul class="purchase-files">'+purchaseOrder.files.map(file=>'<li>'+icon('file',20)+'<span>'+escapeHTML(file.name)+'</span><a class="btn secondary" href="'+escapeHTML(file.url)+'">Download<span class="sr-only"> '+escapeHTML(file.name)+'</span></a></li>').join('')+'</ul>':'<p>Your files are being prepared. Contact JT if you need help.</p>')+licenseLinks+'<p class="access-help">Your access session expires automatically. You can request another link using the same order details.</p><button class="text-link" type="button" id="access-logout">Close purchase access</button><p id="access-status" class="form-status" role="status"></p></section>'));
    return;
  }
  if(!purchaseStatus){
    purchaseStatus=accessAPI('access/status').then(status=>{
      purchaseServiceAvailable=status.available===true;
    }).catch(()=>{purchaseServiceAvailable=false;}).finally(()=>{
      purchaseStatus='ready';
      if(route()==='purchases'&&!purchaseOrder)showPurchases();
    });
  }
  if(purchaseStatus!=='ready'){
    nav(page('Access your purchase','','<p role="status">Checking purchase access…</p>'));
    return;
  }
  nav(page('Access your purchase', 'Your beats and agreements, without another password.',
    '<div class="access-layout"><section class="access-panel"><h2>Send me a secure link</h2><p>Use the email and order reference from your purchase confirmation. Each link opens one order.</p><form id="purchase-access-form"><label class="field" for="purchase-email">Purchase email<input id="purchase-email" name="email" type="email" autocomplete="email" required maxlength="254" '+(!purchaseServiceAvailable?'disabled':'')+'></label><label class="field" for="purchase-reference">Order reference<input id="purchase-reference" name="reference" type="text" autocomplete="off" required minlength="3" maxlength="80" pattern="[A-Za-z0-9-]+" aria-describedby="reference-help" '+(!purchaseServiceAvailable?'disabled':'')+'></label><p id="reference-help" class="access-help privacy-note">Find this in your order confirmation email. See our '+privacyFormLink+'.</p><button class="btn" type="submit" '+(!purchaseServiceAvailable?'disabled':'')+'>Email my access link '+icon('mail',18)+'</button><p id="access-status" class="form-status" role="status" aria-live="polite">'+(!purchaseServiceAvailable?'Purchase-access emails are not available yet. Email JT for help with your files.':'')+'</p></form></section><aside class="access-support"><span class="section-label">Need a hand?</span><h2>Talk directly to JT</h2><p>Lost your order reference, or used a different email? Get in touch so JT can help verify your purchase.</p><a class="text-link" href="'+emailLink('Help accessing my purchase')+'">'+icon('mail',18)+' Email JT</a><p class="access-help">Never share your access link. JT will not ask for your email password.</p></aside></div>'));
  if (!purchaseLoad && purchaseServiceAvailable) {
    purchaseLoad = true;
    accessAPI('access/order').then(order=>{purchaseOrder=order;if(route()==='purchases')showPurchases();}).catch(()=>{}).finally(()=>{purchaseLoad=false;});
  }
}
function showStudio() { renderSellerWorkspace(); }
function editBeat(){ showStudio(); }
function negotiate(){ showStudio(); }
function addCustom(){ showOffer(); }
function showOffer(id='') {
  customOfferForm(id);
}
// Keep bearer links in this tab's memory, away from storage, logs and checkout URLs.
let privateToken='', privateReview;
function capturePrivateOffer(){
  privateToken=location.hash.slice(7);
  history.replaceState(null,'',location.pathname+'#offers');
  privateReview=accessAPI('offers/review',{token:privateToken,accept:false}).catch(error=>({error:error.message}));
}
async function showBuyerOffers(){
  if(!privateToken){
    nav(page('Custom licensing','Open the private link from your latest email to review a proposal.',
      '<button class="btn" data-action="offer">Make an offer</button>'));
    return;
  }
  nav(page('Custom license','', '<p role="status">Loading your offer…</p>'));
  const token=privateToken, proposal=await privateReview;
  if(route()!=='offers'||token!==privateToken||catalogStatus==='loading')return;
  const track=beat(proposal.beatId);
  if(proposal.error||!track||track.publicationVersion!==proposal.publicationVersion){
    nav(page('Offer unavailable','',empty('Check your latest email',escapeHTML(proposal.error||'This version of the beat is unavailable.'),'<a class="btn" href="#contacts">Contact Joel Tracks</a>')));
    return;
  }
  const accepted=Boolean(proposal.acceptedAt);
  const action=proposal.ordered?'<p>An order has already been created for this offer.</p><a href="#purchases">Access purchases</a>':
    '<form id="proposal-accept">'+(accepted?'<p>Terms accepted. You can add this license to your cart.</p>':'<label class="staging-assent"><input required type="checkbox"> I have reviewed and accept the custom terms above.</label>')+
    '<p class="access-help">Payment is separate. Files and your license are delivered after payment verification.</p>'+
    '<button type="submit" class="btn">'+(accepted?'Add to cart':'Accept terms and add to cart')+'</button><p role="status" class="form-status"></p></form>';
  nav(page('Your custom license','', '<section class="access-panel proposal-review"><div class="license-beat">'+
    '<button class="cart-art" data-action="play" data-id="'+escapeHTML(track.id)+'" aria-label="Preview beat">'+cover(track,true)+'<span>'+icon('play',20)+'</span></button>'+
    '<div><h2>'+escapeHTML(track.title)+'</h2><p>'+escapeHTML(track.genre)+' · '+track.bpm+' BPM · '+escapeHTML(track.key)+'</p></div></div>'+
    '<h2>'+cash(proposal.priceCents/100)+' USD</h2><p>'+escapeHTML(proposal.delivery.join(' + ').toUpperCase())+'</p>'+
    '<div class="admin-prewrap">'+escapeHTML(proposal.agreement)+'</div>'+action+
    '<a class="text-link" href="'+emailLink('Custom license '+proposal.reference)+'">Request changes '+icon('mail',16)+'</a></section>'));
  const form=document.getElementById('proposal-accept');
  form?.addEventListener('submit',async event=>{
    event.preventDefault();
    const button=form.querySelector('button'),status=form.querySelector('[role=status]');
    button.disabled=true;status.textContent='Checking your offer…';
    try{
      const agreed=await accessAPI('offers/review',{token,accept:true});
      if(!form.isConnected||token!==privateToken)return;
      if(!agreed.acceptedAt||agreed.ordered||agreed.agreement!==proposal.agreement)throw new Error('Reopen the latest offer email to check its status.');
      privateReview=Promise.resolve(agreed);
      const offer={...agreed,token,id:agreed.reference,revision:agreed.licenseVersion,price:agreed.priceCents/100,status:'Terms agreed'};
      const priorRate=cartPricing().rate;
      offers=offers.filter(o=>o.beatId!==track.id).concat(offer);
      cart=cart.filter(row=>row.beatId!==track.id);
      cart.push({beatId:track.id,tierId:'custom',offerId:offer.id,revision:offer.revision});
      save('cart',cart);trackBulkUnlock(priorRate);stagingQuote=undefined;location.hash='cart';
      globalThis.jtEvent?.('beat_added_to_cart',{beat_id:track.id,tier:'custom',item_count:cartRows().length});
    }catch(error){status.textContent=error.message;button.disabled=false;}
  });
}
function showContacts(){
  nav(page('Let’s talk records','Questions about a beat, your session or a custom agreement?',
    '<nav class="contact-channels" aria-label="Contact Joel Tracks"><a class="contact-channel" href="'+instagramURL+'" target="_blank" rel="noopener noreferrer"><span class="contact-channel-icon">'+icon('instagram',24)+'</span><span><strong>Instagram</strong><span>@prodbyjo_el</span></span>'+icon('external',18)+'<span class="sr-only">Opens in a new tab</span></a><a class="contact-channel" href="'+emailLink()+'"><span class="contact-channel-icon">'+icon('mail',24)+'</span><span><strong>Email</strong><span>'+contactEmail+'</span></span>'+icon('arrow',18)+'</a></nav><div class="contact-layout"><section class="contact-topics"><h2>Looking for your files?</h2><p>Use your purchase email and order reference to request secure access.</p><a class="text-link" href="#purchases">Access your purchase '+icon('arrow',18)+'</a></section><section class="contact-topics"><h2>Make it fit your release</h2><p>For custom licensing, include the beat, the files you need and your proposed price and splits.</p><a class="text-link" href="'+emailLink('Custom license enquiry')+'">Discuss a license '+icon('mail',18)+'</a></section></div>'));
}
function showStoreTerms(){
  nav(page('Terms and conditions','Last updated December 17, 2026',`
    <div class="store-terms">
      <p>Joel Tracks is an independent beat store run by Erick Gatuna Mbugua in Kenya. These terms cover browsing, previewing beats, making offers and shopping on the site. The license agreement you accept for a specific order sets the rights and obligations for that beat.</p>

      <section aria-labelledby="terms-previews">
        <h2 id="terms-previews">Listening and using the store</h2>
        <p>You can listen to previews without a shopper account. Previews are for listening on the site. A preview, favorite or cart item gives you no permission to record with the beat, release it, sample it or share the audio. Use the store lawfully and keep private offer and purchase links secure.</p>
      </section>

      <section aria-labelledby="terms-licenses">
        <h2 id="terms-licenses">What your license includes</h2>
        <ul>
          <li><strong>Basic License</strong> includes an MP3.</li>
          <li><strong>Premium License</strong> includes an MP3 and WAV.</li>
          <li><strong>Unlimited License</strong> includes an MP3, WAV and stems.</li>
          <li><strong>Custom License</strong> includes the files, price and rights agreed in your offer.</li>
        </ul>
        <p>File packages depend on what is available for the beat. Standard licenses are nonexclusive and let you use the beat in one new song within the terms of your agreement. Joel Tracks keeps its rights in the original beat. Check your agreement for its duration, usage limits, credits, royalties and clearances. Get any required third-party sample permissions before release. Selling or sharing the raw beat or stems outside your license is prohibited.</p>
        <p>A custom offer starts a negotiation. If we agree on terms, we email a private link for the specific beat, price, files and terms. Review and accept the proposal before continuing to checkout. The custom terms govern your purchase once checkout acceptance and payment are verified. Exclusive rights require a separate signed agreement.</p>
      </section>

      <section aria-labelledby="terms-checkout">
        <h2 id="terms-checkout">Prices, checkout and payment</h2>
        <p>Prices are listed in U.S. dollars. Eligible carts receive 15% off for two beats or 25% off for three or more. Review the final quote for the discount, the exchange rate and exact Kenyan shilling charge before paying with Paystack. Your bank or card issuer may apply its own rate or fees.</p>
        <p>When checkout is available, enter the name for your agreement and the email where you want your files. Review each full license and the order total, and correct any errors before accepting. You accept the license electronically through the checkout confirmation. A handwritten signature is optional and is outside the checkout flow.</p>
        <p>License rights and delivery depend on verified payment and any effective date in your agreement. Returning from Paystack alone does not confirm payment. If your payment is pending or you think you were charged, check the order status or contact us before paying again. An expired quote needs a new review.</p>
      </section>

      <section aria-labelledby="terms-delivery">
        <h2 id="terms-delivery">Delivery and order support</h2>
        <p>After we verify payment, we send an email with your order reference and a secure link to the purchased files and accepted license. Save a copy of your files and the license PDF. If the link expires, request another through <a href="#purchases">Purchase access</a> using your purchase email and order reference.</p>
        <p>If a file is missing, incorrect or defective, email us with your order reference so we can correct the delivery. We refund duplicate charges and orders we cannot fulfill as agreed. Change-of-mind refunds are generally unavailable after delivery. Your applicable statutory cancellation, refund and other mandatory rights still apply.</p>
      </section>

      <section aria-labelledby="terms-law">
        <h2 id="terms-law">Questions, disputes and changes</h2>
        <p>Kenyan law governs these terms, subject to mandatory consumer rights and applicable jurisdiction rules. For a dispute about a beat license, follow the notice and dispute process in your accepted agreement. We may update these website terms by posting an updated version here. An update does not change a license already accepted.</p>
        <p>For help with an order, a license question or a written notice, email <a href="${emailLink('Store terms or license enquiry')}">${contactEmail}</a>. See our <a href="#privacy">Privacy policy</a> for how we handle your information.</p>
      </section>
    </div>`));
}
const blogReadings = [
  {
    publisher: 'TuneCore',
    title: 'Beat Licensing 101',
    description: 'Chris Dampier explains how beat licenses work and why the finished recording and underlying composition can earn different royalties.',
    url: 'https://www.tunecore.com/guides/beat-licensing-101'
  },
  {
    publisher: 'Trashbbx',
    title: 'Leasing Beats: Everything You Need To Know in 2026',
    description: 'A guide for artists comparing beat leases, with practical questions to ask about usage limits and included files before choosing a license.',
    url: 'https://trashbbx.net/leasing-a-beat/'
  },
  {
    publisher: 'Trakjungle',
    title: 'Beat Licensing Explained: Leases, Exclusives, Trackouts, Splits, Copyright, and Royalties',
    description: 'An overview of what a beat agreement can cover, from individual track files to ownership of the finished recording and how revenue is shared.',
    url: 'https://trakjungle.com/blog/beat-licensing-explained-leases-exclusives-trackouts-splits-copyright-royalties'
  }
];
let guideRequest;
function loadGuides(){
  if(guideRequest)return;
  guideRequest=import('/guides.js').then(module=>{
    writingRoom=module;
    if(route()==='blog'||route().startsWith('article-'))renderRoute();
  },()=>{
    guideRequest=null;
    if(route()==='blog')main.querySelector('.blog-readings')?.insertAdjacentHTML('afterbegin','<p>Joel Tracks guides couldn’t load. Refresh to try again.</p>');
  });
}
function showBlog(){
  if(!writingRoom)loadGuides();
  const cards=blogReadings.map(({publisher,title,description,url})=>
    '<article class="blog-reading"><p class="blog-publisher">'+escapeHTML(publisher)+'</p><h2>'+escapeHTML(title)+'</h2>'+
    '<p class="blog-description">'+escapeHTML(description)+'</p><a class="text-link" href="'+escapeHTML(url)+'" target="_blank" rel="noopener noreferrer">Read on '+escapeHTML(publisher)+' '+icon('external',16)+'<span class="sr-only"> (opens in a new tab)</span></a></article>'
  );
  const originals=(writingRoom?.guides||[]).map(({slug,title,description})=>
    '<article class="blog-reading"><p class="blog-publisher">Joel Tracks</p><h2>'+escapeHTML(title)+'</h2>'+
    '<p class="blog-description">'+escapeHTML(description)+'</p><a class="text-link" data-guide href="/blog/'+slug+'">Read guide<span class="sr-only"> '+escapeHTML(title)+'</span> '+icon('arrow',16)+'</a></article>'
  );
  nav(page('The writing room','Reading on beat licensing and releasing music.','<div class="blog-readings">'+originals.concat(cards).join('')+'</div>'));
}
function showArticle(slug){
  if(!writingRoom){loadGuides();return;}
  const guide=writingRoom.guides.find(g=>g.slug===slug);
  if(guide)return nav(writingRoom.articleHTML(guide));
  nav(page('Article unavailable','',empty('This article is not published','Visit the blog for published articles.','<a class="btn secondary" href="#blog">Back to the blog</a>')));}
function referenceLicenseCards(id=''){
  const track=id?beat(id):null;
  return '<div class="reference-license-grid">'+tiers.map(item=>{
    const custom=item.id==='custom';
    const enabled=!id||custom||available(track,item.id);
    const selected=id&&cartRows().some(row=>row.beatId===id&&row.tierId===item.id);
    const missing=id&&!custom&&!enabled?missingLicenseFiles(track,item):'';
    const reason=missing?'Unavailable: missing '+missing+'.':'';
    const action=id?'<button type="button" class="btn secondary" data-action="'+(custom?'offer':selected?'remove':'add')+'" data-id="'+escapeHTML(id)+'" data-tier="'+item.id+'"'+(!enabled?' disabled aria-describedby="license-files-'+item.id+'"':'')+'>'+(custom?'Discuss custom license':!enabled?'Unavailable':selected?'Remove from cart':'Add '+escapeHTML(item.name.replace(' License',''))+' to cart')+'</button>':custom?'<button class="text-link" type="button" data-action="offer">Make an offer '+icon('arrow',16)+'</button>':'<a class="text-link" href="#contacts">License enquiries '+icon('arrow',16)+'</a>';
    const badge=!id&&item.id==='premium'?'<span class="license-popular"><span aria-hidden="true">★</span> Recommended</span>':'';
    const files=['mp3','wav','stems'].map(file=>{
      const included=item.delivery.includes(file);
      return '<li class="'+(included?'included':'not-included')+'">'+icon(custom?'right':included?'check':'x',16)+
        '<span>'+(file==='stems'?'Stems':file.toUpperCase())+(custom?' · negotiated':'')+'</span></li>';
    }).join('');
    return '<article class="reference-license-card"><header><h3>'+escapeHTML(item.name)+'</h3><div class="license-card-meta"><p>'+escapeHTML(item.files)+'</p>'+badge+'</div></header>'+
      '<div class="license-card-body"><div class="license-fee">'+(item.price?'<span>USD</span><strong>'+cash(item.price)+'</strong>':'<strong>Let’s talk</strong>')+'</div>'+
      '<p class="license-benefit">'+licenseBenefit(item)+'</p><ul class="license-file-list">'+files+'</ul>'+(reason?'<p class="license-availability-note" id="license-files-'+item.id+'">'+escapeHTML(reason)+'</p>':'')+action+'</div></article>';
  }).join('')+'</div>';
}
function renderReferenceLicenses(){nav(page('Compare licenses','Choose the files your release needs.',referenceLicenseCards()+'<div class="license-notes"><section><h2>Review before purchase</h2><p>The complete license agreement will be available for review before checkout opens. File packages do not by themselves define usage permissions.</p></section><section><h2>Need different terms?</h2><p>Discuss price, deliverables and royalty splits directly with JT.</p><a class="text-link" href="#contacts">Discuss custom licensing '+icon('arrow',18)+'</a></section></div>'));}
function stagingPaymentPath(){return 'payment-attempts'+(stagingProvider==='paypal'?'/paypal':'');}
function stagingSelections(){
  return cartRows().map(row=>({beatId:row.beatId,tierId:row.tierId,...(row.tierId==='custom'?{token:cartLicense(row).offer.token}:{})}));
}
function stagingReturnReference(){
  const reference=new URLSearchParams(location.search).get('paymentReference');
  return /^JT-(PP|PS)-[a-f0-9]{32}$/.test(reference??'')?reference:'';
}
function showStagingResult(reference){
  const cancelled=new URLSearchParams(location.search).get('cancelled')==='1';
  nav(page(checkoutTest?'Test payment status':'Your payment',checkoutTest?'Sandbox checkout':'Joel Tracks', '<section class="access-panel"><h2>Payment status</h2><p id="staging-payment-status" class="form-status" role="status">'+(cancelled?'You returned without approving the payment.':'Checking the existing payment…')+'</p><button id="staging-verify" class="btn" type="button">Check payment status</button> <a class="text-link" href="/#purchases">Access your purchase</a></section>'));
  const button=document.getElementById('staging-verify');
  const status=document.getElementById('staging-payment-status');
  const paymentPath=stagingPaymentPath()+'/'+encodeURIComponent(reference);
  async function check(verify){
    button.disabled=true;
    try{
      const {payment}=await accessAPI(paymentPath+(verify?'/verify':''),verify?{}:undefined);
      if(payment.status==='paid')globalThis.jtPaid?.(reference);
      const messages={paid:checkoutTest?'Payment verified. Delivery is being prepared.':'Payment verified. Check your email for a secure link to your files and licenses.',failed:'Payment failed.',abandoned:'Payment was abandoned.',review:'Payment needs review.',initializing:'Payment is still being prepared.',pending:'Payment is awaiting confirmation.'};
      status.textContent=(messages[payment.status]??'Payment status is unavailable.')+' Order '+payment.orderReference+'.';
      button.hidden=payment.status==='paid';
      if(button.hidden)confirmAction(status);
    }catch(error){status.textContent=error.message;}
    finally{button.disabled=false;}
  }
  button.addEventListener('click',()=>check(true));
  if(!cancelled)check(!checkoutTest);
}
function showStagingReview(quote){
  const money=(cents,currency)=>new Intl.NumberFormat('en-US',{style:'currency',currency,currencyDisplay:'code'}).format(cents/100);
  const amount=money(quote.totalCents,quote.currency);
  const fx=quote.fx;
  const name=stagingProvider==='paypal'?'PayPal':'Paystack';
  const agreements=quote.items.map((item,index)=>'<li><button type="button" class="text-link" aria-haspopup="dialog" data-agreement-index="'+index+'">'+icon('file',18)+
    '<span>Read full agreement · '+escapeHTML(item.title)+' · '+escapeHTML(item.licenseName)+'</span></button></li>').join('');
  const fees=quote.items.map(item=>'<div class="summary-item"><span>'+escapeHTML(item.title)+'<small>'+escapeHTML(item.licenseName)+' · '+escapeHTML(item.delivery.join(' + ').toUpperCase())+'</small></span><strong>'+money(item.totalCents,quote.currency)+'</strong></div>').join('');
  const displayRate=fx?new Intl.NumberFormat('en-US',{maximumFractionDigits:6}).format(fx.rateMicros/1000000):'';
  const welcomeDiscount=(fx?fx.welcomeDiscountCents:quote.welcomeDiscountCents)??0;
  const bulkDiscount=fx?fx.discountCents-welcomeDiscount:0;
  const welcomeLine=welcomeDiscount>0?'<div class="sum-row bulk-discount"><span>First-purchase discount</span><strong>−'+money(welcomeDiscount,fx?'USD':quote.currency)+'</strong></div>':'';
  const conversion=fx?'<div class="sum-row"><span>Subtotal</span><span>'+money(fx.subtotalCents,'USD')+'</span></div>'+
    (bulkDiscount>0?'<div class="sum-row bulk-discount"><span>Bulk discount</span><strong>−'+money(bulkDiscount,'USD')+'</strong></div>':'')+welcomeLine+
    '<div class="sum-row"><span>USD total</span><strong>'+money(fx.totalCents,'USD')+'</strong></div>'+
    '<p class="access-help">1 USD = '+displayRate+' KES · '+escapeHTML(fx.source)+' · '+escapeHTML(fx.date)+'</p>':welcomeLine;
  const expires=new Date(quote.expiresAt).toLocaleTimeString([], {hour:'numeric',minute:'2-digit',second:'2-digit',timeZoneName:'short'});
  nav(page('Review your agreements',checkoutTest?'Sandbox checkout':'Review each license before paying.',
    '<div class="checkout-grid"><section class="access-panel"><h2>Licenses for '+escapeHTML(quote.buyer.name)+'</h2>'+
    '<p>Delivery email · '+escapeHTML(quote.buyer.email)+'</p><ul class="checkout-agreement-list" id="checkout-agreements">'+agreements+'</ul>'+
    '<button type="button" class="text-link" id="checkout-edit">Edit buyer details</button></section>'+
    '<aside class="order-summary"><h2>Order summary</h2>'+fees+conversion+
    '<div class="sum-row total"><span>Pay now</span><strong>'+amount+'</strong></div>'+
    (fx?'<p class="access-help">Paystack will charge you in Kenyan shillings. Your bank may apply its own conversion rate or fees.</p>':'')+
    '<p class="access-help">Quote expires at '+escapeHTML(expires)+'.</p>'+
    '<form id="staging-assent"><label class="staging-assent"><input name="accepted" type="checkbox" required> I have reviewed and accept the full license agreements.</label><p class="access-help privacy-note">See our <a href="/#terms" target="_blank" rel="noopener noreferrer">Terms and conditions<span class="sr-only"> (opens in a new tab)</span></a> for payment and delivery.</p>'+
    '<button class="btn" type="submit">'+(checkoutTest?'Continue to '+name+' test payment':'Pay '+amount+' with Paystack')+'</button>'+
    '<p id="staging-review-status" class="form-status" role="status"></p></form><a class="text-link" href="#cart">Return to cart</a></aside></div>'));
  document.getElementById('checkout-agreements').addEventListener('click',event=>{
    const button=event.target.closest('button[data-agreement-index]');
    if(!button)return;
    const item=quote.items[Number(button.dataset.agreementIndex)];
    globalThis.jtEvent?.('agreement_expanded',{beat_id:item.beatId,tier:item.tierId});
    button.focus({preventScroll:true});
    showDialog('License agreement',escapeHTML(item.title)+' · '+escapeHTML(item.licenseName),
      '<p class="staging-agreement-text">'+escapeHTML(item.agreement)+'</p>');
  });
  document.getElementById('checkout-edit').addEventListener('click',()=>{
    stagingQuote=undefined;showCheckout();
    const buyer=document.getElementById('staging-quote-form');
    if(buyer){
      buyer.elements.namedItem('name').value=quote.buyer.name;
      buyer.elements.namedItem('email').value=quote.buyer.email;
      const coupon=buyer.elements.namedItem('couponCode');
      if(coupon)coupon.value=stagingQuoteCoupon;
    }
  });
  const form=document.getElementById('staging-assent');
  const button=form.querySelector('button');
  const status=document.getElementById('staging-review-status');
  form.addEventListener('submit',async event=>{
    event.preventDefault();
    if(stagingCartKey!==JSON.stringify(stagingSelections())||Date.parse(quote.expiresAt)<=Date.now()){
      stagingQuote=undefined;button.disabled=true;
      status.textContent='This quote is out of date. Return to the cart to review a fresh quote.';
      return;
    }
    button.disabled=true;status.textContent=checkoutTest?'Opening the test payment…':'Opening Paystack…';
    try{
      const {order}=await accessAPI('quotes/'+encodeURIComponent(quote.id)+'/accept',{accepted:true,contentHash:quote.contentHash});
      const serverTracked=stagingProvider==='paystack'&&!checkoutTest;
      const {payment}=await accessAPI(stagingPaymentPath(),{
        orderReference:order.reference,
        analytics:serverTracked?globalThis.jtAttribution?.():undefined
      });
      if(order.totalCents!==quote.totalCents||order.currency!==quote.currency||payment.totalCents!==quote.totalCents||payment.currency!==quote.currency||payment.orderReference!==order.reference)throw new Error('Payment details changed. Contact Joel Tracks before paying.');
      globalThis.jtPayment?.(payment.reference,quote,serverTracked);
      if(payment.authorizationUrl){
        const target=new URL(payment.authorizationUrl);
        if(!checkoutTest&&(target.origin!=='https://checkout.paystack.com'||target.username||target.password))throw new Error('Invalid payment link.');
        location.assign(target.href);return;
      }
      const url=new URL(location.href);url.searchParams.set('paymentReference',payment.reference);
      history.replaceState(null,'',url);showCheckout();
    }catch(error){status.textContent=error.message;button.disabled=false;}
  });
}
function showCheckout(){
  if(stagingProvider===undefined){
    stagingProvider=null;
    nav(page('Checkout','', '<p class="form-status" role="status">Checking payment availability…</p>'));
    accessAPI('checkout/config').then(({provider,test,open})=>{
      if(provider!=='paystack'&&!(test===true&&provider==='paypal'))return;
      stagingProvider=provider;checkoutTest=test===true;checkoutOpen=open===true;
    }).catch(()=>{stagingProvider=undefined;}).finally(()=>{
      if(route()!=='checkout')return;
      if(stagingProvider===undefined){nav(page('Checkout','',empty('Checkout is temporarily unavailable','Your cart is saved. Please try again.','<a class="btn" href="#cart">Back to cart</a>')));return;}
      showCheckout();
    });
    return;
  }
  const reference=stagingReturnReference();
  if(stagingProvider&&reference){showStagingResult(reference);return;}
  const rows=cartRows();
  if(!rows.length){nav(page('Checkout','',empty('Your cart is empty','Choose a beat and a license before checkout.','<a class="btn" href="#store">Browse beats</a>')));return;}
  if(stagingProvider&&checkoutOpen){
    if(stagingQuote&&stagingCartKey===JSON.stringify(stagingSelections())&&Date.parse(stagingQuote.expiresAt)>Date.now()){
      showStagingReview(stagingQuote);return;
    }
    const custom=rows.find(row=>row.tierId==='custom');
    const emailField=custom?'<label class="field">Delivery email for this offer<input name="email" type="email" readonly value="'+escapeHTML(cartLicense(custom).offer.email)+'"></label>':checkoutTest?'<label class="field">Test delivery email<input name="email" type="email" value="'+contactEmail+'" readonly></label>':'<label class="field">Email for your files and licenses<input name="email" type="email" autocomplete="email" maxlength="254" required></label>';
    const couponField=welcomeOfferAvailable?`
      <div class="field">
        <label for="checkout-coupon">Welcome coupon (optional)</label>
        <div class="coupon-controls">
          <input id="checkout-coupon" name="couponCode" type="text" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="64" aria-describedby="coupon-feedback">
          <button type="button" id="apply-coupon" class="btn secondary">Apply coupon</button>
        </div>
      </div>
      <p id="coupon-feedback" role="status"></p>`:'';
    nav(page('Guest checkout',checkoutTest?'Sandbox checkout':'No account required.', '<div class="checkout-grid"><section class="access-panel"><h2>Your purchase details</h2><form id="staging-quote-form"><label class="field">Buyer name<input name="name" autocomplete="name" required maxlength="100"></label>'+emailField+couponField+'<p class="access-help privacy-note">We use these details for your license, payment and delivery. See our '+privacyFormLink+'.</p><button class="btn" type="submit">Continue to agreement review</button><p id="staging-quote-status" class="form-status" role="status"></p></form></section>'+summary(rows,'',checkoutTest?'The test quote shows the exact charge currency and total.':'Prices are in USD. Review the exchange rate and exact KES charge before you pay with Paystack.')+'</div>'));
    bindQuoteForm(document.getElementById('staging-quote-form'));
    return;
  }
  nav(page('Guest checkout','No account registration required.', '<div class="checkout-grid"><section class="access-panel"><h2>Your purchase details</h2><form id="guest-checkout-form"><label class="field">Buyer name<input name="name" autocomplete="name" required maxlength="100"></label><label class="field">Email for files and agreement<input name="email" type="email" autocomplete="email" required maxlength="254"></label><p>Your email is used for order confirmation and secure purchase access.</p><button class="btn" disabled type="submit">Continue to agreement review</button><p class="form-status" role="status">Checkout is not open yet. Contact JT about licensing.</p><a class="text-link" href="#contacts">Contact JT</a></form></section>'+summary(rows,'','Full agreements and payment must be available before an order can be placed.')+'</div>'));
}
// A preview redirect can expire while paused. Renew it once per playback request.
let previewAttempt;
function stopPreviewWatch(){
  clearTimeout(previewAttempt?.timer);
  previewAttempt=undefined;
}
function watchPreview(){
  const attempt=previewAttempt;
  if(!attempt||audio.paused||audio.ended)return;
  clearTimeout(attempt.timer);
  attempt.timer=setTimeout(()=>{
    if(previewAttempt===attempt&&!audio.paused&&!audio.ended)recoverPreview(attempt);
  },10000);
}
function recoverPreview(attempt){
  if(!attempt||previewAttempt!==attempt||route().startsWith('studio'))return;
  if(attempt.retried||audio.error?.code===3){
    stopPreviewWatch();
    audio.pause();
    syncPlayButtons();
    announce('Preview interrupted. Check your connection and press Play to retry.');
    return;
  }
  const position=audio.currentTime;
  const fresh=new URL(sourceURL,location.href);
  fresh.searchParams.set('retry',String(Date.now()));
  announce('Reconnecting preview…');
  stopPreviewWatch();
  audio.src=fresh.href;
  if(position>0)audio.currentTime=position;
  void startPreview(attempt.record,true);
}
async function startPreview(record,retried=false){
  const attempt=previewAttempt={record,retried};
  try{
    const playing=audio.play();
    watchPreview();
    await playing;
  }catch(error){
    if(previewAttempt!==attempt||error.name==='AbortError')return;
    if(error.name==='NotAllowedError'){
      stopPreviewWatch();
      announce('Press Play to resume audio.');
    }else recoverPreview(attempt);
    return;
  }
  if(previewAttempt!==attempt)return;
  attempt.record=false;
  syncPlayButtons();
  if(record)recordStoreAction(activeTrack,'play');
}
audio.addEventListener('waiting',watchPreview);
audio.addEventListener('playing',()=>clearTimeout(previewAttempt?.timer));
audio.addEventListener('pause',()=>{if(audio.paused&&!audio.error)stopPreviewWatch();});
audio.addEventListener('error',()=>{if(audio.error)recoverPreview(previewAttempt);});

async function playBeat(id,force=false){
  const track=beat(id);
  if(!playableBeat(track)){announce('This beat’s preview is unavailable.');return;}
  if(!force&&activeTrack===id&&sourceURL&&!audio.error){
    if(audio.paused)await startPreview(false);
    else {stopPreviewWatch();audio.pause();}
    return;
  }
  const url=track.previewUrl;
  if(!force)startBeatPlaylist(id);
  recordEarlySwitch(id);
  stopPreviewWatch();
  if(typeof previewListening!=='undefined' && previewListening && !previewListening.ended && activeTrack!==id)
    globalThis.jtEvent?.('beat_skipped',{beat_id:activeTrack,listened_seconds:Math.round(previewListening.listened||0)});
  audio.pause();
  if(activeTrack===id&&sourceURL===url&&!audio.error)audio.currentTime=0;
  else{sourceURL=url;activeTrack=id;audio.src=url;}
  renderPlayer();
  await startPreview(true);
}
// Listening analytics finishes the previous beat before the next source is loaded.
audio.addEventListener('ended',()=>{if(audio.ended)playAdjacent(1,true);});
function releasePlatformLogos(){
  const platforms=[
    ['Spotify','spotify.png','https://open.spotify.com/'],
    ['Apple Music','apple-music.svg','https://music.apple.com/'],
    ['Amazon Music','amazon-music.svg','https://music.amazon.com/'],
    ['YouTube','youtube.svg','https://www.youtube.com/'],
    ['Deezer','deezer.svg','https://www.deezer.com/'],
    ['TIDAL','tidal.png','https://tidal.com/']
  ];
  return platforms.map(([name,file,url])=>'<li><a class="release-platform-link" href="'+url+'" target="_blank" rel="noopener noreferrer" aria-label="Visit '+name+' (opens in a new tab)"><img class="platform-logo'+(name==='Amazon Music'?' platform-logo-wordmark':'')+'" src="/assets/graphics/footer/platforms/'+file+'" alt="" aria-hidden="true" width="'+(name==='Amazon Music'?132:28)+'" height="28" loading="lazy" decoding="async"><span'+(name==='Amazon Music'?' class="sr-only"':'')+'>'+name+'</span></a></li>').join('');
}
function customerFooter(){
  return '<section class="release-band" aria-labelledby="release-title"><div class="shell"><div class="release-heading"><div><p class="section-label">Beyond the studio</p><h2 id="release-title">Your song. Your next release</h2><p>Your selected license defines the permitted uses and limits.</p></div><a class="text-link" href="#licenses">Explore licenses '+icon('arrow',18)+'</a></div><ul class="release-platforms" aria-label="Examples of release platforms">'+releasePlatformLogos()+'</ul><div class="release-uses">'+[['footerAudio','Audio releases','Streaming services and digital downloads, within your license terms.'],['footerVideo','Music videos','Share your finished video as permitted by your agreement.'],['footerLive','Live performances','Take your song to the stage within your license permissions.']].map(([graphic,title,text])=>'<article class="release-use">'+jtGraphics[graphic]+'<h3>'+title+'</h3><p>'+text+'</p></article>').join('')+'</div><p class="release-footnote">Distribution and platform requirements also apply. For radio, TV, film, advertising or games, <a href="#contacts">discuss your release with JT</a>.</p></div></section><div class="site-footer-main"><div class="shell site-footer-grid"><section class="site-footer-column footer-about">'+brandLink()+'<p>R&B, Afro and Trap beats by Joel Tracks.</p><a class="text-link" href="'+instagramURL+'" target="_blank" rel="noopener noreferrer">'+icon('instagram',18)+' Instagram</a></section><nav class="site-footer-column" aria-label="Browse"><h2>Find your sound</h2>'+['All beats',...categories].map(category=>'<a href="'+collectionPaths.get(category)+'" data-footer-category="'+escapeHTML(category)+'">'+escapeHTML(category)+'</a>').join('')+'<a href="#favorites">Favorites</a></nav><nav class="site-footer-column" aria-label="Help"><h2>Here to help</h2><a href="#licenses">Licenses</a><a href="#contacts">Custom licensing</a><a href="#contacts">Contact JT</a><a href="#blog">The blog</a><a href="#faqs">FAQs</a></nav><section class="site-footer-column"><h2>Your purchases</h2><p>Request secure access to your order’s files and agreement.</p><a class="text-link" href="#purchases">Access your purchase '+icon('arrow',18)+'</a><a class="text-link" href="'+emailLink('Help with my purchase')+'">'+icon('mail',18)+' Email JT</a></section></div><div class="shell site-footer-bottom"><p>© '+new Date().getFullYear()+' Joel Tracks</p><nav aria-label="Contact and privacy"><a href="'+emailLink()+'">'+contactEmail+'</a><a href="#privacy">Privacy policy</a><a href="#terms">Terms and conditions</a><button class="text-link" type="button" data-cookie-settings>Cookie settings</button></nav></div></div>';
}
function bindQuoteForm(form){
  const next=form.querySelector('[type="submit"]');
  const apply=form.querySelector('#apply-coupon');
  const coupon=form.elements.namedItem('couponCode');
  const feedback=form.querySelector('#coupon-feedback');
  const status=form.querySelector('#staging-quote-status');
  const total=form.closest('.checkout-grid').querySelector('.order-summary .sum-row.total');
  const original=total.querySelector('strong').textContent;
  let preview, intent, discountRow;

  function resetPreview(){
    if(preview)intent=undefined;
    preview=undefined;
    discountRow?.remove();
    total.querySelector('strong').textContent=original;
    if(feedback){feedback.textContent='';feedback.classList.remove('confirmed','coupon-error');coupon.removeAttribute('aria-invalid');}
    status.textContent='';
    if(apply)apply.textContent='Apply coupon';
  }

  function displayDiscount(quote){
    const prices=quote.fx??quote;
    const format=cents=>quote.fx||quote.currency==='USD'?cash(cents/100):
      new Intl.NumberFormat('en-US',{style:'currency',currency:quote.currency}).format(cents/100);
    discountRow=document.createElement('div');
    discountRow.className='sum-row bulk-discount';
    discountRow.innerHTML='<span>Welcome discount (25%)</span><strong></strong>';
    discountRow.querySelector('strong').textContent='−'+format(prices.welcomeDiscountCents);
    total.before(discountRow);
    total.querySelector('strong').textContent=format(prices.totalCents);
    feedback.textContent='Coupon applied. You saved '+format(prices.welcomeDiscountCents)+'. New total: '+format(prices.totalCents)+'.';
    apply.textContent='Remove coupon';
    confirmAction(feedback);
    feedback.classList.remove('coupon-error');
    coupon.removeAttribute('aria-invalid');
    revealChange(total.querySelector('strong'));
  }

  async function requestQuote(previewOnly){
    if(next.disabled)return;
    const items=stagingSelections();
    const {couponCode,...buyer}=Object.fromEntries(new FormData(form));
    const code=couponCode?.trim()??'';
    const details={buyer,items,...(code?{couponCode:code}:{})};
    const payload=JSON.stringify(details);
    const cartKey=JSON.stringify(items);
    if(preview&&(preview.payload!==payload||Date.parse(preview.quote.expiresAt)<=Date.now())){
      resetPreview();
    }
    if(intent?.payload!==payload)intent={payload,id:crypto.randomUUID()};
    const message=previewOnly?feedback:status;
    feedback?.classList.remove('confirmed','coupon-error');
    message.textContent=previewOnly?'Checking coupon…':'Preparing your agreements…';
    const controls=[...form.elements].filter(control=>!control.disabled);
    controls.forEach(control=>control.disabled=true);
    try{
      const {quote}=preview??await accessAPI('quotes',{intentId:intent.id,...details});
      if(!form.isConnected||route()!=='checkout')return;
      if(cartKey!==JSON.stringify(stagingSelections()))throw new Error('Your cart changed. Return to the cart to check your items.');
      const prices=quote.fx??quote;
      const discount=prices.welcomeDiscountCents;
      if(code&&(!Number.isSafeInteger(discount)||discount<=0||discount>prices.discountCents))
        throw new Error('The welcome coupon was not applied. Check the code and email address before continuing.');
      if(!checkoutTest&&(!quote.fx||quote.currency!=='KES'))throw new Error('Unable to confirm the exchange rate. Please try again.');
      if(previewOnly){
        globalThis.jtEvent?.('welcome_coupon_applied');
        preview={payload,quote};
        displayDiscount(quote);
        return;
      }
      globalThis.jtEvent?.('agreement_review_opened',{item_count:items.length,welcome_applied:Boolean(discount),tiers:items.map(i=>i.tierId)});
      stagingQuote=quote;stagingQuoteCoupon=code;stagingCartKey=cartKey;
      showCheckout();
    }catch(error){
      if(code&&/welcome coupon is (unavailable|no longer available)/i.test(error.message))
        globalThis.jtEvent?.('coupon_rejected');
      message.textContent=error.message;
      if(code&&/coupon|welcome code/i.test(error.message))couponError(coupon,message);
    }
    finally{controls.forEach(control=>control.disabled=false);}
  }

  form.addEventListener('input',resetPreview);
  coupon?.addEventListener('keydown',event=>{
    if(event.key==='Enter'&&!event.isComposing&&!preview){
      event.preventDefault();
      apply.click();
    }
  });
  apply?.addEventListener('click',()=>{
    if(preview){
      coupon.value='';
      resetPreview();
      coupon.focus();
      return;
    }
    if(!coupon.value.trim()){
      feedback.textContent='Enter your welcome coupon code.';
      couponError(coupon,feedback);
      coupon.focus();
      return;
    }
    if(form.reportValidity())requestQuote(true);
  });
  form.addEventListener('submit',event=>{
    event.preventDefault();
    requestQuote(false);
  });
}

document.addEventListener('submit',async event=>{
  if(event.target.id==='guest-checkout-form'){event.preventDefault();return;}
  if(event.target.id!=='purchase-access-form')return;
  event.preventDefault();
  const form=event.target;
  const button=form.querySelector('button');
  const status=document.getElementById('access-status');
  button.disabled=true;status.textContent='Requesting your access link…';
  try{const data=Object.fromEntries(new FormData(form));const result=await accessAPI('access/request',data);status.textContent=result.message;}
  catch(error){status.textContent=error.message;}
  finally{button.disabled=!purchaseServiceAvailable;}
});
document.addEventListener('click',async event=>{
  const button=event.target.closest('#confirm-access,#access-logout');
  if(!button)return;
  button.disabled=true;
  const status=document.getElementById('access-status');
  try{
    if(button.id==='access-logout'){
      await accessAPI('access/logout',{});purchaseOrder=null;location.hash='purchases';showPurchases();
    }else{
      await accessAPI('access/exchange',{token:accessToken});accessToken='';purchaseOrder=await accessAPI('access/order');location.hash='purchases';showPurchases();
    }
  }catch(error){if(status)status.textContent=error.message;button.disabled=false;}
});
// Remove token fragments before rendering or third-party processing; an explicit button consumes the token.
if(location.pathname==='/access'){
  accessToken=new URLSearchParams(location.hash.slice(1)).get('token')||'';
  history.replaceState(null,'','/access#'+(accessToken?'purchases-confirm':'purchases'));
  oldRoute=location.hash;
}
// Render server-supplied public data immediately. Access checks must not delay playback.
function loadPublicCatalog(data){
  cartRemindersEnabled=data.cartReminders===true;
  welcomeOfferAvailable=data.welcomeOfferAvailable===true;
  if(data.settings)applyStoreSettings(data.settings);
  typePages=Array.isArray(data.typePages)?data.typePages:[];
  tracks=Array.isArray(data.beats)?data.beats.filter(track=>track.status==='Published'&&!track.demo):[];
  catalogStatus=tracks.length?'ready':'empty';
  removeUnavailableCartItems();
}
const embeddedCatalog=document.getElementById('public-catalog');
if(embeddedCatalog){
  loadPublicCatalog(JSON.parse(embeddedCatalog.textContent));
  embeddedCatalog.remove();
}
renderRoute();
if(!embeddedCatalog&&location.origin!=='https://studio.joeltracks.com'){
  accessAPI('catalog').then(loadPublicCatalog).catch(()=>{catalogStatus='error';}).finally(()=>{
    // A late catalog response must never replace an active seller editor or access form.
    if(!route().startsWith('studio')&&!route().startsWith('purchases'))renderRoute();
  });
}
// Keep the announcement and the measured dock in sync when the catalog changes.
document.addEventListener('jt:catalog',syncBulkVisibility);
