import assert from 'node:assert/strict';
import { createHmac, randomInt, randomUUID } from 'node:crypto';
import { getRequestListener } from '@hono/node-server';
import { createApp, processAccessEmails } from '../../server/app.ts';
import { createCheckoutRepository } from '../../server/checkout-repository.ts';
import { createRepository } from '../../server/repository.ts';
import { randomToken } from '../../server/security.ts';
import { beats, fixtureFiles, packages, seedSql } from './fulfillment-fixtures.mjs';
import { serveCheckoutPreview } from './serve.mjs';

const files = await fixtureFiles();
if (process.argv.includes('--seed')) {
  console.log(seedSql(files));
  process.exit(0);
}

const port = 4194;
const origin = 'http://127.0.0.1:' + port;
const database = 'http://127.0.0.1:54331';
const jwtSecret = process.env.JT_LOCAL_DATABASE_JWT_SECRET;
delete process.env.JT_LOCAL_DATABASE_JWT_SECRET;
assert.ok(jwtSecret?.length >= 32, 'The isolated database signing key is required.');
const nativeFetch = globalThis.fetch;
globalThis.fetch = (input, options) => {
  if (typeof input !== 'string' || !input.startsWith(database + '/rest/v1/rpc/')) {
    throw new Error('Only the isolated database is reachable from this test.');
  }
  return nativeFetch(input.replace('/rest/v1/rpc/', '/rpc/'), options);
};

function token() {
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const payload = encode({ alg: 'HS256', typ: 'JWT' }) + '.' +
    encode({ role: 'service_role', exp: Math.floor(Date.now() / 1000) + 120 });
  return payload + '.' + createHmac('sha256', jwtSecret).update(payload).digest('base64url');
}

const testEmail = email => /^[a-z0-9-]+@example\.invalid$/i.test(email || '');
const transactions = new Map();
const captured = new Map();
const recoveries = new Map();
const blobs = new Map(files.map(row => [row.key, row]));
const env = {
  APP_ORIGIN: origin,
  ACCESS_SECRET: randomToken(),
  PRIVATE_FILES: {
    async head(key) { const asset = blobs.get(key); return asset ? { size: asset.bytes } : null; },
    async get(key) {
      const asset = blobs.get(key);
      return asset ? { body: new Response(asset.file).body, size: asset.bytes, etag: asset.sha256 } : null;
    }
  }
};

function application() {
  const jwt = token();
  const db = createCheckoutRepository(database, jwt);
  const repository = createRepository(database, jwt);
  const dependencies = {
    repository,
    checkout: {
      repository: db,
      quoteLifetimeSeconds: 300,
      paystack: {
        async initialize({ order, reference }) {
          assert.ok(testEmail(order.buyerEmail));
          transactions.set(reference, {
            id: String(18000000000000000000n + BigInt(randomInt(1_000_000_000))), reference, domain: 'test',
            status: 'pending', amount: order.totalCents, currency: order.currency,
            orderReference: order.reference, quoteId: order.quoteId, buyerEmail: order.buyerEmail
          });
          return 'https://checkout.paystack.com/local-simulation';
        },
        async verify(reference) { return transactions.get(reference) ?? null; },
        async authenticateWebhook() { return false; }
      }
    },
    purchaseConfirmations: {
      async nextConfirmation() {
        const job = await repository.nextConfirmation();
        assert.ok(!job || testEmail(job.email), 'Only reserved test addresses may enter the local queue.');
        return job;
      },
      queueConfirmation: repository.queueConfirmation
    },
    gmail: {
      queue: repository,
      async submit(email) {
        assert.ok(testEmail(email.to), 'Only reserved test addresses may be captured.');
        if (email.idempotencyKey.startsWith('order-access/')) {
          const recovery = recoveries.get(email.to);
          assert.ok(recovery, 'No shopper requested this test recovery email.');
          recovery.email = email;
          return 'local_' + randomUUID().replaceAll('-', '');
        }
        const receipt = { ...email, reference: /^Order (JT-[a-f0-9]{32})$/m.exec(email.text)?.[1] };
        assert.ok(receipt.reference);
        assert.ok(!captured.has(receipt.reference), 'Each test order must have only one confirmation.');
        captured.set(receipt.reference, receipt);
        return 'local_' + randomUUID().replaceAll('-', '');
      }
    }
  };
  const app = createApp(dependencies);
  return { db, app, dependencies };
}

