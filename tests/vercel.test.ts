import { createProductionHandler } from '../server/vercel-production.ts';
import { randomToken } from '../server/security.ts';
import { createHmac } from 'node:crypto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile, readdir, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { GetObjectCommand, HeadObjectCommand, S3Client } from '@aws-sdk/client-s3';
import handler from '../api/index.ts';
import { createStagingHandler } from '../server/vercel-staging.ts';

test('Vercel build emits its configured output with all entry assets and six logos', async () => {
  execFileSync(process.execPath, ['scripts/build-vercel.mjs'], { stdio: 'pipe' });
  const config = JSON.parse(await readFile('vercel.json', 'utf8'));
  assert.equal(config.outputDirectory, 'dist');
  const root = resolve(config.outputDirectory);
  const html = await readFile(resolve(root, 'index.html'), 'utf8');
  const refs = [...html.matchAll(/(?:src|href)="([^"?#]+)(?:\?[^"#]*)?"/g)].map(match => match[1]);
  for (const ref of refs.filter(ref => !/^(?:https?:|#)/.test(ref))) assert((await stat(resolve(root, ref))).isFile(), ref);
  assert(refs.filter(ref=>ref.startsWith('store-')&&ref.endsWith('.css')).length>=1);
  assert(refs.some(ref=>/^store-[a-f0-9]{16}\.js$/.test(ref)));
  assert(refs.filter(ref=>/\.(js|css)$/.test(ref)).length<=20);
  const logos = ['spotify.png', 'apple-music.svg', 'amazon-music.svg', 'youtube.svg', 'deezer.svg', 'tidal.png'];
  for (const logo of logos) assert((await stat(resolve(root, 'assets/graphics/footer/platforms', logo))).isFile());
  for (const file of ['seller-audio-worker.js','assets/vendor/lame.min.js','assets/vendor/lamejs-NOTICE.txt','assets/vendor/lamejs-LGPL-3.0.txt','assets/vendor/lamejs-GPL-3.0.txt']) assert((await stat(resolve(root,file))).isFile(),file);
  for (const file of ['effects/runtime.js','effects/support.js','effects/effects/portal.js']) assert((await stat(resolve(root,file))).isFile(),file);
  assert.deepEqual(await readdir(resolve(root,'effects/effects')), ['portal.js']);
  const files = await readdir(root, { recursive: true });
  for (const name of files) assert(!/(?:^|[\\/])(?:server|api|node_modules|\.git|\.env[^\\/]*|BACKEND_PLAN\.md|GUIDE\.md|seller\.js|audio\.js)(?:$|[\\/])/.test(name), name);
});

test('Vercel public API returns JSON and keeps unconfigured private features closed', async () => {
  const health = await handler.fetch(new Request('https://store.example/api/health'));
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { status: 'ok' });
  const catalog = await handler.fetch(new Request('https://store.example/api/catalog'));
  assert.deepEqual((await catalog.json()).beats, []);
  const access = await handler.fetch(new Request('https://store.example/api/access/status'));
  assert.equal((await access.json()).available, false);
  assert.equal((await handler.fetch(new Request('https://store.example/api/access/order'))).status, 503);
  const studio=await handler.fetch(new Request('https://store.example/studio'));
  assert.equal(studio.status,303);assert.equal(studio.headers.get('location'),'/#studio');
  assert.equal((await handler.fetch(new Request('https://store.example/api/seller/overview'))).status,503);
});

test('API routing is explicit and does not rewrite arbitrary missing files to the storefront', async () => {
  const config = JSON.parse(await readFile('vercel.json', 'utf8'));
  assert(config.rewrites.some((rule: { source: string; destination: string }) => rule.source === '/api/:path*' && rule.destination === '/api'));
  assert(config.rewrites.some((rule: { source: string; destination: string }) => rule.source === '/access' && rule.destination === '/index.html'));
  assert(!config.rewrites.some((rule: { source: string }) => ['/(.*)', '/:path*'].includes(rule.source)));
});

const stagingOrigin = 'https://jt-staging.example';
const stagingRef = 'abcdefghijklmnopqrst';
const stagingVars = {
  VERCEL_ENV: 'preview', CHECKOUT_STAGING_ENABLED: 'true', APP_ORIGIN: stagingOrigin,
  CHECKOUT_STAGING_PROJECT_REF: stagingRef, SUPABASE_URL: `https://${stagingRef}.supabase.co`, SUPABASE_SECRET_KEY: 'fixture-db-key',
  ACCESS_SECRET: 'a'.repeat(32), CHECKOUT_STAGING_DELIVERY_SECRET: 'b'.repeat(32),
  CHECKOUT_STAGING_R2_ACCOUNT_ID: 'c'.repeat(32), CHECKOUT_STAGING_R2_BUCKET: 'jt-test-files',
  CHECKOUT_STAGING_R2_ACCESS_KEY_ID: 'fixture-storage-key', CHECKOUT_STAGING_R2_SECRET_ACCESS_KEY: 'fixture-storage-secret',
  GMAIL_CLIENT_ID: 'fixture-gmail-id', GMAIL_CLIENT_SECRET: 'fixture-gmail-secret', GMAIL_REFRESH_TOKEN: 'fixture-refresh-token',
  CHECKOUT_STAGING_PROVIDER: 'paystack', PAYSTACK_TEST_SECRET_KEY: 'sk_test_' + '0'.repeat(32), PAYSTACK_TEST_WEBHOOK_MODE: 'legacy'
};

test('Vercel checkout requires Preview and refuses the live database, live bucket or live Paystack key', async () => {
  assert.equal(createStagingHandler({ ...stagingVars, VERCEL_ENV: 'production' }), undefined);
  assert.equal(createStagingHandler({ ...stagingVars, CHECKOUT_STAGING_ENABLED: '' }), undefined);
  const request = new Request(stagingOrigin + '/api/staging-checkout');
  const productionRef = 'pihmwsdlbmfffjmqscbo';
  for (const invalid of [
    { CHECKOUT_STAGING_PROJECT_REF: productionRef, SUPABASE_URL: `https://${productionRef}.supabase.co` },
    { SUPABASE_URL: 'https://wrong-project.supabase.co' }, { CHECKOUT_STAGING_R2_BUCKET: 'joeltracks-private' },
    { PAYSTACK_TEST_SECRET_KEY: 'sk_live_' + '0'.repeat(32) }, { GMAIL_REFRESH_TOKEN: '' }
  ]) {
    const fetchStaging = createStagingHandler({ ...stagingVars, ...invalid });
    assert.equal((await fetchStaging?.(request))?.status, 503);
  }
});

test('staging exposes the selected test provider and rejects unapproved buyer email and unsigned events', async () => {
  const invalidBuyer = JSON.stringify({
    intentId: '10000000-0000-4000-8000-000000000001', buyer: { name: 'Test Buyer', email: 'not-the-owner@example.invalid' },
    items: [{ beatId: '10000000-0000-4000-8000-000000000002', tierId: 'basic' }]
  });
  for (const provider of ['paystack', 'paypal']) {
    const fetchStaging = createStagingHandler({ ...stagingVars, CHECKOUT_STAGING_PROVIDER: provider,
      PAYPAL_SANDBOX_CLIENT_ID: 'sandbox-fixture-client-id', PAYPAL_SANDBOX_CLIENT_SECRET: 'sandbox-fixture-secret',
      PAYPAL_SANDBOX_MERCHANT_ID: 'TESTMERCHANT01', PAYPAL_SANDBOX_WEBHOOK_ID: 'TESTWEBHOOK01' })!;
    const status = await fetchStaging(new Request(stagingOrigin + '/api/staging-checkout'));
    assert.deepEqual(await status.json(), { provider });
    assert.equal((await fetchStaging(new Request('https://other.example/api/staging-checkout'))).status, 404);
    assert.equal((await fetchStaging(new Request(stagingOrigin + '/api/quotes', { method: 'POST',
      headers: { Origin: stagingOrigin, 'Content-Type': 'application/json' }, body: invalidBuyer }))).status, 403);
    assert.equal((await fetchStaging(new Request(stagingOrigin + '/api/webhooks/' + provider, { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: '{}' }))).status, 401);
  }
});

test('staging delivery invokes only its existing queue RPCs after bearer authentication', async context => {
  const paths: string[] = [];
  context.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL) => {
    const url = new URL(input instanceof Request ? input.url : input);
    assert.equal(url.origin, stagingVars.SUPABASE_URL);
    paths.push(url.pathname);
    return Response.json(null);
  });
  const fetchStaging = createStagingHandler(stagingVars)!;
  const endpoint = stagingOrigin + '/api/internal/staging-delivery';
  const headers = { Authorization: 'Bearer ' + stagingVars.CHECKOUT_STAGING_DELIVERY_SECRET };
  assert.equal((await fetchStaging(new Request(endpoint, { headers }))).status, 404);
  assert.equal((await fetchStaging(new Request(endpoint, { method: 'POST' }))).status, 404);
  assert.deepEqual(paths, []);
  assert.equal((await fetchStaging(new Request(endpoint, { method: 'POST', headers }))).status, 204);
  assert.deepEqual(paths, ['/rest/v1/rpc/jt_checkout_next_confirmation', '/rest/v1/rpc/jt_claim_gmail_delivery']);
});

test('staging buyer downloads authorize the paid file and stream only the requested byte range', async context => {
  const beat = '10000000-0000-4000-8000-000000000001';
  const asset = '10000000-0000-4000-8000-000000000002';
  const key = 'beats/' + beat + '/' + asset;
  context.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL) => {
    const url = new URL(input instanceof Request ? input.url : input);
    assert.equal(url.pathname, '/rest/v1/rpc/jt_get_access_order');
    return Response.json({ files: [{ id: asset, name: 'Purchased Beat.wav', type: 'audio/wav', key }] });
  });
  const sent: string[] = [];
  context.mock.method(S3Client.prototype, 'send', async (command: HeadObjectCommand | GetObjectCommand) => {
    sent.push(command.constructor.name);
    assert.equal(command.input.Bucket, stagingVars.CHECKOUT_STAGING_R2_BUCKET);
    assert.equal(command.input.Key, key);
    if (command instanceof HeadObjectCommand) return { ContentLength: 6 };
    assert.equal(command.input.Range, 'bytes=2-3');
    return { ContentLength: 2, ContentRange: 'bytes 2-3/6', Body: {
      transformToWebStream: () => new Response('CD').body
    } };
  });
  const fetchStaging = createStagingHandler(stagingVars)!;
  const endpoint = stagingOrigin + '/api/access/files/' + asset;
  assert.equal((await fetchStaging(new Request(endpoint))).status, 404);
  assert.deepEqual(sent, []);
  const response = await fetchStaging(new Request(endpoint, { headers: {
    Cookie: '__Host-jt-order=' + '0'.repeat(64), Range: 'bytes=2-3'
  } }));
  assert.equal(response.status, 206);
  assert.equal(response.headers.get('Content-Range'), 'bytes 2-3/6');
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
  assert.equal(await response.text(), 'CD');
  assert.deepEqual(sent, ['HeadObjectCommand', 'GetObjectCommand']);
});

