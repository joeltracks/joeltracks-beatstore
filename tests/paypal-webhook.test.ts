import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../server/app.ts';
import type { createCheckoutRepository } from '../server/checkout-repository.ts';
import type { PaymentAttempt } from '../server/checkout.ts';
import { createPayPalSandbox } from '../server/paypal.ts';
import { parsePayPalWebhook, type PayPalWebhookRepository } from '../server/paypal-webhook.ts';

const origin = 'https://store.example';
const orderId = 'ORDERSANDBOX1234';
const captureId = 'CAPTURESANDBOX123';
const merchant = 'SELLER123456';
const webhookId = 'WEBHOOK1234567';
const attempt: PaymentAttempt = {
  reference: 'JT-PP-' + 'a'.repeat(32), provider: 'paypal', paypalOrderId: orderId, status: 'pending',
  order: { reference: 'JT-' + 'b'.repeat(32), quoteId: '10000000-0000-4000-8000-000000000001',
    buyerEmail: 'buyer@example.invalid', currency: 'USD', totalCents: 5000, status: 'pending' }
};
const headers = {
  'content-type': 'application/json',
  'paypal-transmission-id': 'transmission-example-01',
  'paypal-transmission-time': '2026-12-07T14:00:00Z',
  'paypal-transmission-sig': 'dGVzdC1zaWduYXR1cmU=',
  'paypal-cert-url': 'https://api.sandbox.paypal.com/v1/notifications/certs/CERT-example',
  'paypal-auth-algo': 'SHA256withRSA'
};
const approved = { id: 'WH-ORDER-APPROVED', event_type: 'CHECKOUT.ORDER.APPROVED',
  create_time: '2026-12-07T14:00:00Z', resource: { id: orderId } };
const completed = { ...approved, id: 'WH-CAPTURE-COMPLETED', event_type: 'PAYMENT.CAPTURE.COMPLETED',
  resource: { id: captureId, supplementary_data: { related_ids: { order_id: orderId } } } };

function fixture() {
  const current = structuredClone(attempt);
  const stats = { verify: 0, read: 0, settle: 0, capture: 0, failVerification: false, rejectedSignature: false,
    failCaptureResponse: false, providerCaptured: false, wrongPayee: false, linked: true };
  const receipts = new Map<string, Awaited<ReturnType<PayPalWebhookRepository['recordPayPalEvent']>>>();
  let claimed = false;
  const webhooks: PayPalWebhookRepository = {
    async recordPayPalEvent(event) {
      if (!receipts.has(event.id)) receipts.set(event.id, 'pending');
      return receipts.get(event.id)!;
    },
    async payPalAttemptForEvent() { return stats.linked ? current : null; },
    async claimPayPalEventCapture() {
      if (claimed) return false;
      claimed = true;
      return true;
    },
    async finishPayPalEvent(eventId, disposition, _reference, observation) {
      if (receipts.get(eventId) !== 'pending') return;
      if (observation?.status === 'paid' && current.status !== 'paid') {
        stats.settle++;
        current.status = 'paid';
        current.order.status = 'paid';
      }
      receipts.set(eventId, disposition);
    }
  };
  const repository = webhooks as ReturnType<typeof createCheckoutRepository>;
  const provider = createPayPalSandbox({
    sandboxClientId: 'sandbox-client-fixture',
    sandboxClientSecret: 'sandbox-secret-fixture',
    sandboxMerchantId: merchant,
    sandboxWebhookId: webhookId,
    async fetch(input, init) {
      const request = new Request(input, init);
      const url = new URL(request.url);
      assert.equal(url.origin, 'https://api-m.sandbox.paypal.com');
      if (url.pathname === '/v1/oauth2/token') return Response.json({ access_token: 'fixture-token', expires_in: 3600 });
      assert.equal(request.headers.get('authorization'), 'Bearer fixture-token');
      if (url.pathname === '/v1/notifications/verify-webhook-signature') {
        stats.verify++;
        const envelope = await request.json();
        assert.equal(envelope.webhook_id, webhookId);
        assert.equal(envelope.cert_url, headers['paypal-cert-url']);
        assert.ok(envelope.webhook_event.id);
        if (stats.failVerification) return Response.json({}, { status: 503 });
        return Response.json({ verification_status: stats.rejectedSignature ? 'FAILURE' : 'SUCCESS' });
      }
      if (url.pathname === '/v2/checkout/orders/' + orderId + '/capture') {
        assert.equal(request.headers.get('paypal-request-id'), 'c-' + 'a'.repeat(32));
        stats.capture++;
        stats.providerCaptured = true;
        if (stats.failCaptureResponse) throw new Error('Transport interrupted after capture.');
        return Response.json({ id: orderId, status: 'COMPLETED' });
      }
      assert.equal(url.pathname, '/v2/checkout/orders/' + orderId);
      stats.read++;
      const amount = { currency_code: 'USD', value: '50.00' };
      return Response.json({
        id: orderId, intent: 'CAPTURE', status: stats.providerCaptured ? 'COMPLETED' : 'APPROVED',
        purchase_units: [{ reference_id: attempt.reference, invoice_id: attempt.order.reference, custom_id: attempt.order.quoteId,
          amount, payee: { merchant_id: stats.wrongPayee ? 'WRONGMERCHANT' : merchant },
          ...(stats.providerCaptured && { payments: { captures: [{ id: captureId, status: 'COMPLETED', amount,
            final_capture: true, create_time: approved.create_time }] } })
        }]
      });
    }
  });
  const app = createApp({ checkout: { repository, paypal: { repository, provider }, quoteLifetimeSeconds: 300 } });
  const send = (body: object, fields = headers) => app.fetch(new Request(origin + '/api/webhooks/paypal', {
    method: 'POST', headers: fields, body: JSON.stringify(body)
  }), { APP_ORIGIN: origin });
  return { stats, receipts, current, send };
}

