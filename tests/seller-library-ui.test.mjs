import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSHA256 } from 'hash-wasm';
import { createHash } from 'node:crypto';

const uploads = await readFile(new URL('../seller-uploads.js', import.meta.url), 'utf8');
const design = await readFile(new URL('../design.js', import.meta.url), 'utf8');
const auth = await readFile(new URL('../seller-auth.js', import.meta.url), 'utf8');
const analytics = await readFile(new URL('../seller-analytics.js', import.meta.url), 'utf8');
const management=await readFile(new URL('../seller-workspace.js',import.meta.url),'utf8');
function workspace() {
  const timers = [], clicks = [], events = {}, windowEvents = {};
  const ctx = vm.createContext({
    crypto,hashwasm:{createSHA256},
    document: { hidden: false, addEventListener(name, handler) { (events[name] ||= []).push(handler); if (name === 'click') clicks.push(handler); }, getElementById() { return null; } },
    window: { addEventListener(name, handler) { (windowEvents[name] ||= []).push(handler); } }, setTimeout(fn) { timers.push(fn); }, clearTimeout() {},setInterval(){},
    escapeHTML: value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;'),
    icon: () => '', categories: ['R&B Beats', 'Afro Beats', 'Trap Beats'], tiers: [],
    route: () => 'studio-catalog', nav() {}, afterRender() {}, page: (...parts) => parts.join(''),
    empty: title => '<p>' + title + '</p>', formatCount: String, cash: String,
  });
  vm.runInContext(design.match(/^const sellerMark = .*;$/m)[0],ctx);
  vm.runInContext(uploads + '\n' + analytics + '\n'+management+'\n' + auth, ctx);
  vm.runInContext("sellerView={stage:'ready'};sellerChecked=true;sellerOverview={recentOrders:[],paidOrders:0,revenueCents:0,pendingOrders:0};", ctx);
  vm.runInContext("sellerManagement={settings:{},totals:{},activity:[],payments:[],offers:[],paymentGroups:[],perBeat:[],salesByBeat:[],unread:{}}",ctx);
  return { ctx, timers, clicks, events, windowEvents, run: source => vm.runInContext(source, ctx) };
}
const data = { beats: [], limits: { mp3: 52428800, wav: 262144000, stems: 536870912, cover: 10485760 }, storageAvailable: true };

test('all seller sections are reachable without loading archived simulation data',()=>{
 const {run}=workspace(),html=run('sellerDashboard()');
 for(const route of ['studio','studio-catalog','studio-stats','studio-payments','studio-offers','studio-feature','studio-licenses'])assert(html.includes('href="#'+route+'"'));
 assert.doesNotMatch(html,/Simulate sale|Seller demo|Sample payments/);
 assert.match(html,/assets\/branding\/cut-angle\/monogram\.svg/);
});

test('compact menu survives dashboard redraws and can expand without changing route',()=>{
  const {ctx,run}=workspace();
  const classes=new Set(),attrs={};
  ctx.toggle={
    closest:()=>({classList:{toggle(key){if(classes.delete(key))return false;classes.add(key);return true;}}}),
    setAttribute:(key,value)=>{attrs[key]=value;},getAttribute:key=>attrs[key]
  };
  const expanded=run('sellerDashboard()');
  assert.match(expanded,/class="seller-menu-toggle"[^>]*aria-label="Collapse menu"[^>]*><\/button>/);
  const compact=run('toggleSellerMenu(toggle);sellerDashboard()');
  assert.equal(attrs['aria-expanded'],'false');
  assert.equal(attrs['aria-label'],'Expand menu');
  assert.match(compact,/studio-layout is-compact/);
  assert.match(compact,/data-menu-label="Beat library & files"/);
  assert.match(compact,/data-menu-label="Sign out"/);
  assert.doesNotMatch(run('toggleSellerMenu(toggle);sellerDashboard()'),/studio-layout is-compact/);
  assert.equal(attrs['aria-expanded'],'true');
  assert.equal(attrs['aria-label'],'Collapse menu');
});

test('the library shows the first verified audio date in Kenya, never a draft creation date',()=>{
  const {ctx,run}=workspace();
  ctx.song={id:'test',title:'New',assets:[],genre:'Trap Beats',bpm:120,created:1234};
  for(const uploadedAt of [null,'invalid']){
    ctx.song.uploadedAt=uploadedAt;
    assert.doesNotMatch(run('sellerDraftDetails(song)'),/Uploaded|<time/);
  }
  ctx.song.uploadedAt='2026-01-03T22:30:00Z';
  assert.match(run('sellerDraftTile(song)'),/4 Jan 2026/);
  assert.match(run('sellerDraftDetails(song)'),/Uploaded <time[^>]*>4 Jan 2026/);
});

test('purchase tally omits beats without a paid sale',()=>{
 const {ctx,run}=workspace();ctx.sales=[{id:'paid',title:'Sold beat',count:2},{id:'zero',title:'Never sold',count:0}];
 run('sellerManagement.salesByBeat=sales');const html=run('managementPayments()');
 assert.match(html,/Sold beat/);assert.doesNotMatch(html,/Never sold/);
});

