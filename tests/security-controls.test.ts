import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createApp} from '../server/app.ts';
import {challengeAction,verifyChallenge} from '../server/turnstile.ts';
import {responseSignal,securityAlert,SecurityAlert} from '../server/security-alerts.ts';
import {setErrorReporter} from '../server/report-error.ts';
import {filterError} from '../monitoring/privacy.ts';

const env={APP_ORIGIN:'https://joeltracks.vercel.app',TURNSTILE_SECRET:'fixture'};
const hostname='joeltracks.vercel.app';

test('verification requires exact hostname, action and success, fails closed on outage',async()=>{
  const verify=(result:unknown)=>verifyChallenge('fixture','token','offer',hostname,async()=>Response.json(result));
  for (const result of [{success:false},{success:true,hostname,action:'welcome'},
    {success:true,hostname:'localhost',action:'offer'},{success:true,hostname:hostname+'.example',action:'offer'}])
    assert.equal(await verify(result),'invalid');
  assert.equal(await verify({success:true,hostname,action:'offer'}),'valid');
  assert.equal(await verifyChallenge('fixture','x'.repeat(2049),'offer',hostname),'invalid');
  assert.equal(await verifyChallenge('fixture','token','offer',hostname,async()=>{throw Error();}),'unavailable');
});

test('five forms require fresh tokens before business logic, webhooks and downloads stay independent',async t=>{
  const app=createApp();
  const used=new Set<string>();
  const post=(path:string,token='')=>app.fetch(new Request(env.APP_ORIGIN+path,{method:'POST',
    headers:{Origin:env.APP_ORIGIN,'Content-Type':'application/json','X-JT-Turnstile':token},body:'{}'}),env);
  t.mock.method(globalThis,'fetch',async(url:string,init:RequestInit)=>{
    assert.equal(url,'https://challenges.cloudflare.com/turnstile/v0/siteverify');
    const body=init.body as URLSearchParams;
    assert.equal(body.get('secret'),'fixture');
    const action=body.get('response')!;
    const success=!used.has(action);
    used.add(action);
    return Response.json({success,hostname,action});
  });
  for(const path of ['/api/welcome-offer','/api/offers','/api/seller/login','/api/seller/recovery/request','/api/access/request']){
    const action=challengeAction(path)!;
    assert.ok(action);
    assert.equal((await post(path)).status,403);
    assert.notEqual((await post(path,action)).status,403);
    assert.equal((await post(path,action)).status,403);
  }
  assert.equal(used.size,5);
  for(const path of ['/api/webhooks/paystack','/api/webhooks/paypal','/api/access/exchange','/api/payment-attempts','/api/access/order'])
    assert.equal(challengeAction(path),undefined);
});

test('security alerts group repeated denials without identity or payment metadata',()=>{
  assert.equal(responseSignal('/api/webhooks/paystack',401),'webhook_signature');
  assert.equal(responseSignal('/api/webhooks/paystack',200),undefined);
  assert.equal(responseSignal('/api/seller/login',429),'seller_limit');
  assert.equal(responseSignal('/api/quotes',429),'checkout_limit');
  const alerts:unknown[]=[];
  setErrorReporter(e=>alerts.push(e));
  try { securityAlert('seller_limit');securityAlert('seller_limit'); }
  finally {setErrorReporter(()=>{});}
  assert.equal(alerts.length,1);
  assert.ok(alerts[0] instanceof SecurityAlert);
  const event=filterError({type:undefined,request:{url:'private'},exception:{values:[{value:'private'}]}},alerts[0].signal);
  assert.equal(event?.tags?.jt_security,'true');
  assert.ok(!JSON.stringify(event).includes('private'));
});

test('CSP retains the challenge frame and discards sensitive report details',async t=>{
  const headers=JSON.parse(await readFile('vercel.json','utf8')).headers[0].headers;
  const policy=headers.find((h:{key:string})=>h.key==='Content-Security-Policy').value;
  assert.match(policy,/frame-src https:\/\/challenges.cloudflare.com/);
  assert.match(policy,/object-src 'none'/);
  const warnings=t.mock.method(console,'warn',()=>{});
  const response=await createApp().fetch(new Request(env.APP_ORIGIN+'/api/csp-report',{method:'POST',
    headers:{'Content-Type':'application/csp-report'},body:JSON.stringify({'csp-report':{'effective-directive':'script-src','document-uri':'private'}})}),env);
  assert.equal(response.status,204);
  assert.deepEqual(warnings.mock.calls[0].arguments,[JSON.stringify({event:'csp_violation',directive:'script-src'})]);
});
