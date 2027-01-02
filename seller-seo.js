// The workspace mounts this element only after seller authentication.
customElements.define('seller-seo', class extends HTMLElement {
  connectedCallback(){
    this.innerHTML=`<section class="panel">
      <div class="seo-row"><h2>Google Search</h2>
      <select aria-label="Reporting period"><option value="7">Last 7 days</option><option value="28" selected>Last 28 days</option><option value="90">Last 90 days</option></select></div>
      <div data-report></div>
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
      this.tracker(el,data,days);
    }catch(e){
      if(this.run!==run)return;
      el.textContent=e.message+' ';
      const retry=document.createElement('button');
      retry.className='text-link';retry.textContent='Retry';retry.onclick=()=>this.report(days);
      el.append(retry);
    }
  }
  tracker(el,data,days){
    const labels={impressions:'Impressions',clicks:'Clicks',ctr:'CTR',position:'Avg. position'};
    const metrics=Object.keys(labels);
    const format=(k,n)=>!Number.isFinite(n)?'—':k==='ctr'?(n*100).toFixed(1)+'%':
      k==='position'?n.toFixed(1):n.toLocaleString();
    const date=d=>new Date(d+'T00:00Z').toLocaleDateString('en-US',{month:'short',day:'numeric',timeZone:'UTC'});
    const index=rows=>new Map(rows.map(row=>[row.keys[0],row]));
    const current=index(data.queries),previous=index(data.previousQueries);
    const terms=Array.from(new Set([...current.keys(),...previous.keys()]),name=>{
      const now=current.get(name),was=previous.get(name);
      const gain=now&&was?Math.round((was.position-now.position)*10)/10:null;
      const change=!now?'Missing':!was?'New':gain>0?'Rising':gain<0?'Falling':'Steady';
      return {name,now,was,gain,change};
    });
    const options=entries=>Object.entries(entries).map(([value,label])=>`<option value="${value}">${label}</option>`).join('');
    el.innerHTML=`
      <p>${escapeHTML(data.startDate)} – ${escapeHTML(data.endDate)} compared with ${escapeHTML(data.previousStart)} – ${escapeHTML(data.previousEnd)} · Pacific time. Recent results may change.</p>
      <div class="seo-row"><h3 data-heading>All Google searches</h3><button class="text-link" data-clear hidden>Show all searches</button></div>
      <div class="seo-metrics"></div>
      <div class="seo-chart"></div>
      <h3>Keyword performance</h3>
      <div class="seo-filters">
        <input type="search" placeholder="Find a keyword" aria-label="Find a keyword">
        <select aria-label="Keyword group">${options({all:'All keywords',generic:'Non-branded',brand:'Joel Tracks',New:'New',Rising:'Rising',Falling:'Falling',Missing:'Missing'})}</select>
        <select aria-label="Sort keywords by">${options({...labels,gain:'Position gain',loss:'Position loss'})}</select>
      </div>
      <p data-count role="status"></p>
      <div data-list></div>
      <div class="seo-row seo-pages"><button class="text-link" data-prev>← Previous</button><button class="text-link" data-next>Next →</button></div>
      <details><summary>How to read this report</summary>
        <p>Choose a keyword to see its daily history. Impressions count appearances in Google web search. Clicks count visits from search results. CTR is clicks divided by impressions.</p>
        <p>Average position measures your highest result per impression. Lower is better. Rising and falling compare average positions, rounded to one decimal. An upward arrow means improvement.</p>
        <p>New and missing mean a term appeared in only one of the two reports. A dash means no reported value. Google hides some queries and this view includes up to 1,000 top queries per period. Totals include hidden queries. Non-branded searches exclude “Joel Tracks” and “JoelTracks”.</p>
      </details>`;
    const find=selector=>el.querySelector(selector);
    const [search,filter,sort]=el.querySelectorAll('.seo-filters > *');
    const list=find('[data-list]'),prev=find('[data-prev]'),next=find('[data-next]');
    let page=0,metric='impressions',selected=null,series=data.daily;
    function movement(row){
      if(!row.gain)return row.change;
      return (row.gain>0?'↑ ':'↓ ')+Math.abs(row.gain).toFixed(1);
    }
    function table(){
      const q=search.value.trim().toLowerCase(),kind=filter.value,k=sort.value;
      const results=terms.filter(row=>{
        if(!row.name.toLowerCase().includes(q))return false;
        const brand=/joel[\s-]*tracks/i.test(row.name);
        return kind==='all'||(kind==='generic'?!brand:kind==='brand'?brand:row.change===kind);
      });
      const score=r=>k==='gain'||k==='loss'?r.gain===null?-Infinity:r.gain*(k==='loss'?-1:1):
        !r.now?-Infinity:k==='position'?-r.now.position:r.now[k];
      results.sort((a,b)=>score(b)-score(a)||a.name.localeCompare(b.name));
      const start=page*10,rows=results.slice(start,start+10);
      find('[data-count]').textContent=rows.length?
        (start+1)+'–'+(start+rows.length)+' of '+results.length+' keywords · Select a keyword for its trend.':
        terms.length?'No matching keywords.':'Google hasn’t shared any keywords for these periods.';
      prev.disabled=!page;next.disabled=start+10>=results.length;
      find('.seo-pages').hidden=results.length<=10;
      list.innerHTML=rows.length?`<div class="seo-line seo-labels"><span>Keyword</span>${Object.values(labels).map(l=>'<span>'+l+'</span>').join('')}<span>Change</span></div>`+
        rows.map((r,i)=>`<button class="seo-line" data-row="${i}" aria-pressed="${r===selected}" ${r.name.length>512?'disabled':''}>
          <strong>${escapeHTML(r.name)}</strong>${metrics.map(key=>`<span><small>${labels[key]}</small>${format(key,r.now?.[key])}</span>`).join('')}
          <span data-direction="${r.change}"><small>Change</small>${movement(r)}</span></button>`).join(''):'';
      list.onclick=e=>{
        const btn=e.target.closest('[data-row]');
        if(btn)select(rows[btn.dataset.row]);
      };
    }
    const chart=find('.seo-chart');
    const draw=()=>{
      const now=selected?selected.now:data.summary,was=selected?selected.was:data.previous;
      find('[data-heading]').textContent=selected?.name||'All Google searches';
      find('[data-clear]').hidden=!selected;
      find('.seo-metrics').innerHTML=metrics.map(key=>`<button data-metric="${key}" aria-pressed="${key===metric}">${labels[key]}
        <strong>${format(key,now?.[key])}</strong><small>Previous ${format(key,was?.[key])}</small></button>`).join('');
      if(series===null){
        chart.innerHTML='Daily results unavailable. <button class="text-link">Retry</button>';
        chart.querySelector('button').onclick=()=>select(selected);
        return;
      }
      if(!series){chart.textContent='Loading daily results…';return;}
      if(!series.length){chart.textContent='No daily results reported for this period.';return;}
      this.chart(chart,series,data,metric,labels[metric],format,date);
    };
    const cache=new Map();
    async function select(row){
      selected=row;
      series=row?cache.get(row.name):data.daily;
      table();draw();
      const heading=find('[data-heading]');
      heading.tabIndex=-1;heading.focus({preventScroll:true});
      heading.scrollIntoView({block:'start',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
      if(!row||series)return;
      try{
        const result=await sellerAPI('seo/google?days='+days+'&term='+encodeURIComponent(row.name));
        if(!result.daily||result.endDate!==data.endDate)throw new Error();
        cache.set(row.name,result.daily);
        if(selected===row&&chart.isConnected){series=result.daily;draw();}
      }catch{
        if(selected===row&&chart.isConnected){
          series=null;draw();
        }
      }
    }
    find('.seo-metrics').onclick=e=>{
      const btn=e.target.closest('[data-metric]');
      if(btn){metric=btn.dataset.metric;draw();find('[data-metric="'+metric+'"]').focus({preventScroll:true});}
    };
    find('[data-clear]').onclick=()=>select(null);
    prev.onclick=()=>{page--;table();};next.onclick=()=>{page++;table();};
    search.oninput=filter.onchange=sort.onchange=()=>{page=0;table();};
    draw();table();
  }
  chart(box,rows,data,key,label,format,date){
    const first=Date.parse(data.startDate),span=Date.parse(data.endDate)-first;
    const points=rows.filter(r=>Number.isFinite(r[key])).map(r=>({
      day:r.keys[0],x:1000*(Date.parse(r.keys[0])-first)/span,value:r[key]
    })).sort((a,b)=>a.x-b.x);
    if(!points.length){box.textContent='No values reported.';return;}
    const rank=key==='position',low=rank?1:0,high=Math.max(low+1,...points.map(p=>p.value));
    const y=v=>8+144*(rank?v-low:high-v)/(high-low);
    const path=points.map((p,i)=>(i&&p.x-points[i-1].x<=1000*86400000/span+0.01?'L':'M')+p.x+','+y(p.value)).join(' ');
    box.innerHTML=`<output></output><div class="seo-plot">
      <div><span>${format(key,rank?low:high)}</span><span>${format(key,rank?high:low)}</span></div>
      <div class="seo-trace">
        <svg viewBox="0 0 1000 160" preserveAspectRatio="none" aria-hidden="true">
          <path d="${path}" fill="none" stroke="currentColor" stroke-width="2" vector-effect="non-scaling-stroke"/>
        </svg>
        ${points.map(p=>`<i style="left:${p.x/10}%;top:${y(p.value)/1.6}%"></i>`).join('')}
        <b></b>
      </div></div>
      <div class="seo-dates"><span>${date(data.startDate)}</span><span>${date(data.endDate)}</span></div>`;
    const trace=box.querySelector('.seo-trace'),cursor=trace.querySelector('b');
    let active=points.length-1;
    function show(i){
      active=Math.min(points.length-1,Math.max(0,i));
      const p=points[active];
      cursor.style.left=p.x/10+'%';
      const text=date(p.day)+' · '+label+' '+format(key,p.value);
      box.querySelector('output').textContent=text;
      trace.setAttribute('aria-valuenow',String(active+1));
      trace.setAttribute('aria-valuetext',text);
    }
    trace.tabIndex=0;trace.setAttribute('role','slider');trace.setAttribute('aria-label',label+' by reported day');
    trace.setAttribute('aria-valuemin','1');trace.setAttribute('aria-valuemax',String(points.length));
    trace.onpointermove=trace.onpointerdown=e=>{
      const rect=trace.getBoundingClientRect(),x=1000*(e.clientX-rect.left)/rect.width;
      show(points.reduce((i,p,j)=>Math.abs(p.x-x)<Math.abs(points[i].x-x)?j:i,0));
    };
    trace.onkeydown=e=>{
      const i={ArrowLeft:active-1,ArrowRight:active+1,ArrowUp:active+1,ArrowDown:active-1,Home:0,End:points.length-1}[e.key];
      if(i!==undefined){e.preventDefault();show(i);}
    };
    show(active);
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
