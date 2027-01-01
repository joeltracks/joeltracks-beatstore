// Private draft library and direct-to-R2 uploader. File bytes never enter the API.
let sellerBeatData=null,sellerBeatLoading=false,sellerEditingId='',sellerBeatsAttempted=false,sellerBeatError='';
const uploadRun={active:false,stopped:false,xhr:null,loaded:0,total:1,message:'',phase:'',fileIndex:0,fileCount:0,cancelConversion:null};
const fileLabels={mp3:'MP3',wav:'WAV',stems:'Stems ZIP',cover:'Thumbnail'};
const fileAccept={mp3:'.mp3,audio/mpeg',wav:'.wav,audio/wav',stems:'.zip,application/zip',cover:'.jpg,.jpeg,.png,.webp'};
const bytesLabel=n=>n>=1048576?(n/1048576).toFixed(1)+' MB':Math.ceil(n/1024)+' KB';
const sellerQueuedFiles=new Map(),sellerFileStates=new Map();
const sellerFileHashes=new WeakMap();
let sellerAutoStartTimer,coverLinksLoadedAt=0;
function resetSellerFileSelection(){if(typeof sellerDetection!=='undefined')sellerDetection.cancel();clearTimeout(sellerAutoStartTimer);sellerQueuedFiles.clear();sellerFileStates.clear();uploadRun.duplicateBeat=null;}
function sellerMissingDetails(form){
  const fields=form.elements,missing=[];
  if(!fields.namedItem('title').value.trim())missing.push('beat title');
  if(!categories.includes(fields.namedItem('genre').value))missing.push('category');
  const bpm=fields.namedItem('bpm').value;
  if(!bpm||!Number.isInteger(Number(bpm))||Number(bpm)<1||Number(bpm)>400)missing.push('BPM (1–400)');
  return missing;
}
function sellerFileFeedbackHTML(){
  const rows=[...sellerFileStates.entries()].map(([kind,item])=>'<li data-file-state="'+escapeHTML(item.status)+'"><span><strong>'+escapeHTML(fileLabels[kind])+'</strong> '+escapeHTML(item.file.name)+' <small>'+bytesLabel(item.file.size)+'</small></span><span>'+escapeHTML(item.detail)+'</span></li>').join('');
  return rows?'<ul class="seller-selected-files">'+rows+'</ul>':'';
}
function showSellerFileFeedback(){const el=document.getElementById('seller-file-feedback');if(el)el.innerHTML=sellerFileFeedbackHTML();}
function setSellerFileState(kind,file,status,detail){
  const previous=sellerFileStates.get(kind);
  if(previous&&previous.file!==file&&sellerQueuedFiles.has(kind))return;
  sellerFileStates.set(kind,{file,status,detail});showSellerFileFeedback();
}
function queueSellerFile(form,input){
  const file=input.files?.[0],kind=input.name;if(!file||!Object.hasOwn(fileLabels,kind))return;
  if(!uploadRun.active){uploadRun.message='';uploadRun.outcome='idle';uploadRun.duplicateBeat=null;uploadFeedback();}
  sellerQueuedFiles.set(kind,file);sellerFileStates.set(kind,{file,status:'queued',detail:uploadRun.active?'Queued — uploads next':'Selected — preparing upload'});showSellerFileFeedback();
  if((kind==='mp3'||kind==='wav')&&typeof sellerDetection!=='undefined'&&file.size<=sellerBeatData.limits[kind])sellerDetection.start(form,file);
  if(!uploadRun.active)return startSellerFiles(form);
}
async function matchingSellerFile(beatId,kind,file){
  // Most files need no preflight hashing. Only equal-sized files can be identical.
  const candidates=[];
  for(const beat of sellerBeatData.beats){
    if(kind==='cover'&&beat.id!==beatId)continue;
    for(const asset of beat.assets){
      if(asset.kind!==kind||asset.size!==file.size)continue;
      const verified=asset.current&&asset.status==='ready';
      const pending=beat.id!==beatId&&['initializing','uploading','verifying'].includes(asset.status)&&Date.parse(asset.expiresAt)>Date.now();
      if(verified||pending)candidates.push({id:beat.id,title:beat.title,pending,sha256:asset.sha256});
    }
  }
  if(!candidates.length)return null;
  const digest=await checksum(file);
  return candidates.find(candidate=>candidate.sha256===digest);
}
function duplicateFileError(match,kind,file){
  const error=new Error('Duplicate file');
  error.duplicateBeat={id:match.id,title:match.title,pending:match.pending};
  error.duplicateKind=kind;error.duplicateFile=file;
  return error;
}
function showSellerDuplicate(error){
  const {duplicateBeat:match,duplicateKind:kind,duplicateFile:file}=error;
  uploadRun.duplicateBeat=match;
  const reason=match.pending?'An upload of this file is already in progress for':'This file is already saved on';
  uploadRun.message=reason+' “'+match.title+'”. '+(match.pending?'Resume that upload or choose a different file.':'Choose a different file or open the existing beat.');
  if(sellerQueuedFiles.get(kind)===file)sellerQueuedFiles.delete(kind);
  if(sellerFileStates.get(kind)?.file===file)sellerFileStates.delete(kind);
  const input=document.getElementById('seller-beat-form')?.elements.namedItem(kind);
  if(input?.files?.[0]===file)input.value='';
}
function openDuplicateBeat(){
  const id=uploadRun.duplicateBeat?.id;
  if(!id||!sellerBeatData?.beats.some(beat=>beat.id===id)){
    sellerMessage('Reload the saved beats to find the matching file.');return;
  }
  libraryFilters={...defaultLibraryFilters};
  sellerSelectedDraftId=id;
  refreshSellerDraftCards();
  const tile=document.getElementById('draft-files-'+id)?.previousElementSibling;
  tile?.focus({preventScroll:true});
  tile?.scrollIntoView({block:'start',behavior:prefersQuietMotion()?'instant':'smooth'});
}
async function checkSellerSelection(beatId,files){
  for(const [kind,file] of files){
    if(file.size>sellerBeatData.limits[kind])continue;
    const match=await matchingSellerFile(beatId,kind,file);
    if(!match)continue;
    // Re-selecting a verified WAV can restore a missing MP3 without transferring the WAV again.
    if(match.id===beatId&&kind==='wav'&&!sellerBeatData.beats.find(b=>b.id===beatId)?.fileAvailability?.mp3)continue;
    throw duplicateFileError(match,kind,file);
  }
}
async function startSellerFiles(form,{saveDetails=false,publish=false}={}){
  if(uploadRun.active||!form?.isConnected||route()!=='studio-catalog')return;
  if(typeof sellerPublicationBusy!=='undefined'&&sellerPublicationBusy){
    for(const [kind,file] of sellerQueuedFiles)setSellerFileState(kind,file,'queued','Queued — publishing finishes first');
    sellerMessage('A storefront update is in progress. Wait for it to finish before saving.');return;
  }
  if(!sellerBeatData?.storageAvailable){
    for(const [kind,file] of sellerQueuedFiles)setSellerFileState(kind,file,'error','Upload cannot start — storage is unavailable');
    sellerMessage('Upload has not started. Storage is unavailable; your selected files are retained for retry.');return;
  }
  const missing=sellerMissingDetails(form);
  if(missing.length){
    const detail='Queued — add '+missing.join(', ')+'.';
    for(const [kind,file] of sellerQueuedFiles)setSellerFileState(kind,file,'queued',detail);
    sellerMessage('Upload has not started. Add '+missing.join(', ')+'.'+(sellerQueuedFiles.size?' Your selected files are queued.':''));
    return;
  }
  if(!form.checkValidity()){
    sellerMessage('Upload has not started. Check the highlighted beat details; your selected files are queued.');form.reportValidity();return;
  }
  if(!sellerQueuedFiles.size&&!saveDetails&&!publish)return;
  const data=new FormData(form);
  // Reuse the same upsert ID if the connection drops after the server saves the draft.
  const draftId=form.dataset.id||(form.dataset.draftId??=crypto.randomUUID());
  return runUploads(async()=>{
    // Block known duplicates before creating an empty draft or starting conversion.
    await checkSellerSelection(draftId,sellerQueuedFiles);
    if(uploadRun.stopped||sellerView.stage!=='ready')throw new Error('Selection cancelled.');
    uploadRun.phase='save';uploadRun.message='Saving a private draft…';uploadFeedback();
    const {id}=await sellerAPI('beats',{id:draftId,title:data.get('title'),genre:data.get('genre'),bpm:Number(data.get('bpm')),key:data.get('key'),tags:String(data.get('tags')).split(',').map(t=>t.trim()).filter(Boolean)});
    if(sellerView.stage!=='ready')throw new Error('Sign in again to continue.');
    uploadRun.draftSaved=true;
    sellerEditingId=id;form.dataset.id=id;
    if(typeof sellerPublicationMessages!=='undefined')sellerPublicationMessages.delete(id);
    const heading=document.getElementById('beat-editor-title');if(heading)heading.textContent='Edit '+data.get('title');
    while(sellerQueuedFiles.size){
      uploadRun.phase='prepare';uploadRun.message='Draft saved. Preparing files…';uploadFeedback();
      await checkSellerSelection(id,sellerQueuedFiles);
      let batch=[...sellerQueuedFiles].map(([kind,file])=>({kind,file}));sellerQueuedFiles.clear();
      const sourceWav=!batch.some(item=>item.kind==='mp3')&&batch.find(item=>item.kind==='wav');
      try{
        if(uploadRun.stopped)throw new Error('Upload paused. Retry the queued files when ready.');
        batch=await prepareSellerFiles(batch);if(uploadRun.stopped)throw new Error('Upload paused. Retry the queued files when ready.');
        if(sourceWav){
          const generated=batch.find(item=>item.kind==='mp3');
          const match=await matchingSellerFile(id,'mp3',generated.file);
          if(match&&match.id!==id)throw duplicateFileError(match,'wav',sourceWav.file);
        }
        for(const [index,{file,kind}] of batch.entries()){
          uploadRun.fileIndex=index+1;if(uploadRun.stopped)throw new Error('Upload paused. Retry the queued files when ready.');
          setSellerFileState(kind,file,'uploading','Uploading and verifying…');
          const reused=await sendFile(file,id,kind);
          setSellerFileState(kind,file,'ready',reused===true?'Already verified — reused':'Uploaded and verified');
        }
      }catch(error){
        if(sellerView.stage!=='ready'){resetSellerFileSelection();throw error;}
        for(const {kind,file} of batch){
          const current=sellerFileStates.get(kind);
          if(sourceWav&&error.duplicateKind==='wav'&&kind==='mp3'){
            if(current?.file===file)sellerFileStates.delete(kind);
            continue;
          }
          if((current?.file===file&&current.status==='ready')||sellerQueuedFiles.has(kind))continue;
          sellerQueuedFiles.set(kind,file);setSellerFileState(kind,file,'error','Not finished — '+error.message);
        }
        throw error;
      }
    }
    if(publish){
      if(uploadRun.stopped||sellerQueuedFiles.size||!form.isConnected||route()!=='studio-catalog'||sellerView.stage!=='ready'){
        throw new Error('Publishing cancelled. Open the draft to continue.');
      }
      uploadRun.phase='publish';uploadRun.fileIndex=0;uploadRun.message='Draft saved. Checking verified files and publishing…';uploadFeedback();
      return changeSellerPublication(id,'publish');
    }
  },publish?'publish':sellerQueuedFiles.size?'upload':'draft');
}
function refreshSellerDraftCards(){
  if(!sellerBeatData||sellerView.stage!=='ready'||route()!=='studio-catalog')return;
  const list=document.querySelector('.seller-draft-list');if(!list)return;
  const template=document.createElement('template');template.innerHTML=sellerLibraryContent();list.replaceWith(template.content.querySelector('.seller-draft-list'));
  const count=document.querySelector('[data-upload-action="library-list"]');if(count)count.textContent='Saved beats ('+sellerBeatData.beats.length+')';
}
async function loadSellerBeats({preserveEditor=false}={}){
  if(sellerBeatLoading||sellerView.stage!=='ready')return;sellerBeatLoading=true;sellerBeatsAttempted=true;
  sellerBeatError='';
  try{sellerBeatData=await sellerAPI('beats');coverLinksLoadedAt=Date.now();}
  catch(error){sellerBeatError=error.message;}
  finally{
    sellerBeatLoading=false;
    if(route()==='studio-catalog'&&sellerView.stage==='ready'){
      if((preserveEditor||sellerBeatError)&&document.getElementById('seller-beat-form')){
        refreshSellerDraftCards();
      }else{renderSellerWorkspace();afterRender();}
    }
  }
}
function uploadFeedback(){
  if(uploadRun.message)sellerMessage(uploadRun.message);
  const el=document.getElementById('upload-progress');if(!el)return;
  el.dataset.outcome=uploadRun.outcome||'idle';
  if(!uploadRun.active&&!uploadRun.message){el.replaceChildren();delete el.dataset.layout;return;}
  const layout=String(uploadRun.active)+':'+uploadRun.phase+':'+Boolean(uploadRun.duplicateBeat);
  if(el.dataset.layout!==layout){
    el.dataset.layout=layout;
    el.innerHTML='<p data-upload-status role="status" aria-live="polite"></p>'+(uploadRun.active?'<div class="upload-progress-heading"><strong data-upload-phase></strong><span data-upload-percent></span></div><progress aria-label="File upload progress"></progress><p class="access-help" data-upload-detail></p>'+(['save','verify','publish','refresh'].includes(uploadRun.phase)?'':'<button type="button" class="btn secondary" data-upload-action="pause">'+(uploadRun.phase==='convert'?'Cancel conversion':'Pause upload')+'</button>'):sellerBeatError?'<button type="button" class="btn secondary" data-upload-action="refresh">Reload saved beats</button>':'');
  }
  if(!uploadRun.active&&uploadRun.duplicateBeat&&!el.querySelector('[data-upload-action="open-duplicate"]')){
    el.insertAdjacentHTML('beforeend','<button type="button" class="text-link" data-upload-action="open-duplicate">Open existing beat '+icon('arrow',16)+'</button>');
  }
  const status=el.querySelector('[data-upload-status]'),message=uploadRun.message+(sellerBeatError?' The saved-beat list could not refresh. Reload it to see the latest file status.':'');if(status.textContent!==message)status.textContent=message;
  status.className=uploadRun.outcome==='success'?'confirmed':'';
  const progress=el.querySelector('progress');if(progress){
    const determinate=['hash','convert','upload'].includes(uploadRun.phase),percent=Math.min(100,Math.floor(uploadRun.loaded/Math.max(1,uploadRun.total)*100));
    const label={save:'Saving draft',prepare:'Preparing files',convert:'Converting WAV to MP3',hash:'Checking file',upload:'Uploading file',verify:'Verifying uploaded file',publish:'Publishing',refresh:'Refreshing library'}[uploadRun.phase]||'Preparing files';
    progress.setAttribute('aria-label',label);progress.max=Math.max(1,uploadRun.total);
    if(determinate)progress.value=uploadRun.loaded;else progress.removeAttribute('value');
    el.querySelector('[data-upload-phase]').textContent=label;
    el.querySelector('[data-upload-percent]').textContent=determinate?percent+'%':uploadRun.phase==='verify'?'Checking…':'Please wait…';
    el.querySelector('[data-upload-detail]').textContent=(uploadRun.fileIndex?'File '+uploadRun.fileIndex+' of '+uploadRun.fileCount+' · ':'')+(uploadRun.phase==='upload'?bytesLabel(uploadRun.loaded)+' of '+bytesLabel(uploadRun.total):uploadRun.phase==='verify'?'Uploaded bytes are being checked. This file is not ready until verification finishes.':uploadRun.phase==='convert'?'Generating a full-length MP3. Your original WAV is kept unchanged.':uploadRun.phase==='refresh'?'Updating the saved-beat list…':uploadRun.phase==='publish'?'Keep this tab open until publication is confirmed.':uploadRun.draftSaved?'Your draft is saved. Keep this tab open to finish the upload.':'Keep this tab open.');
  }
}

