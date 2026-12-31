import test from 'node:test';
import assert from 'node:assert/strict';
import {createApp,type Bindings} from '../server/app.ts';
import {hash,seal} from '../server/security.ts';
import type {DashboardRepository} from '../server/dashboard.ts';
import {validateLicense,validateOffer} from '../server/dashboard.ts';
import {initialLicenseSettings} from '../server/license-defaults.ts';
import type {SellerAuth,SellerRepository} from '../server/seller-auth.ts';
const id='10000000-0000-4000-8000-000000000001';
const env:Bindings={APP_ORIGIN:'https://store.example',SELLER_SESSION_SECRET:'dashboard-test-secret'.repeat(4)};
const token='d'.repeat(64),cookie='__Host-jt-seller='+token,ownerHash=await hash(token),payload=await seal(env.SELLER_SESSION_SECRET!,{accessToken:'test',refreshToken:'test'});
import type {TransactionalEmail} from '../server/resend.ts';
const proposal={beatId:id,artist:'Artist',email:'private@example.test',price:200,publishing:50,master:80,terms:'Discuss release plans'};
const sampleDemand={totals:{searches:5,noResults:2,tags:1},queries:[{term:'warm',count:3}],missing:[{term:'ambient',count:2}],tags:[{term:'dark',count:1}]};
function fixture(offerMail?:(message:TransactionalEmail)=>Promise<string>){
 const saved={...proposal,id,reference:'JT-OFFER-TEST',title:'Stylish',revision:1,status:'Offer received'};
 let mfa=true;const writes:unknown[][]=[];
 const auth:SellerAuth={async login(){throw Error('unused');},async inspect(tokens){return {tokens,identity:{id:'owner',email:'joeltracks2000@gmail.com',confirmed:true,aal:mfa?'aal2':'aal1',authSessionId:'session'},factors:[{id:'factor',verified:true}]};},async enroll(){throw Error('unused');},async verify(){throw Error('unused');},async logout(){}};
 const sessions:SellerRepository={async rate(){return true;},async create(){return true;},async acquire(h){return h===ownerHash?{payload,userId:'owner',authSessionId:'session',mfa}:null;},async save(){return true;},async revoke(){},async overview(){return {paidOrders:0,revenueCents:0,pendingOrders:0,recentOrders:[]};}};
 const db:DashboardRepository={async data(){return {offers:[saved],catalog:[{id,publicationVersion:id,fileAvailability:{mp3:true,wav:true,stems:false}}]};},async settings(){return {licenses:initialLicenseSettings,feature:{beatId:'',label:'Featured beat',version:1}};},async saveSetting(...args){writes.push(args);return {version:2};},async createOffer(...args){writes.push(args);return {reference:'JT-OFFER-TEST'};},async reviewProposal(tokenHash,accept){writes.push([tokenHash,accept]);return {accepted:accept};},async beatTitle(){return 'Stylish';},async updateOffer(...args){writes.push(args);Object.assign(saved,args[2]);return {revision:++saved.revision,agreement:[saved.price.toFixed(2),saved.publishing+'%',saved.terms].join(' ')};},async seen(...args){writes.push(args);},async event(...args){writes.push(args);}};
 const demand:unknown[][]=[];
 db.recordSearchDemand=async event=>{demand.push([event]);};
 db.searchDemand=async (...args)=>{demand.push(args);return sampleDemand;};
 db.capacity=async h=>{assert.equal(h,ownerHash);return {queued:1};};
 db.previewListening=async event=>{demand.push([event]);};
 db.beatTrends=async (...args)=>{demand.push(args);return {rows:[]};};
 return {app:createApp({offerMail,sellerAuth:auth,sellerRepository:sessions,dashboardRepository:db}),writes,demand,setMfa:(v:boolean)=>mfa=v};
}
const request=(path:string,body?:unknown,session=cookie,origin=env.APP_ORIGIN)=>new Request(env.APP_ORIGIN+path,{method:body===undefined?'GET':'POST',headers:{Cookie:session,...(body===undefined?{}:{Origin:origin,'Content-Type':'application/json'})},body:body===undefined?undefined:JSON.stringify(body)});
test('usage requires the seller session and MFA and never caches private data',async()=>{
 const f=fixture(),path='/api/seller/capacity';
 assert.equal((await f.app.fetch(request(path,undefined,''),env)).status,401);
 f.setMfa(false);assert.equal((await f.app.fetch(request(path),env)).status,403);
 f.setMfa(true);
 const response=await f.app.fetch(request(path),env);
 assert.match(response.headers.get('Cache-Control')!,/no-store/);
 assert.deepEqual(await response.json(),{queued:1});
});
test('restored management requires owner MFA and same-origin writes',async()=>{
 const f=fixture();assert.equal((await f.app.fetch(request('/api/seller/dashboard',undefined,''),env)).status,401);
 f.setMfa(false);assert.equal((await f.app.fetch(request('/api/seller/dashboard'),env)).status,403);f.setMfa(true);
 assert.equal((await f.app.fetch(request('/api/seller/dashboard'),env)).status,200);
 for(const path of ['/api/seller/settings/feature','/api/seller/seen','/api/seller/offers/'+id]){
  assert.equal((await f.app.fetch(request(path,{},''),env)).status,401);
  assert.equal((await f.app.fetch(request(path,{},cookie,'https://evil.example'),env)).status,403);
 }assert.equal(f.writes.length,0);
});
test('long license text can save through protected settings while other endpoints retain small limits',async()=>{
 const f=fixture(),body={...initialLicenseSettings.basic,version:1,terms:'Approved terms '.repeat(260)};
 const response=await f.app.fetch(request('/api/seller/settings/license',body),env);assert.equal(response.status,200);assert.equal((await response.json()).version,2);
 assert.equal(f.writes[0][0],ownerHash);assert.equal(f.writes[0][1],'license.basic');
 assert.equal((await f.app.fetch(request('/api/seller/seen',{kind:'offers',extra:'x'.repeat(5000)}),env)).status,413);
 assert.equal((await f.app.fetch(request('/api/seller/settings/license',{...body,price:-1}),env)).status,400);
 assert.equal((await f.app.fetch(request('/api/seller/settings/license',{...body,version:0}),env)).status,400);
});
test('public offers return a reference without exposing inbox records or creating payments',async()=>{
 const f=fixture(),offer={beatId:id,artist:'Artist',email:'ARTIST@example.test',price:200,publishing:0,master:80};
 const response=await f.app.fetch(request('/api/offers',offer,''),env);assert.equal(response.status,200);assert.deepEqual(await response.json(),{reference:'JT-OFFER-TEST'});
 assert.equal((f.writes[0][0] as {email:string}).email,'artist@example.test');assert.notEqual(f.writes[0][1],offer.email);
 assert.equal((f.writes[0][0] as {publishing:number}).publishing,0);
 assert.equal((f.writes[0][0] as {terms:string}).terms,'');
 assert.equal((await f.app.fetch(request('/api/offers',{...offer,publishing:null},''),env)).status,400);
 assert.equal((await f.app.fetch(request('/api/offers',{...offer,master:undefined},''),env)).status,400);
 assert.equal((await f.app.fetch(request('/api/offers',{...offer,master:101},''),env)).status,400);
 assert.equal((await f.app.fetch(request('/api/checkout',{},''),env)).status,503);
 assert.equal((await f.app.fetch(request('/api/seller/seen',{kind:'offers'}),env)).status,200);
});
test('activity recording requires current consent and accepts only typed UUID events',async()=>{
 const f=fixture(),event={id,beatId:id,kind:'play'};
 const activity=(data:unknown,choice:string)=>f.app.fetch(request('/api/activity',data,choice),env);
 for (const choice of ['', '__Host-jt-cookie-choice=v1.denied', '__Host-jt-cookie-choice=v0.granted']) {
  assert.equal((await activity(event,choice)).status,204);
 }
 assert.equal(f.writes.length,0);
 const granted='__Host-jt-cookie-choice=v2.granted';
 assert.equal((await activity(event,granted)).status,204);
 assert.deepEqual(f.writes[0],[id,id,'play']);
 assert.equal((await activity({...event,kind:'sale'},granted)).status,400);
 assert.equal((await activity({...event,id:'bad'},granted)).status,400);
});
test('search demand records normalized consented events and filters contact information',async()=>{
 const f=fixture(),event={id,kind:'search',term:'  Neo   SOUL ',genre:'rnb',noResults:true};
 const post=(data:unknown,choice:string,origin=env.APP_ORIGIN)=>f.app.fetch(request('/api/search-demand',data,choice,origin),env);
 for(const choice of ['', '__Host-jt-cookie-choice=v1.denied','__Host-jt-cookie-choice=v0.granted'])assert.equal((await post(event,choice)).status,204);
 assert.equal(f.demand.length,0);
 const granted='__Host-jt-cookie-choice=v2.granted';
 assert.equal((await post(event,granted,'https://outside.example')).status,403);
 for(const term of ['person@example.test','https://example.test','+254 712 345 678','1234 5678','a'.repeat(80)])assert.equal((await post({...event,term},granted)).status,204);
 assert.equal(f.demand.length,0);
 assert.equal((await post({...event,genre:'unknown'},granted)).status,400);
 assert.equal((await post({...event,noResults:'true'},granted)).status,400);
 assert.equal((await post(event,granted)).status,204);
 assert.equal((await post({...event,kind:'tag',term:'#808'},granted)).status,204);
 assert.deepEqual(f.demand,[[{...event,term:'neo soul'}],[{...event,kind:'tag',term:'808',noResults:false}]]);
});
test('search demand reports require a verified seller and validate report filters',async()=>{
 const f=fixture(),path='/api/seller/search-demand';
 assert.equal((await f.app.fetch(request(path,undefined,''),env)).status,401);
 f.setMfa(false);assert.equal((await f.app.fetch(request(path),env)).status,403);f.setMfa(true);
 assert.equal((await f.app.fetch(request(path+'?days=365'),env)).status,400);
 assert.equal((await f.app.fetch(request(path+'?genre=unknown'),env)).status,400);
 const response=await f.app.fetch(request(path+'?days=7&genre=afro'),env);
 assert.equal(response.status,200);
 assert.equal(response.headers.get('Cache-Control'),'private, no-store');
 assert.deepEqual(await response.json(),sampleDemand);
 assert.deepEqual(f.demand,[[ownerHash,7,'afro']]);
});
test('listening milestones require consent and beat trend reports require seller MFA',async()=>{
 const f=fixture(),event={id,beatId:id,reached30:true,completed:false};
 const post=(data:unknown,choice:string)=>f.app.fetch(request('/api/preview-listening',data,choice),env);
 assert.equal((await post(event,'')).status,204);
 assert.equal((await post(event,'__Host-jt-cookie-choice=v1.denied')).status,204);
 const granted='__Host-jt-cookie-choice=v2.granted';
 assert.equal((await post({...event,completed:'false'},granted)).status,400);
 assert.equal((await post({...event,beatId:'unknown'},granted)).status,400);
 assert.equal(f.demand.length,0);
 assert.equal((await post(event,granted)).status,204);
 const path='/api/seller/beat-trends';
 assert.equal((await f.app.fetch(request(path,undefined,''),env)).status,401);
 f.setMfa(false);assert.equal((await f.app.fetch(request(path),env)).status,403);f.setMfa(true);
 assert.equal((await f.app.fetch(request(path+'?days=45'),env)).status,400);
 assert.equal((await f.app.fetch(request(path+'?beat=unknown'),env)).status,400);
 const response=await f.app.fetch(request(path+'?days=7&beat='+id),env);
 assert.equal(response.status,200);
 assert.equal(response.headers.get('Cache-Control'),'private, no-store');
 assert.deepEqual(f.demand,[[event],[ownerHash,7,id]]);
});
test('license validation retains approved file packages and rejects invalid shares or delivery',()=>{
 for(const tier of Object.values(initialLicenseSettings)){
  const value=validateLicense({...tier,version:1});assert.equal(value.grant,tier.grant);assert.deepEqual(value.delivery,tier.delivery);
 }
 assert.throws(()=>validateLicense({...initialLicenseSettings.basic,version:1,publishing:101}));
 assert.throws(()=>validateLicense({...initialLicenseSettings.basic,version:1,delivery:[]}));
 assert.throws(()=>validateOffer({beatId:id,artist:'A',email:'bad',price:50,publishing:50,master:80,terms:''}),/valid email/);
});

