// Attached only to the seller editor. File objects and suggestions stay in memory.
const sellerDetection=(()=>{
  let current;
  function filename(name){
    const text=name.replace(/\.(wav|mp3)$/i,'').replace(/[()[\]{}]/g,'|').replace(/[_-]/g,' ').replaceAll('♯','#').replaceAll('♭','b');
    const tempo=text.match(/\b(\d{2,3})\s*bpm\b|\bbpm\s*(\d{2,3})\b/i);
    const bpm=Number(tempo?.[1]||tempo?.[2]);
    const pitch=text.match(/\b([a-g])([#b]?)\s*(minor|major|min|maj|m)\b/i);
    const mode=pitch&&(pitch[3]==='M'||/^maj/i.test(pitch[3])?'major':'minor');
    return {bpm:bpm>=1&&bpm<=400?String(bpm):'',key:pitch?pitch[1].toUpperCase()+pitch[2].toLowerCase()+' '+mode:''};
  }
  function cancel(){
    if(!current)return;
    clearTimeout(current.timer);
    current.worker?.terminate();
    current=null;
  }
  async function excerpt(file){
    // Bound decode memory even for high-resolution masters. Repair truncated RIFF lengths.
    const wav=/\.wav$/i.test(file.name);
    const buffer=await file.slice(0,(wav?32:3)*1048576).arrayBuffer();
    if(wav&&file.size>buffer.byteLength){
      const view=new DataView(buffer);
      let align=1;
      for(let i=12;i+8<=view.byteLength;){
        const tag=view.getUint32(i),size=view.getUint32(i+4,true);
        if(tag===0x666d7420)align=view.getUint16(i+20,true)||1;
        if(tag===0x64617461){
          const bytes=Math.min(size,Math.floor((view.byteLength-i-8)/align)*align);
          view.setUint32(i+4,bytes,true);view.setUint32(4,i+bytes,true);break;
        }
        i+=8+size+(size%2);
      }
    }
    const sampleRate=22050;
    const audio=await new OfflineAudioContext(1,1,sampleRate).decodeAudioData(buffer);
    const start=Math.min(12*sampleRate,Math.floor(audio.length/5));
    const samples=audio.getChannelData(0).slice(start,start+45*sampleRate);
    if(audio.numberOfChannels>1){
      const right=audio.getChannelData(1);
      for(let i=0;i<samples.length;i++)samples[i]=(samples[i]+right[start+i])/2;
    }
    return {samples,sampleRate};
  }
  function start(form,file,retry=false){
    const panel=form.querySelector('[data-beat-detection]');
    if(!panel)return;
    const fields={bpm:form.elements.namedItem('bpm'),key:form.elements.namedItem('key')};
    const previous=current?.form===form?current:null;
    cancel();
    const job=current={form,file,auto:{},busy:true,edited:new Set()};
    const status=panel.querySelector('[role=status]'),button=panel.querySelector('button');
    const hints=filename(file.name);
    for(const [name,field] of Object.entries(fields)){
      if(!retry&&previous?.auto[name]===field.value)field.value='';
      if(!field.value&&hints[name])field.value=job.auto[name]=hints[name];
      else if(previous?.auto[name]===field.value)job.auto[name]=field.value;
    }
    panel.hidden=false;panel.classList.add('analyzing');button.disabled=true;
    const source=[hints.bpm&&hints.bpm+' BPM',hints.key].filter(Boolean).join(' · ');
    status.textContent=(source?'Filename suggests '+source+'. ':'')+'Analyzing audio…';
    function finish(result){
      if(job!==current||!job.busy)return;
      job.busy=false;clearTimeout(job.timer);job.worker?.terminate();job.worker=null;
      if(!form.isConnected)return;
      panel.classList.remove('analyzing');button.disabled=false;
      const notes=[];
      let filledTempo=false;
      if(source)notes.push('Filename suggests '+source+'.');
      if(result?.key&&result.bpm>=1&&result.bpm<=400){
        const weak=!(result.strength>=0.5);
        notes.push('Audio suggests '+result.bpm+' BPM · '+result.key+'.');
        if(weak)notes.push('Key uncertain. Please check it.');
        filledTempo=!fields.bpm.value&&!job.edited.has('bpm');
        if(filledTempo)fields.bpm.value=job.auto.bpm=String(result.bpm);
        if(!fields.key.value&&!weak&&!job.edited.has('key')){
          fields.key.value=job.auto.key=result.key;
          if(!filledTempo&&(uploadRun.active||form.dataset.id))notes.push('Save or publish to keep this key.');
        }
        if(Number(fields.bpm.value)!==result.bpm||fields.key.value&&fields.key.value.toLowerCase()!==result.key.toLowerCase())
          notes.push('Your current values were kept.');
      }else notes.push('Couldn’t analyze this file. Enter or check the values manually.');
      status.textContent=notes.join(' ');
      if(filledTempo&&!uploadRun.active&&sellerQueuedFiles.size&&!sellerMissingDetails(form).length)scheduleSellerFiles(form);
    }
    job.timer=setTimeout(()=>finish(),30000);
    excerpt(file).then(({samples,sampleRate})=>{
      if(job!==current||!job.busy)return;
      const worker=job.worker=new Worker('/assets/vendor/jt-key-worker.js?v=1',{type:'module'});
      worker.onmessage=event=>finish(event.data);
      worker.onerror=()=>finish();
      worker.postMessage({samples,sampleRate},[samples.buffer]);
    }).catch(()=>finish());
  }
  document.addEventListener('input',({target})=>{
    if(current&&target.form===current.form){
      delete current.auto[target.name];
      current.edited.add(target.name);
    }
  });
  document.addEventListener('click',event=>{
    if(current&&event.target.closest('[data-reanalyze]'))start(current.form,current.file,true);
  });
  window.addEventListener('hashchange',cancel);
  return {start,cancel,filename,excerpt};
})();