test('overview charts recorded days and lists only beats with plays',()=>{
 const {run}=workspace();
 const chart=run("sellerOverviewPlot([{day:'2026-12-16',plays:0},{day:'2026-12-17',plays:8}],7,'plays')");
 assert.match(chart,/<polyline[^>]+points="0,100 100,0"/);
 assert.match(chart,/aria-valuetext="Dec 17 · 8 plays"/);
 run("sellerManagement.perBeat=[{title:'Quiet beat',plays:0},{title:'Played beat',plays:8}]");
 const beats=run('managementPlayedBeats()');
 assert.match(beats,/Played beat/);
 assert.doesNotMatch(beats,/Quiet beat/);
});

test('background management updates leave the upload editor intact',async()=>{
 const {ctx,run}=workspace();ctx.sellerAPI=async()=>({settings:{},totals:{plays:1},offers:[],unread:{}});
 let redraws=0;ctx.document.querySelectorAll=()=>[];ctx.renderSellerWorkspace=()=>redraws++;
 await run('loadSellerManagement()');assert.equal(redraws,0);assert.equal(run('sellerManagement.totals.plays'),1);
});

test('a failed library request stops retrying until the seller explicitly retries', async () => {
  const { ctx, timers, clicks, run } = workspace();
  let requests = 0;
  ctx.sellerAPI = async () => { if (++requests === 1) throw new Error('Storage temporarily unavailable'); return data; };
  assert.match(run('sellerLibraryContent()'), /Loading your private drafts and upload form/);
  assert.equal(timers.length, 1);
  await timers.shift()();
  for (let n = 0; n < 5; n++) {
    const html = run('sellerLibraryContent()');
    assert.match(html, /Couldn’t load your beat library/);
    assert.match(html, /Retry loading library/);
    assert.doesNotMatch(html, /Loading your private drafts/);
  }
  assert.equal(timers.length, 0);
  assert.equal(requests, 1);
  await clicks[0]({ target: { closest: () => ({ dataset: { uploadAction: 'refresh' } }) } });
  assert.equal(requests, 2);
  assert.match(run('sellerLibraryContent()'), /id="seller-beat-form"/);
  assert.doesNotMatch(run('sellerLibraryContent()'), /Storage temporarily unavailable/);
});

test('returning to the tab preserves the editor when the seller session is unchanged', async () => {
  const { ctx, events, run } = workspace();
  let replacements = 0;
  ctx.nav = () => replacements++;
  ctx.sellerAPI = async path => path === 'session' ? { stage: 'ready' } : { recentOrders: [] };
  ctx.document.hidden = true;
  for (const handler of events.visibilitychange) await handler();
  ctx.document.hidden = false;
  for (const handler of events.visibilitychange) await handler();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(run('sellerView.stage'), 'ready');
  assert.equal(replacements, 0, 'A tab-return check must not replace the selected files/editor DOM');
});

test('concurrent visibility/navigation checks share one session check, and revocation closes the editor', async () => {
  const { ctx, events, windowEvents, run } = workspace();
  let requests=0, release;
  ctx.sellerAPI=async()=>{requests++;return new Promise(resolve=>{release=resolve;});};
  const pending=events.visibilitychange[0]();
  windowEvents.hashchange.forEach(handler=>handler());
  assert.equal(requests,1);
  release({stage:'password'});await pending;
  assert.equal(run('sellerView.stage'),'password');
  assert.equal(run('sellerBeatData'),null);
});

test('switching to an authenticator app never resets the setup or code-entry form', async () => {
  const { ctx, events, run }=workspace();
  run("sellerView={stage:'verify-enrollment'};sellerSetupKey='test-only-key';");
  ctx.sellerAPI=()=>{throw new Error('Unexpected request during setup');};
  await events.visibilitychange[0]();
  assert.equal(run('sellerView.stage'),'verify-enrollment');
  assert.equal(run('sellerSetupKey'),'test-only-key');
});

test('an idle, loaded dashboard schedules no reload or automatic editor replacement', async () => {
  const {ctx,timers,run}=workspace();let replacements=0,requests=0;
  ctx.nav=()=>replacements++;ctx.libraryData=data;
  ctx.sellerAPI=async()=>{requests++;throw new Error('Unexpected idle request');};
  run('sellerBeatData=libraryData;renderSellerWorkspace();');
  await new Promise(resolve=>setTimeout(resolve,50));
  assert.equal(replacements,1);assert.equal(requests,0);assert.equal(timers.length,0);
});

