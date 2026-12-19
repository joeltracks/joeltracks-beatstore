import type { Context, Hono } from 'hono';
import { getCookie, setCookie } from 'hono/cookie';
import type { Bindings } from './app.ts';
import { hash, randomToken, validToken } from './security.ts';
import {
  CheckoutError, createCheckoutService, isContentHash, isJsonObject, isOrderReference, isPaymentReference, isUUID
} from './checkout.ts';
import type { CheckoutDependencies, PaymentAttempt } from './checkout.ts';
import { isPaystackCheckoutUrl, parseChargeEvent } from './paystack.ts';
import { isPayPalReference, payPalSandboxCheckoutLink } from './paypal.ts';
import { createPayPalCheckoutService } from './paypal-checkout.ts';
import { parsePayPalWebhook, receivePayPalEvent } from './paypal-webhook.ts';

type CheckoutContext = Context<{ Bindings: Bindings }>;
export const paystackWebhookPath = '/api/webhooks/paystack';
export const payPalWebhookPath = '/api/webhooks/paypal';
const checkoutUnavailable = 'Checkout is not open yet. Please contact JT about licensing.';
const shopperMaxAge = 1800;

function shopperCookie(origin: string) { return origin.startsWith('https:') ? '__Host-jt-checkout' : 'jt-checkout-local'; }

function publicAttempt(attempt: PaymentAttempt) {
  const authorizationUrl = attempt.provider === 'paypal' && attempt.paypalOrderId
    ? payPalSandboxCheckoutLink(attempt.authorizationUrl, attempt.paypalOrderId)
    : isPaystackCheckoutUrl(attempt.authorizationUrl) ? attempt.authorizationUrl : undefined;
  return {
    reference: attempt.reference,
    orderReference: attempt.order.reference,
    orderStatus: attempt.order.status,
    currency: attempt.order.currency,
    totalCents: attempt.order.totalCents,
    status: attempt.status,
    authorizationUrl: attempt.status === 'pending' ? authorizationUrl : undefined
  };
}

