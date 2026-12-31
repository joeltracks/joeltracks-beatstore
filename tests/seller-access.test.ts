import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp, type Bindings } from '../server/app.ts';
import { sellerEmail, SellerAuthError, RecoveryRejected, createSellerAuth, type SellerAuth, type SellerAuthState, type SellerRepository, type SellerSession } from '../server/seller-auth.ts';
import { createSellerRecovery } from '../server/seller-recovery.ts';
import { hash, randomToken, seal, unseal } from '../server/security.ts';
const env:Bindings={APP_ORIGIN:'https://store.example',SELLER_SESSION_SECRET:'test-only-seller-encryption-key-'.repeat(2)};
class Auth implements SellerAuth {
  verified=false;confirmed=true;email=sellerEmail;revoked=false;aal='aal1';elevatedLogin=false;
  state():SellerAuthState{return {tokens:{accessToken:'private-access-token',refreshToken:'private-refresh-token'},identity:{id:'owner',email:this.email,confirmed:this.confirmed,aal:this.aal,authSessionId:'upstream-session'},factors:this.verified?[{id:'factor-one',verified:true}]:[]};}
  async login(password:string){if(password!=='correct-password')throw new SellerAuthError('Bad password');const s=this.state();if(this.elevatedLogin)s.identity.aal='aal2';return s;}
  async inspect(tokens:SellerAuthState['tokens']){if(this.revoked)throw new SellerAuthError('Revoked');return {...this.state(),tokens};}
  async enroll(tokens:SellerAuthState['tokens']){return {state:{...this.state(),tokens},factorId:'factor-one',secret:'TESTONLYKEY',uri:'otpauth://totp/test?secret=TESTONLYKEY'};}
  async verify(tokens:SellerAuthState['tokens'],factorId:string,code:string){if(code!=='012345'||factorId!=='factor-one')throw new SellerAuthError('Invalid code');this.verified=true;this.aal='aal2';return {...this.state(),tokens};}
  async logout(){this.revoked=true;}
}
class Store implements SellerRepository {
  sessions=new Map<string,SellerSession&{lease?:string}>(); rates=new Map<string,number>();ownerEnabled=true;busy=false;overviewCalls=0;
  async rate(key:string,limit:number){const count=(this.rates.get(key)||0)+1;this.rates.set(key,count);return count<=limit;}
  async create(userId:string,authSessionId:string,key:string,payload:string,mfa:boolean,previous?:string){if(!this.ownerEnabled||userId!=='owner')return false;this.sessions.set(key,{userId,authSessionId,payload,mfa});if(previous)this.sessions.delete(previous);return true;}
  async acquire(key:string,lease:string){if(!this.ownerEnabled)return null;if(this.busy)return {busy:true as const};const row=this.sessions.get(key);if(row)row.lease=lease;return row||null;}
  async save(key:string,lease:string,payload:string){const row=this.sessions.get(key);if(!row||row.lease!==lease)return false;row.payload=payload;row.lease=undefined;return true;}
  async revoke(key:string){this.sessions.delete(key);}
  async overview(){this.overviewCalls++;return {paidOrders:0,revenueCents:0,pendingOrders:0,recentOrders:[]};}
}
function fixture(){const auth=new Auth(),db=new Store();return {auth,db,app:createApp({sellerAuth:auth,sellerRepository:db})};}
function request(path:string,body?:unknown,cookie='',origin=env.APP_ORIGIN){return new Request(env.APP_ORIGIN+'/api/seller/'+path,{method:body===undefined?'GET':'POST',headers:{Cookie:cookie,...(body===undefined?{}:{Origin:origin,'Content-Type':'application/json'})},body:body===undefined?undefined:JSON.stringify(body)});}
const cookieOf=(r:Response)=>r.headers.get('set-cookie')!.split(';')[0];
async function login(f:ReturnType<typeof fixture>){const response=await f.app.fetch(request('login',{password:'correct-password'}),env);assert.equal(response.status,200);return cookieOf(response);}
async function ready(f:ReturnType<typeof fixture>){f.auth.verified=true;const pre=await login(f);const response=await f.app.fetch(request('verify',{code:'012345'},pre),env);assert.equal(response.status,200);return cookieOf(response);}