test('delayed public catalog responses never redraw the active private editor', async () => {
  const source=await readFile(new URL('../launch.js',import.meta.url),'utf8');
  const start=source.indexOf("if(!embeddedCatalog&&location.origin"),end=source.indexOf('// Keep the announcement',start);
  assert(start>0&&end>start);
  const pending=[];let replacements=0;
  const ctx=vm.createContext({embeddedCatalog:null,location:{origin:'https://studio.joeltracks.com'},accessAPI:path=>{assert.equal(path,'catalog');return new Promise(resolve=>pending.push(resolve));},route:()=> 'studio-catalog',loadPublicCatalog:data=>assert.deepEqual(data.beats,[]),renderRoute:()=>replacements++,removeUnavailableCartItems(){}});
  vm.runInContext(source.slice(start,end),ctx);
  assert.equal(pending.length,0);
  ctx.location.origin='https://www.joeltracks.com';
  vm.runInContext(source.slice(start,end),ctx);
  assert.equal(pending.length,1);
  pending[0]({beats:[]});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(replacements,0,'A slow startup request replaced the untouched dashboard');
});

test('WAV-only selection creates an MP3 automatically while an explicit MP3 remains an override', async () => {
  const {ctx,run}=workspace();ctx.libraryData=data;run('sellerBeatData=libraryData');
  const wav={name:'song.wav',size:1024},mp3={name:'song.mp3',size:512};
  let conversions=0;ctx.convertSellerWav=async file=>{assert.equal(file,wav);conversions++;return mp3;};
  ctx.selected=[{kind:'wav',file:wav}];
  const prepared=await run('prepareSellerFiles(selected)');
  assert.equal(conversions,1);assert.deepEqual(Array.from(prepared,item=>item.kind),['wav','mp3']);
  assert.equal(run('uploadRun.fileCount'),2);
  ctx.selected=[{kind:'mp3',file:mp3},{kind:'wav',file:wav}];await run('prepareSellerFiles(selected)');
  assert.equal(conversions,1,'Explicit MP3 was unexpectedly replaced');
});

test('upload progress distinguishes real byte progress from indeterminate server verification', () => {
  const {ctx,run}=workspace(),nodes={};
  const progress={setAttribute(){},removeAttribute(name){delete this[name];}};
  const el={dataset:{},querySelector(selector){return selector==='progress'?progress:nodes[selector]||=( {textContent:''} );}};
  ctx.document.getElementById=()=>el;
  run("Object.assign(uploadRun,{active:true,phase:'upload',loaded:5,total:10,fileIndex:1,fileCount:2,message:'Uploading song.wav…'});uploadFeedback();");
  assert.equal(nodes['[data-upload-percent]'].textContent,'50%');assert.equal(progress.value,5);
  run("uploadRun.phase='verify';uploadFeedback();");
  assert.equal(progress.value,undefined,'Verification must not falsely show 100% completion');
  assert.match(nodes['[data-upload-detail]'].textContent,/not ready until verification finishes/);
  assert.equal(nodes['[data-upload-status]'].className,'');
  run("Object.assign(uploadRun,{active:false,outcome:'success',message:'Verified'});uploadFeedback();");
  assert.equal(nodes['[data-upload-status]'].className,'confirmed');
  run("uploadRun.outcome='error';uploadFeedback();");
  assert.equal(nodes['[data-upload-status]'].className,'');
});

test('overview exposes uploads before orders and the library exposes all file inputs and explicit editing', () => {
  const { ctx, run } = workspace();
  ctx.route = () => 'studio';
  const overview = run('sellerDashboard()');
  assert.match(overview, /Beat library & files/);
  assert(overview.indexOf('Upload a beat') < overview.indexOf('Recent orders'));
  ctx.route = () => 'studio-catalog';
  ctx.libraryData = { ...data, beats: [{ id: 'test-id', title: '<Existing beat>', genre: 'R&B Beats', bpm: 88, key: 'C min', tags: ['soulful'], assets: [] }] };
  run("sellerBeatData=libraryData;sellerEditingId='test-id';sellerSelectedDraftId='test-id'");
  const library = run('sellerDashboard()');
  assert.match(library, /Edit beat & files/);
  assert.match(library, /Saved beats \(1\)/);
  assert.match(library, /Edit &lt;Existing beat>/);
  for (const kind of ['mp3', 'wav', 'stems', 'cover']) assert.match(library, new RegExp('type="file" name="' + kind + '"'));
  assert.match(library, /Leaving a field empty keeps an existing file/);
  assert.match(library, /data-id="test-id"/);
});

test('library search combines tags, key and tempo with genre and visibility without reordering the source',()=>{
  const {ctx,run}=workspace();
  ctx.beats=[
    {id:'a',title:'Night 10',genre:'Afro Beats',tags:['late night'],key:'F♯ min',bpm:102,created:2,publication:{isPublished:true}},
    {id:'b',title:'Night 2',genre:'Trap Beats',tags:['late'],key:'D min',bpm:89,created:1},
    {id:'c',title:'Bright',genre:'Afro Beats',tags:['summer'],key:'C maj',bpm:131,created:3}
  ];
  const ids=filters=>{ctx.filters=filters;return run("libraryFilters={...defaultLibraryFilters,...filters};sortedSellerDrafts(matchingSellerDrafts(beats)).map(b=>b.id).join('')");};
  assert.equal(ids({query:' #Late  f# 102 ',status:'published',genre:'Afro Beats'}),'a');
  assert.equal(ids({query:'night',status:'private'}),'b');
  assert.equal(ids({query:'night',genre:'Afro Beats',status:'private'}),'');
  assert.equal(ids({}),'cab');
  assert.equal(ids({sort:'oldest'}),'bac');
  assert.equal(ids({sort:'title'}),'cba');
  assert.equal(ids({sort:'fast'}),'cab');
  assert.equal(ids({sort:'slow'}),'bac');
  assert.equal(ctx.beats.map(b=>b.id).join(''),'abc');
});