const productionVars = {
  VERCEL_ENV: 'production', APP_ORIGIN: 'https://joeltracks.vercel.app',
  SUPABASE_URL: 'https://pihmwsdlbmfffjmqscbo.supabase.co', SUPABASE_SECRET_KEY: randomToken(),
  PAYSTACK_LIVE_SECRET_KEY: 'rk_live_' + randomToken(), PAYSTACK_LIVE_WEBHOOK_SECRET: 'whsec_' + randomToken(),
  R2_ACCESS_KEY_ID: randomToken(), R2_SECRET_ACCESS_KEY: randomToken(), ACCESS_SECRET: randomToken(),
  CRON_SECRET: randomToken(), GMAIL_CLIENT_ID: 'fixture', GMAIL_CLIENT_SECRET: randomToken(), GMAIL_REFRESH_TOKEN: randomToken()
};

test('production accepts the named hosts only and isolates seller access from buyers',async()=>{
  const store='https://www.joeltracks.com', studio='https://studio.joeltracks.com';
  const vars={...productionVars,APP_ORIGIN:store,SUPABASE_PUBLISHABLE_KEY:'fixture',SELLER_SESSION_SECRET:randomToken()};
  const request=createProductionHandler(vars,vars)!;
  for(const host of [store,productionVars.APP_ORIGIN]){
    assert.equal((await request(new Request(host+'/api/access/status'))).status,200);
    assert.equal((await request(new Request(host+'/api/seller/session'))).status,404);
    assert.equal((await request(new Request(host+'/studio'))).headers.get('location'),studio+'/#studio');
  }
  assert.equal((await request(new Request('https://www.joeltracks.com.example/api/catalog'))).status,404);
  assert.equal((await request(new Request(studio+'/api/checkout/config'))).status,404);
  assert.equal((await request(new Request(studio+'/api/seller/session'))).status,200);
  assert.equal((await request(new Request(studio+'/api/seller/dashboard'))).status,401);
  assert.equal((await request(new Request(studio+'/api/seller/login',{method:'POST',headers:{
    Origin:store,'Content-Type':'application/json'},body:'{}'}))).status,403);
});

