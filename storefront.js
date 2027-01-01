// Original JT storefront, informed by measured catalog/pricing patterns in the reference.
function spotlightBeat(){
  return tracks.find(item=>item.id===featureSettings.beatId&&item.status==='Published')||tracks.find(item=>item.status==='Published');
}
function storePortalIntro(){
  const covers=heroCoverBeats();
  const artwork=covers.length?'<img src="'+artURL(covers[0])+'" alt="" decoding="async">':'';
  const pause=covers.length>1?'<button type="button" class="hero-rotation" data-hero-pause aria-label="Pause artwork rotation">'+icon('pause',16)+'</button>':'';
  return '<div class="shell store-portal-host" data-fx="portal"><section class="store-intro store-portal" aria-labelledby="hero-title" data-fx-stage data-fx-portal-backdrop>'
    +'<div class="store-portal-backdrop" aria-hidden="true">'+artwork+'</div>'+pause
    +'<div class="store-hero-brand"><img class="store-hero-mark" src="/assets/branding/cut-angle/monogram.svg" alt="" width="64" height="64">'
    +'<p class="store-hero-offer"><strong>R&amp;B, Afro &amp; Trap beats</strong></p></div>'
    +'<p class="store-hero-clearance">Hassle-free licensing and clearance</p>'
    +'<div class="intro-copy" data-enter>'
    +'<h1 id="hero-title" aria-label="Find your next hit">FIND YOUR NEXT <a class="store-portal-letter" href="#beat-catalog" data-fx-portal-letter aria-label="Open the beat library">H</a>IT</h1>'
    +'<a class="btn store-browse-link" href="#beat-catalog" data-hero-browse>Browse beats '+icon('down',16)+'</a></div></section></div>';
}
function revealCatalogHeading(catalog){
  const heading=catalog.querySelector('.t-panel-slide');
  if(!heading||heading.hasAttribute('data-open')||typeof IntersectionObserver!=='function')return;
  const header=heading.parentElement;
  if(header.getBoundingClientRect().top<innerHeight)return;

  heading.dataset.open='false';
  const observer=new IntersectionObserver(([entry])=>{
    if(entry.isIntersecting)reveal();
  },{rootMargin:'0px 0px -16% 0px'});
  // Restore the heading even if the visitor interrupts the scroll.
  const fallback=setTimeout(reveal,900);
  function reveal(){
    clearTimeout(fallback);
    observer.disconnect();
    heading.dataset.open='true';
    Promise.allSettled(heading.getAnimations().map(animation=>animation.finished))
      .then(()=>heading.removeAttribute('data-open'));
  }
  observer.observe(header);
}
function focusBeatCatalog({smooth=false}={}){
  const catalog=document.getElementById('beat-catalog');
  if(!catalog)return;
  const animate=smooth&&!matchMedia('(prefers-reduced-motion: reduce)').matches;
  if(animate)revealCatalogHeading(catalog);
  catalog.focus({preventScroll:true});
  catalog.scrollIntoView({behavior:animate?'smooth':'instant',block:'start'});
}
// The portal letter still reaches the library when its effect is unavailable.
document.addEventListener('click',event=>{
  if(event.defaultPrevented||event.button!==0||event.altKey||event.ctrlKey||event.metaKey||event.shiftKey)return;
  const link=event.target.closest('[data-fx-portal-letter],[data-hero-browse]');
  if(!link)return;
  event.preventDefault();
  focusBeatCatalog({smooth:link.hasAttribute('data-hero-browse')});
});
function renderReferenceStore(){
  const refinementsOpen=!compactCatalog.matches||catalogFiltersOpen;
  nav(storePortalIntro()+storeSpotlightCarousel()+'<section class="shell catalog store-catalog" id="beat-catalog" aria-labelledby="catalog-title" tabindex="-1"><div class="catalog-stage"><div class="store-catalog-top"><div class="t-panel-slide"><h2 id="catalog-title">Beat library</h2><span id="catalog-count" class="catalog-count" role="status"></span></div><a href="#cart" class="store-cart-summary">'+icon('cart',19)+'<span>'+cartRows().length+' in cart</span><strong>'+cash(total())+'</strong></a></div><div class="catalog-tools" id="catalog-tools"><div class="catalog-toolbar"><div class="tabs" aria-label="Beat categories" id="categories"></div><label class="search-field">'+icon('search',19)+'<input type="search" id="search" aria-label="Search beat titles and tags" value="'+escapeHTML(query)+'" placeholder="Search beats or tags"></label></div><details class="catalog-refinements" id="catalog-refinements"'+(refinementsOpen?' open':'')+'><summary><span>Tags & sort</span><small id="filter-summary"></small>'+icon('down',16)+'</summary><div class="store-filter-bottom"><div class="tag-filter"><span>Explore tags</span><div class="tags" id="catalog-tags" aria-label="Filter by tag"></div></div><label class="sort-label">Sort<select class="sort" id="sort"><option value="newest">Newest releases</option><option value="title">Title A–Z</option><option value="bpm">BPM low to high</option></select></label></div></details></div><div id="results"></div></div></section>'+shoppingSteps()+'<section class="shell store-license-section" aria-labelledby="store-license-title"><div class="store-section-heading"><div><p class="section-label">Know your license</p><h2 id="store-license-title">Choose the files your release needs</h2></div><a class="text-link" href="#licenses">All license details '+icon('arrow',18)+'</a></div>'+referenceLicenseCards()+'<p class="license-review-note">Full license agreements will be available for review before checkout opens.</p></section>'+storeQuestions());
  $('#beat-catalog').insertAdjacentHTML('afterend',typeLinks(typePages.filter(item=>item.kind),true));
  $('#catalog-refinements').addEventListener('toggle',event=>{
    if(compactCatalog.matches)catalogFiltersOpen=event.currentTarget.open;
  });
  $('#sort').value=sorting;
  renderCatalog();
}
function shoppingSteps(){
  return '<section class="shell shopping-guide" aria-labelledby="shopping-guide-title"><div class="store-section-heading"><div><p class="section-label">From first play to your cart</p><h2 id="shopping-guide-title">Find it. Choose it. Review it</h2></div></div><ol class="purchase-steps"><li>'+jtGraphics.listen+'<span class="step-number">01</span><h3>Listen and save</h3><p>Play the full beat, search by mood and keep your favorites close.</p></li><li>'+jtGraphics.licenseDocument+'<span class="step-number">02</span><h3>Choose your license</h3><p>Tap +, select your files and add the beat. Tap × to remove it.</p></li><li>'+jtGraphics.reviewAgreement+'<span class="step-number">03</span><h3>Review your agreement</h3><p>Check the price, files and terms for each beat in your cart.</p></li></ol></section>';
}
function referenceLicenseCards(id=''){
  const formatLabel=file=>file==='stems'?'Stems':file.toUpperCase();
  return '<div class="reference-license-grid">'+tiers.map(item=>{
    const custom=item.id==='custom';
    const selected=id&&cartRows().some(row=>row.beatId===id&&row.tierId===item.id);
    const enabled=!id||custom||available(beat(id),item.id);
    const files=['mp3','wav','stems'].map(file=>{
      const included=item.delivery.includes(file)&&!custom;
      return '<li class="'+(included?'included':'not-included')+'">'+icon(custom?'right':included?'check':'x',16)+'<span>'+formatLabel(file)+(custom?' · negotiate':'')+'</span><span class="sr-only">'+(custom?'Negotiated':included?'Included':'Not included')+'</span></li>';
    }).join('');
    return '<article class="reference-license-card"><header><h3>'+escapeHTML(item.name)+'</h3><p>'+escapeHTML(item.files)+'</p></header><div class="license-card-body"><div class="license-fee">'+(custom?'<strong>Let’s talk</strong>':'<span>USD</span><strong>'+cash(item.price)+'</strong>')+'</div><ul class="license-file-list">'+files+'</ul><details class="license-permissions"><summary>Usage & royalty details '+icon('down',15)+'</summary><dl><dt>Publishing</dt><dd>'+(custom?'Negotiated':item.publishing+'% artist / '+remainingShare(item.publishing)+'% JT')+'</dd><dt>Master royalties</dt><dd>'+(custom?'Negotiated':item.major+'% artist / '+remainingShare(item.major)+'% JT for major-label artists; '+item.indie+'% artist / '+remainingShare(item.indie)+'% JT for smaller indie artists')+'</dd><dt>Uses & exclusivity</dt><dd>'+escapeHTML(item.grant||'To be agreed')+'</dd><dt>Streams, copies & duration</dt><dd>'+escapeHTML(item.limits||'To be agreed')+'</dd><dt>Additional terms</dt><dd>'+escapeHTML(item.terms||'To be agreed')+'</dd></dl></details>'+(id?'<button class="btn secondary" data-action="'+(custom?'offer':selected?'remove':'add')+'" data-id="'+escapeHTML(id)+'" data-tier="'+item.id+'" '+(!enabled?'disabled':'')+'>'+(custom?'Make an offer':!enabled?'Files unavailable':selected?'Remove from cart':'Add '+escapeHTML(item.name.replace(' License',''))+' to cart')+'</button>':'<a class="text-link license-browse" href="#store">'+(custom?'Find a beat to make an offer':'Browse beats')+' '+icon('arrow',16)+'</a>')+'</div></article>';
  }).join('')+'</div>';
}
function renderReferenceLicenses(){
  nav(page('Compare licenses','Compare your files and royalties, then review the agreement for each beat.',referenceLicenseCards()+'<div class="license-notes"><section><h2>Files are one part of the license</h2><p>Check the permitted uses, limits and duration in your agreement. A file package or the name “Unlimited” does not by itself define those permissions.</p></section><section><h2>Need different terms?</h2><p>Custom licenses are offer based. Negotiate the price, files and royalty splits with JT for the release you have in mind.</p><a class="text-link" href="#store">Find your beat '+icon('arrow',16)+'</a></section></div><div class="callout">'+icon('file',18)+'<p>Drafts require review by a qualified lawyer in the applicable jurisdiction. Reviewing this prototype creates no signature, charge or active license.</p></div>'));
}
const licensingFaqs = [
  ['Can I release and monetize a song made with a Joel Tracks beat?',
    'Yes. A standard license lets you use the beat in one new song and release it on services like Spotify and Apple Music within your agreement’s usage limits.'],
  ['Which license should I choose for my release?',
    'Basic includes an MP3. Premium adds a WAV. Unlimited adds stems, so your engineer can mix parts of the beat separately. Check the usage limits as well as the files. Available packages vary by beat.'],
  ['Does Unlimited mean I own the beat or can use it forever?',
    'Unlimited removes the standard caps on streams, paid copies, monetized video views, and music videos. It’s a nonexclusive license for one song, lasts 10 years from verified payment, and lets Joel Tracks continue licensing the beat to other artists.'],
  ['What if my song is about to hit a stream limit or my license is expiring?',
    'Contact Joel Tracks before you exceed a limit or continue using the beat after expiry. Any change or renewal needs to be agreed in writing.'],
  ['Can I monetize a YouTube music video or enroll it in Content ID?',
    'You can monetize a music video within your license’s video and view limits. Leave Content ID and similar automated claims off for shared beat material, including when your distributor offers that setting.'],
  ['Does the upfront fee cover royalties, and how do I credit Joel Tracks?',
    'The license fee is separate from royalties. Publishing covers the underlying song, while master revenue comes from the finished recording. Your agreement gives the applicable splits and reporting terms. Use “Produced by Joel Tracks” in the release credits you control.'],
  ['Who clears any samples in the beat?',
    'Joel Tracks discloses known third-party material and restrictions. You’re responsible for obtaining any outstanding permissions before release, including for samples or other material you add.'],
  ['Can I request different terms or exclusive rights?',
    'Use Make an offer to propose a price, file package, royalty splits, and intended use. If we agree, you’ll receive a private link to review the terms. Exclusive rights require a separate signed agreement.']
];