test('upload sorting uses verified timestamps in both directions and keeps undated drafts last',()=>{
  const {ctx,run}=workspace();
  ctx.beats=[
    {id:'a',title:'Night A',created:3,uploadedAt:null},
    {id:'b',title:'Night B',created:1,uploadedAt:'2026-01-04T00:45:00Z'},
    {id:'c',title:'Night C',created:2,uploadedAt:'2026-01-04T03:30:00+03:00'},
    {id:'d',title:'Day',created:4,uploadedAt:'2026-01-05T00:00:00Z'}
  ];
  const html=run('sellerDraftList(beats)');
  assert.match(html,/Uploaded: newest first/);
  assert.match(html,/Uploaded: oldest first/);
  const ids="sortedSellerDrafts(matchingSellerDrafts(beats)).map(b=>b.id).join('')";
  assert.equal(run("libraryFilters.sort='uploadNewest';"+ids),'dbca');
  assert.equal(run("libraryFilters.sort='uploadOldest';"+ids),'cbda');
  assert.equal(run("libraryFilters.query='night';"+ids),'cba');
  assert.equal(ctx.beats.map(b=>b.id).join(''),'abcd');
});

test('expired cover links trigger one library refresh that preserves the editor',()=>{
  const {ctx,run,events}=workspace();
  let requests=0,removed=0;
  ctx.loadSellerBeats=options=>{assert.equal(options.preserveEditor,true);requests++;};
  const error={target:{matches:selector=>selector==='.draft-cover img',remove(){removed++;}}};
  run('coverLinksLoadedAt=Date.now()-610000');
  events.error[0](error);
  events.error[0](error);
  assert.equal(requests,1);
  assert.equal(removed,2);
});

test('saved beats open one at a time without resetting the editor or upload queue', async()=>{
  const {ctx,run,clicks,windowEvents}=workspace();
  ctx.prefersQuietMotion=()=>true;
  ctx.library={...data,beats:[
    {id:'one',title:'Night & Day',genre:'Trap Beats',tags:[],bpm:80,coverUrl:'https://r2.example/art?a=1&b=2',
      assets:[{id:'file1',kind:'wav',current:true,status:'ready',size:1024,filename:'original.wav'}]},
    {id:'two',title:'<Second>',genre:'Afro Beats',bpm:110,assets:[{id:'file2',kind:'mp3',status:'uploading',filename:'paused.mp3'}]}
  ]};
  run("sellerBeatData=library;sellerEditingId='one';sellerQueuedFiles.set('wav',{});uploadRun.active=true");
  const initial=run('sellerLibraryContent()');
  assert.equal(initial.match(/aria-expanded="false"/g).length,2);
  assert.match(initial,/src="https:\/\/r2.example\/art\?a=1&amp;b=2"/);
  assert.match(initial,/aria-label="&lt;Second> files"/);
  assert.doesNotMatch(initial,/original.wav|paused.mp3|Edit beat & files|class="draft-files"/);
  let focused='';
  const tiles=['one','two'].map(id=>({
    dataset:{id,uploadAction:'select-draft'},closest:()=>grid,scrollIntoView(){},focus(){focused=id;},
    setAttribute(name,value){this[name]=value;},nextElementSibling:{hidden:true,replaceChildren(){this.innerHTML='';}}
  }));
  const grid={querySelector:()=>tiles.find(t=>t['aria-expanded']==='true')};
  const select=button=>clicks[0]({target:{closest:()=>button}});
  await select(tiles[0]);
  assert.match(tiles[0].nextElementSibling.innerHTML,/original.wav/);
  assert.equal(tiles[0].nextElementSibling.hidden,false);
  await select(tiles[1]);
  assert.equal(tiles[0].nextElementSibling.innerHTML,'');
  assert.equal(tiles[0].nextElementSibling.hidden,true);
  assert.match(tiles[1].nextElementSibling.innerHTML,/paused.mp3.*Resume/);
  assert.doesNotMatch(run('sellerLibraryContent()'),/original.wav/);
  await select({dataset:{uploadAction:'close-draft'},closest:()=>grid});
  assert.equal(focused,'two');
  assert.equal(tiles[1].nextElementSibling.hidden,true);
  await select(tiles[0]);await select(tiles[0]);
  assert.equal(run('sellerSelectedDraftId'),'');
  assert.equal(run('sellerEditingId'),'one');
  assert.equal(run('sellerQueuedFiles.size'),1);
  await select(tiles[1]);
  ctx.route=()=>'studio';
  windowEvents.hashchange[0]();
  assert.equal(run('sellerSelectedDraftId'),'');
});