test('production needs enabled sales, the live database, delivery credentials and approved prices', async context => {
  let ready = false;
  context.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL) => {
    const url = new URL(input instanceof Request ? input.url : input);
    assert.equal(url.origin, productionVars.SUPABASE_URL);
    return Response.json(url.pathname.endsWith('/jt_checkout_sales_ready') ? ready : true);
  });
  const vars = { ...productionVars, CHECKOUT_LIVE_ENABLED: 'true' };
  const url = vars.APP_ORIGIN + '/api/checkout/config';
  assert.equal(createProductionHandler({ ...vars, VERCEL_ENV: 'preview' }, vars), undefined);
  assert.equal(createProductionHandler(vars, { ...vars, SUPABASE_URL: stagingVars.SUPABASE_URL }), undefined);
  const handler = createProductionHandler(vars, vars)!;
  assert.equal((await (await handler(new Request(url))).json()).open, false);
  ready = true;
  assert.deepEqual(await (await handler(new Request(url))).json(), {open:true,provider:'paystack',test:false});
  for (const override of [{ CHECKOUT_LIVE_ENABLED: '' }, { GMAIL_REFRESH_TOKEN: '' }, { PAYSTACK_LIVE_WEBHOOK_SECRET: '' }]) {
    const closed = createProductionHandler({ ...vars, ...override }, vars)!;
    assert.equal((await (await closed(new Request(url))).json()).open, false);
    const quote = await closed(new Request(vars.APP_ORIGIN + '/api/quotes', {
      method:'POST', headers:{Origin:vars.APP_ORIGIN,'Content-Type':'application/json'}, body:'{}'
    }));
    assert.equal(quote.status,503);
  }
});