export function registerCheckoutRoutes(
  app: Hono<{ Bindings: Bindings }>, dependencies: CheckoutDependencies | undefined, getOrigin: (env: Bindings) => string
) {
  const service = dependencies && createCheckoutService(dependencies);
  const paypal = dependencies?.paypal && createPayPalCheckoutService(dependencies.paypal);
  const run = async (c: CheckoutContext, action: (origin: string, checkout: NonNullable<typeof service>) => Promise<Response>) => {
    const origin = getOrigin(c.env);
    if (!service || !origin) return c.json({ error: checkoutUnavailable }, 503);
    try { return await action(origin, service); }
    catch (error) {
      if (error instanceof CheckoutError) return c.json({ error: error.message }, error.status);
      throw error;
    }
  };
  async function shopper(c: CheckoutContext, origin: string) {
    const token = getCookie(c, shopperCookie(origin));
    if (!validToken(token)) throw new CheckoutError('Start checkout to access this record.', 404);
    return hash(token);
  }

  app.post('/api/quotes', c => run(c, async (origin, checkout) => {
    const previous = getCookie(c, shopperCookie(origin));
    const token = validToken(previous) ? previous : randomToken();
    const quote = await checkout.quote(await hash(token), await c.req.json());
    setCookie(c, shopperCookie(origin), token, {
      httpOnly: true, secure: origin.startsWith('https:'), sameSite: 'Lax', path: '/', maxAge: shopperMaxAge
    });
    return c.json({ quote }, 201);
  }));
  app.post('/api/quotes/:id/accept', c => run(c, async (origin, checkout) => {
    const id = c.req.param('id');
    const input: unknown = await c.req.json();
    if (!isUUID(id) || !isJsonObject(input) || input.accepted !== true || !isContentHash(input.contentHash)) {
      throw new CheckoutError('Review and affirmatively accept the current quote.');
    }
    const order = await checkout.accept(await shopper(c, origin), id.toLowerCase(), input.contentHash);
    return c.json({ order: { reference: order.reference, currency: order.currency, totalCents: order.totalCents, status: order.status } });
  }));
  app.post('/api/payment-attempts', c => run(c, async (origin, checkout) => {
    const input: unknown = await c.req.json();
    if (!isJsonObject(input) || !isOrderReference(input.orderReference)) throw new CheckoutError('Invalid order reference.');
    const attempt = await checkout.initialize(await shopper(c, origin), input.orderReference, origin);
    const ids = input.analytics;
    if (dependencies?.analytics && attempt.status === 'pending' &&
        getCookie(c, '__Host-jt-cookie-choice') === 'v2.granted' &&
        isJsonObject(ids) && isUUID(ids.visitor) && isUUID(ids.session)) {
      try {
        await dependencies.analytics.attribute(attempt.reference, ids.visitor, ids.session);
      } catch {
        console.warn('purchase_attribution_unavailable');
      }
    }
    return c.json({ payment: publicAttempt(attempt) }, attempt.status === 'initializing' ? 202 : 200);
  }));
  app.post('/api/payment-attempts/paypal', c => run(c, async origin => {
    if (!paypal) throw new CheckoutError('PayPal checkout is unavailable.', 503);
    const input: unknown = await c.req.json();
    if (!isJsonObject(input) || !isOrderReference(input.orderReference)) throw new CheckoutError('Invalid order reference.');
    const attempt = await paypal.initialize(await shopper(c, origin), input.orderReference, origin);
    return c.json({ payment: publicAttempt(attempt) }, attempt.status === 'initializing' ? 202 : 200);
  }));
  app.get('/api/payment-attempts/callback', c => run(c, async (origin, checkout) => {
    const reference = c.req.query('reference');
    const token = getCookie(c, shopperCookie(origin));
    const landing = new URL('/', origin);
    landing.hash = 'checkout';
    // Browser returns never verify payment, initialize it again, or establish an order session.
    if (isPaymentReference(reference) && validToken(token) && await checkout.status(await hash(token), reference)) {
      landing.searchParams.set('paymentReference', reference);
    }
    return c.redirect(landing.pathname + landing.search + landing.hash, 303);
  }));
  app.get('/api/payment-attempts/paypal/callback', c => run(c, async origin => {
    if (!paypal) throw new CheckoutError('PayPal checkout is unavailable.', 503);
    const reference = c.req.query('reference');
    const token = getCookie(c, shopperCookie(origin));
    const landing = new URL('/', origin);
    landing.hash = 'checkout';
    if (isPayPalReference(reference) && validToken(token)) {
      const attempt = await paypal.status(await hash(token), reference);
      if (attempt?.paypalOrderId && attempt.paypalOrderId === c.req.query('token')) {
        landing.searchParams.set('paymentReference', reference);
        if (c.req.query('cancel') === '1') landing.searchParams.set('cancelled', '1');
      }
    }
    return c.redirect(landing.pathname + landing.search + landing.hash, 303);
  }));
  app.post('/api/payment-attempts/paypal/:reference/verify', c => run(c, async origin => {
    if (!paypal) throw new CheckoutError('PayPal checkout is unavailable.', 503);
    const reference = c.req.param('reference');
    if (!isPayPalReference(reference)) throw new CheckoutError('Payment attempt not found.', 404);
    return c.json({ payment: publicAttempt(await paypal.verify(await shopper(c, origin), reference)) });
  }));
  app.get('/api/payment-attempts/paypal/:reference', c => run(c, async origin => {
    const reference = c.req.param('reference');
    if (!paypal || !isPayPalReference(reference)) throw new CheckoutError('Payment attempt not found.', 404);
    const attempt = await paypal.status(await shopper(c, origin), reference);
    if (!attempt) throw new CheckoutError('Payment attempt not found.', 404);
    return c.json({ payment: publicAttempt(attempt) });
  }));
  app.get('/api/payment-attempts/:reference', c => run(c, async (origin, checkout) => {
    const reference = c.req.param('reference');
    if (!isPaymentReference(reference)) throw new CheckoutError('Payment attempt not found.', 404);
    const attempt = await checkout.status(await shopper(c, origin), reference);
    if (!attempt) throw new CheckoutError('Payment attempt not found.', 404);
    return c.json({ payment: publicAttempt(attempt) });
  }));
  app.post('/api/payment-attempts/:reference/verify', c => run(c, async (origin, checkout) => {
    const reference = c.req.param('reference');
    if (!isPaymentReference(reference)) throw new CheckoutError('Payment attempt not found.', 404);
    const attempt = await checkout.verify(await shopper(c, origin), reference);
    return c.json({ payment: publicAttempt(attempt) });
  }));
  app.post(payPalWebhookPath, c => run(c, async () => {
    const config = dependencies?.paypal;
    if (!config) throw new CheckoutError('PayPal checkout is unavailable.', 503);
    if (!/^application\/json(?:\s*;|$)/i.test(c.req.header('Content-Type') ?? '')) {
      return c.json({ error: 'Expected a JSON webhook.' }, 415);
    }
    const body: unknown = await c.req.json().catch(() => null);
    if (!isJsonObject(body)) return c.json({ error: 'Invalid PayPal webhook event.' }, 400);
    if (!await config.provider.authenticateWebhook(c.req.raw.headers, body)) {
      return c.json({ error: 'Invalid webhook signature.' }, 401);
    }
    const event = parsePayPalWebhook(body);
    if (event) await receivePayPalEvent(config.repository, config.provider, event);
    return c.text('OK', 200);
  }));
  app.post(paystackWebhookPath, c => run(c, async (_origin, checkout) => {
    if (!dependencies?.paystack) throw new CheckoutError('Paystack checkout is unavailable.', 503);
    if (!/^application\/json(?:\s*;|$)/i.test(c.req.header('Content-Type') ?? '')) {
      return c.json({ error: 'Expected a JSON webhook.' }, 415);
    }
    const raw = await c.req.arrayBuffer();
    if (!await dependencies.paystack.authenticateWebhook(c.req.raw.headers, raw)) {
      return c.json({ error: 'Invalid webhook signature.' }, 401);
    }
    const event = await parseChargeEvent(raw, dependencies.paystack.domain);
    if (event) await checkout.receive(event);
    return c.text('OK', 200);
  }));
}