function automaticUploadWorkspace({valid=true}={}){
  const workspaceState=workspace(),{ctx,run}=workspaceState;
  const values={title:valid?'Real beat title':'',genre:valid?'R&B Beats':'',bpm:valid?'88':'',key:'C min',tags:'soulful'};
  const form={id:'seller-beat-form',isConnected:true,dataset:{},values,files:{},elements:{namedItem:name=>({value:values[name]})},checkValidity:()=>true,reportValidity(){}};
  const feedback={innerHTML:''},status={textContent:''},progressEvents=[],saves=[],uploads=[];
  ctx.FormData=class{constructor(form){this.form=form;}get(name){return this.form.files[name]||this.form.values[name]||'';}};
  ctx.document.getElementById=id=>({'seller-beat-form':form,'seller-file-feedback':feedback,'seller-status':status,'upload-progress':{scrollIntoView(){}}}[id]||null);
  ctx.document.querySelectorAll=()=>[];ctx.document.querySelector=()=>null;ctx.prefersQuietMotion=()=>true;
  ctx.uploadFeedback=()=>progressEvents.push(run('({active:uploadRun.active,message:uploadRun.message,outcome:uploadRun.outcome})'));
  ctx.loadSellerBeats=async()=>{};
  ctx.libraryData=structuredClone(data);run('sellerBeatData=libraryData');
  ctx.sellerAPI=async(path,body)=>{assert.equal(path,'beats');saves.push(body);return {id:'saved-beat-id'};};
  ctx.sendFile=async(file,id,kind)=>uploads.push({file,id,kind});
  const choose=(kind,file)=>{form.files[kind]=file;return workspaceState.events.change[0]({target:{form,type:'file',name:kind,files:[file],dataset:{}}});};
  return {...workspaceState,form,feedback,status,progressEvents,saves,uploads,choose};
}

test('seller cover selection and replacement bypass the older editor preview',async()=>{
  const {ctx,run,form,events,uploads}=automaticUploadWorkspace();
  const app=await readFile(new URL('../app.js',import.meta.url),'utf8');
  const preview={innerHTML:''},urls=[];
  ctx.$=()=>null;
  ctx.URL={createObjectURL(file){urls.push(file.name);return 'blob:art';},revokeObjectURL(){}};
  run("let coverPreviewURL='';"+app.match(/^document\.addEventListener\('change',[\s\S]*?^\}\);/m)[0]);
  const editorChange=events.change.at(-1);
  for(const name of ['first.jpg','replacement.jpg']){
    const file=new File(['art'],name,{type:'image/jpeg'});
    form.files.cover=file;
    const target={form,type:'file',name:'cover',files:[file],dataset:{},closest:()=>null};
    editorChange({target});
    await events.change[0]({target});
  }
  assert.deepEqual(urls,[]);
  assert.deepEqual(uploads.map(u=>[u.kind,u.file.name]),[['cover','first.jpg'],['cover','replacement.jpg']]);
  const editor={id:'beat-form',querySelector:selector=>selector==='#cover-preview'?preview:null};
  editorChange({target:{form:editor,type:'file',name:'cover',files:[form.files.cover],closest:()=>null}});
  assert.match(preview.innerHTML,/replacement.jpg/);
});

test('Publish saves the latest metadata and waits for all verification before updating the catalog',async()=>{
  const {ctx,events,form,run,progressEvents}=automaticUploadWorkspace();
  vm.runInContext(await readFile(new URL('../seller-publishing.js',import.meta.url),'utf8'),ctx);
  const calls=[];
  ctx.sellerAPI=async(path,body)=>{calls.push(path);if(path==='beats'){assert.equal(body.title,'Last edit');return {id:'latest'};}return {};};
  ctx.sendFile=async(file,id,kind)=>calls.push('verified '+kind+' '+id);
  ctx.refreshPublishedCatalog=async()=>calls.push('catalog');
  form.values.title='Last edit';form.files.mp3=new File(['ID3fixture'],'new.mp3');
  const submit=()=>events.submit[0]({target:form,submitter:{dataset:{beatAction:'publish'}},preventDefault(){}});
  await Promise.all([submit(),submit()]);
  assert.deepEqual(calls,['beats','verified mp3 latest','beats/latest/publish','catalog']);
  assert.match(progressEvents.at(-1).message,/Published/);
  assert.equal(run('sellerEditingId'),'latest');
});