test('a verified production webhook queues and submits one receipt even when sales are paused', async context => {
  const vars = {...productionVars, APP_ORIGIN:'https://www.joeltracks.com', POSTHOG_HOST:'https://us.i.posthog.com', POSTHOG_PROJECT_TOKEN:'fixture'};
  let acknowledged=false, batches=0;
  const reference = 'JT-PS-' + '1'.repeat(32), orderReference = 'JT-' + '2'.repeat(32);
  const quoteId = '10000000-0000-4000-8000-000000000001', email = 'buyer@example.test';
  let paid = false, queued = false, sent = 0, payload = '', claimed = false;
  context.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if(url.href==='https://us.i.posthog.com/batch/'){
      const data=await request.json();
      assert.ok(paid);
      assert.deepEqual(data.batch.map((e:{event:string})=>e.event),['purchase_completed','welcome_coupon_redeemed']);
      assert.equal(data.batch[0].uuid,quoteId);
      assert.deepEqual(data.batch[0].properties.tiers,['basic']);
      assert.equal(data.batch[0].properties.amount_cents,650300);
      assert.equal(data.batch[0].properties.total_usd_cents,5000);
      assert.equal(data.batch[0].properties.currency,'KES');
      assert.ok(!JSON.stringify(data).includes(email) && !JSON.stringify(data).includes(reference));
      batches++;
      return Response.json({status:1});
    }
    if (url.origin === 'https://api.paystack.co') {
      assert.equal(url.pathname, '/transaction/verify/' + reference);
      return Response.json({status:true,data:{id:101,domain:'live',reference,status:'success',amount:650300,currency:'KES',
        customer:{email},paid_at:new Date().toISOString(),metadata:{order_reference:orderReference,quote_id:quoteId}}});
    }
    if (url.origin === 'https://oauth2.googleapis.com') return Response.json({access_token:randomToken(),expires_in:3600,token_type:'Bearer'});
    if (url.origin === 'https://gmail.googleapis.com') {
      const raw = Buffer.from((await request.json()).raw,'base64url').toString();
      assert.ok(raw.includes('To: ' + email));
      const receipt = Buffer.from(raw.split('\r\n\r\n')[1],'base64').toString();
      assert.ok(receipt.includes(orderReference) && receipt.includes('6,503.00') && receipt.includes(vars.APP_ORIGIN+'/access#token='));
      sent++;
      return Response.json({id:'fixture-message'});
    }
    assert.equal(url.origin,vars.SUPABASE_URL);
    const args = await request.json();
    switch (url.pathname.split('/').at(-1)) {
      case 'jt_checkout_record_event': return Response.json(paid ? 'processed':'pending');
      case 'jt_claim_paystack_analytics_v2': return Response.json(paid&&!acknowledged ? [{
        outcome:'paid',totalKes:650300,totalUsd:5000,bulkUsd:0,welcomeUsd:0,beatIds:[quoteId],lineKes:[650300],
        visitor:crypto.randomUUID(),session:crypto.randomUUID(),purchase:quoteId,coupon:crypto.randomUUID(),
        welcome:true,tiers:['basic'],timestamp:new Date().toISOString()
      }]:[]);
      case 'jt_ack_paystack_analytics':
        assert.deepEqual(args.p_events,[quoteId]);acknowledged=true;return Response.json(null);
      case 'jt_checkout_provider_attempt': return Response.json({reference,status:'pending',order:{
        reference:orderReference,status:'pending',quoteId,totalCents:650300,currency:'KES',buyerEmail:email}});
      case 'jt_checkout_apply_observation':
        assert.equal(args.p_observation.providerDomain,'live');
        assert.equal(args.p_observation.status,'paid'); paid=true; return Response.json({});
      case 'jt_checkout_next_confirmation': return Response.json(paid && !queued ? {
        orderId:quoteId,email,reference:orderReference,currency:'KES',totalCents:650300,items:[{title:'Beat',license:'Basic'}]} : null);
      case 'jt_checkout_queue_confirmation': queued=true;payload=args.p_payload;return Response.json(true);
      case 'jt_claim_gmail_delivery':
        if (!queued || claimed) return Response.json(null);
        claimed=true;return Response.json({id:quoteId,payload,attempts:1,claim:quoteId});
      case 'jt_finish_gmail_delivery': assert.equal(args.p_outcome,'sent'); return Response.json(true);
      default: throw new Error('Unexpected RPC');
    }
  });
  const app = createProductionHandler(vars,vars)!;
  const path = productionVars.APP_ORIGIN + '/api/webhooks/paystack';
  const body = JSON.stringify({event:'charge.success',data:{id:101,reference,domain:'live'}});
  const time = Math.floor(Date.now()/1000);
  const mac = createHmac('sha512',vars.PAYSTACK_LIVE_WEBHOOK_SECRET).update(time+'.'+body).digest('hex');
  const webhook = () => app(new Request(path,{method:'POST',body,headers:{
    'Content-Type':'application/json','paystack-signature':'t='+time+',v1=whk_test:'+mac}}));
  assert.equal((await webhook()).status,200);
  assert.equal((await webhook()).status,200);
  assert.equal(sent,1);
  assert.equal(batches,1);
  assert.ok(acknowledged);
  const delivery = vars.APP_ORIGIN + '/api/internal/purchase-delivery';
  assert.equal((await app(new Request(delivery))).status,404);
  assert.equal((await app(new Request(delivery,{headers:{Authorization:'Bearer '+vars.CRON_SECRET}}))).status,204);
});
