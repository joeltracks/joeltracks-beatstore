import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { verifyWebhook } from '../scripts/verify-paystack-webhook.mjs';

const env = {
  VERCEL: '1', VERCEL_ENV: 'production', VERCEL_PROJECT_ID: 'prj_1Bj5725BEd2wSG5bKOvZuDn02WBd',
  VERCEL_GIT_COMMIT_REF: 'codex/checkout-staging', VERCEL_GIT_COMMIT_MESSAGE: 'Verify the Joel Tracks Paystack webhook on the December 14 production build',
  APP_ORIGIN: 'https://joeltracks.vercel.app',
  PAYSTACK_LIVE_SECRET_KEY: 'rk_live_' + randomBytes(24).toString('hex'),
  PAYSTACK_LIVE_WEBHOOK_SECRET: 'whsec_' + randomBytes(24).toString('hex')
};
const now = Date.parse('2026-12-14T07:40:00Z');
const row = { webhook_url: env.APP_ORIGIN + '/api/webhooks/paystack', enabled: true, webhook_url_code: 'WHK_demo' };
const details = { ...row, events: { transactions: ['charge.success'] } };
const list = { data: [row] };

async function run(responses, overrides = {}, time = now) {
  const calls = [];
  const result = await verifyWebhook({ ...env, ...overrides }, async (url, options) => {
    calls.push([url, options]);
    const value = responses[calls.length - 1];
    if (value instanceof Error) throw value;
    return value instanceof Response ? value : Response.json({ status: true, ...value });
  }, time);
  for (const [url, options] of calls) {
    assert.ok(url.startsWith('https://api.paystack.co/integration/webhooks/endpoints'));
    assert.equal(options.redirect, 'error');
    assert.ok(options.headers.Authorization === 'Bearer ' + env.PAYSTACK_LIVE_SECRET_KEY);
  }
  return [result, calls.map(([url, config]) => config.method + ' ' + url.split('endpoints')[1])];
}

test('only the approved production build can run the diagnostic, with checkout closed', async () => {
  for (const overrides of [
    { VERCEL: undefined }, { VERCEL_ENV: 'preview' }, { VERCEL_PROJECT_ID: 'other' },
    { VERCEL_GIT_COMMIT_REF: 'main' }, { VERCEL_GIT_COMMIT_MESSAGE: 'next release' },
    { APP_ORIGIN: 'https://example.com' }, { CHECKOUT_LIVE_ENABLED: 'true' },
    { PAYSTACK_LIVE_SECRET_KEY: '' }, { PAYSTACK_LIVE_WEBHOOK_SECRET: undefined }
  ]) assert.deepEqual((await run([], overrides))[1], []);
  assert.deepEqual(await run([], {}, Date.parse('2026-12-14T08:05:00Z')), ['skipped', []]);
});

test('follow cursors, recheck the exact subscription and ping it once without payment calls', async () => {
  assert.deepEqual(await run([
    { data: [{ ...row, webhook_url: row.webhook_url + '/other' }], meta: { next: 'a&b' } },
    list, { data: details }, { data: { ok: true, http_status: 200 } }
  ]), ['verified-200', ['GET ?limit=50', 'GET ?limit=50&next=a%26b', 'GET /WHK_demo', 'POST /WHK_demo/ping']]);
});

test('never ping unknown, duplicate, disabled, unaddressable or changed subscriptions', async () => {
  for (const [responses, expected] of [
    [[{ data: [] }], 'no-api-match'], [[{ data: [row, row] }], 'duplicate-endpoints'],
    [[{ data: [{ ...row, enabled: false }] }], 'disabled'],
    [[{ data: [{ ...row, webhook_url_code: 'WHK_../other' }] }], 'no-endpoint-code'],
    [[list, { data: { ...details, webhook_url: 'https://example.com' } }], 'endpoint-changed'],
    [[list, { data: { ...details, events: [] } }], 'missing-charge-success']
  ]) {
    const [result, calls] = await run(responses);
    assert.equal(result, expected);
    assert.ok(calls.every(call => call.startsWith('GET ')));
  }
});

test('report only fixed outcomes for API denials, transport errors and failed deliveries', async () => {
  const secret = env.PAYSTACK_LIVE_SECRET_KEY;
  for (const status of [401, 403]) {
    assert.equal((await run([Response.json({ message: secret }, { status })]))[0], 'list-rejected-' + status);
  }
  assert.equal((await run([new Error(secret)]))[0], 'list-request-failed');
  const check = async response => (await run([list, { data: details }, response]))[0];
  assert.equal(await check(Response.json({ message: 'Missing scope ' + secret }, { status: 403 })), 'ping-rejected-403-permission');
  assert.equal(await check({ data: { ok: false, http_status: null } }), 'ping-no-http-status');
  assert.equal(await check({ data: { ok: false, http_status: 401 } }), 'ping-failed-401');
  assert.equal(await check({ data: { ok: true, http_status: 202 } }), 'ping-failed-202');
});