test('Save to drafts and implicit keyboard submission keep changes private and reuse the same draft',async()=>{
  const {form,events,saves,progressEvents,run}=automaticUploadWorkspace();
  const buttons=run('sellerEditorActions()');
  assert.match(buttons,/data-beat-action="draft".*Save to drafts.*data-beat-action="publish".*Publish/);
  assert.doesNotMatch(buttons,/Save beat details/);
  await events.submit[0]({target:form,submitter:{dataset:{beatAction:'draft'}},preventDefault(){}});
  assert.match(progressEvents.at(-1).message,/Saved to drafts/);
  form.values.bpm='110';
  await events.submit[0]({target:form,preventDefault(){}});
  assert.equal(saves.length,2);
  assert.equal(saves[1].id,'saved-beat-id');
  assert.equal(saves[1].bpm,110);
  assert.equal(progressEvents.at(-1).outcome,'success');
});

test('only private metadata saves may finish in the background after the tab closes',async()=>{
  const {ctx,run}=workspace();
  const requests=[];
  ctx.fetch=async(url,options)=>{requests.push(options.keepalive);return {ok:true,status:200,json:async()=>({})};};
  await run("sellerAPI('beats',{title:'Private'})");
  await run("sellerAPI('beats')");
  await run("sellerAPI('beats/example/publish',{})");
  await run("sellerAPI('uploads/example/complete',{})");
  assert.deepEqual(requests,[true,false,false,false]);
});

test('a cancelled conversion has a saved private draft before it starts',async()=>{
  const {ctx,choose,saves,form,progressEvents,uploads}=automaticUploadWorkspace();
  let savedBeforeConversion=false;
  ctx.convertSellerWav=async()=>{savedBeforeConversion=saves.length===1&&form.dataset.id==='saved-beat-id';throw new Error('Conversion cancelled');};
  await choose('wav',new File(['RIFF'],'draft.wav'));
  assert(savedBeforeConversion);
  assert.equal(uploads.length,0);
  assert.match(progressEvents.at(-1).message,/Draft saved.*Conversion cancelled/);
});

test('an unconfirmed metadata save is retried with the same ID and never publishes',async()=>{
  const {ctx,form,events,progressEvents}=automaticUploadWorkspace();
  const attempts=[];
  ctx.sellerAPI=async(path,body)=>{attempts.push([path,body.id]);throw new Error('Disconnected');};
  const submit=()=>events.submit[0]({target:form,submitter:{dataset:{beatAction:'publish'}},preventDefault(){}});
  await submit();await submit();
  assert.match(attempts[0][1],/^[a-f0-9-]{36}$/);
  assert.deepEqual(attempts,[['beats',attempts[0][1]],['beats',attempts[0][1]]]);
  assert.match(progressEvents.at(-1).message,/Draft save could not be confirmed/);
});

test('a failed file or abandoned editor prevents a requested publication',async()=>{
  for(const interrupt of ['fail','leave']){
    const {ctx,form,events,progressEvents}=automaticUploadWorkspace();
    let published=false;
    ctx.changeSellerPublication=async()=>{published=true;};
    ctx.sendFile=async()=>{if(interrupt==='fail')throw new Error('File rejected');form.isConnected=false;};
    form.files.mp3=new File(['ID3fixture'],'beat.mp3');
    await events.submit[0]({target:form,submitter:{dataset:{beatAction:'publish'}},preventDefault(){}});
    assert.equal(published,false);assert.equal(form.dataset.id,'saved-beat-id');
    assert.match(progressEvents.at(-1).message,/Draft saved/);
  }
});

test('publishing rejection preserves a saved draft and explains the missing file',async()=>{
  const {ctx,events,form,progressEvents}=automaticUploadWorkspace();
  ctx.changeSellerPublication=async()=>{throw new Error('A verified MP3 is required.');};
  await events.submit[0]({target:form,submitter:{dataset:{beatAction:'publish'}},preventDefault(){}});
  assert.match(progressEvents.at(-1).message,/Draft saved.*verified MP3/);
  assert.equal(progressEvents.at(-1).outcome,'error');
  assert.equal(form.dataset.id,'saved-beat-id');
});

function existingFile(kind,bytes){
  return {kind,size:bytes.length,status:'ready',current:true,filename:'old.'+kind,sha256:createHash('sha256').update(bytes).digest('hex')};
}

test('renamed copies stop before saving, converting or uploading and a different file of the same size works',async()=>{
  const {ctx,choose,uploads,saves,progressEvents,run}=automaticUploadWorkspace();
  ctx.libraryData.beats=[{id:'match',title:'Original',assets:[existingFile('wav','RIFFaudio')]}];
  let conversions=0;
  ctx.convertSellerWav=async()=>{conversions++;return new File(['ID3new'],'converted.mp3');};
  await choose('wav',new File(['RIFFaudio'],'renamed.wav'));
  assert.equal(saves.length+uploads.length+conversions,0);
  assert.equal(run('sellerQueuedFiles.size'),0);
  assert.equal(run('uploadRun.duplicateBeat.id'),'match');
  assert.match(progressEvents.at(-1).message,/Original/);
  await choose('wav',new File(['RIFFother'],'renamed.wav'));
  assert.equal(conversions,1);
  assert.equal(saves.length,1);
  assert.deepEqual(uploads.map(u=>u.kind),['wav','mp3']);
  assert.equal(run('uploadRun.duplicateBeat'),null);
});

