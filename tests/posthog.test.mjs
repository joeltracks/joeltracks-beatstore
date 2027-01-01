import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';

const source=await readFile(new URL('../monitoring/analytics-load.js',import.meta.url),'utf8');
const sdk=await readFile(new URL('../monitoring/posthog.js',import.meta.url),'utf8');

function setup(search=''){
  const events=[], storage=new Map(), document=new EventTarget();
  let config, granted=false, recording=false;
  document.querySelector=()=>null;
  document.getElementById=()=>null;
  const context=vm.createContext({
    document,window:new EventTarget(),URLSearchParams,URL,cartRows:()=>[{}],
    location:new URL('https://example.test/'+search+'#store'),
    hasOptionalCookieConsent:()=>granted,
    sessionStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},
    JT_PH_ENV:'local',JT_PH_TOKEN:'test',JT_PH_HOST:'https://example.test',
    posthog:{
      get_distinct_id:()=> 'visitor', get_session_id:()=> 'session',
      init(_,options){config=options;},set_config(){},has_opted_out_capturing:()=>false,
      startSessionRecording(){recording=true;},stopSessionRecording(){recording=false;},opt_out_capturing(){},
      capture(event,properties){
        const result=config.before_send({event,properties:{...properties,email:'secret',$current_url:'secret'}});
        if(result)events.push(result);
      }
    }
  });
  vm.runInContext(sdk.replace(/^import .*;/,'').replace('export function start','function start'),context);
  vm.runInContext(source.replace("import('./jt-analytics.js')","Promise.resolve({start})"),context);
  return {context,events,storage,recording:()=>recording,loaded:()=>!!config,
    async visit(hash,consent=true){
      context.location.hash=hash;
      granted=consent;
      document.dispatchEvent(new Event('jt:render'));
      await new Promise(resolve=>setImmediate(resolve));
    }};
}
const promoId='519b92f5-7c1a-4316-a5c0-6631c24c3fb2';
const promoPath='/beats/all-day-rnb-beats-UZuS9XwaQxalwGYxwkw_sg';
const promoQuery='?utm_medium=organic_social&utm_source=youtube&utm_content=prompt&utm_campaign=jt_'+promoId.replaceAll('-','');
function promoSetup(query=promoQuery){
  const s=setup();
  s.context.location=new URL('https://www.joeltracks.com'+promoPath+query);
  s.context.tracks=[{id:promoId,status:'Published',seo:{path:promoPath}}];
  s.context.typePages=[{path:'/beats/rnb-90-100-bpm'}];
  s.context.collectionName=()=>s.context.location.pathname==='/beats'?'All beats':null;
  return s;
}
test('direct social landings use a public beat ID, deduplicate renders and retain the campaign through a cart add',async()=>{
  const s=promoSetup(promoQuery+'&email=private@example.org');
  let reads=0;
  s.context.collectionName=()=>{reads++;return null;};
  s.context.document.dispatchEvent(new Event('jt:cookie-consent'));
  assert.equal(reads,0);
  await s.visit('',false);
  assert.equal(s.loaded(),false);
  await s.visit('');
  await s.visit('');
  assert.equal(s.recording(),false);
  assert.equal(s.events.length,1);
  assert.equal(s.events[0].properties.beat_id,promoId);
  s.context.jtEvent('beat_played',{beat_id:promoId});
  s.context.location=new URL('https://www.joeltracks.com/#cart');
  await s.visit('cart');
  s.context.jtEvent('beat_added_to_cart',{beat_id:promoId});
  for(const {properties:p} of s.events){
    assert.equal(p.utm_source,'youtube');
    assert.equal(p.utm_medium,'organic_social');
    assert.equal(p.utm_content,'prompt');
    assert.equal(p.utm_campaign,'jt_'+promoId.replaceAll('-',''));
  }
  assert.doesNotMatch(JSON.stringify(s.events),/private|all-day|\?utm/);
  await s.visit('cart',false);
  await s.visit('cart');
  assert.equal(s.events.at(-1).properties.utm_source,undefined);
});
test('catalog paths have distinct views and unknown, private, internal and studio URLs are excluded',async()=>{
  const s=promoSetup();
  for(const path of ['/beats/unpublished','/access','/api/seller/beats','/studio']){
    s.context.location.pathname=path;
    await s.visit('');
  }
  s.context.location.pathname=promoPath;
  await s.visit('offer=private');
  s.context.location.hostname='studio.joeltracks.com';
  await s.visit('');
  assert.equal(s.loaded(),false);
  s.context.location.hostname='www.joeltracks.com';
  for(const path of ['/beats','/beats/rnb-90-100-bpm',promoPath]){
    s.context.location.pathname=path;
    await s.visit('');
  }
  assert.deepEqual(s.events.map(e=>e.properties.collection),['beats','rnb-90-100-bpm',undefined]);
  assert.equal(s.events.at(-1).properties.beat_id,promoId);
  assert.equal(s.events.at(-1).properties.utm_campaign,undefined);
  const qa=setup('?jt_internal=1');
  qa.context.location.pathname='/beats';
  qa.context.collectionName=()=> 'All beats';
  await qa.visit('');
  assert.equal(qa.loaded(),false);
});
test('campaign values must match the promoted beat and approved source and content',async()=>{
  for(const query of [promoQuery.replace('youtube','private'),promoQuery.replace('prompt','private'),promoQuery.replace('519b','0000')]){
    const s=promoSetup(query);
    await s.visit('');
    assert.equal(s.events[0].properties.utm_source,undefined);
  }
});
test('consent gates SDK load and replay stays off private pages',async()=>{
  const s=setup();
  await s.visit('store',false);
  assert.equal(s.loaded(),false);
  await s.visit('studio');
  assert.equal(s.loaded(),false);
  await s.visit('store');
  assert.equal(s.recording(),true);
  await s.visit('store');
  assert.equal(s.events.length,1);
  await s.visit('checkout');
  assert.equal(s.recording(),false);
  await s.visit('offer=secret');
  s.context.jtEvent('private');
  await s.visit('store',false);
  s.context.jtEvent('denied');
  assert.deepEqual(s.events.map(e=>e.event),['$pageview','$pageview','checkout_started']);
  assert.ok(!JSON.stringify(s.events).includes('secret'));
});
test('live Paystack returns leave completion and redemption to the server',async()=>{
  const s=setup();
  await s.visit('checkout',false);
  assert.equal(s.context.jtAttribution(),undefined);
  await s.visit('checkout');
  assert.equal(s.context.jtAttribution().session,'session');
  s.context.jtPayment('private',{items:[{tierId:'basic'}],welcomeDiscountCents:1250},true);
  s.context.jtPaid('private');
  assert.equal(s.events.at(-1).event,'payment_started');
  assert.equal(s.storage.size,0);
});
test('only the matching paid return counts a purchase and coupon redemption once',async()=>{
  const s=setup();
  await s.visit('checkout');
  s.context.jtPayment('secret',{items:[{tierId:'basic'}],fx:{welcomeDiscountCents:1250}});
  s.context.jtPaid('different');
  assert.equal(s.events.at(-1).event,'payment_started');
  s.context.jtPaid('secret');
  s.context.jtPaid('secret');
  assert.deepEqual(s.events.slice(3).map(e=>e.event),['purchase_completed','welcome_coupon_redeemed']);
  assert.equal(s.storage.size,0);
  assert.ok(!JSON.stringify(s.events).includes('secret'));
});

test('internal QA tabs never load PostHog or attribute checkout',async()=>{
  const s=setup('?jt_internal=1');
  await s.visit('store');
  await s.visit('checkout');
  s.context.jtEvent('player_license_clicked');
  assert.equal(s.loaded(),false);
  assert.equal(s.context.jtAttribution(),undefined);
  assert.equal(s.events.length,0);
});
test('license and bulk analytics allow safe product fields only',async()=>{
  const s=setup();
  await s.visit('store');
  s.context.jtEvent('license_tier_selected',{tier:'premium',source:'player',couponCode:'private'});
  s.context.jtEvent('bulk_discount_unlocked',{discount_rate:15,item_count:2});
  assert.equal(s.events.at(-2).properties.source,'player');
  assert.equal(s.events.at(-1).properties.discount_rate,15);
  assert.equal(s.events.at(-2).properties.couponCode,undefined);
});
