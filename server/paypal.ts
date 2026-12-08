import { CheckoutError, isCheckoutAmount, isJsonObject, isOrderReference, isUUID } from './checkout.ts';
import type { CheckoutOrder } from './checkout.ts';

const sandboxApi = 'https://api-m.sandbox.paypal.com';
const sandboxCheckout = 'https://www.sandbox.paypal.com';
export const isPayPalReference = (value: unknown): value is string =>
  typeof value === 'string' && /^JT-PP-[a-f0-9]{32}$/.test(value);
const providerId = (value: unknown): value is string => typeof value === 'string' && /^[A-Z0-9]{8,36}$/.test(value);

export interface PayPalAttempt {
  reference: string;
  order: CheckoutOrder;
}

interface PayPalOptions {
  sandboxClientId: string;
  sandboxClientSecret: string;
  sandboxMerchantId: string;
  sandboxWebhookId?: string;
  fetch?: typeof fetch;
}

export interface PayPalObservation {
  status: 'pending' | 'paid' | 'failed' | 'abandoned' | 'review';
  providerStatus: string;
  providerOrderId: string;
  captureId?: string;
  paidAt?: string;
  reason?: string;
}

function requireUsdAttempt(attempt: PayPalAttempt) {
  const { order } = attempt;
  if (!isPayPalReference(attempt.reference) || !isOrderReference(order.reference) || !isUUID(order.quoteId) ||
      order.currency !== 'USD' || !isCheckoutAmount(order.totalCents)) {
    throw new CheckoutError('PayPal requires a valid USD quote.', 409);
  }
}

function amountMatches(amount: unknown, expectedCents: number) {
  if (!isJsonObject(amount) || amount.currency_code !== 'USD' ||
      typeof amount.value !== 'string' || !/^\d{1,14}(?:\.\d{1,2})?$/.test(amount.value)) return false;
  const [whole, fraction = ''] = amount.value.split('.');
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0')) === BigInt(expectedCents);
}

export function payPalSandboxCheckoutLink(value: unknown, expectedId: string) {
  if (typeof value !== 'string' || value.length > 2048) return;
  try {
    const url = new URL(value);
    if (url.origin === sandboxCheckout && !url.username && !url.password &&
        url.pathname === '/checkoutnow' && url.searchParams.getAll('token').length === 1 &&
        url.searchParams.get('token') === expectedId) return url.href;
  } catch { return; }
}

function callback(value: string) {
  try {
    const url = new URL(value);
    const local = url.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(url.hostname);
    if ((url.protocol === 'https:' || local) && !url.username && !url.password && !url.hash) return url.href;
  } catch { /* Report invalid callback configuration below. */ }
  throw new CheckoutError('PayPal sandbox callback is not configured.', 503);
}

function inspectOrder(raw: Record<string, unknown>, attempt: PayPalAttempt, id: string, merchantId: string) {
  const { order } = attempt;
  const providerStatus = typeof raw.status === 'string' ? raw.status : 'UNKNOWN';
  const base = { providerStatus, providerOrderId: id };
  const review = (reason: string): PayPalObservation => ({ ...base, status: 'review', reason });
  const units: unknown[] = Array.isArray(raw.purchase_units) ? raw.purchase_units : [];
  const unit = units[0];
  if (raw.id !== id || raw.intent !== 'CAPTURE' || units.length !== 1 || !isJsonObject(unit) ||
      unit.reference_id !== attempt.reference || unit.invoice_id !== order.reference || unit.custom_id !== order.quoteId ||
      !isJsonObject(unit.payee) || unit.payee.merchant_id !== merchantId || !amountMatches(unit.amount, order.totalCents)) {
    return review('ORDER_VERIFICATION_MISMATCH');
  }

  const captures: unknown[] = isJsonObject(unit.payments) && Array.isArray(unit.payments.captures) ? unit.payments.captures : [];
  if (captures.length === 0) {
    if (providerStatus === 'VOIDED') return { ...base, status: 'abandoned' } satisfies PayPalObservation;
    if (['CREATED', 'SAVED', 'APPROVED', 'PAYER_ACTION_REQUIRED'].includes(providerStatus)) {
      return { ...base, status: 'pending' } satisfies PayPalObservation;
    }
    return review('CAPTURE_MISSING');
  }

  const capture = captures[0];
  if (captures.length !== 1 || !isJsonObject(capture) || !providerId(capture.id) || !amountMatches(capture.amount, order.totalCents)) {
    return review('CAPTURE_VERIFICATION_MISMATCH');
  }
  const observation = { ...base, captureId: capture.id };
  if (capture.status === 'PENDING') return { ...observation, status: 'pending' } satisfies PayPalObservation;
  if (capture.status === 'DECLINED' || capture.status === 'FAILED') {
    return { ...observation, status: 'failed' } satisfies PayPalObservation;
  }
  const paidAt = typeof capture.create_time === 'string' ? Date.parse(capture.create_time) : NaN;
  if (providerStatus === 'COMPLETED' && capture.status === 'COMPLETED' && capture.final_capture === true && Number.isFinite(paidAt)) {
    return { ...observation, status: 'paid', paidAt: new Date(paidAt).toISOString() } satisfies PayPalObservation;
  }
  return review('UNEXPECTED_CAPTURE_STATUS');
}

