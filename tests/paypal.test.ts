import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPayPalSandbox, type PayPalAttempt } from '../server/paypal.ts';

const api = 'https://api-m.sandbox.paypal.com';
const id = '12345678SANDBOX11';
const captureId = '12345678CAPTURE11';
const merchantId = 'MERCHANT12345';
const attempt: PayPalAttempt = {
  reference: 'JT-PP-' + 'a'.repeat(32),
  order: {
    reference: 'JT-' + 'b'.repeat(32), quoteId: '10000000-0000-4000-8000-000000000001',
    buyerEmail: 'sandbox@example.test', currency: 'USD', totalCents: 5001, status: 'pending'
  }
};
const returnUrl = 'http://127.0.0.1:4188/api/paypal/return';
const cancelUrl = 'http://127.0.0.1:4188/api/paypal/cancel';
const amount = { value: '50.01', currency_code: 'USD' };
const capture = {
  id: captureId, status: 'COMPLETED', amount, final_capture: true, create_time: '2026-12-06T13:20:00Z'
};

function providerOrder(status: string, unitOverrides: Record<string, unknown> = {}) {
  return {
    id, intent: 'CAPTURE', status,
    purchase_units: [{
      reference_id: attempt.reference, invoice_id: attempt.order.reference, custom_id: attempt.order.quoteId,
      payee: { merchant_id: merchantId }, amount,
      ...(status === 'COMPLETED' && { payments: { captures: [capture] } }), ...unitOverrides
    }]
  };
}

function mocked(orders: (request: Request) => Response | Promise<Response>) {
  const requests: Request[] = [];
  const adapter = createPayPalSandbox({
    sandboxClientId: 'sandbox-fixture-client-id', sandboxClientSecret: 'sandbox-fixture-client-secret',
    sandboxMerchantId: merchantId,
    fetch: async (input, init) => {
      const request = new Request(input, init);
      requests.push(request);
      assert.equal(new URL(request.url).origin, api);
      assert.equal(request.redirect, 'error');
      if (request.url.endsWith('/v1/oauth2/token')) {
        assert.equal(await request.text(), 'grant_type=client_credentials');
        return Response.json({ access_token: 'fixture-token', expires_in: 3600 });
      }
      assert.equal(request.headers.get('authorization'), 'Bearer fixture-token');
      return orders(request);
    }
  });
  return { adapter, requests };
}

test('initializes sandbox checkout with the canonical USD amount and stable attempt key', async () => {
  const { adapter } = mocked(async request => {
    assert.equal(request.url, api + '/v2/checkout/orders');
    assert.equal(request.method, 'POST');
    assert.equal(request.headers.get('paypal-request-id'), 'i-' + 'a'.repeat(32));
    const body = await request.json();
    assert.equal(body.intent, 'CAPTURE');
    assert.deepEqual(body.purchase_units, [{
      reference_id: attempt.reference, invoice_id: attempt.order.reference, custom_id: attempt.order.quoteId, amount
    }]);
    assert.equal(body.payment_source.paypal.experience_context.shipping_preference, 'NO_SHIPPING');
    return Response.json({
      id, status: 'PAYER_ACTION_REQUIRED',
      links: [{ rel: 'payer-action', href: 'https://www.sandbox.paypal.com/checkoutnow?token=' + id }]
    });
  });
  assert.deepEqual(await adapter.initialize(attempt, returnUrl, cancelUrl), {
    providerOrderId: id, authorizationUrl: 'https://www.sandbox.paypal.com/checkoutnow?token=' + id
  });
});

test('rejects unsupported charge currency and live or unrelated approval URLs', async () => {
  const { adapter, requests } = mocked(() => Response.json({
    id, status: 'PAYER_ACTION_REQUIRED', links: [
      { rel: 'payer-action', href: 'https://www.paypal.com/checkoutnow?token=' + id },
      { rel: 'approve', href: 'https://www.sandbox.paypal.com/checkoutnow?token=OTHERORDER' }
    ]
  }));
  await assert.rejects(adapter.initialize({
    ...attempt, order: { ...attempt.order, currency: 'KES' }
  }, returnUrl, cancelUrl), /valid USD quote/);
  assert.equal(requests.length, 0);
  await assert.rejects(adapter.initialize(attempt, returnUrl, cancelUrl), /valid sandbox checkout link/);
});

test('captures only after verified approval, checks the final capture independently and reuses it', async () => {
  let captures = 0;
  const { adapter } = mocked(request => {
    if (request.url.endsWith('/capture')) {
      assert.equal(request.headers.get('paypal-request-id'), 'c-' + 'a'.repeat(32));
      captures++;
      return Response.json({ id, status: 'COMPLETED' });
    }
    assert.equal(request.method, 'GET');
    return Response.json(providerOrder(captures ? 'COMPLETED' : 'APPROVED'));
  });
  const settled = await adapter.captureApproved(attempt, id);
  assert.equal(settled.status, 'paid');
  assert.equal(settled.captureId, captureId);
  assert.deepEqual(await adapter.captureApproved(attempt, id), settled);
  assert.equal(captures, 1);
});

test('rejects mismatched payee or quote amounts before capture, and mismatched capture amounts before fulfillment', async () => {
  const attempts = [
    providerOrder('APPROVED', { payee: { merchant_id: 'OTHERSELLER01' } }),
    providerOrder('APPROVED', { amount: { ...amount, currency_code: 'EUR' } }),
    providerOrder('COMPLETED', { payments: { captures: [{ ...capture, amount: { ...amount, value: '0.01' } }] } })
  ];
  for (const response of attempts) {
    const { adapter } = mocked(request => {
      assert.equal(request.method, 'GET');
      return Response.json(response);
    });
    assert.equal((await adapter.captureApproved(attempt, id)).status, 'review');
  }
});

test('distinguishes a pending capture, a declined capture, and a voided order', async () => {
  for (const [response, expected] of [
    [providerOrder('COMPLETED', { payments: { captures: [{ ...capture, status: 'PENDING' }] } }), 'pending'],
    [providerOrder('COMPLETED', { payments: { captures: [{ ...capture, status: 'DECLINED' }] } }), 'failed'],
    [providerOrder('VOIDED'), 'abandoned']
  ] as const) {
    const { adapter } = mocked(() => Response.json(response));
    assert.equal((await adapter.observe(attempt, id)).status, expected);
  }
});
