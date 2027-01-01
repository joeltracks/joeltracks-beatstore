import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createApp,type Bindings} from '../server/app.ts';
import {hash,seal} from '../server/security.ts';
import {UploadError,type Asset} from '../server/uploads.ts';
import type {SellerAuth,SellerRepository} from '../server/seller-auth.ts';
import type {PublicationRepository,PublicationStorage,PublicationCandidate} from '../server/publications.ts';
const beatId='10000000-0000-4000-8000-000000000001',mp3Id='10000000-0000-4000-8000-000000000002',coverId='10000000-0000-4000-8000-000000000003';
const env:Bindings={APP_ORIGIN:'https://store.example',SELLER_SESSION_SECRET:'publication-test-only-secret'.repeat(3)};

const token='c'.repeat(64),cookie='__Host-jt-seller='+token,ownerHash=await hash(token),payload=await seal(env.SELLER_SESSION_SECRET!,{accessToken:'test',refreshToken:'test'});
function asset(id:string,kind:'mp3'|'cover'):Asset{return {id,beat_id:beatId,kind,filename:kind==='mp3'?'private-original.mp3':'private-original.png',content_type:kind==='mp3'?'audio/mpeg':'image/png',byte_size:2048,sha256:'a'.repeat(64),staging_key:'staging/'+id,final_key:'beats/'+beatId+'/'+id,multipart_id:null,status:'ready',is_current:true,expires_at:new Date(Date.now()+86400000).toISOString()};}
class Publications implements PublicationRepository{
  draft={title:'Real saved beat',genre:'R&B Beats',bpm:88,key:'C min',tags:['soulful'],assets:{mp3:mp3Id,cover:coverId}};
  published:undefined|{snapshot:{title:string;genre:string;bpm:number;key:string;tags:string[];assets:{mp3:string;cover:string}};version:string;duration:number};active=true;ready=true;pending=false;
  favorites=new Set<string>();
  async favoriteCount(id:string){return id===beatId&&this.published?this.favorites.size:null;}
  async setFavorite(id:string,browserHash:string,liked:boolean){
    if(await this.favoriteCount(id)===null)return null;
    if(liked)this.favorites.add(browserHash);
    else this.favorites.delete(browserHash);
    return this.favoriteCount(id);
  }
  async states(){return {[beatId]:{isPublished:Boolean(this.published),version:this.published?.version,needsUpdate:JSON.stringify(this.published?.snapshot)!==JSON.stringify(this.draft)}};}
  async candidate(_hash:string,id:string):Promise<PublicationCandidate>{
    if(id!==beatId)throw new UploadError('Not found',404);if(!this.ready)throw new UploadError('A verified MP3 is required');if(this.pending)throw new UploadError('Finish incomplete uploads',409);
    return {snapshot:structuredClone(this.draft),mp3:asset(mp3Id,'mp3'),cover:asset(coverId,'cover'),previousVersion:this.published?.version||null};
  }
  async publish(_hash:string,_id:string,snapshot:Record<string,unknown>,duration:number,previous:string|null){
    if(!this.active)throw new UploadError('Session revoked',401);
    if(JSON.stringify(snapshot)!==JSON.stringify(this.draft)||(this.published?.version||null)!==previous)throw new UploadError('Draft changed',409);
    this.published={snapshot:structuredClone(snapshot) as typeof this.draft,version:crypto.randomUUID(),duration};return {isPublished:true,version:this.published.version};
  }
  async unpublish(){this.published=undefined;return {isPublished:false};}
  async catalog(){return this.published?[{id:beatId,title:this.published.snapshot.title,genre:this.published.snapshot.genre,bpm:this.published.snapshot.bpm,status:'Published',duration:this.published.duration,fileAvailability:{mp3:true,wav:false,stems:false},previewUrl:`/api/media/${beatId}/${this.published.version}/preview`,artworkUrl:`/api/media/${beatId}/${this.published.version}/artwork`}]:[];}
  async media(id:string,version:string,kind:string){if(id!==beatId||version!==this.published?.version||!['preview','artwork'].includes(kind))return null;const a=asset(kind==='preview'?mp3Id:coverId,kind==='preview'?'mp3':'cover');return {key:a.final_key!,contentType:a.content_type,size:a.byte_size};}
}
function fixture(){
  const db=new Publications();let mfa=true;const signed:string[]=[];let inspecting=0;let duringInspect:undefined|(()=>void);
  const auth:SellerAuth={async login(){throw Error('Not used');},async inspect(tokens){return {tokens,identity:{id:'owner',email:'joeltracks2000@gmail.com',confirmed:true,aal:mfa?'aal2':'aal1',authSessionId:'session'},factors:[{id:'factor',verified:true}]};},async enroll(){throw Error('Not used');},async verify(){throw Error('Not used');},async logout(){}};
  const sessions:SellerRepository={async rate(){return true;},async create(){return true;},async acquire(h){return h===ownerHash?{payload,userId:'owner',authSessionId:'session',mfa}:null;},async save(){return true;},async revoke(){},async overview(){return {paidOrders:0,revenueCents:0,pendingOrders:0,recentOrders:[]};}};
  const storage:PublicationStorage={async inspect(){inspecting++;duringInspect?.();return 193.25;},async sign(media){signed.push(media.key);return 'https://r2.example/'+media.key+'?signed-test-link';}};
  const app=createApp({sellerAuth:auth,sellerRepository:sessions,publicationRepository:db,publicationStorage:storage});
  return {app,db,storage,signed,setMfa:(value:boolean)=>{mfa=value;},inspecting:()=>inspecting,setInspect:(fn:()=>void)=>{duringInspect=fn;}};
}
const req=(path:string,body?:unknown,session=cookie,origin=env.APP_ORIGIN)=>new Request(env.APP_ORIGIN+path,{method:body===undefined?'GET':'POST',headers:{Cookie:session,...(body===undefined?{}:{Origin:origin,'Content-Type':'application/json'})},body:body===undefined?undefined:JSON.stringify(body)});
const publish=(f:ReturnType<typeof fixture>,body:unknown={})=>f.app.fetch(req('/api/seller/beats/'+beatId+'/publish',body),env);

