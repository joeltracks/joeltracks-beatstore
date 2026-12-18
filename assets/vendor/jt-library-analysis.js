// Saved beats use their current verified MP3. Analysis never submits the upload form.
(()=>{
  let active;
  async function detect(asset,signal){
    const response=await fetch('/api/seller/assets/'+asset.id+'/analysis',{signal,cache:'no-store'});
    if(!response.ok)throw Error('Could not load the MP3.');
    const file=new File([await response.blob()],'preview.mp3');
    const input=await sellerDetection.excerpt(file);
    signal.throwIfAborted();
    const worker=new Worker('/assets/vendor/jt-key-worker.js?v=1',{type:'module'});
    try{
      return await new Promise((resolve,reject)=>{
        signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
        worker.onerror=()=>reject(Error('Analysis unavailable.'));
        worker.onmessage=({data})=>data.key&&data.bpm>=1&&data.bpm<=400?resolve(data):reject(Error('No reliable reading.'));
        worker.postMessage(input,[input.samples.buffer]);
      });
    }finally{worker.terminate();}
  }

  function comparison(beat,result,index){
    return ['key','bpm'].map(field=>{
      const weak=field==='key'&&!(result.strength>=.5);
      const same=result[field]===beat[field];
      const label=field==='key'?'Key':'BPM';
      return '<label class="reading"><input type="checkbox" data-row="'+index+'" value="'+field+'" '+
        (weak?'data-weak ':'')+(same?'disabled ':'')+'aria-label="Apply '+label+' for '+escapeHTML(beat.title)+'">'+
        '<span>'+label+'</span><span>'+escapeHTML(beat[field]||'Unset')+'</span><strong>'+escapeHTML(result[field])+
        (weak?' · Check key':same?' · Same':'')+'</strong></label>';
    }).join('');
  }
  async function review(beats){
    if(active||!beats.length)return;
    const dialog=document.createElement('dialog'),controller=new AbortController();
    active=dialog;
    dialog.className='analysis-review';
    dialog.setAttribute('aria-labelledby','analysis-title');
    dialog.innerHTML='<header><h2 id="analysis-title">Review key &amp; BPM</h2><button type="button" aria-label="Close review" data-close>'+icon('x',20)+'</button></header>'+
      '<p>Check the values you want to change. Nothing is selected by default.</p>'+
      '<progress aria-label="Analysis progress" value="0" max="'+beats.length+'"></progress><p role="status"></p>'+
      '<div class="analysis-results" tabindex="0"></div>'+
      '<footer><label><input type="checkbox" data-all disabled> Select all changes except uncertain keys</label>'+
      '<label><input type="checkbox" data-live disabled> Also update published beats without pending edits</label>'+
      '<small>Other changes stay in drafts. Analysis uses the saved MP3.</small>'+
      '<button type="button" class="btn" data-apply disabled>Apply selected</button></footer>';
    const find=selector=>dialog.querySelector(selector);
    const progress=find('progress'),status=find('[role=status]'),list=find('.analysis-results');
    const all=find('[data-all]'),live=find('[data-live]'),apply=find('[data-apply]'),close=find('[data-close]');
    const rows=beats.map(beat=>{
      const audio=beat.assets.find(a=>a.kind==='mp3'&&a.current&&a.status==='ready');
      const eligible=beat.publication?.isPublished&&!beat.publication.needsUpdate&&beat.assets.every(a=>a.status==='ready');
      const item=document.createElement('section');
      item.innerHTML='<h3>'+escapeHTML(beat.title)+'</h3><small>'+(eligible?'Published':beat.publication?.isPublished?'Unpublished edits · draft only':'Private draft')+'</small><div>Waiting…</div>';
      list.append(item);
      return {beat,audio,eligible,body:item.lastElementChild};
    });
    let ready=false,saving=false;
    const watch=new MutationObserver(()=>{
      if(sellerView.stage!=='ready'||route()!=='studio-catalog')dismiss();
    });
    function dismiss(){
      watch.disconnect();
      controller.abort();dialog.close();dialog.remove();
      if(active===dialog)active=null;
    }
    dialog.addEventListener('cancel',e=>{e.preventDefault();if(!saving)dismiss();});
    close.onclick=()=>{if(!saving)dismiss();};
    const choices=()=>Array.from(list.querySelectorAll('input:enabled'));
    function update(){
      const fields=choices(),picked=fields.filter(c=>c.checked);
      const standard=fields.filter(c=>!c.hasAttribute('data-weak'));
      all.disabled=!ready||!standard.length;
      all.checked=!!standard.length&&standard.every(c=>c.checked);
      all.indeterminate=!all.checked&&standard.some(c=>c.checked);
      live.disabled=!ready||!picked.some(c=>rows[c.dataset.row].eligible);
      if(live.disabled)live.checked=false;
      apply.disabled=!ready||!picked.length;
      apply.textContent=picked.length?'Apply '+picked.length+' change'+(picked.length===1?'':'s')+(live.checked?' and update storefront':' to drafts'):'Apply selected';
    }
    dialog.onchange=event=>{
      if(event.target===all)for(const c of choices())if(!c.hasAttribute('data-weak'))c.checked=all.checked;
      update();
    };
    apply.onclick=async()=>{
      if(saving||!ready)return;
      const selected=rows.filter(row=>row.body.querySelector('input:checked'));
      if(!selected.length)return;
      saving=true;close.disabled=true;apply.disabled=true;
      dialog.querySelectorAll('input').forEach(c=>c.disabled=true);
      let saved=0,published=0;
      for(const row of selected){
        if(controller.signal.aborted)break;
        const {beat,result,audio,eligible,body}=row;
        const patch={audioId:audio.id,before:{key:beat.key,bpm:beat.bpm},live:Boolean(live.checked&&eligible),version:beat.publication?.version};
        for(const box of body.querySelectorAll('input:checked'))patch[box.value]=result[box.value];
        status.textContent='Saving '+beat.title+'…';
        try{
          const reply=await sellerAPI('beats/'+beat.id+'/analysis',patch);
          saved++;if(reply.live)published++;
          body.textContent=reply.live?'Storefront updated.':reply.review?'Draft saved. Check storefront status before publishing again.':'Saved to drafts.';
          const form=document.getElementById('seller-beat-form');
          if(form?.dataset.id===beat.id)for(const name of ['key','bpm']){
            const field=form.elements.namedItem(name);
            if(name in patch&&field.value===String(beat[name]))field.value=patch[name];
          }
        }catch(error){body.textContent='Save unconfirmed. '+error.message;}
      }
      if(!controller.signal.aborted){
        await loadSellerBeats({preserveEditor:true});
        if(published)await refreshPublishedCatalog().catch(()=>{});
        status.textContent=saved+' of '+selected.length+' beats saved · '+published+' storefront updates.';
        saving=false;close.disabled=false;
        apply.textContent='Done';apply.disabled=false;apply.onclick=dismiss;
      }
    };
    document.body.append(dialog);dialog.showModal();
    watch.observe(document.getElementById('main'),{childList:true,subtree:true});
    for(const [index,row] of rows.entries()){
      if(controller.signal.aborted)return;
      status.textContent='Analyzing '+(index+1)+' of '+rows.length+' · '+row.beat.title;
      row.body.textContent='Listening…';
      try{
        if(!row.audio)throw Error('No verified MP3. Upload audio to analyze this beat.');
        const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(45000)]);
        row.result=await detect(row.audio,signal);
        row.body.innerHTML='<div class="reading"><span></span><span></span><small>Current</small><small>Detected</small></div>'+comparison(row.beat,row.result,index);
      }catch(error){row.body.textContent=error.message||'Analysis failed.';}
      progress.value=index+1;
    }
    ready=true;update();
    status.textContent=rows.filter(r=>r.result).length+' of '+rows.length+' analyzed. Review the suggestions below.';
  }
  document.addEventListener('click',event=>{
    const button=event.target.closest('[data-analyze-beats]');
    if(!button||sellerView.stage!=='ready')return;
    if(uploadRun.active||sellerPublicationBusy){sellerMessage('Wait for the current upload or publication to finish.');return;}
    const id=button.dataset.analyzeBeats;
    review(sellerBeatData.beats.filter(b=>id==='all'||b.id===id));
  });
  window.addEventListener('hashchange',()=>active?.querySelector('[data-close]').click());
})();
