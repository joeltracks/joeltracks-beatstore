// The workspace mounts this element only after seller authentication.
customElements.define('seller-seo', class extends HTMLElement {
  connectedCallback(){
    this.innerHTML=`<section class="panel">
      <div class="seo-row"><h2>Google Search</h2>
      <select aria-label="Reporting period"><option value="7">Last 7 days</option><option value="28" selected>Last 28 days</option><option value="90">Last 90 days</option></select></div>
      <div data-report role="status"></div>
      <a class="text-link" href="https://search.google.com/search-console?resource_id=sc-domain%3Ajoeltracks.com" target="_blank" rel="noopener">Open Search Console ↗</a>
    </section><section class="panel"><h2>Beat pages</h2><div data-editor>Loading published beats…</div></section>`;
    const period=this.querySelector('select');
    period.onchange=()=>this.report(period.value);
    this.report(period.value);
    this.catalog();
  }
  async report(days){
    const el=this.querySelector('[data-report]');
    const run=this.run=Symbol();
    el.textContent='Loading Google results…';
    try{
      const data=await sellerAPI('seo/google?days='+days);
      if(this.run!==run)return;
      this.connected=data.configured;
      this.syncInspection();
      if(!data.configured){el.textContent='Search Console access is pending. You can still edit your beat pages.';return;}
      const s=data.summary;
      const format=n=>Number(n).toLocaleString();
      el.innerHTML=`<p>${escapeHTML(data.startDate)} – ${escapeHTML(data.endDate)} · Pacific time. Recent data may change.</p>`+
        (s?`<div class="seo-metrics">${[['Clicks',format(s.clicks)],['Impressions',format(s.impressions)],['Click-through rate',(s.ctr*100).toFixed(1)+'%'],['Avg. position',Number(s.position).toFixed(1)]].map(([label,value])=>`<div>${label}<strong>${value}</strong></div>`).join('')}</div>`:'<p>No search activity reported for this period.</p>')+
        (data.queries.length?`<h3>Top queries</h3><div class="seo-query"><span>Search term</span><span>Clicks</span><span>Impressions</span>
        ${data.queries.map(q=>`<strong>${escapeHTML(q.keys[0])}</strong><span>${format(q.clicks)}</span><span>${format(q.impressions)}</span>`).join('')}</div>`:'<p>Google hasn’t shared any search terms for this period.</p>');
    }catch(e){if(this.run===run)el.textContent=e.message;}
  }
  async catalog(){
    const box=this.querySelector('[data-editor]');
    try{
      const {beats}=await sellerAPI('seo');
      if(!beats.length){box.textContent='Publish a beat to edit its search listing.';return;}
      box.innerHTML=`<label class="field">Published beat<select>${beats.map((b,i)=>`<option value="${i}">${escapeHTML(b.title)}</option>`).join('')}</select></label><div data-fields></div>`;
      const pick=box.querySelector('select');
      let current=0;
      pick.onchange=()=>{
        if(this.dirty&&!confirm('Discard unsaved changes?')){pick.value=current;return;}
        current=Number(pick.value);
        this.edit(beats[current],pick);
      };
      this.edit(beats[0],pick);
    }catch(e){box.textContent=e.message;}
  }
  syncInspection(){
    const button=this.querySelector('[data-inspect]');
    if(button)button.hidden=!this.connected;
  }
  edit(beat,pick){
    this.dirty=false;
    const box=this.querySelector('[data-fields]');
    const {defaults,saved}=beat;
    const suffix=defaults.path.slice(-23);
    const autoSlug=defaults.path.slice(7,-23);
    box.innerHTML=`<form><div class="seo-columns"><div>
      <p>Leave a field blank to use the automatic version.</p>
      <label class="field">SEO title<input name="title" maxlength="100"></label>
      <label class="field">Description<textarea name="description" rows="5" maxlength="320"></textarea></label>
      <label class="field">URL slug<input name="slug" maxlength="68" pattern="[a-z0-9]+(-[a-z0-9]+)*" title="Use lowercase letters, numbers and single hyphens"></label>
      <p>The ID at the end stays the same so earlier links still work.</p></div>
      <div><h3>Search preview</h3><p>Google may display different text.</p>
      <div class="seo-preview"><small></small><strong></strong><span></span></div>
      <p data-warning></p><p data-art></p>
      <button type="button" class="text-link" data-inspect hidden>Check published URL in Google</button><p role="status" data-index></p></div></div>
      <div class="seo-row"><button class="btn" type="submit">Save SEO details</button><span role="status" data-result></span></div></form>`;
    const form=box.querySelector('form'),result=form.querySelector('[data-result]'),index=form.querySelector('[data-index]');
    for(const key of ['title','description','slug']){
      const field=form.elements.namedItem(key);
      field.value=saved?.[key]||'';
      field.placeholder=key==='slug'?autoSlug:defaults[key];
    }
    const values=()=>Object.fromEntries([...new FormData(form)].map(([k,v])=>[k,v.trim()]));
    const preview=()=>{
      const v=values(),title=v.title||defaults.title,description=v.description||defaults.description;
      form.querySelector('small').textContent='www.joeltracks.com/beats/'+(v.slug||autoSlug)+suffix;
      form.querySelector('.seo-preview strong').textContent=title;
      form.querySelector('.seo-preview span').textContent=description;
      form.querySelector('[data-warning]').textContent=[!beat.hasTags&&'No beat tags. Add them in Beat library.',!title&&'Missing title.',!description&&'Missing description.',title.length>60&&'Long title may be shortened.',description.length>160&&'Long description may be shortened.'].filter(Boolean).join(' ');
    };
    form.oninput=()=>{this.dirty=true;result.textContent='Unsaved changes';preview();};
    preview();
    const art=form.querySelector('[data-art]');
    art.textContent='No artwork. The default store image will appear.';
    if(beat.art){
      const img=new Image();
      art.textContent='Checking artwork…';
      img.onload=()=>{art.textContent='Artwork · '+img.naturalWidth+' × '+img.naturalHeight+(img.naturalWidth<600?' · Consider a larger cover.':'');};
      img.onerror=()=>{art.textContent='Artwork could not be loaded.';};
      img.src=beat.art;
    }
    this.syncInspection();
    const inspect=form.querySelector('[data-inspect]');
    inspect.onclick=async()=>{
      inspect.disabled=true;
      const revision=beat.saved?.version;
      index.textContent='Checking Google’s index…';
      try{
        const r=await sellerAPI('seo/google?beat='+encodeURIComponent(beat.id));
        if(revision===beat.saved?.version)index.textContent=(r.verdict==='PASS'?'Indexed · ':'')+r.coverage+(r.crawl?' · Last crawled '+r.crawl.slice(0,10):'');
      }catch(e){index.textContent=e.message;}
      finally{inspect.disabled=false;}
    };
    form.onsubmit=async event=>{
      event.preventDefault();
      const data=values();
      for(const field of [...form.elements,pick])field.disabled=true;
      result.textContent='Saving…';
      try{
        const {version}=await sellerAPI('seo',{...data,id:beat.id,version:beat.saved?.version||0});
        beat.saved={...data,version};
        this.dirty=false;
        index.textContent='';
        result.textContent='Saved. Google updates after it recrawls the page.';
      }catch(e){result.textContent=e.message;}
      finally{for(const field of [...form.elements,pick])field.disabled=false;}
    };
  }
});
