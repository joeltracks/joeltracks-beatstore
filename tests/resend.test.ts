import test from 'node:test';
import assert from 'node:assert/strict';
import { createOrderSender, orderAccessEmail, purchaseConfirmationEmail, sendResendEmail } from '../server/resend.ts';

const job = { id: 'job-1', email: 'buyer@example.test', url: 'https://store.example/access#token=sample' };
const sender = { apiKey: 're_test_fixture', from: 'Joel Tracks <orders@example.test>', replyTo: 'joeltracks2000@gmail.com' };

test('branded receipts and replacement links direct replies to hello', async () => {
  const submit=createOrderSender(sender.apiKey,async (url,init)=>{
    const body=await new Request(url,init).json();
    assert.equal(body.from,'Joel Tracks <orders@joeltracks.com>');
    assert.equal(body.reply_to,'hello@joeltracks.com');
    assert.deepEqual(body.to,[job.email]);
    assert(body.text.includes(job.url));
    return Response.json({id:crypto.randomUUID()});
  });
  await submit(orderAccessEmail(job));
  await submit(purchaseConfirmationEmail(job,{reference:'JT-TEST',currency:'USD',totalCents:10000,
    items:[{title:'Test beat',license:'Premium License'}]}));
});

test('Resend sends the same idempotency key and message for each retry', async () => {
  const email = purchaseConfirmationEmail(job, {
    reference: 'JT-SAMPLE', currency: 'USD', totalCents: 5000,
    items: [{ title: 'Sample beat', license: 'Basic License' }]
  });
  const requests: string[] = [];
  const mockSend: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    assert.equal(request.url, 'https://api.resend.com/emails');
    assert.equal(request.method, 'POST');
    assert.equal(request.redirect, 'error');
    assert.equal(request.headers.get('Idempotency-Key'), 'purchase-confirmation/job-1');
    const body = await request.text();
    requests.push(body);
    const message = JSON.parse(body);
    assert.deepEqual(message.to, [job.email]);
    assert.equal(message.from, sender.from);
    assert.equal(message.reply_to, sender.replyTo);
    assert.match(message.text, /Total paid: USD\s50\.00/);
    assert.ok(message.text.includes(job.url));
    assert.equal(Object.hasOwn(message, 'attachments'), false);
    return Response.json({ id: '06e95034-9a54-4294-b90d-f5d78a990159' });
  };
  await sendResendEmail(sender, email, mockSend);
  await sendResendEmail(sender, email, mockSend);
  assert.equal(requests[0], requests[1]);
});

test('Resend failures and missing submission IDs remain retryable by the existing outbox', async () => {
  const email = orderAccessEmail(job);
  assert.equal(email.idempotencyKey, 'order-access/job-1');
  await assert.rejects(sendResendEmail(sender, email, async () => new Response('', { status: 429 })), /EMAIL_UNAVAILABLE/);
  await assert.rejects(sendResendEmail(sender, email, async () => Response.json({})), /EMAIL_UNAVAILABLE/);
});
