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
    +'<div class="store-hero-brand"><img class="store-hero-mark" src="assets/branding/cut-angle/monogram.svg" alt="" width="64" height="64">'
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
function storeQuestions(){
  return '<section class="shell store-questions" aria-labelledby="store-questions-title"><div class="store-section-heading"><div><p class="section-label">Before your session</p><h2 id="store-questions-title">A few things to know</h2></div></div><details><summary>Which files come with each license?</summary><p>'+tiers.filter(item=>item.id!=='custom').map(item=>escapeHTML(item.name)+' includes '+escapeHTML(item.files)+'.').join(' ')+' Custom file packages are negotiated.</p></details><details><summary>Can I listen before choosing?</summary><p>Yes. Beat previews play in your browser, and the player stays with you while you browse. Favorites and your cart are saved in this browser.</p></details><details><summary>How do I remove a beat or change a license?</summary><p>Tap × on a selected beat to remove it from the cart. Use Change license in your cart to choose another available file package.</p></details><details><summary>Can I negotiate a different agreement?</summary><p>Email JT about the beat and the price, file package and royalty splits you want to discuss.</p></details></section>';
}