test('public favorite updates are same-origin, private by browser, and idempotent',async()=>{
  const f=fixture(),path='/api/beats/'+beatId+'/favorite';
  const first='a'.repeat(64),second='b'.repeat(64);
  const like=(browserKey:string,liked:boolean,origin=env.APP_ORIGIN)=>f.app.fetch(req(path,{browserKey,liked},'',origin),env);
  const count=()=>f.app.fetch(req(path,undefined,''),env);
  assert.equal((await count()).status,404);
  assert.equal((await like(first,true)).status,404);
  assert.equal((await publish(f)).status,200);
  assert.equal((await like(first,true,'https://elsewhere.example')).status,403);
  assert.equal((await like('bad',true)).status,400);
  assert.equal((await f.app.fetch(req(path,{browserKey:first,liked:'yes'},''),env)).status,400);
  assert.deepEqual(await (await count()).json(),{count:0});
  assert.deepEqual(await (await like(first,true)).json(),{count:1});
  assert.deepEqual(await (await like(first,true)).json(),{count:1});
  assert.deepEqual(await (await like(second,true)).json(),{count:2});
  assert.deepEqual(await (await like(first,false)).json(),{count:1});
  assert.deepEqual(await (await like(first,false)).json(),{count:1});
  assert.deepEqual([...f.db.favorites],[await hash('beat-favorite:'+beatId+':'+second)]);
  assert.match((await count()).headers.get('Cache-Control')!,/no-store/);
});