test('custom licenses notify the owner and accept only stored terms once',async()=>{
 const mail:TransactionalEmail[]=[];
 const f=fixture(async message=>{mail.push(message);return 'queued';});
 const post=(body:object)=>f.app.fetch(request('/api/seller/offers/'+id,body),env);
 assert.equal((await f.app.fetch(request('/api/offers',{...proposal,email:'a@example.org,b@example.org'},''),env)).status,400);
 assert.equal(mail.length,0);
 const response=await f.app.fetch(request('/api/offers',proposal,''),env);
 assert.deepEqual(await response.json(),{reference:'JT-OFFER-TEST'});
 assert.equal(mail[0].to,'joeltracks2000@gmail.com');
 for(const field of [proposal.artist,proposal.email,proposal.terms,'Stylish','200.00','80%','/#studio-offers'])assert.ok(mail[0].text.includes(field));
 const body={decision:'accept',revision:1,email:'other@example.test',price:1,publishing:50,terms:'Full contract',delivery:['mp3'],publicationVersion:id};
 assert.deepEqual(await (await post(body)).json(),{status:'Counter offered',revision:2,delivery:'submitted'});
 assert.equal(mail[1].to,proposal.email);
 assert.match(mail[1].text,/200.00/);
 assert.equal((await post(body)).status,409);
 const token=mail[1].text.match(/https:\/\/store\.example\/#offer=([a-f0-9]{64})/)?.[1];
 assert.ok(token);
 assert.equal((f.writes[1][2] as {tokenHash:string}).tokenHash,await hash(token));
 for(const accept of [false,true]){
   const response=await f.app.fetch(request('/api/offers/review',{token,accept},''),env);
   assert.deepEqual(await response.json(),{accepted:accept});
   assert.deepEqual(f.writes.at(-1),[await hash(token),accept]);
 }
 assert.equal(mail.length,2);
});
test('counterproposals require available files, splits and full terms',async()=>{
 const mail:TransactionalEmail[]=[];
 const f=fixture(async message=>{mail.push(message);return 'queued';});
 const post=(body:object)=>f.app.fetch(request('/api/seller/offers/'+id,body),env);
 const body={...proposal,publishing:null,revision:1,decision:'counter',delivery:['mp3'],publicationVersion:id};
 assert.equal((await post(body)).status,400);
 assert.equal((await post({...body,price:350,publishing:50,terms:'New terms'})).status,200);
 assert.match(mail[0].text,/350.00[\s\S]*50%[\s\S]*New terms/);
 assert.equal((await post({...body,revision:2,publishing:50,delivery:['stems']})).status,409);
 assert.equal((await post({decision:'confirm',revision:2})).status,400);
 assert.equal((await post({...body,revision:2,publishing:50,terms:' '})).status,400);
 assert.equal(mail.length,1);
});
test('Gmail errors preserve submitted offers and report uncertain decisions without retries',async()=>{
 const f=fixture(async()=>{throw Error('timeout');});
 assert.equal((await f.app.fetch(request('/api/offers',proposal,''),env)).status,200);
 const res=await f.app.fetch(request('/api/seller/offers/'+id,{decision:'decline',revision:1}),env);
 assert.deepEqual(await res.json(),{revision:2,status:'Declined',delivery:'unconfirmed'});
 assert.equal(f.writes.length,2);
});

test('seller can save spotlight choices for published beats and clear a slot',async()=>{
 const f=fixture();
 const path='/api/seller/settings/feature';
 const data={beatId:id,topPlayedId:id,bestSellerId:'',label:'Featured beat',version:1};
 const response=await f.app.fetch(request(path,data),env);
 assert.equal(response.status,200);
 assert.deepEqual(f.writes[0],[ownerHash,'feature',{beatId:id,topPlayedId:id,bestSellerId:'',label:'Featured beat'},1]);
 const bad=await f.app.fetch(request(path,{...data,bestSellerId:'10000000-0000-4000-8000-000000000002'}),env);
 assert.equal(bad.status,400);
 const invalid=await f.app.fetch(request(path,{...data,topPlayedId:'draft'}),env);
 assert.equal(invalid.status,400);
 assert.equal(f.writes.length,1);
});

test('analytics validates milestones and conversion flags',async()=>{
 const f=fixture(),grant='__Host-jt-cookie-choice=v2.granted';
 const depth={id,beatId:id,depth:3,reached30:true,completed:false};
 const search={id,kind:'search',term:'keys',genre:'all',noResults:false,played:true};
 for(const invalid of [5,-1,1.5,'1'])assert.equal((await f.app.fetch(request('/api/preview-listening',{...depth,depth:invalid},grant),env)).status,400);
 for(const invalid of [{kind:'tag'},{noResults:true},{played:1}])assert.equal((await f.app.fetch(request('/api/search-demand',{...search,...invalid},grant),env)).status,400);
 await f.app.fetch(request('/api/preview-listening',depth,grant),env);
 await f.app.fetch(request('/api/search-demand',search,grant),env);
 assert.deepEqual(f.demand,[[depth],[search]]);
});
