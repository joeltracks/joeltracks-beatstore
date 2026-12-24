import {
  CheckoutError, isCheckoutAmount, isCheckoutEmail, isCheckoutCurrency,
  isJsonObject, isOrderReference, isPaymentReference, isUUID
} from './checkout.ts';
import type { PaymentAttempt, WebhookReceipt } from './checkout.ts';

export interface VerifiedTransaction {
  id: string;
  reference: string;
  domain: string;
  status: string;
  amount: number;
  currency: string;
  orderReference?: string;
  quoteId?: string;
  buyerEmail?: string;
  paidAt?: string;
}
export type PaystackDomain = 'test' | 'live';
export interface PaystackProvider {
  readonly domain: PaystackDomain;
  initialize(attempt: PaymentAttempt, callbackUrl: string): Promise<string>;
  verify(reference: string): Promise<VerifiedTransaction | null>;
  authenticateWebhook(headers: Headers, body: ArrayBuffer): Promise<boolean>;
}
interface PaystackOptions {
  testSecretKey: string;
  webhook: { mode: 'legacy' } | { mode: 'timestamped'; signingSecrets: readonly string[] };
  fetch?: typeof fetch;
  now?: () => Date;
}
const apiOrigin = 'https://api.paystack.co';
const encoder = new TextEncoder();

export function providerId(value: unknown) {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return String(value);
  if (typeof value === 'string' && /^[1-9]\d{0,19}$/.test(value) && BigInt(value) <= 18446744073709551615n) return value;
}
export function isPaystackCheckoutUrl(candidate: unknown): candidate is string {
  if (typeof candidate !== 'string') return false;
  try {
    const url = new URL(candidate);
    return url.origin === 'https://checkout.paystack.com' && !url.username && !url.password && url.pathname !== '/';
  } catch { return false; }
}

function metadataObject(value: unknown) {
  if (typeof value === 'string' && value.length <= 4096) {
    try { value = JSON.parse(value); } catch { return null; }
  }
  return isJsonObject(value) ? value : null;
}

function parseTransaction(value: Record<string, unknown>): VerifiedTransaction {
  const id = providerId(value.id);
  if (!id || !isPaymentReference(value.reference) || typeof value.domain !== 'string' ||
      typeof value.status !== 'string' || !/^[a-z_]{1,40}$/.test(value.status) ||
      !isCheckoutAmount(value.amount) || typeof value.currency !== 'string' || !/^[A-Z]{3}$/.test(value.currency)) {
    throw new CheckoutError('Paystack returned an invalid transaction.', 503);
  }
  const metadata = metadataObject(value.metadata);
  const rawEmail = isJsonObject(value.customer) ? value.customer.email : undefined;
  const buyerEmail = isCheckoutEmail(rawEmail) ? rawEmail.toLowerCase() : undefined;
  const paid = value.paid_at ?? value.paidAt;
  const paidAt = typeof paid === 'string' && Number.isFinite(Date.parse(paid)) ? new Date(paid).toISOString() : undefined;
  return {
    id, reference: value.reference, domain: value.domain, status: value.status, amount: value.amount,
    currency: value.currency, orderReference: isOrderReference(metadata?.order_reference) ? metadata.order_reference : undefined,
    quoteId: isUUID(metadata?.quote_id) ? metadata.quote_id : undefined, buyerEmail, paidAt
  };
}

async function verifyHmac(secret: string, signature: string, message: BufferSource) {
  if (!/^[a-f0-9]{128}$/.test(signature)) return false;
  const bytes = Uint8Array.from(signature.match(/../g)!, pair => parseInt(pair, 16));
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-512' }, false, ['verify']);
  return crypto.subtle.verify('HMAC', key, bytes, message);
}

async function verifyTimestamped(header: string, body: ArrayBuffer, secrets: readonly string[], now: Date) {
  if (header.length > 4096) return false;
  const fields = header.split(',').map(part => part.trim());
  const times = fields.filter(field => field.startsWith('t='));
  if (times.length !== 1 || !/^t=\d{1,12}$/.test(times[0])) return false;
  const time = Number(times[0].slice(2));
  if (Math.abs(Math.floor(now.getTime() / 1000) - time) > 300) return false;
  const signatures = fields.flatMap(field => {
    const match = /^v1=[A-Za-z0-9_-]{1,128}:([a-f0-9]{128})$/.exec(field);
    return match ? [match[1]] : [];
  });
  const prefix = encoder.encode(time + '.');
  const message = new Uint8Array(prefix.length + body.byteLength);
  message.set(prefix);
  message.set(new Uint8Array(body), prefix.length);
  for (const secret of secrets) {
    for (const signature of signatures) {
      if (await verifyHmac(secret, signature, message)) return true;
    }
  }
  return false;
}