test('publishing and unpublishing require the pinned seller MFA session and same-origin JSON',async()=>{
  const f=fixture();
  assert.equal((await f.app.fetch(req('/api/seller/beats/'+beatId+'/publish',{},''),env)).status,401);
  f.setMfa(false);assert.equal((await publish(f)).status,403);f.setMfa(true);
  assert.equal((await f.app.fetch(req('/api/seller/beats/'+beatId+'/unpublish',{},'',env.APP_ORIGIN),env)).status,401);
  assert.equal((await f.app.fetch(req('/api/seller/beats/'+beatId+'/publish',{},cookie,'https://evil.example'),env)).status,403);
  assert.equal(f.inspecting(),0);assert.deepEqual(await f.db.catalog(),[]);
});
test('drafts and incomplete file sets cannot leak into the public catalog',async()=>{
  const f=fixture();assert.deepEqual((await (await f.app.fetch(req('/api/catalog'),env)).json()).beats,[]);
  f.db.ready=false;assert.equal((await publish(f)).status,400);f.db.ready=true;f.db.pending=true;
  assert.equal((await publish(f)).status,409);assert.equal(f.inspecting(),0);
});
test('publish uses server-derived files and duration, exposing only the public projection',async()=>{
  const f=fixture();assert.equal((await publish(f,{duration:999,mp3Id:'attacker',snapshot:{title:'Injected'}})).status,200);
  const response=await f.app.fetch(req('/api/catalog'),env),body=await response.text();
  assert.match(response.headers.get('Cache-Control')!,/no-store/);
  assert.equal(JSON.parse(body).beats[0].duration,193.25);assert.equal(JSON.parse(body).beats[0].title,'Real saved beat');
  for(const secret of ['private-original','staging/','sha256','final_key','snapshot','accessToken'])assert(!body.includes(secret));
  assert.deepEqual(JSON.parse(body).beats[0].fileAvailability,{mp3:true,wav:false,stems:false});
});
test('public media authorizes only the published MP3/artwork version and handles HEAD without a GET signature',async()=>{
  const f=fixture();await publish(f);const version=f.db.published!.version,path='/api/media/'+beatId+'/'+version;
  const preview=await f.app.fetch(req(path+'/preview?key=some-private-wav'),env);assert.equal(preview.status,302);assert.equal(f.signed[0],'beats/'+beatId+'/'+mp3Id);
  assert.match(preview.headers.get('Cache-Control')!,/no-store/);
  const head=await f.app.fetch(new Request(env.APP_ORIGIN+path+'/preview',{method:'HEAD'}),env);assert.equal(head.status,200);assert.equal(head.headers.get('Content-Type'),'audio/mpeg');assert.equal(await head.text(),'');assert.equal(f.signed.length,1);
  assert.equal((await f.app.fetch(req(path+'/artwork'),env)).status,302);assert.equal(f.signed[1],'beats/'+beatId+'/'+coverId);
  for(const kind of ['wav','stems','agreement','mp3'])assert.equal((await f.app.fetch(req(path+'/'+kind),env)).status,404);
  assert.equal((await f.app.fetch(req('/api/media/not-a-uuid/'+version+'/preview'),env)).status,404);
});
test('draft edits stay private until an explicit update, which invalidates old media routes',async()=>{
  const f=fixture();await publish(f);const previous=f.db.published!.version;
  f.db.draft.title='Private edit';assert.equal((await f.db.catalog())[0].title,'Real saved beat');
  await publish(f);assert.equal((await f.db.catalog())[0].title,'Private edit');
  assert.equal((await f.app.fetch(req('/api/media/'+beatId+'/'+previous+'/preview'),env)).status,404);
});
test('unpublish removes catalog/media access without deleting source assets or activating checkout',async()=>{
  const f=fixture();await publish(f);const version=f.db.published!.version;
  assert.equal((await f.app.fetch(req('/api/seller/beats/'+beatId+'/unpublish',{}),env)).status,200);
  assert.deepEqual(await f.db.catalog(),[]);assert.equal(f.db.ready,true);
  assert.equal((await f.app.fetch(req('/api/media/'+beatId+'/'+version+'/preview'),env)).status,404);
  assert.equal((await f.app.fetch(req('/api/checkout',{}),env)).status,503);
});
test('changed drafts or revoked access during file inspection cannot be published',async()=>{
  const changed=fixture();changed.setInspect(()=>{changed.db.draft.title='Changed while checking';});assert.equal((await publish(changed)).status,409);assert.deepEqual(await changed.db.catalog(),[]);
  const revoked=fixture();revoked.setInspect(()=>{revoked.db.active=false;});assert.equal((await publish(revoked)).status,401);assert.deepEqual(await revoked.db.catalog(),[]);
});