test('verification outages deny access without deleting the cookie or renewing idle time',async t=>{
  const f=fixture(),cookie=await ready(f);
  const save=t.mock.method(f.db,'save');
  const inspect=t.mock.method(f.auth,'inspect',async()=>{throw Object.assign(new Error('offline'),{status:503});});
  const response=await f.app.fetch(request('overview',undefined,cookie),env);
  assert.equal(response.status,503);
  assert.equal(response.headers.get('retry-after'),'30');
  assert.equal(response.headers.get('set-cookie'),null);
  assert.equal(f.db.sessions.size,1);
  assert.equal(save.mock.callCount(),0);
  assert.equal(f.db.overviewCalls,0);
  inspect.mock.restore();
  assert.equal((await f.app.fetch(request('overview',undefined,cookie),env)).status,200);
  assert.equal(f.db.overviewCalls,1);
});

test('explicit logout still revokes the local session during an outage',async t=>{
  const f=fixture(),cookie=await ready(f);
  t.mock.method(f.auth,'inspect',async()=>{throw new TypeError('offline');});
  await f.app.fetch(request('logout',{},cookie),env);
  assert.equal(f.db.sessions.size,0);
});

test('unconfigured sign-in is closed and studio URL leads to the login UI',async()=>{
  const app=createApp();assert.equal((await app.fetch(request('login',{password:'anything'}),{APP_ORIGIN:env.APP_ORIGIN})).status,503);
  const page=await app.fetch(new Request(env.APP_ORIGIN+'/studio'),{APP_ORIGIN:env.APP_ORIGIN});assert.equal(page.status,303);assert.equal(page.headers.get('location'),'/#studio');
});
test('anonymous and forged cookies cannot read seller data',async()=>{
  const f=fixture();for(const cookie of ['', '__Host-jt-seller=forged', '__Host-jt-seller='+'a'.repeat(64)])assert.equal((await f.app.fetch(request('overview',undefined,cookie),env)).status,401);
  assert.equal(f.db.overviewCalls,0);
});
test('password alone cannot open private data; credentials are encrypted and never returned',async()=>{
  const f=fixture();const r=await f.app.fetch(request('login',{password:'correct-password'}),env);const cookie=cookieOf(r);
  assert.match(r.headers.get('set-cookie')!,/Max-Age=600(?:;|$)/);
  assert.match(r.headers.get('set-cookie')!,/HttpOnly/);assert.match(r.headers.get('set-cookie')!,/Secure/);assert.match(r.headers.get('set-cookie')!,/SameSite=Lax/);
  assert.match(r.headers.get('cache-control')!,/no-store/);assert.doesNotMatch(await r.text(),/private-access|private-refresh|correct-password/);
  const row=[...f.db.sessions.values()][0];assert(!row.payload.includes('private-access'));assert.equal((await unseal(env.SELLER_SESSION_SECRET!,row.payload)).refreshToken,'private-refresh-token');
  assert.equal((await f.app.fetch(request('overview',undefined,cookie),env)).status,403);assert.equal(f.db.overviewCalls,0);
});
test('unapproved and unconfirmed identities are denied even with a valid provider login',async()=>{
  for(const change of [(f:ReturnType<typeof fixture>)=>{f.auth.email='other@example.com';},(f:ReturnType<typeof fixture>)=>{f.auth.confirmed=false;},(f:ReturnType<typeof fixture>)=>{f.db.ownerEnabled=false;}]){
    const f=fixture();change(f);assert.notEqual((await f.app.fetch(request('login',{password:'correct-password'}),env)).status,200);assert.equal(f.db.sessions.size,0);
  }
});
test('first login can enroll TOTP and only a valid code rotates into dashboard access',async()=>{
  const f=fixture(),pre=await login(f);const setup=await f.app.fetch(request('enroll',{},pre),env);assert.equal(setup.status,200);assert.equal((await setup.json()).secret,'TESTONLYKEY');
  assert.equal((await f.app.fetch(request('verify',{code:'999999'},pre),env)).status,400);
  const checked=await f.app.fetch(request('verify',{code:'012345'},pre),env);assert.equal(checked.status,200);assert.match(checked.headers.get('set-cookie')!,/Max-Age=86400(?:;|$)/);
  const session=cookieOf(checked);assert.notEqual(session,pre);
  assert.equal((await f.app.fetch(request('overview',undefined,pre),env)).status,401);
  const view=await f.app.fetch(request('overview',undefined,session),env);assert.equal(view.status,200);assert.deepEqual(await view.json(),{paidOrders:0,revenueCents:0,pendingOrders:0,recentOrders:[]});
});
test('existing authenticator cannot be replaced at the password-only step',async()=>{
  const f=fixture();f.auth.verified=true;const cookie=await login(f);assert.equal((await f.app.fetch(request('enroll',{},cookie),env)).status,409);
});
test('provider elevated claims alone do not promote a password-only application session',async()=>{
  const f=fixture();f.auth.elevatedLogin=true;f.auth.aal='aal2';f.auth.verified=true;const cookie=await login(f);
  const state=await f.app.fetch(request('session',undefined,cookie),env);assert.equal((await state.json()).stage,'mfa');assert.equal((await f.app.fetch(request('overview',undefined,cookie),env)).status,403);
});
test('revocation, expiry and changed identity stop private access immediately',async()=>{
  for(const revoke of [(f:ReturnType<typeof fixture>)=>{f.auth.revoked=true;},(f:ReturnType<typeof fixture>)=>{f.db.sessions.clear();},(f:ReturnType<typeof fixture>)=>{f.db.ownerEnabled=false;},(f:ReturnType<typeof fixture>)=>{f.auth.email='other@example.com';}]){
    const f=fixture(),cookie=await ready(f);revoke(f);assert.equal((await f.app.fetch(request('overview',undefined,cookie),env)).status,401);assert.equal(f.db.overviewCalls,0);
  }
});
test('MFA removal or assurance downgrade blocks data even with a former full session',async()=>{
  for(const downgrade of [(f:ReturnType<typeof fixture>)=>{f.auth.verified=false;},(f:ReturnType<typeof fixture>)=>{f.auth.aal='aal1';}]){const f=fixture(),cookie=await ready(f);downgrade(f);assert.equal((await f.app.fetch(request('overview',undefined,cookie),env)).status,403);}
});
test('CSRF, oversized bodies and password guessing are rejected',async()=>{
  const f=fixture();assert.equal((await f.app.fetch(request('login',{password:'correct-password'},'','https://evil.example'),env)).status,403);
  assert.equal((await f.app.fetch(request('login',{password:'x'.repeat(5000)}),env)).status,413);
  for(let i=0;i<20;i++)assert.equal((await f.app.fetch(request('login',{password:'bad'}),env)).status,401);
  assert.equal((await f.app.fetch(request('login',{password:'correct-password'}),env)).status,429);
});
test('MFA guessing is rate-limited and stale cookie does not survive logout',async()=>{
  const f=fixture();f.auth.verified=true;const pre=await login(f);
  for(let i=0;i<10;i++)assert.equal((await f.app.fetch(request('verify',{code:'999999'},pre),env)).status,400);
  assert.equal((await f.app.fetch(request('verify',{code:'012345'},pre),env)).status,429);
  f.db.rates.clear();const full=await f.app.fetch(request('verify',{code:'012345'},pre),env),cookie=cookieOf(full);
  const logout=await f.app.fetch(request('logout',{},cookie),env);assert.equal(logout.status,200);assert.match(logout.headers.get('set-cookie')!,/Max-Age=0/);
  assert.equal((await f.app.fetch(request('overview',undefined,cookie),env)).status,401);
});
test('concurrent refresh lease returns a retryable response without changing the cookie',async()=>{
  const f=fixture(),cookie=await ready(f);f.db.busy=true;const r=await f.app.fetch(request('overview',undefined,cookie),env);assert.equal(r.status,409);assert.equal(r.headers.get('retry-after'),'1');assert.equal(r.headers.get('set-cookie'),null);
});