const json = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
const allowed = /^\/api\/(quotes(?:\/[a-f0-9-]+\/accept)?|payment-attempts(?:\/[a-zA-Z0-9-]+(?:\/verify)?)?|access\/(exchange|order|logout|files\/[a-f0-9-]+|agreements\/[a-f0-9-]+))$/;
const testTiers = Object.keys(packages);
const emailToken = mail => /\/access#token=([a-f0-9]{64})/.exec(mail?.text ?? '')?.[1];

async function fetchPreview(request) {
  const { db, app, dependencies } = application();
  const path = new URL(request.url).pathname;
  if (request.method === 'POST' && request.headers.get('origin') !== origin) {
    return json({ error: 'Open the test on localhost.' }, 403);
  }
  if (path === '/preview/catalog' && request.method === 'GET') {
    const result = await db.quoteSources(testTiers.map(tierId => ({ beatId: beats[0].id, tierId })));
    if (result?.pricingVersion !== 'synthetic-test' || result?.items?.length !== testTiers.length) {
      return json({ error: 'The test catalog has not been prepared.' }, 503);
    }
    return json({ beats: beats.map(({ id, title }) => ({ id, title })), currency: result.currency, tiers: result.items.map(item => ({
      tierId: item.tierId, licenseName: item.licenseName, priceCents: item.priceCents, delivery: item.delivery
    })) });
  }
  if (path === '/api/quotes' && request.method === 'POST') {
    const input = await request.clone().json().catch(() => null);
    if (!testEmail(input?.buyer?.email) || !Array.isArray(input?.items) ||
        input.items.some(item => !beats.some(beat => beat.id === item?.beatId))) {
      return json({ error: 'Use sample details and the test beat for this checkout.' }, 400);
    }
  }
  if (['/preview/payment-result', '/preview/access-link'].includes(path) && request.method === 'POST') {
    const { reference, result } = await request.json().catch(() => ({})) ?? {};
    const transaction = transactions.get(reference);
    if (!transaction) return json({ error: 'The test payment session is no longer available.' }, 404);
    if (result !== undefined && !['success', 'pending', 'failed'].includes(result)) {
      return json({ error: 'Choose a valid test payment result.' }, 400);
    }
    const status = await app.fetch(new Request(origin + '/api/payment-attempts/' + reference, {
      headers: { Cookie: request.headers.get('cookie') || '' }
    }), env);
    if (!status.ok) return status;
    const previous = (await status.json()).payment;
    if (path === '/preview/access-link') {
      if (previous.status !== 'paid') return json({ error: 'Verify the payment before requesting a link.' }, 409);
      const email = transaction.buyerEmail;
      if (recoveries.has(email)) return json({ error: 'A link request is already in progress.' }, 429);
      const recovery = {};
      recoveries.set(email, recovery);
      try {
        const queued = await app.fetch(new Request(origin + '/api/access/request', {
          method: 'POST',
          headers: { Origin: origin, 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, reference: previous.orderReference })
        }), env);
        if (!queued.ok) return queued;
        await processAccessEmails(env, dependencies);
        const deliveryToken = emailToken(recovery.email);
        return deliveryToken ? json({ deliveryToken }) :
          json({ error: 'A link has not arrived. Wait before requesting another.' }, 429);
      } finally {
        recoveries.delete(email);
      }
    }
    if (result && previous.status !== 'paid' && previous.status !== 'failed') {
      transaction.status = result;
      if (result === 'success') transaction.paidAt = new Date().toISOString();
    }
    const verified = await app.fetch(new Request(origin + '/api/payment-attempts/' + reference + '/verify', {
      method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', Cookie: request.headers.get('cookie') || '' },
      body: '{}'
    }), env);
    if (!verified.ok) return verified;
    const { payment } = await verified.json();
    if (payment.status !== 'paid') return json({ payment });
    try { await processAccessEmails(env, dependencies); }
    catch { console.error('Local confirmation is still pending.'); }
    const deliveryToken = emailToken(captured.get(payment.orderReference));
    return json({ payment, deliveryToken, email: transaction.buyerEmail, emailStatus: deliveryToken ? 'captured' : 'preparing' });
  }
  return allowed.test(path) ? app.fetch(request, env) : json({ error: 'Not available in the test.' }, 404);
}