test('sitemap follows publication state and robots separates public catalog from studio',async()=>{
  const db=new Publications();
  const app=createApp({publicationRepository:db});
  const store='https://www.joeltracks.com',studio='https://studio.joeltracks.com';
  const get=(url:string)=>app.request(url,{}, {...env,APP_ORIGIN:new URL(url).origin});
  const sitemap=()=>get(store+'/sitemap.xml');
  assert.doesNotMatch(await (await sitemap()).text(),/beat=/);
  await db.publish('',beatId,db.draft,125,null);
  const res=await sitemap();
  assert.match(res.headers.get('content-type')!,/application\/xml/);
  const xml=await res.text();
  const canonical=(await (await get(store+'/api/catalog')).json()).beats[0].seo.path;
  assert.match(canonical,/^\/beats\/real-saved-beat-rnb-beats-[A-Za-z0-9_-]{22}$/);
  assert(xml.includes('<loc>'+store+canonical+'</loc>'));
  for(const path of ['beats','rnb-beats','afro-beats','trap-beats'])assert(xml.includes('<loc>'+store+'/'+path+'</loc>'));
  assert.doesNotMatch(xml,/studio|access|checkout|#|api\/media|private-original/);
  await db.unpublish();
  assert(!(await (await sitemap()).text()).includes(canonical));
  assert.equal((await get(studio+'/sitemap.xml')).status,404);
  assert.equal(await (await get(studio+'/robots.txt')).text(),'User-agent: *\nDisallow: /\n');
  const robots=await (await get(store+'/robots.txt')).text();
  assert(robots.includes('Sitemap: '+store+'/sitemap.xml'));
  assert(robots.includes('Allow: /api/catalog$'));
});

test('original guides render without JavaScript, use canonical URLs and stay off studio',async()=>{
  const app=createApp({publicationRepository:new Publications()});
  const store='https://www.joeltracks.com';
  const template=await (await import('node:fs/promises')).readFile('index.html','utf8');
  const get=(path:string,origin=store)=>app.request(origin+path,{}, {...env,APP_ORIGIN:origin,storefrontTemplate:async()=>template});
  const xml=await (await get('/sitemap.xml')).text();
  for(const slug of ['mp3-wav-or-stems','leased-beat-on-spotify','choose-a-beat-for-your-voice']){
    const path='/blog/'+slug;
    assert.ok(xml.includes('<loc>'+store+path+'</loc>'));
    const response=await get(path+'?slug='+slug);
    assert.equal(response.status,200);
    const html=await response.text();
    assert.ok(html.includes('rel="canonical" href="'+store+path+'"'));
    assert.ok(html.includes('property="og:type" content="article"'));
    assert.ok(html.includes('"@type":"Article"'));
    assert.ok(html.includes('class="article-body"'));
    assert.ok(html.includes('src="/app.js'));
    assert.equal((await get(path,'https://studio.joeltracks.com')).status,404);
  }
  assert.equal((await get('/blog/missing')).status,404);
});

test('tempo collections include both boundaries and share slow-to-fast ordering across public routes',async()=>{
  const db=new Publications();
  await db.publish('',beatId,db.draft,125,null);
  const [sample]=await db.catalog();
  const ranges=[['R&B Beats','rnb',90,100],['Afro Beats','afrobeats',90,95],['Trap Beats','trap',130,145]] as const;
  const beats=ranges.flatMap(([genre,slug,min,max])=>[max,min-1,min,min+1,max+1,min].map((bpm,i)=>({
    ...sample,id:crypto.randomUUID(),genre,bpm,tags:[],title:slug+i,status:i===5?'Draft':'Published'
  })));
  const app=createApp({publicationRepository:Object.assign(db,{catalog:async()=>beats})});
  const store='https://www.joeltracks.com';
  const get=(path:string)=>app.request(store+path,{}, {...env,APP_ORIGIN:store,
    storefrontTemplate:async()=>'<head><title>JT</title></head><main id="main" tabindex="-1"></main>'});
  const catalog=await (await get('/api/catalog')).json();
  const xml=await (await get('/sitemap.xml')).text();
  for(const [genre,slug,min,max] of ranges){
    const path='/beats/'+slug+'-'+min+'-'+max+'-bpm';
    const group=beats.filter(b=>b.genre===genre);
    const expected=[group[2],group[3],group[0]];
    assert.deepEqual(catalog.typePages.find((p:{path:string})=>p.path===path).ids,expected.map(b=>b.id));
    assert.ok(xml.includes(store+path+'</loc>'));
    const html=await (await get(path)).text();
    assert.ok(html.includes('rel="canonical" href="'+store+path+'"'));
    const schema=JSON.parse(html.match(/id="page-schema">(.+?)<\/script>/)![1]);
    assert.deepEqual(schema.mainEntity.itemListElement.map((item:{name:string})=>item.name),expected.map(b=>b.title));
    group[2].status='Draft';
    assert.equal((await get(path)).status,404);
    assert.ok(!(await (await get('/sitemap.xml')).text()).includes(store+path+'</loc>'));
  }
});

test('sound collections share one published membership across catalog, sitemap and rendered pages',async()=>{
  const db=new Publications();
  await db.publish('',beatId,db.draft,125,null);
  const [sample]=await db.catalog();
  const beats=[[' Guitar ','Soulful',"90's"],['guitar','2000 R&B'],['guitar'],['GUITAR'],['soulful'],['soulful','guitar']].map((tags,i)=>({
    ...sample,id:crypto.randomUUID(),title:'Song '+i,tags,genre:i===2||i===3?'Afro Beats':'R&B Beats',status:i===5?'Draft':'Published'
  }));
  const app=createApp({publicationRepository:Object.assign(db,{catalog:async()=>beats})});
  const store='https://www.joeltracks.com';
  const get=(path:string)=>app.request(store+path,{}, {...env,APP_ORIGIN:store,
    storefrontTemplate:async()=>'<head><title>JT</title></head><main id="main" tabindex="-1"></main>'});
  const paths=['rnb-guitar-beats','afrobeats-guitar-beats','soulful-rnb-beats','90s-2000s-rnb-beats'];
  const xml=await (await get('/sitemap.xml')).text();
  const catalog=await (await get('/api/catalog')).json();
  assert.equal(catalog.typePages.length,4);
  for(const [i,slug] of paths.entries()){
    const path='/beats/'+slug;
    const page=catalog.typePages.find((c:{path:string})=>c.path===path);
    const expected=[[0,1],[2,3],[0,4],[0,1]][i];
    assert.deepEqual(page.ids,expected.map(j=>beats[j].id));
    assert.ok(xml.includes('<loc>'+store+path+'</loc>'));
    const response=await get(path);
    assert.equal(response.status,200);
    const html=await response.text();
    assert.ok(html.includes('rel="canonical" href="'+store+path+'"'));
    const schema=JSON.parse(html.match(/id="page-schema">(.+?)<\/script>/)![1]);
    assert.deepEqual(schema.mainEntity.itemListElement.map((item:{name:string})=>item.name),expected.map(j=>beats[j].title));
    assert.doesNotMatch(html,/Song 5/);
  }
  beats[0].status='Draft';
  assert.equal((await get('/beats/soulful-rnb-beats')).status,404);
  assert.doesNotMatch(await (await get('/sitemap.xml')).text(),/soulful-rnb-beats/);
});

test('public landing pages include real HTML, canonical links and only deliverable licenses',async()=>{
  const db=new Publications();
  const app=createApp({publicationRepository:db});
  const store='https://www.joeltracks.com';
  const template=await (await import('node:fs/promises')).readFile('index.html','utf8');
  const get=(path:string,origin=store)=>app.request(origin+path,{}, {...env,APP_ORIGIN:origin,storefrontTemplate:async()=>template});
  await db.publish('',beatId,db.draft,125,null);
  const path=(await (await get('/api/catalog')).json()).beats[0].seo.path;
  const response=await get(path);
  assert.equal(response.status,200);
  const html=await response.text();
  assert.match(html,/<h1>Real saved beat<\/h1>/);
  assert.match(html,/src="\/app.js/);
  assert.match(html,/R&amp;B Beats · 88 BPM/);
  assert.equal(html.match(/rel="canonical"/g)?.length,1);
  assert(html.includes('href="'+store+path+'"'));
  const schema=JSON.parse(html.match(/id="page-schema">(.+?)<\/script>/)![1]);
  assert.equal(schema['@type'],'Product');
  assert.deepEqual(schema.offers.map((o:{price:number})=>o.price),[50]);
  assert(!html.includes('private-original'));
  assert((await (await get('/rnb-beats')).text()).includes('href="'+path+'"'));
  assert(!(await (await get('/trap-beats')).text()).includes('href="'+path+'"'));
  assert.equal((await get(path,'https://studio.joeltracks.com')).status,404);
  assert.equal((await get('/beats/not-a-beat')).status,404);
  db.draft.title='New name </script><script>alert(1)</script> $&';
  await db.publish('',beatId,db.draft,125,db.published!.version);
  const moved=await get(path);
  assert.equal(moved.status,301);
  const updated=await (await get(moved.headers.get('location')!)).text();
  assert(!updated.includes('<script>alert(1)'));
  assert(updated.includes('New name &lt;/script&gt;'));
  await db.unpublish();
  assert.equal((await get(path)).status,404);
});

test('warm catalog checks the database revision before every reuse and respects unpublished beats',async()=>{
 const f=fixture();await publish(f);
 let version='one',reads=0,projections=0;
 const db:PublicationRepository=f.db;
 db.changed=async prior=>{
   if(prior===version)return null;
   reads++;
   const rows=await f.db.catalog();
   const title=rows[0]?.title;
   if(rows.length)Object.defineProperty(rows[0],'title',{enumerable:true,get(){projections++;return title;}});
   return {revision:version,rows,settings:null};
 };
 const read=async()=> (await f.app.fetch(req('/api/catalog'),{...env,VERCEL_HOSTED:true,SUPABASE_URL:'https://db.example'})).json();
 assert.equal((await read()).beats.length,1);
 const first=projections;
 assert.ok(first>0);
 assert.equal((await read()).beats.length,1);
 assert.equal(projections,first);
 assert.equal(reads,1);
 version='two';f.db.published=undefined;
 assert.equal((await read()).beats.length,0);
 assert.equal(reads,2);
});

test('verified publications precompute covers and old releases fill the private cache on demand',async()=>{
 const f=fixture();
 const cache=new Map<string,Uint8Array<ArrayBuffer>>();
 let conversions=0,reads=0;
 f.storage.readThumbnail=async key=>{reads++;return cache.get(key);};
 f.storage.saveThumbnail=async(key,image)=>{cache.set(key,new Uint8Array(image));};
 const bindings={...env,thumbnail:async()=>{conversions++;return new Uint8Array([1,2]);}};
 const response=await f.app.fetch(req('/api/seller/beats/'+beatId+'/publish',{}),bindings);
 assert.equal(response.status,200);
 assert.deepEqual([...cache.keys()],['beats/'+beatId+'/'+coverId]);
 const get=()=>f.app.fetch(req('/api/media/'+beatId+'/'+version+'/artwork?size=160'),bindings);
 const version=f.db.published!.version;
 assert.equal((await get()).status,200);
 assert.equal(conversions,1);
 cache.clear();
 assert.equal((await get()).status,200);
 assert.equal((await get()).status,200);
 assert.equal(conversions,2);
 const before=reads;
 f.db.published=undefined;
 assert.equal((await get()).status,404);
 assert.equal(reads,before);
});

test('thumbnail conversion only applies to valid published artwork with fallback',async()=>{
 const f=fixture();await publish(f);
 const path='/api/media/'+beatId+'/'+f.db.published!.version;
 let calls=0;
 const bindings={...env,thumbnail:async()=>{calls++;return new Uint8Array([1,2]);}};
 const get=(kind:string)=>f.app.fetch(req(path+'/'+kind+'?size=160'),bindings);
 const image=await get('artwork');
 assert.equal(image.headers.get('Content-Type'),'image/webp');
 assert.match(image.headers.get('Cache-Control')!,/public/);
 assert.equal((await get('preview')).status,302);
 assert.equal((await get('wav')).status,404);
 assert.equal((await f.app.fetch(req(path+'/artwork?size=160'),{...env,thumbnail:async()=>{throw Error()}})).status,302);
 f.db.published=undefined;
 assert.equal((await get('artwork')).status,404);
 assert.equal(calls,1);
});