test('malformed JSON shapes cannot trigger login or MFA work',async()=>{
  const f=fixture(),cookie=await login(f);
  for(const value of [null,[],42]){
    assert.equal((await f.app.fetch(request('login',value),env)).status,400);
    assert.equal((await f.app.fetch(request('verify',value,cookie),env)).status,400);
  }
});

function resetFixture(beforeExchange=()=>{}) {
  const db = new Store(), auth = new Auth();
  auth.verified = true;
  let emailCode = '', consumed = false, password = '', sent = 0;
  const app = createApp({ sellerAuth: auth, sellerRepository: db, sellerRecovery: {
    async issue() { return { tokenHash: 'sensitive-supabase-token', userId: 'owner' }; },
    async send(mail) {
      assert.equal(mail.to, sellerEmail);
      assert.doesNotMatch(mail.text, /sensitive-supabase-token|private-access|private-refresh/);
      emailCode = mail.text.match(/\b\d{8}\b/)![0];
      sent++;
      return 'fake-message';
    },
    async exchange(token) {
      beforeExchange();
      if (consumed || token !== 'sensitive-supabase-token') throw new RecoveryRejected('expired');
      consumed = true;
      return auth.state().tokens;
    },
    async update(tokens, value) {
      assert.equal(auth.aal, 'aal2');
      assert.equal(tokens.accessToken, auth.state().tokens.accessToken);
      password = value;
      return true;
    }
  }});
  const post = (step:string, body:unknown, cookie='', origin=env.APP_ORIGIN) =>
    app.fetch(request('recovery/'+step,body,cookie,origin),env);
  const start = async () => {
    const response = await post('request', {email:'other@example.com'});
    assert.deepEqual(await response.json(),{stage:'recovery-code'});
    assert.match(response.headers.get('Set-Cookie')!, /HttpOnly.*Secure.*SameSite=Strict|Secure.*HttpOnly.*SameSite=Strict/);
    assert.doesNotMatch(cookieOf(response),new RegExp(emailCode+'|sensitive-supabase-token'));
    return cookieOf(response);
  };
  const verify = async () => {
    const proof = await start();
    const response = await post('check', {code:emailCode}, proof);
    assert.deepEqual(await response.json(),{stage:'recovery-password'});
    return cookieOf(response);
  };
  return { db,auth,app,post,start,verify,get code(){return emailCode;},get sent(){return sent;},get password(){return password;} };
}
const newCredentials = {password:'new-fake-password-123',code:'012345'};
test('recovery verifies both codes, respects the owner pin and cannot be used for dashboard access',async()=>{
  const f=resetFixture(),proof=await f.start();
  const resume=async(cookie:string)=>(await f.app.fetch(request('session',undefined,cookie),env)).json();
  assert.deepEqual(await resume(proof),{available:true,authenticated:false,stage:'recovery-code'});
  assert.equal((await f.post('check',{code:f.code})).status,401);
  const wrong=f.code==='00000000'?'99999999':'00000000';
  assert.equal((await f.post('check',{code:wrong},proof)).status,400);
  const check=await f.post('check',{code:f.code},proof);
  assert.equal(check.status,200);
  const grant=cookieOf(check);
  assert.deepEqual(await resume(grant),{available:true,authenticated:false,stage:'recovery-password'});
  assert.equal((await f.post('check',{code:f.code},proof)).status,401);
  assert.equal((await f.app.fetch(request('overview',undefined,grant.replace('-recovery','')),env)).status,401);
  assert.equal((await f.post('reset',{...newCredentials,password:'too-short'},grant)).status,400);
  assert.equal((await f.post('reset',{...newCredentials,code:'111111'},grant)).status,400);
  assert.equal(f.password,'');
  const changed=await f.post('reset',newCredentials,grant);
  assert.deepEqual(await changed.json(),{stage:'password',signedOut:true});
  assert.match(changed.headers.get('set-cookie')!,/Max-Age=0/);
  assert.equal(f.password,newCredentials.password);
  assert.equal(f.db.sessions.size,0);
  assert.equal((await f.post('reset',newCredentials,grant)).status,401);
});
test('email recovery fails closed on missing MFA, disabled owner and identity changes',async()=>{
  for(const change of ['unverified','disabled','wrong-email']){
    const f=resetFixture(),proof=await f.start();
    if(change==='unverified')f.auth.verified=false;
    if(change==='disabled')f.db.ownerEnabled=false;
    if(change==='wrong-email')f.auth.email='someone@example.org';
    assert.equal((await f.post('check',{code:f.code},proof)).status,403);
    assert.equal(f.db.sessions.size,0);
    assert.equal(f.password,'');
  }
});
test('expired email codes and cancelled, stale or busy reset grants cannot update passwords',async()=>{
  const f=resetFixture(),proof=await f.start();
  const invalid=await unseal(env.SELLER_SESSION_SECRET+':reset:'+f.code,decodeURIComponent(proof.split('=')[1]));
  invalid.expires=Date.now()-1;
  const expired=proof.split('=')[0]+'='+encodeURIComponent(await seal(env.SELLER_SESSION_SECRET+':reset:'+f.code,invalid));
  assert.equal((await f.post('check',{code:f.code},expired)).status,401);
  const g=resetFixture(),grant=await g.verify();
  g.db.busy=true;
  assert.equal((await g.post('reset',newCredentials,grant)).status,409);
  g.db.busy=false;
  assert.equal((await g.post('cancel',{},grant)).status,200);
  assert.equal((await g.post('reset',newCredentials,grant)).status,401);
  assert.equal(g.password,'');
});
test('cross-origin, unconfigured, and throttled recovery requests send no extra emails',async()=>{
  const f=resetFixture();
  assert.equal((await fixture().app.fetch(request('recovery/request',{}),env)).status,503);
  assert.equal((await f.post('request',{},'','https://other.example')).status,403);
  assert.equal(f.sent,0);
  const grant=await f.verify();
  assert.equal((await f.post('request',{})).status,429);
  assert.equal(f.sent,1);
  for(let i=0;i<5;i++)assert.equal((await f.post('reset',{...newCredentials,code:'999999'},grant)).status,400);
  assert.equal((await f.post('reset',newCredentials,grant)).status,429);
  assert.equal(f.password,'');
});