test('an MP3 matching another beat after conversion stops the WAV batch before transfer',async()=>{
  const {ctx,choose,uploads,run}=automaticUploadWorkspace();
  ctx.libraryData.beats=[{id:'match',title:'Original',assets:[existingFile('mp3','ID3audio')]}];
  ctx.convertSellerWav=async()=>new File(['ID3audio'],'converted.mp3');
  await choose('wav',new File(['RIFFnew'],'source.wav'));
  assert.equal(uploads.length,0);
  assert.equal(run('sellerQueuedFiles.size'),0);
  assert.equal(run('uploadRun.duplicateBeat.id'),'match');
});

test('an identical upload on this beat is blocked while its own interrupted upload can resume',async()=>{
  const {ctx,form,choose,uploads,saves}=automaticUploadWorkspace();
  form.dataset.id='saved-beat-id';
  const asset=existingFile('mp3','ID3audio');
  ctx.libraryData.beats=[{id:form.dataset.id,title:'Current',assets:[asset]}];
  await choose('mp3',new File(['ID3audio'],'renamed.mp3'));
  assert.equal(saves.length+uploads.length,0);
  Object.assign(asset,{current:false,status:'uploading',expiresAt:new Date(Date.now()+60000).toISOString()});
  await choose('mp3',new File(['ID3audio'],'renamed.mp3'));
  assert.equal(uploads.length,1);
});

test('file selection starts automatically with visible started/completed states, without pressing Save',async()=>{
  const {choose,feedback,saves,uploads,progressEvents,run}=automaticUploadWorkspace();
  const file=new File(['ID3fixture'],'real-selection.mp3',{type:'audio/mpeg'});
  await choose('mp3',file);
  assert.equal(saves.length,1);assert.equal(uploads.length,1);assert.equal(uploads[0].file,file);
  assert(progressEvents.some(event=>event.active&&event.message.includes('Upload started')));
  assert.match(feedback.innerHTML,/Uploaded and verified/);
  assert.match(progressEvents.at(-1).message,/Upload complete/);
  assert.equal(run('uploadRun.active'),false);
});

test('files selected before required details stay visibly queued and start once details are completed',async()=>{
  const {choose,form,feedback,status,saves,timers,events,uploads}=automaticUploadWorkspace({valid:false});
  await choose('mp3',new File(['ID3fixture'],'waiting.mp3'));
  assert.equal(saves.length,0);assert.match(feedback.innerHTML,/Queued — add beat title, category, BPM/);
  assert.match(status.textContent,/Upload has not started/);
  Object.assign(form.values,{title:'Ready now',genre:'Afro Beats',bpm:'106'});
  events.input[0]({target:{form}});assert.equal(timers.length,1);await timers.shift()();
  assert.equal(uploads.length,1);assert.equal(saves[0].title,'Ready now');
  assert.match(feedback.innerHTML,/Uploaded and verified/);
});

test('another file selected while uploading is queued and processed serially for the same beat',async()=>{
  const {ctx,choose,feedback,saves,uploads,run}=automaticUploadWorkspace();let release;
  ctx.sendFile=async(file,id,kind)=>{uploads.push({file,id,kind});if(kind==='mp3')await new Promise(resolve=>{release=resolve;});};
  const first=choose('mp3',new File(['ID3fixture'],'first.mp3'));
  await new Promise(resolve=>setImmediate(resolve));assert.equal(run('uploadRun.active'),true);
  await choose('stems',new File(['PKfixture'],'second.zip'));
  assert.match(feedback.innerHTML,/Queued — uploads next/);assert.equal(uploads.length,1);
  release();await first;
  assert.equal(saves.length,1);assert.deepEqual(uploads.map(item=>item.kind),['mp3','stems']);
  assert(uploads.every(item=>item.id==='saved-beat-id'));
});

test('failed automatic uploads show an error, retain the file for retry and reuse the saved draft',async()=>{
  const {ctx,choose,feedback,form,progressEvents,run,saves}=automaticUploadWorkspace();
  ctx.sendFile=async()=>{throw new Error('Connection interrupted');};
  await choose('mp3',new File(['ID3fixture'],'retry.mp3'));
  assert.match(feedback.innerHTML,/Not finished — Connection interrupted/);
  assert.equal(progressEvents.at(-1).outcome,'error');assert.equal(run('sellerQueuedFiles.size'),1);
  assert.equal(form.values.title,'Real beat title');assert.equal(form.dataset.id,'saved-beat-id');
  ctx.sendFile=async()=>{};ctx.retryForm=form;await run('startSellerFiles(retryForm)');
  assert.match(feedback.innerHTML,/Uploaded and verified/);assert.equal(saves[1].id,'saved-beat-id');
  assert.equal(run('sellerQueuedFiles.size'),0);
});