const purchaseFaqs = [
  ['Why are prices shown in USD if Paystack charges in KES?',
    'The catalog lists prices in USD. When checkout is available, it shows the applicable discount, exchange rate, and exact KES charge before you pay. Review your license and confirm it online. There’s no handwritten signature step at checkout.'],
  ['Where do I get my files and license after paying?',
    'Once payment is verified, we email a secure link to your files and license PDF. If the link expires, request a new one with your purchase email and order reference.', '#purchases', 'Purchase Access'],
  ['What if I’m charged twice or receive the wrong files?',
    'Contact Joel Tracks with your order reference so we can correct missing, incorrect, or defective delivery. Duplicate charges and orders we can’t fulfill as agreed are refundable. Change-of-mind refunds are generally unavailable after delivery, subject to applicable consumer rights.', '#terms', 'Terms and Conditions']
];

function faqAnswers(entries){
  return entries.map(([question,answer,href,label])=>'<details><summary>'+escapeHTML(question)+'</summary><p>'+escapeHTML(answer)+
    (href?' <a href="'+escapeHTML(href)+'">'+escapeHTML(label)+'</a>':'')+'</p></details>').join('');
}

function storeQuestions(){
  return '<section class="shell store-questions" aria-labelledby="store-questions-title">'+
    '<div class="store-section-heading"><div><p class="section-label">Before your session</p><h2 id="store-questions-title">A few things to know</h2></div></div>'+
    faqAnswers(licensingFaqs.slice(0,3))+'<a class="btn secondary browse-faqs" href="#faqs">Browse FAQs '+icon('arrow',18)+'</a></section>';
}

function showFaqs(){
  nav(page('FAQs','', '<section class="store-questions faq-group" aria-labelledby="faq-licensing">'+
    '<h2 id="faq-licensing">Beat licensing</h2>'+faqAnswers(licensingFaqs)+'</section>'+
    '<section class="store-questions faq-group" aria-labelledby="faq-purchases"><h2 id="faq-purchases">Checkout and downloads</h2>'+faqAnswers(purchaseFaqs)+'</section>'));
}
