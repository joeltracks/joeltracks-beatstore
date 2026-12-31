import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sellerFetch } from '../server/seller-transport.ts';
import { reportError, setErrorReporter } from '../server/report-error.ts';
import { SecurityAlert } from '../server/security-alerts.ts';
import { filterError } from '../monitoring/privacy.ts';

const base='https://auth.example.test/auth/v1/';
const send=sellerFetch('test');
const post={method:'POST',body:'private'};
const password=base+'token?grant_type=password';
const disconnected=(code:string)=>new TypeError('private',{cause:{code}});

test('safe reads retry once and pre-connect password failures can recover',async t=>{
  const mock=t.mock.method(globalThis,'fetch',async()=>Response.json({ok:true}));
  mock.mock.mockImplementationOnce(async()=>new Response(null,{status:503}));
  assert.equal((await send(base+'user')).status,200);
  mock.mock.mockImplementationOnce(async()=>{throw disconnected('EAI_AGAIN');});
  assert.equal((await send(password,post)).status,200);
  assert.equal(mock.mock.callCount(),4);
});

test('retry budget, sanitized diagnostics and grouped production security alert',async t=>{
  const alerts:unknown[]=[];
  const saved=reportError;
  setErrorReporter(e=>alerts.push(e));
  t.after(()=>setErrorReporter(saved));
  const log=t.mock.method(console,'warn',()=>{});
  const mock=t.mock.method(globalThis,'fetch',async()=>{throw disconnected('ECONNRESET');});
  await assert.rejects(send(base+'user?private',{headers:{Authorization:'private'}}));
  assert.equal(mock.mock.callCount(),2);
  await assert.rejects(send(password,post));
  assert.equal(mock.mock.callCount(),3);
  assert.equal(alerts.length,1);
  assert.ok(alerts[0] instanceof SecurityAlert);
  const event=filterError({type:undefined,exception:{values:[{value:'private'}]}},alerts[0].signal);
  assert.equal(event?.tags?.jt_security,'true');
  assert.equal(event?.tags?.signal,'seller_auth_unavailable');
  const output=JSON.stringify(log.mock.calls.map(c=>c.arguments));
  assert.match(output,/ECONNRESET/);
  assert.doesNotMatch(output+JSON.stringify(event),/private/);
});

test('never replay OTP, refresh, password changes, invalid credentials or rate limits',async t=>{
  const mock=t.mock.method(globalThis,'fetch',async()=>{throw disconnected('EAI_AGAIN');});
  for(const path of ['verify','token?grant_type=refresh_token','factors/id/verify','user']){
    await assert.rejects(send(base+path,{...post,method:path==='user'?'PUT':'POST'}));
  }
  for(const status of [400,401,403,429,503]){
    mock.mock.mockImplementationOnce(async()=>new Response(null,{status}));
    assert.equal((await send(password,post)).status,status);
  }
  assert.equal(mock.mock.callCount(),9);
});