// Sandbox transport only. The caller supplies a persisted, shopper-scoped attempt, never a browser order ID.
export function createPayPalSandbox(options: PayPalOptions) {
  const { sandboxClientId, sandboxClientSecret, sandboxMerchantId } = options;
  if (!/^[A-Za-z0-9_-]{16,256}$/.test(sandboxClientId) ||
      !/^[A-Za-z0-9_-]{16,256}$/.test(sandboxClientSecret) || !providerId(sandboxMerchantId)) {
    throw new CheckoutError('PayPal sandbox credentials are not configured.', 503);
  }
  const send = options.fetch ?? fetch;
  let token: { value: string; expiresAt: number } | undefined;

  async function call(path: string, init: RequestInit) {
    try {
      return await send(sandboxApi + path, { ...init, redirect: 'error', signal: AbortSignal.timeout(12000) });
    } catch {
      throw new CheckoutError('PayPal is temporarily unavailable. Check the existing attempt.', 503);
    }
  }

  async function accessToken() {
    if (token && token.expiresAt > Date.now()) return token.value;
    const basic = btoa(sandboxClientId + ':' + sandboxClientSecret);
    const response = await call('/v1/oauth2/token', {
      method: 'POST', headers: { Authorization: 'Basic ' + basic, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'grant_type=client_credentials'
    });
    const data: unknown = await response.json().catch(() => null);
    if (!response.ok || !isJsonObject(data) || typeof data.access_token !== 'string' || !data.access_token ||
        typeof data.expires_in !== 'number' || !Number.isFinite(data.expires_in) || data.expires_in <= 0) {
      throw new CheckoutError('PayPal could not authorize the sandbox integration.', 503);
    }
    token = { value: data.access_token, expiresAt: Date.now() + Math.max(0, data.expires_in - 60) * 1000 };
    return token.value;
  }

  async function orderRequest(path: string, request?: { id: string; body: unknown }) {
    const response = await call('/v2/checkout/orders' + path, {
      method: request ? 'POST' : 'GET',
      headers: {
        Authorization: 'Bearer ' + await accessToken(),
        ...(request && { 'Content-Type': 'application/json', 'PayPal-Request-Id': request.id, Prefer: 'return=representation' })
      },
      body: request ? JSON.stringify(request.body) : undefined
    });
    if (response.status === 401) token = undefined;
    const data: unknown = await response.json().catch(() => null);
    if (!response.ok || !isJsonObject(data)) {
      throw new CheckoutError('PayPal could not confirm this request. Check the existing attempt.', 503);
    }
    return data;
  }

  async function readOrder(attempt: PayPalAttempt, storedId: string) {
    requireUsdAttempt(attempt);
    if (!providerId(storedId)) throw new CheckoutError('The PayPal order reference is unavailable.', 409);
    const path = '/' + storedId;
    return inspectOrder(await orderRequest(path), attempt, storedId, sandboxMerchantId);
  }

  return {
    async authenticateWebhook(headers: Headers, event: Record<string, unknown>) {
      const webhookId = options.sandboxWebhookId;
      if (!providerId(webhookId)) throw new CheckoutError('PayPal sandbox webhook verification is unavailable.', 503);
      const transmissionId = headers.get('paypal-transmission-id');
      const transmissionTime = headers.get('paypal-transmission-time');
      const signature = headers.get('paypal-transmission-sig');
      const certificate = headers.get('paypal-cert-url');
      const algorithm = headers.get('paypal-auth-algo');
      if (!transmissionId || !/^[A-Za-z0-9-]{1,100}$/.test(transmissionId) || !transmissionTime ||
          transmissionTime.length > 40 || !Number.isFinite(Date.parse(transmissionTime)) ||
          !signature || !/^[A-Za-z0-9+/=]{1,1024}$/.test(signature) || algorithm !== 'SHA256withRSA' ||
          !certificate || !/^https:\/\/api(?:-m)?\.sandbox\.paypal\.com\/v1\/notifications\/certs\/[A-Za-z0-9_-]{1,100}$/.test(certificate)) {
        return false;
      }
      const response = await call('/v1/notifications/verify-webhook-signature', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + await accessToken(), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          auth_algo: algorithm,
          cert_url: certificate,
          transmission_id: transmissionId,
          transmission_sig: signature,
          transmission_time: transmissionTime,
          webhook_id: webhookId,
          webhook_event: event
        })
      });
      if (!response.ok) throw new CheckoutError('PayPal could not verify the webhook. Retry delivery.', 503);
      const data: unknown = await response.json().catch(() => null);
      if (!isJsonObject(data) || !['SUCCESS', 'FAILURE'].includes(String(data.verification_status))) {
        throw new CheckoutError('PayPal did not return a webhook verification result.', 503);
      }
      return data.verification_status === 'SUCCESS';
    },
    async initialize(attempt: PayPalAttempt, returnUrl: string, cancelUrl: string) {
      requireUsdAttempt(attempt);
      if (attempt.order.status !== 'pending') throw new CheckoutError('This order cannot be initialized.', 409);
      const cents = BigInt(attempt.order.totalCents);
      const amount = (cents / 100n).toString() + '.' + (cents % 100n).toString().padStart(2, '0');
      const response = await orderRequest('', {
        id: 'i-' + attempt.reference.slice(6),
        body: {
          intent: 'CAPTURE',
          purchase_units: [{
            reference_id: attempt.reference, invoice_id: attempt.order.reference, custom_id: attempt.order.quoteId,
            amount: { currency_code: 'USD', value: amount }
          }],
          payment_source: { paypal: { experience_context: {
            shipping_preference: 'NO_SHIPPING', user_action: 'PAY_NOW',
            return_url: callback(returnUrl), cancel_url: callback(cancelUrl)
          } } }
        }
      });
      const id = response.id;
      if (!providerId(id) || (response.status !== 'PAYER_ACTION_REQUIRED' && response.status !== 'CREATED')) {
        throw new CheckoutError('PayPal did not return an approvable sandbox order.', 503);
      }
      const links: unknown[] = Array.isArray(response.links) ? response.links : [];
      for (const link of links) {
        if (!isJsonObject(link) || (link.rel !== 'payer-action' && link.rel !== 'approve')) continue;
        const authorizationUrl = payPalSandboxCheckoutLink(link.href, id);
        if (authorizationUrl) return { providerOrderId: id, authorizationUrl };
      }
      throw new CheckoutError('PayPal did not return a valid sandbox checkout link.', 503);
    },
    observe: readOrder,
    async captureApproved(attempt: PayPalAttempt, storedId: string) {
      const before = await readOrder(attempt, storedId);
      if (attempt.order.status !== 'pending' || before.status !== 'pending' ||
          before.providerStatus !== 'APPROVED' || before.captureId) return before;
      // The service must lease capture on the attempt before calling this method.
      // A lost response is reconciled by reading this same provider order.
      try {
        await orderRequest('/' + storedId + '/capture', { id: 'c-' + attempt.reference.slice(6), body: {} });
      } catch {
        // PayPal can capture successfully even if its response is lost.
        return readOrder(attempt, storedId);
      }
      return readOrder(attempt, storedId);
    }
  };
}
