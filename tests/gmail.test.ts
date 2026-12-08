import test from 'node:test';
import assert from 'node:assert/strict';
import { processAccessEmails, type Bindings } from '../server/app.ts';
import { createGmailSender, gmailMessageId, GmailMailError } from '../server/gmail.ts';
import type { GmailDeliveryQueue, GmailMailJob } from '../server/repository.ts';
import { purchaseConfirmationEmail } from '../server/resend.ts';
import { seal } from '../server/security.ts';

const fixture = { clientId: 'client-id-fixture', clientSecret: 'secret-fixture', refreshToken: 'refresh-fixture' };
const owner = 'joeltracks2000@gmail.com';
const receipt = {
  reference: 'JT-GMAIL-TEST', currency: 'USD', totalCents: 5000,
  items: [{ title: 'Après Minuit', license: 'Basic License' }]
};
const job = { id: 'job-1', email: 'buyer@example.test', url: 'https://store.example/access#token=sample' };
const confirmation = purchaseConfirmationEmail(job, receipt);

function mockGmail(result: () => Promise<Response> | Response) {
  const calls: Request[] = [];
  const fetchMock: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    calls.push(request);
    if (request.url === 'https://oauth2.googleapis.com/token')
      return Response.json({ access_token: 'short-lived-token', expires_in: 3600 });
    return result();
  };
  return { calls, submit: createGmailSender(fixture, fetchMock) };
}

test('Gmail submits a UTF-8 confirmation from Joel Tracks using a stable message ID', async () => {
  const { calls, submit } = mockGmail(() => Response.json({ id: '19e7test123' }));
  assert.equal(await submit(confirmation), '19e7test123');
  assert.equal(await submit(confirmation), '19e7test123');
  assert.equal(calls.length, 3, 'the short-lived access token is reused');
  assert.equal(new URLSearchParams(await calls[0].text()).get('grant_type'), 'refresh_token');
  assert.equal(calls[1].url, 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send');
  assert.equal(calls[1].headers.get('Authorization'), 'Bearer short-lived-token');
  assert.equal(calls[1].redirect, 'error');
  const { raw } = await calls[1].json() as { raw: string };
  const mime = Buffer.from(raw, 'base64url').toString('utf8');
  const [headers, body] = mime.split('\r\n\r\n');
  assert.ok(headers.includes('From: Joel Tracks <' + owner + '>'));
  assert.ok(headers.includes('Reply-To: ' + owner));
  assert.ok(headers.includes('To: buyer@example.test'));
  assert.ok(headers.includes('Message-ID: ' + await gmailMessageId(confirmation.idempotencyKey)));
  const subject = [...headers.matchAll(/=\?UTF-8\?B\?([^?]+)\?=/g)].map(match => Buffer.from(match[1], 'base64').toString()).join('');
  assert.equal(subject, confirmation.subject);
  assert.equal(Buffer.from(body, 'base64').toString('utf8'), confirmation.text);
});

test('Gmail rejects multiple recipients before requesting an access token', async () => {
  const { calls, submit } = mockGmail(() => Response.json({ id: 'unused' }));
  await assert.rejects(submit({ ...confirmation, to: 'buyer@example.test\r\nBcc: other@example.test' }),
    (error: GmailMailError) => error.outcome === 'rejected');
  assert.equal(calls.length, 0);
});

test('Gmail distinguishes known rejection, throttling and uncertain submission', async () => {
  for (const [result, outcome] of [
    [() => new Response(null, { status: 401 }), 'authorization_required'],
    [() => new Response(null, { status: 429 }), 'retry'],
    [() => new Response(null, { status: 503 }), 'uncertain'],
    [() => Response.json({}), 'uncertain'],
    [async () => { throw new Error('timeout'); }, 'uncertain']
  ] as const) {
    const { calls, submit } = mockGmail(result);
    await assert.rejects(submit(confirmation), (error: GmailMailError) => error.outcome === outcome);
    assert.equal(calls.length, 2, 'provider submission is never retried by the transport');
  }
});

const env: Bindings = {
  APP_ORIGIN: 'https://store.example', SUPABASE_URL: 'https://db.example', SUPABASE_SECRET_KEY: 'local-test',
  ACCESS_SECRET: 'test-key-for-encrypted-mail-payloads'
};
async function mockedQueue() {
  const jobs: GmailMailJob[] = [{ id: job.id, payload: await seal(env.ACCESS_SECRET!, { ...job, receipt }), attempts: 1, claim: 'claim-1' }];
  const outcomes: string[] = [];
  const queue: GmailDeliveryQueue = {
    async claimGmailMail() { return jobs.shift() ?? null; },
    async finishGmailMail(job, outcome) {
      assert.equal(job.claim, 'claim-1');
      outcomes.push(outcome);
      return true;
    }
  };
  return { queue, outcomes };
}

test('Gmail outbox puts an ambiguous provider submission in review', async () => {
  const { queue, outcomes } = await mockedQueue();
  await processAccessEmails(env, { gmail: {
    queue, submit: async () => { throw new GmailMailError('uncertain'); }
  } });
  assert.deepEqual(outcomes, ['uncertain']);
});

test('Gmail outbox never requeues a message when recording acceptance fails', async () => {
  const { queue } = await mockedQueue();
  const outcomes: string[] = [];
  queue.finishGmailMail = async (_job, outcome, messageId) => {
    outcomes.push(outcome);
    assert.equal(messageId, 'provider-id');
    throw new Error('database unavailable');
  };
  await assert.rejects(processAccessEmails(env, { gmail: { queue, submit: async () => 'provider-id' } }), /database unavailable/);
  assert.deepEqual(outcomes, ['sent']);
});
