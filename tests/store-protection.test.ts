import {test} from 'node:test';
import assert from 'node:assert/strict';
import {cleanPublicURL,groupFor,limits,protectStore} from '../server/store-protection.ts';
import {storefrontOrigin as site,studioOrigin as studio,originalOrigin} from '../server/domains.ts';

const normal={dbHigh:false,emailHigh:false,alert:0};
const request=(path:string,method='GET',host=site,ip='192.0.2.1')=>new Request(host+path,{method,headers:{'x-vercel-forwarded-for':ip}});
const artwork='/api/media/10000000-0000-4000-8000-000000000001/10000000-0000-4000-8000-000000000002/artwork';
const ok=async()=>new Response('ok');
test('canonicalizes public cache noise while preserving attribution and image variants',()=>{
 for(const host of [site,originalOrigin]){
  const clean=(path:string)=>cleanPublicURL(new URL(host+path));
  assert.equal(clean('/beats/taste?v=1&utm_source=artist&fbclid=a'),host+'/beats/taste?utm_source=artist&fbclid=a');
  assert.equal(clean(artwork+'?size=160&v=x'),host+artwork+'?size=160');
  assert.equal(clean(artwork+'?size=160&size=999'),host+artwork+'?size=160');
  assert.equal(clean('/beats/taste?slug=taste'),undefined);
  assert.equal(clean(artwork+'?size=160&path=media/a/b/artwork'),undefined);
  assert.equal(clean(artwork+'?path[]=media&size=160'),undefined);
  assert.equal(clean('/trap-beats?v=1'),host+'/trap-beats');
  for(const path of ['/beats?utm_source=x','/?beat=abc','/app.js?v=1','/access?token=x','/api/payment-attempts/callback?reference=abc','/api/access/order?x=a','/api/media/a/b/preview?x=2'])assert.equal(clean(path),undefined);
 }
});
test('normal browsing, audio, artwork and independent visitors have separate refilling buckets',async()=>{
 let time=1,requests=0;
 const counts:unknown[]=[];
 const handle=protectStore(async()=>{requests++;return ok();},async batch=>{counts.push(batch);return normal;},()=>time);
 for(let i=0;i<limits.catalog;i++)assert.equal((await handle(request('/api/catalog'))).status,200);
 time+=100;
 const blocked=await handle(request('/beats'));
 assert.equal(blocked.status,429);
 assert.ok(blocked.headers.get('retry-after'));
 assert.equal(requests,limits.catalog);
 assert.equal((await handle(request('/beats','GET',site,'192.0.2.2'))).status,200);
 assert.equal((await handle(request(artwork))).status,200);
 assert.equal((await handle(request(artwork.replace('artwork','preview')))).status,200);
 time+=60000;
 assert.equal((await handle(request('/beats'))).status,200);
 assert.deepEqual(counts,[{},{catalog:1}]);
});
test('pressure defers only optional writes and new campaigns, and automatically recovers',async()=>{
 let time=1,critical=true;
 const handle=protectStore(ok,async()=>({...normal,dbHigh:critical}),()=>time);
 assert.equal((await handle(request('/api/preview-listening','POST'))).status,204);
 assert.equal((await handle(request('/api/seller/audience/start','POST',studio))).status,503);
 const paths=['/api/payment-attempts/callback','/api/webhooks/paystack','/api/quotes','/api/internal/cart-reminder','/api/internal/purchase-delivery','/api/access/exchange','/api/seller/beats/id/uploads','/api/seller/audience/next','/api/seller/login','/api/access/order','/api/checkout/config'];
 for(const path of paths)for(const method of ['GET','POST']){
   assert.equal(groupFor(path,method),undefined);
   assert.equal((await handle(request(path,method,path.startsWith('/api/seller/')?studio:originalOrigin))).status,200);
 }
 critical=false;time+=301000;
 assert.equal((await handle(request('/api/seller/audience/start','POST',studio))).status,200);
});
test('monitoring failure does not interrupt browsing or send private parameters',async()=>{
 const handle=protectStore(ok,async()=>{throw Error('offline');});
 assert.equal((await handle(request('/api/catalog'))).status,200);
 assert.equal((await handle(request('/api/offers','POST'))).status,200);
 assert.equal((await handle(request('/api/access/request','POST'))).status,200);
 assert.equal(groupFor('/api/cart-reminders/restore','POST'),undefined);
 assert.equal(groupFor('/api/welcome-offer/confirm','POST'),undefined);
 assert.equal(groupFor('/api/welcome-offer','POST'),'forms');
});
test('repeated form submissions slow down without affecting checkout or authentication',async()=>{
 const handle=protectStore(ok,async()=>normal,()=>100);
 for(let i=0;i<limits.forms;i++)await handle(request('/api/offers','POST'));
 assert.equal((await handle(request('/api/offers','POST'))).status,429);
 assert.equal((await handle(request('/api/quotes','POST'))).status,200);
 assert.equal((await handle(request('/api/seller/verify','POST',studio))).status,200);
});

test('receipt budget does not pause analytics, payment or campaigns already in progress',async()=>{
 const handle=protectStore(ok,async()=>({...normal,emailHigh:true}));
 assert.equal((await handle(request('/api/seller/audience/start','POST',studio))).status,503);
 assert.equal((await handle(request('/api/seller/audience/next','POST',studio))).status,200);
 assert.equal((await handle(request('/api/preview-listening','POST'))).status,200);
 assert.equal((await handle(request('/api/webhooks/paystack','POST'))).status,200);
});
test('only summary counts are sent to the monitor, never IPs, links or form data',async()=>{
 const batches:unknown[]=[];
 const handle=protectStore(async()=>new Response(null,{status:401}),async counts=>{batches.push(counts);return normal;});
 assert.equal((await handle(request('/api/webhooks/paystack','POST'))).status,401);
 assert.deepEqual(batches,[{payment:1}]);
});