test('provider errors preserve the recovery challenge and do not blame the password',async()=>{
  let failure=503;
  const fail=()=>{if(failure)throw Object.assign(new Error('sensitive'),{status:failure});};
  const f=resetFixture(fail),proof=await f.start();
  f.auth.login=async()=>{fail();return f.auth.state();};
  for(failure of [503,429]){
    for(const response of [await f.post('check',{code:f.code},proof),
      await f.app.fetch(request('login',{password:'correct-password'}),env)]){
      assert.equal(response.status,failure);
      assert.doesNotMatch(await response.text(),/expired|password|sensitive/i);
      assert.equal(response.headers.get('set-cookie'),null);
      assert.match(response.headers.get('cache-control')||'',/no-store/);
    }
  }
  failure=0;
  assert.equal((await f.post('check',{code:f.code},proof)).status,200);
});

test('Supabase recovery uses the owner address, the verified user session for updates and global sign-out',async context=>{
  const base='https://recovery.example.test';
  const user={id:crypto.randomUUID(),email:sellerEmail,role:'authenticated',email_confirmed_at:new Date().toISOString()};
  const pub='sb_publishable_'+randomToken(),secret=randomToken(),token=randomToken();
  const b64=(v:object)=>Buffer.from(JSON.stringify(v)).toString('base64url');
  const access=[b64({alg:'HS256',typ:'JWT'}),b64({sub:user.id,role:'authenticated',session_id:crypto.randomUUID(),aal:'aal1',exp:Math.floor(Date.now()/1000)+3600}),b64({fixture:true})].join('.');
  const hits:string[]=[];
  context.mock.method(globalThis,'fetch',async(input: RequestInfo | URL,init?:RequestInit)=>{
    const req=new Request(input,init),url=new URL(req.url);
    assert.equal(url.origin,base);
    const path=url.pathname.replace('/auth/v1/','');
    hits.push(req.method+' '+path);
    assert.equal(req.headers.get('apikey'),path==='admin/generate_link'?secret:pub);
    if(path==='admin/generate_link'){
      const body=await req.json();
      assert.equal(body.email,sellerEmail);
      assert.equal(body.type,'recovery');
      return Response.json({...user,hashed_token:token,verification_type:'recovery'});
    }
    if(path==='token'||path==='verify'){
      if(req.headers.has('authorization'))return Response.json({message:'Invalid JWT'},{status:401});
      const body=await req.json();
      if(path==='verify'){
        assert.equal(body.token_hash,token);
        assert.equal(body.type,'recovery');
      }else assert.equal(body.email,sellerEmail);
      return Response.json({access_token:access,refresh_token:randomToken(),expires_in:3600,token_type:'bearer',user});
    }
    assert.equal(req.headers.get('authorization'),'Bearer '+access);
    if(path==='user'){
      if(req.method==='PUT')assert.equal((await req.json()).password,newCredentials.password);
      return Response.json(user);
    }
    assert.equal(path,'logout');
    assert.equal(url.searchParams.get('scope'),'global');
    return new Response(null,{status:204});
  });
  const recovery=createSellerRecovery(base,pub,secret,async()=>{throw new Error('No real emails');});
  const issued=await recovery.issue();
  assert.equal(issued.userId,user.id);
  const tokens=await recovery.exchange(issued.tokenHash);
  assert.equal(await recovery.update(tokens,newCredentials.password),true);
  assert.deepEqual(hits,['POST admin/generate_link','POST verify','GET user','PUT user','POST logout']);
  const original=globalThis.fetch;
  let attempts=0;
  context.mock.method(globalThis,'fetch',async(input: RequestInfo | URL,init?:RequestInit)=>{
    if(String(input).includes('/token?') && ++attempts===1)
      throw new TypeError('connection failed',{cause:{code:'EAI_AGAIN'}});
    return original(input,init);
  });
  const signed=await createSellerAuth(base,pub).login('test-password');
  assert.equal(attempts,2);
  assert.equal(signed.identity.id,user.id);
  assert.deepEqual(hits.slice(-2),['POST token','GET user']);
});

test('Security report requires a verified seller session',async()=>{
  const f=fixture();
  assert.equal((await f.app.fetch(request('security',undefined,''),env)).status,401);
  const pre=await login(f);
  assert.equal((await f.app.fetch(request('security',undefined,pre),env)).status,403);
});