export async function parseChargeEvent(body: ArrayBuffer, expectedDomain: PaystackDomain): Promise<WebhookReceipt | null> {
  let value: unknown;
  try { value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body)); }
  catch { throw new CheckoutError('Invalid webhook JSON.'); }
  if (!isJsonObject(value) || typeof value.event !== 'string') throw new CheckoutError('Invalid webhook event.');
  if (value.event !== 'charge.success') return null;
  if (!isJsonObject(value.data)) throw new CheckoutError('Invalid charge event.');
  const { reference, id, domain } = value.data;
  if (domain !== undefined && domain !== expectedDomain) return null;
  // Ignore signed events from unrelated reference namespaces, even if the same merchant account is in use.
  if (!isPaymentReference(reference)) return null;
  const transactionId = providerId(id);
  if (!transactionId) throw new CheckoutError('Invalid charge transaction ID.');
  const digest = await crypto.subtle.digest('SHA-256', body);
  const bodyHash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  return { key: 'charge.success:' + reference + ':' + transactionId, type: 'charge.success', reference, transactionId, bodyHash };
}

export function createPaystackProvider(options: PaystackOptions): PaystackProvider {
  if (!/^sk_test_[A-Za-z0-9]{24,}$/.test(options.testSecretKey)) {
    throw new CheckoutError('A Paystack test secret is required.', 503);
  }
  return buildProvider('test', options.testSecretKey, options);
}

import { isStorefront, originalOrigin, storefrontOrigin } from './domains.ts';

// Only the production adapter may construct this provider. Saving keys alone never opens sales.
export function createProductionPaystackProvider(
  vars: NodeJS.ProcessEnv, transport: Pick<PaystackOptions, 'fetch' | 'now'> = {}
): PaystackProvider {
  const key = vars.PAYSTACK_LIVE_SECRET_KEY ?? '';
  if (vars.VERCEL_ENV !== 'production' || !isStorefront(vars.APP_ORIGIN) ||
      vars.SUPABASE_URL !== 'https://pihmwsdlbmfffjmqscbo.supabase.co' ||
      vars.CHECKOUT_STAGING_ENABLED === 'true' || !/^(?:rk|sk)_live_[A-Za-z0-9_-]{24,}$/.test(key)) {
    throw new CheckoutError('Production Paystack configuration is unavailable.', 503);
  }
  return buildProvider('live', key, {
    ...transport, webhook: { mode: 'timestamped', signingSecrets: [vars.PAYSTACK_LIVE_WEBHOOK_SECRET ?? ''] }
  });
}

function buildProvider(domain: PaystackDomain, key: string, options: Omit<PaystackOptions, 'testSecretKey'>): PaystackProvider {
  if (options.webhook.mode === 'timestamped' && (!options.webhook.signingSecrets.length ||
      options.webhook.signingSecrets.length > 2 || options.webhook.signingSecrets.some(secret => !/^whsec_\S+$/.test(secret)))) {
    throw new CheckoutError('Paystack webhook signing is not configured.', 503);
  }
  const send = options.fetch ?? fetch;
  const now = options.now ?? (() => new Date());

  async function request(path: string, body?: unknown) {
    const response: Response = await send(apiOrigin + path, {
      method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(10000),
      headers: {
        Authorization: 'Bearer ' + key,
        ...(body ? { 'Content-Type': 'application/json' } : {})
      },
      body: body ? JSON.stringify(body) : undefined
    }).catch(() => { throw new CheckoutError('Paystack is temporarily unavailable. Check the existing attempt.', 503); });
    if (!body && response.status === 404) return null;
    const result: unknown = await response.json().catch(() => null);
    if (!response.ok || !isJsonObject(result) || result.status !== true || !isJsonObject(result.data)) {
      throw new CheckoutError('Paystack could not confirm this request. Check the existing attempt.', 503);
    }
    return result.data;
  }

  return {
    domain,
    async initialize(attempt, callbackUrl) {
      if (domain === 'live' && (attempt.order.currency !== 'KES' ||
          ![storefrontOrigin,originalOrigin].some(host=>callbackUrl===host+'/api/payment-attempts/callback'))) {
        throw new CheckoutError('Invalid production callback.', 503);
      }
      const { order, reference } = attempt;
      if (order.status !== 'pending' || !isPaymentReference(reference) || !isOrderReference(order.reference) || !isUUID(order.quoteId) ||
          !isCheckoutAmount(order.totalCents) || !isCheckoutCurrency(order.currency) || !isCheckoutEmail(order.buyerEmail)) {
        throw new CheckoutError('The order cannot be initialized.', 503);
      }
      const cancel = new URL(callbackUrl);
      cancel.searchParams.set('reference', reference);
      const response = await request('/transaction/initialize', {
        email: order.buyerEmail, amount: String(order.totalCents), currency: order.currency,
        reference, callback_url: callbackUrl,
        metadata: JSON.stringify({ order_reference: order.reference, quote_id: order.quoteId, cancel_action: cancel.href })
      });
      if (!response || response.reference !== reference || !isPaystackCheckoutUrl(response.authorization_url)) {
        throw new CheckoutError('Paystack did not return a valid checkout link.', 503);
      }
      return response.authorization_url;
    },
    async verify(reference) {
      if (!isPaymentReference(reference)) throw new CheckoutError('Invalid payment reference.');
      const response = await request('/transaction/verify/' + encodeURIComponent(reference));
      return response ? parseTransaction(response) : null;
    },
    authenticateWebhook(headers, body) {
      if (options.webhook.mode === 'timestamped') {
        return verifyTimestamped(headers.get('paystack-signature') ?? '', body, options.webhook.signingSecrets, now());
      }
      return verifyHmac(key, headers.get('x-paystack-signature') ?? '', body);
    }
  };
}