if (process.argv.includes('--serve')) {
  const listener = getRequestListener(async request => {
    try { return await fetchPreview(request); }
    catch { return json({ error: 'The local checkout could not finish. Check the test database and try again.' }, 503); }
  });
  serveCheckoutPreview({ port, onApi: listener });
  console.log('Checkout and delivery test listening on ' + origin);
} else {
  function shopper() {
    const cookies = new Map();
    return async (path, data, includeCookies = true) => {
      const headers = {
        ...(data === undefined ? {} : { Origin: origin, 'Content-Type': 'application/json' }),
        ...(includeCookies ? { Cookie: [...cookies.values()].join('; ') } : {})
      };
      const response = await fetchPreview(new Request(origin + path, {
        method: data === undefined ? 'GET' : 'POST', headers,
        ...(data === undefined ? {} : { body: JSON.stringify(data) })
      }));
      const cookie = response.headers.get('Set-Cookie')?.split(';')[0];
      if (cookie) cookies.set(cookie.split('=')[0], cookie);
      return response;
    };
  }
  async function success(responsePromise, expected = 200) {
    const response = await responsePromise;
    assert.equal(response.status, expected, 'Unexpected HTTP result.');
    return response.json();
  }
  const carts = [
    ['Basic', [{ beatId: beats[0].id, tierId: 'basic' }]],
    ['Premium', [{ beatId: beats[0].id, tierId: 'premium' }]],
    ['Unlimited', [{ beatId: beats[0].id, tierId: 'unlimited' }]],
    ['Mixed', [{ beatId: beats[0].id, tierId: 'basic' }, { beatId: beats[1].id, tierId: 'unlimited' }]],
    ['Failed', [{ beatId: beats[1].id, tierId: 'unlimited' }]],
    ['Pending', [{ beatId: beats[1].id, tierId: 'premium' }]]
  ];
  const verified = [];
  for (const [label, items] of carts) {
    const request = shopper();
    const email = label.toLowerCase() + '-' + randomUUID().slice(0, 8) + '@example.invalid';
    const { quote } = await success(request('/api/quotes', {
      intentId: randomUUID(), buyer: { name: 'Fulfillment Sample', email }, items
    }), 201);
    assert.deepEqual(quote.items.map(line => line.delivery), items.map(item => packages[item.tierId]));
    assert.ok(quote.items.every(item => /test/i.test(item.agreement) && !('assets' in item)));
    if (label === 'Mixed') {
      assert.equal(quote.discountCents, Math.round(quote.subtotalCents * 0.15));
      assert.equal(quote.totalCents, quote.subtotalCents - quote.discountCents);
      assert.equal(quote.items.reduce((sum, line) => sum + line.totalCents, 0), quote.totalCents);
    }
    if (process.argv.includes('--check-license-drafts')) {
      for (const item of quote.items) {
        assert.equal(item.templateVersion, 'jt-nonexclusive-review-2026-12-07-v1');
        assert.match(item.agreement, /REVIEW DRAFT · LOCAL CHECKOUT TEST · NO RIGHTS GRANTED/);
        assert.match(item.agreement, /8\. Notices, breach and expiry/);
        assert.match(item.agreement, /9\. Acceptance, changes and governing law/);
        assert.match(item.agreement, /Publishing split for the New Composition · artist 50%, Joel Tracks 50%/);
        assert.match(item.agreement, /major-label schedule · artist 90%, Joel Tracks 10%/);
        assert.match(item.agreement, /smaller independent schedule · artist 70%, Joel Tracks 30%/);
        const files = packages[item.tierId].map(kind => kind === 'stems' ? 'stems ZIP' : kind.toUpperCase());
        assert.ok(item.agreement.includes('these deliverables · ' + files.join(', ') + '.'));
      }
    }
    const accept = '/api/quotes/' + quote.id + '/accept';
    assert.equal((await request(accept, { accepted: true, contentHash: '0'.repeat(64) })).status, 409);
    const { order } = await success(request(accept, { accepted: true, contentHash: quote.contentHash }));
    const { payment } = await success(request('/api/payment-attempts', { orderReference: order.reference }));
    assert.equal(payment.status, 'pending');
    assert.equal((await request('/api/access/order')).status, 401);
    assert.ok(!captured.has(order.reference));
    const result = label === 'Failed' ? 'failed' : label === 'Pending' ? 'pending' : 'success';
    const body = { reference: payment.reference, result };
    const { payment: outcome, deliveryToken } = await success(request('/preview/payment-result', body));
    if (result !== 'success') {
      assert.equal(outcome.status, result);
      assert.ok(!deliveryToken && !captured.has(order.reference));
      assert.equal((await request('/api/access/order')).status, 401);
      assert.equal((await request('/preview/access-link', { reference: payment.reference })).status, 409);
      const { payment: sameAttempt } = await success(request('/api/payment-attempts', { orderReference: order.reference }));
      assert.equal(sameAttempt.reference, payment.reference);
      assert.equal(sameAttempt.status, result);
      console.log('PASS ' + label + ' payment: no email, agreement or downloads.');
      continue;
    }
    assert.equal(outcome.status, 'paid');
    assert.equal(captured.get(order.reference).to, email);
    await success(request('/preview/payment-result', body));
    await success(request('/api/access/exchange', { token: deliveryToken }));
    assert.equal((await request('/api/access/exchange', { token: deliveryToken })).status, 400);
    const purchase = await success(request('/api/access/order'));
    assert.equal(purchase.reference, order.reference);
    const expected = items.flatMap(({ beatId, tierId }) => files.filter(row => row.beat_id === beatId && packages[tierId].includes(row.kind)));
    assert.deepEqual(purchase.files.map(file => file.name).sort(), expected.map(file => file.filename).sort());
    for (const asset of expected) {
      const file = purchase.files.find(file => file.name === asset.filename);
      const downloaded = await request(file.url);
      assert.equal(downloaded.status, 200);
      assert.equal(downloaded.headers.get('content-type'), asset.content_type);
      assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()), asset.file);
      assert.equal((await request(file.url, undefined, false)).status, 404);
    }
    assert.equal(purchase.agreements.length, quote.items.length);
    for (const item of quote.items) {
      const agreement = purchase.agreements.find(row => row.id === item.beatId);
      const downloaded = await request(agreement.url);
      const html = await downloaded.text();
      assert.equal(downloaded.status, 200);
      const deliveredTerms = /<div class="terms">([\s\S]*?)<\/div>/.exec(html)?.[1];
      const entities = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" };
      assert.equal(deliveredTerms?.replace(/&(amp|lt|gt|quot|#39);/g, (_, entity) => entities[entity]), item.agreement);
      assert.ok(html.includes(quote.contentHash));
      assert.equal((await request(agreement.url, undefined, false)).status, 404);
    }
    if (verified.length) {
      assert.equal((await verified[0](purchase.files[0].url)).status, 404);
    }
    if (label === 'Basic') {
      assert.equal((await request('/preview/access-link', { reference: payment.reference }, false)).status, 404);
      const replacement = await success(request('/preview/access-link', { reference: payment.reference }));
      assert.notEqual(replacement.deliveryToken, deliveryToken);
      await success(request('/api/access/exchange', { token: replacement.deliveryToken }));
      assert.equal((await success(request('/api/access/order'))).reference, order.reference);
      console.log('PASS Recovery: a replacement link opens the same paid order.');
    }
    verified.push(request);
    console.log('PASS ' + label + ': ' + expected.map(file => file.filename).join(', ') + ' · ' + purchase.agreements.length + ' frozen agreement(s).');
  }
}