function convertSellerWav(file){
  if(typeof Worker!=='function')throw new Error('This browser cannot convert WAV files. Use a current browser or upload an MP3 alongside your WAV.');
  uploadRun.phase='convert';uploadRun.loaded=0;uploadRun.total=file.size;uploadRun.message='Creating MP3 from '+file.name+'…';uploadFeedback();
  return new Promise((resolve,reject)=>{
    const worker=new Worker('/seller-audio-worker.js?v=20261123-audio1');
    const timer=setTimeout(()=>finish(new Error('Conversion took too long. Try again or upload an exported MP3.')),600000);
    let finished=false;
    function finish(error,blob){
      if(finished)return;finished=true;clearTimeout(timer);worker.terminate();uploadRun.cancelConversion=null;
      if(error)reject(error);else resolve(new File([blob],file.name.replace(/\.wav$/i,'')+'.mp3',{type:'audio/mpeg',lastModified:0}));
    }
    uploadRun.cancelConversion=()=>finish(new Error('Conversion cancelled. Your files are still selected; save again when ready.'));
    worker.onmessage=({data})=>{
      if(finished)return;
      if(data.type==='progress'){uploadRun.loaded=data.loaded;uploadRun.total=data.total;uploadFeedback();}
      else if(data.type==='complete')finish(null,data.blob);
      else if(data.type==='error')finish(new Error(data.message));
    };
    worker.onerror=()=>finish(new Error('MP3 conversion could not run. Try again or upload an exported MP3.'));
    worker.postMessage({file});
  });
}
async function prepareSellerFiles(files){
  const wav=files.find(item=>item.kind==='wav');
  for(const {file,kind} of files)if(!file.size||file.size>sellerBeatData.limits[kind])throw new Error(fileLabels[kind]+' must be within '+bytesLabel(sellerBeatData.limits[kind])+'.');
  uploadRun.fileCount=files.length+(wav&&!files.some(item=>item.kind==='mp3')?1:0);
  if(wav&&!files.some(item=>item.kind==='mp3')){
    setSellerFileState('wav',wav.file,'converting','Creating MP3…');
    const mp3=await convertSellerWav(wav.file);files=[...files,{kind:'mp3',file:mp3}];
    setSellerFileState('mp3',mp3,'queued','MP3 created — queued for upload');
  }
  return files.sort((a,b)=>['wav','mp3','stems','cover'].indexOf(a.kind)-['wav','mp3','stems','cover'].indexOf(b.kind));
}
let sellerSelectedDraftId='';
const defaultLibraryFilters={query:'',genre:'',status:'',sort:'newest'};
let libraryFilters={...defaultLibraryFilters};
function matchingSellerDrafts(beats){
  const {genre,status,query}=libraryFilters;
  const normalize=text=>text.toLowerCase().replaceAll('♯','#').replaceAll('♭','b');
  const terms=normalize(query).trim().split(/\s+/).map(word=>word.replace(/^#/,''));
  return beats.filter(beat=>{
    if(genre&&beat.genre!==genre)return false;
    if(status&&status!==(beat.publication?.isPublished?'published':'private'))return false;
    const text=normalize([beat.title,beat.genre,beat.key,beat.bpm,...(beat.tags||[])].join(' '));
    return terms.every(term=>text.includes(term));
  });
}
function sortedSellerDrafts(beats){
  const byTitle=(a,b)=>a.title.localeCompare(b.title,'en',{numeric:true,sensitivity:'base'});
  const byUpload=direction=>(a,b)=>{
    const left=Date.parse(a.uploadedAt),right=Date.parse(b.uploadedAt);
    // Keep drafts without verified audio last in either direction.
    if(!Number.isFinite(left))return Number.isFinite(right)?1:byTitle(a,b);
    if(!Number.isFinite(right))return -1;
    return direction*(left-right)||byTitle(a,b);
  };
  const compare={
    uploadNewest:byUpload(-1),uploadOldest:byUpload(1),
    newest:(a,b)=>b.created-a.created,oldest:(a,b)=>a.created-b.created,
    title:byTitle,slow:(a,b)=>a.bpm-b.bpm||byTitle(a,b),fast:(a,b)=>b.bpm-a.bpm||byTitle(a,b)
  };
  return beats.slice().sort(compare[libraryFilters.sort]);
}
function sellerDraftList(beats){
  if(!beats.length)return empty('No beat drafts yet','Add the first beat using the form above.');
  const matches=matchingSellerDrafts(beats);
  const visible=new Set(matches.map(beat=>beat.id));
  if(!visible.has(sellerSelectedDraftId))sellerSelectedDraftId='';
  const select=(name,label,options)=>'<label class="field">'+label+'<select data-draft-filter="'+name+'">'+
    options.map(([value,text])=>'<option value="'+escapeHTML(value)+'"'+(libraryFilters[name]===value?' selected':'')+'>'+escapeHTML(text)+'</option>').join('')+'</select></label>';
  return '<div class="draft-list-heading"><h2>Saved beats</h2><span role="status" data-draft-count>'+matches.length+' of '+beats.length+'</span><button type="button" class="btn secondary small" data-analyze-beats="all">Analyze all beats</button><button type="button" class="text-link" data-upload-action="reset-filters"'+(hasDraftFilters()?'':' hidden')+'>Reset</button></div>'+
    '<div class="draft-tools" role="search" aria-label="Saved beats">'+
    '<label class="field draft-search">Search beats<span>'+icon('search',18)+'<input type="search" data-draft-filter="query" placeholder="Title, tag, key or BPM" value="'+escapeHTML(libraryFilters.query)+'"></span></label>'+
    select('genre','Genre',[['','All genres'],...categories.map(genre=>[genre,genre])])+
    select('status','Status',[['','All statuses'],['published','Published'],['private','Private drafts']])+
    select('sort','Sort by',[
      ['uploadNewest','Uploaded: newest first'],['uploadOldest','Uploaded: oldest first'],
      ['newest','Created: newest first'],['oldest','Created: oldest first'],
      ['title','Title A–Z'],['slow','BPM low to high'],['fast','BPM high to low']
    ])+'</div>'+
    '<div class="draft-no-results"'+(matches.length?' hidden':'')+'>No beats match your search or filters.</div>'+
    '<div class="seller-draft-grid">'+sortedSellerDrafts(beats).map(beat=>sellerDraftTile(beat,!visible.has(beat.id))).join('')+'</div>';
}
function hasDraftFilters(){
  return Object.keys(defaultLibraryFilters).some(name=>libraryFilters[name]!==defaultLibraryFilters[name]);
}
function updateDraftFilters(control){
  const list=control.closest('.seller-draft-list'),grid=list.querySelector('.seller-draft-grid');
  const name=control.dataset.draftFilter;
  if(name)libraryFilters[name]=control.value;
  else{
    libraryFilters={...defaultLibraryFilters};
    for(const field of list.querySelectorAll('[data-draft-filter]'))field.value=libraryFilters[field.dataset.draftFilter];
    list.querySelector('input[type=search]').focus({preventScroll:true});
  }
  const beats=sellerBeatData.beats,matches=matchingSellerDrafts(beats);
  const visible=new Set(matches.map(beat=>beat.id));
  const tiles=new Map();
  for(const tile of grid.querySelectorAll('.draft-cover')){
    const id=tile.dataset.id;
    tiles.set(id,tile);
    tile.hidden=!visible.has(id);
    if(tile.hidden&&id===sellerSelectedDraftId)collapseSellerDraft(tile);
  }
  // Reuse cover elements while typing and keep keyboard order aligned with the sort.
  if(!name||name==='sort'){
    for(const beat of sortedSellerDrafts(beats)){
      const tile=tiles.get(beat.id);
      grid.append(tile,tile.nextElementSibling);
    }
  }
  list.querySelector('[data-draft-count]').textContent=matches.length+' of '+beats.length;
  list.querySelector('.draft-no-results').hidden=matches.length>0;
  list.querySelector('[data-upload-action="reset-filters"]').hidden=!hasDraftFilters();
}
const uploadDay=new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'Africa/Nairobi'});
function sellerUploadDate(beat){
  if(!beat.uploadedAt)return '';
  const date=new Date(beat.uploadedAt);
  if(!Number.isFinite(date.getTime()))return '';
  return '<time datetime="'+date.toISOString()+'" title="First verified audio upload · Kenya time">'+uploadDay.format(date)+'</time>';
}
function sellerDraftDetails(b){
    const uploaded=sellerUploadDate(b);
    const pending=b.assets.filter(a=>a.status!=='ready'),current=b.assets.filter(a=>a.current);
    const tiersText=tiers.filter(t=>t.id!=='custom').map(t=>'<span class="status-pill">'+escapeHTML(t.name.replace(' License',''))+': '+(licenseAvailability(b,t).enabled?'available':'missing '+escapeHTML(missingLicenseFiles(b,t)))+'</span>').join('');
    return '<article class="panel seller-draft"><div class="panel-heading"><div class="draft-heading"><span class="subtle-label">'+(b.publication?.isPublished?'Published beat · draft editor':'Private draft')+'</span><h3>'+escapeHTML(b.title)+'</h3><p>'+escapeHTML(b.genre)+' · '+b.bpm+' BPM'+(b.key?' · '+escapeHTML(b.key):'')+'</p>'+(uploaded?'<p>Uploaded '+uploaded+'</p>':'')+'</div><button type="button" class="btn secondary small" data-upload-action="edit" data-id="'+b.id+'" '+(uploadRun.active?'disabled':'')+'>Edit beat & files</button><button type="button" class="btn secondary small" data-analyze-beats="'+escapeHTML(b.id)+'">Detect key &amp; BPM</button><button type="button" class="draft-close" data-upload-action="close-draft" aria-label="Close beat files">'+icon('x',20)+'</button></div><div class="draft-license-status">'+tiersText+'</div>'+(typeof sellerPublicationControls==='function'?sellerPublicationControls(b):'')+'<ul class="draft-files">'+current.map(a=>'<li><span>'+icon(a.kind==='cover'?'image':'file',18)+'<strong>'+fileLabels[a.kind]+'</strong> '+escapeHTML(a.filename)+' <small>'+bytesLabel(a.size)+' · Verified</small></span><button class="text-link" type="button" data-upload-action="remove" data-id="'+a.id+'" '+(uploadRun.active?'disabled':'')+' aria-label="Remove '+escapeHTML(a.filename)+' from this beat">Remove</button></li>').join('')+pending.map(a=>'<li><span><strong>'+fileLabels[a.kind]+'</strong> '+escapeHTML(a.filename)+' <small>'+escapeHTML(a.status==='verifying'?'Verification pending':a.status==='initializing'?'Setup incomplete':'Upload paused or incomplete')+'</small></span><div class="pending-actions">'+(a.status==='initializing'?'':'<label class="btn secondary small">Resume<input class="sr-only" type="file" accept="'+(a.kind==='mp3'?fileAccept.mp3+',.wav,audio/wav':fileAccept[a.kind])+'" data-resume-upload="'+a.id+'" '+(uploadRun.active?'disabled':'')+'></label>')+'<button type="button" class="text-link" data-upload-action="abort" data-id="'+a.id+'" '+(uploadRun.active?'disabled':'')+'>Cancel</button></div></li>').join('')+'</ul>'+(current.length?'':'<p class="access-help">No verified files yet.</p>')+'</article>';
}
function sellerDraftTile(beat,hidden=false){
  const id=escapeHTML(beat.id),title=escapeHTML(beat.title),open=beat.id===sellerSelectedDraftId;
  const initials=beat.title.trim().split(/\s+/).slice(0,2).map(word=>Array.from(word)[0]).join('').toUpperCase();
  const image=beat.coverUrl?'<img alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" src="'+escapeHTML(beat.coverUrl)+'">':'';
  return '<button type="button" class="draft-cover"'+(hidden?' hidden':'')+' data-upload-action="select-draft" data-id="'+id+'" aria-label="'+title+' files" aria-controls="draft-files-'+id+'" aria-expanded="'+open+'">'+
    '<span class="draft-record" aria-hidden="true">'+escapeHTML(initials)+'</span>'+image+'<span class="draft-caption">'+title+sellerUploadDate(beat)+'</span></button>'+
    '<div class="draft-details" id="draft-files-'+id+'"'+(open?'>'+sellerDraftDetails(beat):' hidden>')+'</div>';
}
function collapseSellerDraft(tile){
  tile.setAttribute('aria-expanded','false');
  tile.nextElementSibling.hidden=true;
  tile.nextElementSibling.replaceChildren();
  sellerSelectedDraftId='';
}
function toggleSellerDraft(button){
  const grid=button.closest('.seller-draft-grid');
  const previous=grid.querySelector('.draft-cover[aria-expanded="true"]');
  if(previous)collapseSellerDraft(previous);
  if(button===previous||button.dataset.uploadAction==='close-draft'){
    previous?.focus({preventScroll:true});
    previous?.scrollIntoView({block:'nearest'});
    return;
  }
  const beat=sellerBeatData.beats.find(b=>b.id===button.dataset.id);
  if(!beat)return;
  sellerSelectedDraftId=beat.id;
  button.setAttribute('aria-expanded','true');
  button.nextElementSibling.innerHTML=sellerDraftDetails(beat);
  button.nextElementSibling.hidden=false;
  button.scrollIntoView({block:'start',behavior:prefersQuietMotion()?'instant':'smooth'});
}
document.addEventListener('error',event=>{
  const image=event.target;
  if(!image.matches?.('.draft-cover img'))return;
  image.remove();
  // Lazy images in a long-running session can outlive their ten-minute R2 links.
  if(coverLinksLoadedAt&&Date.now()-coverLinksLoadedAt>9*60*1000&&!sellerBeatLoading&&
     sellerView.stage==='ready'&&route()==='studio-catalog'&&!uploadRun.active){
    coverLinksLoadedAt=0;
    loadSellerBeats({preserveEditor:true});
  }
},true);
function sellerEditorActions(){
  const disabled=!sellerBeatData.storageAvailable||uploadRun.active;
  // The first submit button is the implicit Enter action. Publishing always requires an explicit choice.
  return '<p class="access-help">Uploads save to drafts automatically. Publish saves your latest details and puts the verified beat on the storefront.</p>'+
    '<div class="seller-editor-actions">'+
    '<button class="btn secondary" type="submit" data-beat-action="draft" '+(disabled?'disabled':'')+'>Save to drafts</button>'+
    '<button class="btn" type="submit" data-beat-action="publish" '+(disabled||!sellerBeatData.publishingAvailable?'disabled':'')+'>Publish '+icon('upload',18)+'</button></div>';
}
function sellerLibraryContent(){
  if(!sellerBeatData){
    sellerSelectedDraftId='';
    libraryFilters={...defaultLibraryFilters};
    if(!sellerBeatLoading&&!sellerBeatsAttempted)setTimeout(loadSellerBeats,0);
    return '<div class="page-title"><h1>Beat library</h1><p>Manage beat details, audio files and artwork.</p></div><section class="panel" aria-live="polite">'+(sellerBeatError?'<h2>Couldn’t load your beat library</h2><p>'+escapeHTML(sellerBeatError)+'</p><button class="btn" type="button" data-upload-action="refresh">Retry loading library</button>':'<p role="status">Loading your private drafts and upload form…</p>')+'</section>';
  }
  const beats=sellerBeatData.beats,editing=beats.find(b=>b.id===sellerEditingId),limits=sellerBeatData.limits;
  const input=(name,label,type='text',extra='')=>'<label class="field">'+label+'<input name="'+name+'" type="'+type+'" value="'+escapeHTML(editing?.[name]??'')+'" '+extra+'></label>';
  const files=['wav','mp3','stems','cover'].map(kind=>'<label class="field">'+(kind==='wav'?'WAV (creates MP3 automatically)':kind==='mp3'?'MP3 (optional with WAV)':fileLabels[kind])+'<input type="file" name="'+kind+'" accept="'+fileAccept[kind]+'"><small>'+(kind==='mp3'?'Optional with WAV: a full-length MP3 is generated automatically. A selected MP3 overrides conversion.':kind==='wav'?'Upload a WAV to also create a high-quality MP3 for storefront playback and MP3 licenses. Mono/stereo PCM or float WAV.':kind==='cover'?'JPG, PNG or WebP.':'Optional; required for Unlimited.')+' Up to '+bytesLabel(limits[kind])+'.</small></label>').join('');
  const cards=sellerDraftList(beats);
  return '<div class="seller-page-heading"><div class="page-title"><p class="section-label">Your private catalog</p><h1>Beat library</h1><p>Add beats and edit their audio, artwork and details. Uploads and edits stay private until you publish them.</p></div><div class="seller-library-actions"><button class="btn" type="button" data-upload-action="new" '+(uploadRun.active?'disabled':'')+'>'+icon('upload',18)+' Add a beat</button><button class="btn secondary" type="button" data-upload-action="library-list">Saved beats ('+beats.length+')</button></div></div>'+ (sellerBeatError?'<p role="status">'+escapeHTML(sellerBeatError)+' <button class="text-link" type="button" data-upload-action="refresh">Retry</button></p>':'')+(!sellerBeatData.storageAvailable?'<div class="callout"><p>Upload storage is not configured yet.</p></div>':'')+'<section class="panel seller-upload-panel" aria-labelledby="beat-editor-title" tabindex="-1"><div class="panel-heading"><h2 id="beat-editor-title">'+(editing?'Edit '+escapeHTML(editing.title):'Add a beat')+'</h2>'+(editing?'<button class="text-link" type="button" data-upload-action="new" '+(uploadRun.active?'disabled':'')+'>Add another beat</button>':'')+'</div><form id="seller-beat-form" data-id="'+escapeHTML(editing?.id||'')+'"><div class="field-grid">'+input('title','Beat title *','text','required maxlength="100"')+'<label class="field">Category *<select name="genre" required><option value="">Choose category</option>'+categories.map(c=>'<option '+(editing?.genre===c?'selected':'')+'>'+escapeHTML(c)+'</option>').join('')+'</select></label>'+input('bpm','BPM *','number','required min="1" max="400" step="1"')+input('key','Musical key','text','maxlength="70"')+'<div class="beat-detection" data-beat-detection hidden><span role="status"></span><button class="text-link" type="button" data-reanalyze>Reanalyze</button></div><label class="field wide">Searchable tags<input name="tags" value="'+escapeHTML(editing?.tags.join(', ')||'')+'" maxlength="650" placeholder="soulful, late night, guitar"><small>Comma separated, up to 16 tags.</small></label></div><h3>Upload or replace files</h3><p class="access-help">Select a WAV or MP3 to detect BPM and key. You can edit both. Upload starts once the title, category and BPM are filled in. You can select more files while an upload runs; they will queue next. Leaving a field empty keeps an existing file. Replacements take effect only after verification.</p><div class="field-grid">'+files+'</div><div id="seller-file-feedback" aria-live="polite">'+sellerFileFeedbackHTML()+'</div><div id="upload-progress"></div><p class="access-help">Basic needs MP3. Premium needs MP3 + WAV. Unlimited also needs stems. Files enable tiers only after verification. Removing a file changes availability for this draft; retained versions are not deleted.</p>'+sellerEditorActions()+'<p id="seller-status" class="form-status" role="status" aria-live="polite">'+escapeHTML(sellerError)+'</p></form></section><section class="seller-draft-list" aria-label="Saved beat drafts" tabindex="-1">'+cards+'</section>';
}
async function checksum(file){
  if(sellerFileHashes.has(file))return sellerFileHashes.get(file);
  const hasher=await hashwasm.createSHA256();hasher.init();uploadRun.phase='hash';uploadRun.total=file.size;uploadRun.loaded=0;uploadRun.message='Checking '+file.name+'…';uploadFeedback();
  for(let offset=0;offset<file.size;offset+=4194304){if(uploadRun.stopped)throw new Error('Upload paused. Reselect the same file to resume.');hasher.update(new Uint8Array(await file.slice(offset,offset+4194304).arrayBuffer()));uploadRun.loaded=Math.min(offset+4194304,file.size);uploadFeedback();}
  const sha256=hasher.digest('hex');sellerFileHashes.set(file,sha256);return sha256;
}
function putPart(url,blob,base,total){
  return new Promise((resolve,reject)=>{
    const xhr=new XMLHttpRequest();uploadRun.xhr=xhr;xhr.open('PUT',url);xhr.timeout=600000;xhr.setRequestHeader('Content-Type','application/octet-stream');
    xhr.upload.onprogress=e=>{uploadRun.total=total;uploadRun.loaded=base+e.loaded;uploadFeedback();};
    xhr.onload=()=>xhr.status>=200&&xhr.status<300?resolve():reject(new Error('Part upload failed. Retry or resume.'));
    xhr.onerror=()=>reject(new Error('Connection interrupted. Retry or resume the upload.'));xhr.ontimeout=()=>reject(new Error('Upload timed out. Resume with the same file.'));xhr.onabort=()=>reject(new Error('Upload paused. Reselect the same file to resume.'));xhr.send(blob);
  });
}
async function sendFile(file,beatId,kind,resume){
  const limit=sellerBeatData.limits[kind];if(file.size<1||file.size>limit)throw new Error(fileLabels[kind]+' must be nonempty and within '+bytesLabel(limit)+'.');
  const sha256=await checksum(file);if(uploadRun.stopped)throw new Error('Upload paused. Reselect the same file to resume.');
  if(!resume)resume=sellerBeatData.beats.find(beat=>beat.id===beatId)?.assets.find(asset=>asset.kind===kind&&['uploading','verifying'].includes(asset.status));
  let id=resume?.id;
  if(resume&&sha256!==resume.sha256)throw new Error('This is a different file. Select the original '+resume.filename+' to resume, or cancel that upload.');
  if(!id){
    const beat=sellerBeatData.beats.find(beat=>beat.id===beatId);
    if(beat?.assets.some(a=>a.kind===kind&&a.current&&a.status==='ready'&&a.sha256===sha256))return true;
    try{({id}=await sellerAPI('beats/'+beatId+'/uploads',{kind,filename:file.name,size:file.size,sha256}));}
    catch(error){if(error.duplicateBeat)throw duplicateFileError(error.duplicateBeat,kind,file);throw error;}
  }
  const status=await sellerAPI('uploads/'+id);if(status.status==='ready')return;
  const completed=new Map(status.parts.map(p=>[p.part,p.size])),size=status.partSize,count=Math.ceil(file.size/size);
  uploadRun.phase='upload';uploadRun.total=file.size;uploadRun.loaded=0;uploadRun.message='Uploading '+file.name+'…';uploadFeedback();
  let sent=0;
  if(!status.completed)for(let part=1;part<=count;part++){
    if(uploadRun.stopped)throw new Error('Upload paused. Reselect the same file to resume.');
    const start=(part-1)*size,end=Math.min(start+size,file.size),length=end-start;
    if(completed.get(part)===length){sent+=length;uploadRun.loaded=sent;uploadFeedback();continue;}
    for(let attempt=0;;attempt++){
      try{const {url}=await sellerAPI('uploads/'+id+'/part',{part});await putPart(url,file.slice(start,end),sent,file.size);break;}
      catch(error){if(uploadRun.stopped||error.status===401||error.status===403||attempt>=2)throw error;await new Promise(r=>setTimeout(r,500*(attempt+1)));}
    }
    sent+=length;uploadRun.loaded=sent;uploadFeedback();
  }
  if(uploadRun.stopped)throw new Error('Upload paused. Reselect the same file to resume.');
  uploadRun.phase='verify';uploadRun.loaded=file.size;uploadRun.message='Verifying '+file.name+'…';uploadFeedback();await sellerAPI('uploads/'+id+'/complete',{});
  uploadRun.message=file.name+' verified.';uploadRun.phase='';uploadFeedback();
}
function uploadControlsBusy(busy,publishing=false){
  document.querySelectorAll('#seller-beat-form input, #seller-beat-form select, #seller-beat-form button[type="submit"], [data-upload-action="new"], [data-upload-action="edit"], [data-upload-action="remove"], [data-upload-action="abort"], [data-resume-upload], [data-publication-action]').forEach(control=>{
    // Queue additional files during ordinary uploads, but freeze the selection for an explicit release.
    if(busy&&!publishing&&control.type==='file'&&!control.dataset.resumeUpload)return;
    if(busy&&!control.disabled){control.dataset.uploadDisabled='1';control.disabled=true;}
    else if(!busy&&control.dataset.uploadDisabled){control.disabled=false;delete control.dataset.uploadDisabled;}
  });
}
async function runUploads(work,mode='resume'){
  if(uploadRun.active)return;
  const message={resume:'Resuming upload…',draft:'Saving draft…',publish:'Saving beat details before publishing…',upload:'Upload started. Saving a private draft…'}[mode];
  Object.assign(uploadRun,{active:true,stopped:false,draftSaved:false,duplicateBeat:null,message,phase:mode==='resume'?'prepare':'save',loaded:0,total:1,fileIndex:0,fileCount:0,outcome:'working'});sellerError='';
  let failed=false;
  try{
    uploadFeedback();uploadControlsBusy(true,mode==='publish');
    document.getElementById('upload-progress')?.scrollIntoView({behavior:prefersQuietMotion()?'instant':'smooth',block:'nearest'});
    const result=await work();
    uploadRun.outcome='success';uploadRun.phase='refresh';uploadRun.fileIndex=0;
    uploadRun.message=result||(uploadRun.fileCount?'Upload complete. Files verified and saved to the draft.':'Saved to drafts. Storefront unchanged.');
    uploadFeedback();
    if(typeof announce==='function')announce(uploadRun.message);
  }
  catch(error){
    failed=true;uploadRun.outcome='error';
    if(error.duplicateBeat&&sellerView.stage==='ready'){
      showSellerDuplicate(error);
    }else if(uploadRun.phase==='save'){
      uploadRun.message='Draft save could not be confirmed. '+error.message+' Try again.';
      for(const [kind,file] of sellerQueuedFiles)setSellerFileState(kind,file,'error','Waiting for the draft to save');
    }else if(uploadRun.phase==='publish'){
      uploadRun.message='Draft saved. Publication could not be confirmed. '+error.message;
    }else{
      uploadRun.message=(uploadRun.draftSaved?'Draft saved. ':'')+'Upload not finished. '+error.message;
    }
    if(error.status===401||error.status===403){sellerChecked=false;await loadSeller();}
  }
  finally{
    uploadRun.xhr=null;uploadRun.cancelConversion=null;
    try{await loadSellerBeats({preserveEditor:true});}
    finally{
      uploadRun.active=false;refreshSellerDraftCards();uploadControlsBusy(false);showSellerFileFeedback();uploadFeedback();
      if(!failed){
        document.querySelectorAll('#seller-beat-form input[type="file"]').forEach(input=>{const state=sellerFileStates.get(input.name);if(state?.status==='ready'&&state.file===input.files?.[0])input.value='';});
        const form=document.getElementById('seller-beat-form');if(sellerQueuedFiles.size&&form)scheduleSellerFiles(form);
      }
    }
  }
}
document.addEventListener('submit',event=>{
  if(event.target.id!=='seller-beat-form')return;event.preventDefault();if(uploadRun.active)return;
  const form=event.target,data=new FormData(form);clearTimeout(sellerAutoStartTimer);
  for(const kind of Object.keys(fileLabels)){
    const file=data.get(kind),state=sellerFileStates.get(kind);
    if(file?.size&&!(state?.file===file&&state.status==='ready'))sellerQueuedFiles.set(kind,file);
  }
  return startSellerFiles(form,{saveDetails:true,publish:event.submitter?.dataset.beatAction==='publish'});
});
document.addEventListener('change',event=>{
  const input=event.target;
  if(input.dataset.draftFilter&&input.type!=='search')return updateDraftFilters(input);
  if(input.form?.id==='seller-beat-form'&&input.type==='file')return queueSellerFile(input.form,input);
  if(input.form?.id==='seller-beat-form'&&sellerQueuedFiles.size&&!uploadRun.active)scheduleSellerFiles(input.form);
  const id=input.dataset.resumeUpload;if(!id||!input.files?.[0]||uploadRun.active)return;
  const asset=sellerBeatData.beats.flatMap(b=>b.assets.map(a=>({...a,beatId:b.id}))).find(a=>a.id===id);if(!asset)return;
  const file=input.files[0];input.value='';return runUploads(async()=>{
    async function resumeFile(item,resume){
      await sendFile(item.file,asset.beatId,item.kind,resume);
      const queued=sellerQueuedFiles.get(item.kind),sameBeat=document.getElementById('seller-beat-form')?.dataset.id===asset.beatId;
      if(sameBeat&&queued&&sellerFileHashes.get(queued)&&sellerFileHashes.get(queued)===sellerFileHashes.get(item.file)){
        sellerQueuedFiles.delete(item.kind);setSellerFileState(item.kind,queued,'ready','Uploaded and verified');
      }else setSellerFileState(item.kind,item.file,'ready','Uploaded and verified');
    }
    if(asset.kind==='wav'){
      const prepared=await prepareSellerFiles([{kind:'wav',file}]);
      for(const [index,item] of prepared.entries()){uploadRun.fileIndex=index+1;await resumeFile(item,item.kind==='wav'?asset:undefined);}
    }else{uploadRun.fileCount=1;uploadRun.fileIndex=1;await resumeFile({kind:asset.kind,file:asset.kind==='mp3'&&/\.wav$/i.test(file.name)?await convertSellerWav(file):file},asset);}
  });
});
function scheduleSellerFiles(form){clearTimeout(sellerAutoStartTimer);sellerAutoStartTimer=setTimeout(()=>startSellerFiles(form),400);}
document.addEventListener('input',event=>{
  if(event.target.dataset?.draftFilter==='query')return updateDraftFilters(event.target);
  if(event.target.form?.id==='seller-beat-form'&&sellerQueuedFiles.size&&!uploadRun.active)scheduleSellerFiles(event.target.form);
});
document.addEventListener('invalid',event=>{
  const form=event.target.form;if(form?.id==='seller-beat-form')sellerMessage('Check the required beat details. Selected files stay queued until the form is valid.');
},true);
document.addEventListener('click',async event=>{
  const button=event.target.closest('[data-upload-action]');if(!button)return;const action=button.dataset.uploadAction,id=button.dataset.id;
  if(action==='reset-filters'){updateDraftFilters(button);return;}
  if(action==='open-duplicate'){openDuplicateBeat();return;}
  if(action==='select-draft'||action==='close-draft'){toggleSellerDraft(button);return;}
  if(action==='open-new'){resetSellerFileSelection();sellerEditingId='';return;}
  if(action==='library-list'){const list=document.querySelector('.seller-draft-list');list?.focus({preventScroll:true});list?.scrollIntoView({behavior:prefersQuietMotion()?'instant':'smooth',block:'start'});return;}
  if(action==='pause'){uploadRun.stopped=true;uploadRun.xhr?.abort();uploadRun.cancelConversion?.();return;}
  if(uploadRun.active)return;
  if(action==='refresh'){sellerError='';await loadSellerBeats();return;}
  if(action==='edit'||action==='new'){resetSellerFileSelection();sellerEditingId=action==='edit'?id:'';uploadRun.message='';renderSellerWorkspace();document.querySelector('.seller-upload-panel')?.focus({preventScroll:true});document.querySelector('.seller-upload-panel')?.scrollIntoView({behavior:prefersQuietMotion()?'instant':'smooth',block:'start'});return;}
  button.disabled=true;
  try{if(action==='remove')await sellerAPI('assets/'+id+'/remove',{});if(action==='abort')await sellerAPI('uploads/'+id+'/abort',{});sellerError='';await loadSellerBeats();}
  catch(error){sellerMessage(error.message);button.disabled=false;}
});
window.addEventListener('beforeunload',event=>{if(uploadRun.active||sellerQueuedFiles.size){event.preventDefault();event.returnValue='';}});
window.addEventListener('hashchange',()=>{
  if(route()==='studio-catalog')return;
  sellerSelectedDraftId='';
  libraryFilters={...defaultLibraryFilters};
  if(uploadRun.active&&uploadRun.phase!=='verify'){uploadRun.stopped=true;uploadRun.xhr?.abort();uploadRun.cancelConversion?.();}
});