test('rejects a forged signature without creating a ledger entry or touching an order', async () => {
  const x = fixture();
  x.stats.rejectedSignature = true;
  assert.equal((await x.send(approved)).status, 401);
  assert.equal(x.stats.read, 0);
  assert.equal(x.receipts.size, 0);
  assert.equal((await x.send(approved, { ...headers, 'paypal-cert-url': 'https://elsewhere.example/cert' })).status, 401);
  assert.equal(x.stats.verify, 1);
});

test('concurrent approval deliveries capture and settle once even if the capture response is lost', async () => {
  const x = fixture();
  x.stats.failCaptureResponse = true;
  const replies = await Promise.all([x.send(approved), x.send(approved)]);
  assert.ok(replies.some(reply => reply.status === 200));
  assert.equal((await x.send(approved)).status, 200);
  assert.equal((await x.send(completed)).status, 200);
  assert.deepEqual([x.stats.capture, x.stats.settle, x.current.status], [1, 1, 'paid']);
  assert.equal(x.receipts.get(approved.id), 'processed');
});

test('completion waits for independent verification and never initiates a capture', async () => {
  const x = fixture();
  assert.equal((await x.send(completed)).status, 503);
  assert.equal(x.receipts.get(completed.id), 'pending');
  assert.equal(x.stats.settle, 0);
  x.stats.providerCaptured = true;
  assert.equal((await x.send(completed)).status, 200);
  assert.deepEqual([x.stats.capture, x.stats.settle], [0, 1]);
});

test('a mismatched merchant is held for review and never captured', async () => {
  const x = fixture();
  x.stats.wrongPayee = true;
  assert.equal((await x.send(approved)).status, 200);
  assert.equal(x.receipts.get(approved.id), 'review');
  assert.deepEqual([x.stats.capture, x.stats.settle], [0, 0]);
});

test('signed refunds and unmatched disputes are recorded without changing entitlement state', async () => {
  const x = fixture();
  x.current.status = 'paid';
  x.current.order.status = 'paid';
  const refunded = { ...completed, id: 'WH-CAPTURE-REFUND', event_type: 'PAYMENT.CAPTURE.REFUNDED',
    resource: { id: 'REFUNDSANDBOX001', links: [{ rel: 'up', href: 'https://api.sandbox.paypal.com/v2/payments/captures/' + captureId }] } };
  assert.equal(parsePayPalWebhook(refunded)?.captureId, captureId);
  assert.equal((await x.send(refunded)).status, 200);
  assert.equal(x.receipts.get(refunded.id), 'review');
  x.stats.linked = false;
  const disputed = { ...completed, id: 'WH-CUSTOMER-DISPUTE', event_type: 'CUSTOMER.DISPUTE.CREATED',
    resource: { disputed_transactions: [{ seller_transaction_id: captureId }] } };
  assert.equal((await x.send(disputed)).status, 200);
  assert.equal(x.receipts.get(disputed.id), 'unmatched');
  assert.equal(x.current.order.status, 'paid');
  assert.equal(x.stats.read, 0);
});

test('a verifier outage returns a retryable status without acknowledging the event', async () => {
  const x = fixture();
  x.stats.failVerification = true;
  assert.equal((await x.send(approved)).status, 503);
  assert.equal(x.receipts.size, 0);
});