test('file selection during the final library refresh waits for that refresh before starting another batch',async()=>{
  const {ctx,choose,run,timers,uploads}=automaticUploadWorkspace();let finishRefresh;
  ctx.loadSellerBeats=async()=>new Promise(resolve=>{finishRefresh=resolve;});
  const first=choose('mp3',new File(['ID3fixture'],'first.mp3'));
  await new Promise(resolve=>setImmediate(resolve));assert.equal(run('uploadRun.active'),true);
  await choose('cover',new File(['image fixture'],'cover.png'));
  assert.equal(uploads.length,1);finishRefresh();await first;
  assert.equal(run('uploadRun.active'),false);assert.equal(timers.length,1);
  ctx.loadSellerBeats=async()=>{};await timers.shift()();
  assert.deepEqual(uploads.map(item=>item.kind),['mp3','cover']);
});

test('loss of seller access does not restore a private upload queue after it was cleared',async()=>{
  const {ctx,choose,run}=automaticUploadWorkspace();let fail;
  ctx.sendFile=async()=>new Promise((_resolve,reject)=>{fail=reject;});
  const pending=choose('mp3',new File(['ID3fixture'],'private.mp3'));
  await new Promise(resolve=>setImmediate(resolve));
  run("sellerView={stage:'password'};resetSellerFileSelection();");fail(new Error('Access revoked'));
  await pending;
  assert.equal(run('sellerQueuedFiles.size'),0);assert.equal(run('sellerFileStates.size'),0);
});

test('successfully resuming the same queued file clears its failed feedback and does not upload it twice',async()=>{
  const {ctx,choose,run,events,feedback,timers}=automaticUploadWorkspace();
  const stamp=file=>{ctx.hashedFile=file;run("sellerFileHashes.set(hashedFile,'same-full-file-hash')");};
  ctx.sendFile=async file=>{stamp(file);throw new Error('Interrupted');};
  await choose('mp3',new File(['ID3fixture'],'resume.mp3'));
  assert.equal(run('sellerQueuedFiles.size'),1);
  ctx.resumeAsset={id:'pending-id',kind:'mp3',filename:'resume.mp3',status:'uploading'};
  run("sellerBeatData.beats=[{id:'saved-beat-id',assets:[resumeAsset]}]");
  ctx.sendFile=async file=>stamp(file);
  await events.change[0]({target:{dataset:{resumeUpload:'pending-id'},files:[new File(['ID3fixture'],'resume.mp3')],value:''}});
  assert.equal(run('sellerQueuedFiles.size'),0);assert.equal(timers.length,0);
  assert.match(feedback.innerHTML,/Uploaded and verified/);assert.doesNotMatch(feedback.innerHTML,/Not finished/);
});

test('saved-card actions are rendered again after the upload becomes idle, without replacing the editor',async()=>{
  const {ctx,choose,run}=automaticUploadWorkspace();
  vm.runInContext(await readFile(new URL('../seller-publishing.js',import.meta.url),'utf8'),ctx);
  ctx.publicationData={...data,publishingAvailable:true,beats:[{id:'saved-beat-id',title:'Ready beat',genre:'R&B Beats',bpm:88,key:'C min',tags:[],assets:[],fileAvailability:{mp3:true,wav:false,stems:false}}]};
  run("sellerBeatData=publicationData;sellerSelectedDraftId='saved-beat-id'");
  const html=[];
  ctx.document.querySelector=selector=>selector==='.seller-draft-list'?{replaceWith:node=>html.push(node.html)}:null;
  ctx.document.createElement=()=>{let markup='';return {set innerHTML(value){markup=value;},content:{querySelector:()=>({html:markup})}};};
  ctx.loadSellerBeats=async()=>run('refreshSellerDraftCards()');
  await choose('mp3',new File(['ID3fixture'],'ready-to-publish.mp3'));
  assert.match(html[0],/data-publication-action="publish"[^>]*disabled/);
  assert.doesNotMatch(html.at(-1),/data-publication-action="publish"[^>]*disabled/,'The Publish action must become enabled after verification');
});

test('recovery panels distinguish the two codes and never submit mismatched passwords',async()=>{
  const {ctx,run}=workspace();
  assert.match(run("sellerView={stage:'password'};sellerAuthPanel()"),/Forgot password\?/);
  assert.match(run("sellerView={stage:'recovery-request'};sellerAuthPanel()"),/Send email code/);
  assert.match(run("sellerView={stage:'recovery-code'};sellerAuthPanel()"),/Email code.*maxlength="8"/);
  const html=run("sellerView={stage:'recovery-password'};sellerAuthPanel()");
  assert.equal((html.match(/autocomplete="new-password"/g)||[]).length,2);
  assert.match(html,/Authenticator code.*maxlength="6"/);
  assert.doesNotMatch(html,/Open workspace/);
  let message='',focused=false;
  ctx.FormData=class {get(name){return name;}};
  ctx.document.getElementById=()=>({set textContent(value){message=value;}});
  ctx.form={elements:{namedItem:()=>({focus:()=>{focused=true;}})}};
  await run('submitRecovery(form)');
  assert.match(message,/passwords don’t match/);
  assert.ok(focused);
});
