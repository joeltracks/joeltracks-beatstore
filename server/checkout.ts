import { convertToKes, type ExchangeRate, type Totals } from './kes.ts';
import { securityAlert } from './security-alerts.ts';
import { hash, randomToken } from './security.ts';
import type { CheckoutRepository } from './checkout-repository.ts';
import type { PaystackDomain, PaystackProvider, VerifiedTransaction } from './paystack.ts';
import type { PayPalCheckoutDependencies } from './paypal-checkout.ts';

export class CheckoutError extends Error {
  readonly status: 400 | 403 | 404 | 409 | 503;
  constructor(message: string, status: 400 | 403 | 404 | 409 | 503 = 400) {
    super(message);
    this.status = status;
  }
}

const fixedTiers = ['basic', 'premium', 'unlimited'] as const;
export type FixedTier = typeof fixedTiers[number];
export type CheckoutCurrency = 'KES' | 'USD';
type DeliveryFile = 'mp3' | 'wav' | 'stems';
export type PaymentStatus = 'initializing' | 'pending' | 'paid' | 'failed' | 'abandoned' | 'review';
export interface CartItem { beatId: string; tierId: FixedTier | 'custom'; offerHash?:string; email?:string }
export interface QuoteSource extends CartItem {
  title: string;
  publicationVersion: string;
  licenseName: string;
  licenseVersion: number;
  templateVersion: string;
  agreement: string;
  exclusive: boolean;
  priceCents: number;
  delivery: DeliveryFile[];
  assets: { id: string; kind: DeliveryFile }[];
}
export interface QuoteSources {
  currency: CheckoutCurrency;
  pricingVersion: string;
  items: QuoteSource[];
}
export interface QuoteItem extends QuoteSource { discountCents: number; totalCents: number }
export interface QuoteSnapshot {
  fx?: ExchangeRate & Totals & { welcomeDiscountCents?: number };
  welcomeCouponHash?: string;
  welcomeDiscountCents?: number;
  id: string;
  buyer: { name: string; email: string };
  currency: CheckoutCurrency;
  pricingVersion: string;
  items: QuoteItem[];
  subtotalCents: number;
  discountCents: number;
  totalCents: number;
  expiresAt: string;
  contentHash: string;
}
export interface CheckoutOrder {
  reference: string;
  quoteId: string;
  buyerEmail: string;
  currency: CheckoutCurrency;
  totalCents: number;
  status: 'pending' | 'paid' | 'cancelled' | 'refunded';
}
export interface PaymentAttempt {
  reference: string;
  order: CheckoutOrder;
  status: PaymentStatus;
  authorizationUrl?: string;
  provider?: 'paystack' | 'paypal';
  paypalOrderId?: string;
}
export interface WebhookReceipt {
  key: string;
  type: 'charge.success';
  reference: string;
  transactionId: string;
  bodyHash: string;
}
export interface PaymentObservation {
  providerDomain?: PaystackDomain;
  status: 'pending' | 'paid' | 'failed' | 'abandoned' | 'review';
  providerStatus: string;
  providerTransactionId: string;
  checkedAt: string;
  paidAt?: string;
  reason?: string;
}
export interface CheckoutDependencies {
  analytics?: import('./purchase-analytics.ts').PurchaseAnalyticsQueue;
  repository: CheckoutRepository;
  paystack?: PaystackProvider;
  paypal?: PayPalCheckoutDependencies;
  quoteLifetimeSeconds: number;
  allowedBuyerEmail?: string;
  salesReady?: () => Promise<boolean>;
  kesRate?: (now: Date) => Promise<ExchangeRate>;
  welcomeCoupons?: boolean;
  now?: () => Date;
}

export const isUUID = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value);
export const isOrderReference = (value: unknown): value is string =>
  typeof value === 'string' && /^JT-[a-f0-9]{32}$/.test(value);
export const isPaymentReference = (value: unknown): value is string =>
  typeof value === 'string' && /^JT-PS-[a-f0-9]{32}$/.test(value);
export const isContentHash = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
export const isCheckoutCurrency = (value: unknown): value is CheckoutCurrency =>
  value === 'KES' || value === 'USD';
export const isCheckoutAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= Math.floor(Number.MAX_SAFE_INTEGER / 100);
export const isCheckoutEmail = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= 254 && /^[^\s@\u0000-\u001f\u007f]+@[^\s@\u0000-\u001f\u007f]+\.[^\s@\u0000-\u001f\u007f]+$/.test(value);
export const isJsonObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

async function parseCart(input: unknown) {
  if (!isJsonObject(input) || !isUUID(input.intentId) || !isJsonObject(input.buyer) ||
      !Array.isArray(input.items) || input.items.length < 1 || input.items.length > 25) {
    throw new CheckoutError('Enter your buyer details and choose between 1 and 25 beats.');
  }
  const { name, email } = input.buyer;
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 100 ||
      /[\u0000-\u001f\u007f]/.test(name) || typeof email !== 'string' || (!isCheckoutEmail(email.trim()) ||
        /[<>()\[\],;:"\\]/.test(email) || !/@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(email.trim()))) {
    throw new CheckoutError('Enter a valid buyer name and email address.');
  }
  const items: CartItem[] = await Promise.all(input.items.map(async (item):Promise<CartItem> => {
    if(isJsonObject(item)&&isUUID(item.beatId)&&item.tierId==='custom'&&typeof item.token==='string'&&/^[a-f0-9]{64}$/.test(item.token)){
      return {beatId:item.beatId.toLowerCase(),tierId:'custom',offerHash:await hash(item.token),email:email.trim().toLowerCase()};
    }
    if (!isJsonObject(item) || !isUUID(item.beatId) || !fixedTiers.includes(item.tierId as FixedTier)) {
      throw new CheckoutError('Choose a valid fixed license for each beat.');
    }
    return { beatId: item.beatId.toLowerCase(), tierId: item.tierId as FixedTier };
  }));
  if (new Set(items.map(item => item.beatId)).size !== items.length) {
    throw new CheckoutError('Choose one license per beat.');
  }
  items.sort((a, b) => a.beatId.localeCompare(b.beatId));
  const code=input.couponCode;
  if(code!==undefined&&(typeof code!=='string'||!/^JT-[a-f0-9]{20}$/i.test(code.trim())))
    throw new CheckoutError('Check the welcome coupon code and purchase email.');
  return { intentId: input.intentId.toLowerCase(), buyer: { name: name.trim(), email: email.trim().toLowerCase() }, items,
    couponHash:typeof code==='string'?await hash(code.trim().toUpperCase()):undefined };
}

function buildItems(cart: CartItem[], source: QuoteSources): QuoteItem[] {
  if (!isCheckoutCurrency(source.currency) || !source.pricingVersion || !Array.isArray(source.items)) {
    throw new CheckoutError('Approved checkout pricing is unavailable.', 503);
  }
  const matched = cart.map(({ beatId, tierId, offerHash }) => {
    const item = source.items.find(row => row.beatId === beatId && row.tierId === tierId);
    if (!item || (tierId==='custom' && item.offerHash!==offerHash) || item.exclusive !== false || !isUUID(item.publicationVersion) || !item.templateVersion ||
        !Number.isSafeInteger(item.licenseVersion) || item.licenseVersion < 1 || !item.agreement?.trim() ||
        !isCheckoutAmount(item.priceCents) || !Array.isArray(item.delivery) || !item.delivery.length ||
        !Array.isArray(item.assets) || new Set(item.delivery).size !== item.delivery.length) {
      throw new CheckoutError('A selected license is no longer available. Review your cart.', 409);
    }
    const assets = item.delivery.map(kind => {
      if (!['mp3', 'wav', 'stems'].includes(kind)) throw new CheckoutError('A selected license is unavailable.', 409);
      const matches = item.assets.filter(asset => asset.kind === kind);
      if (matches.length !== 1 || !isUUID(matches[0].id)) {
        throw new CheckoutError('A required delivery file is unavailable. Review your cart.', 409);
      }
      return { id: matches[0].id, kind };
    });
    // Copy known fields only. Private storage keys and mutable catalog data never enter a quote.
    return {
      beatId, tierId, ...(offerHash?{offerHash}:{}), title: item.title, publicationVersion: item.publicationVersion,
      licenseName: item.licenseName, licenseVersion: item.licenseVersion, templateVersion: item.templateVersion,
      agreement: item.agreement, exclusive: false, priceCents: item.priceCents,
      delivery: [...item.delivery], assets
    };
  });
  const subtotal = matched.reduce((sum, item) => sum + item.priceCents, 0);
  if (!isCheckoutAmount(subtotal)) throw new CheckoutError('The cart total is outside the supported range.');
  const rate = matched.length >= 3 ? 25 : matched.length === 2 ? 15 : 0;
  const allocations = matched.map((item, index) => ({
    index, cents: Math.floor(item.priceCents * rate / 100), remainder: item.priceCents * rate % 100
  }));
  const unallocated = Math.round(subtotal * rate / 100) - allocations.reduce((sum, row) => sum + row.cents, 0);
  const priority = [...allocations].sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  for (let i = 0; i < unallocated; i++) priority[i].cents++;
  return matched.map((item, index) => ({
    ...item, discountCents: allocations[index].cents, totalCents: item.priceCents - allocations[index].cents
  }));
}

export function publicQuote(quote: QuoteSnapshot) {
  const {welcomeCouponHash: _coupon,...visible}=quote;
  return { ...visible, items: quote.items.map(({ assets: _assets, offerHash: _hash, ...item }) => item) };
}

export function paymentObservation(attempt: PaymentAttempt, transaction: VerifiedTransaction, now: Date, expectedDomain: PaystackDomain): PaymentObservation {
  const base = {
    providerDomain: expectedDomain, providerStatus: transaction.status,
    providerTransactionId: transaction.id,
    checkedAt: now.toISOString()
  };
  const { order } = attempt;
  if (transaction.reference !== attempt.reference || transaction.domain !== expectedDomain ||
      transaction.amount !== order.totalCents || transaction.currency !== order.currency ||
      transaction.orderReference !== order.reference || transaction.quoteId !== order.quoteId ||
      transaction.buyerEmail !== order.buyerEmail) {
    return { ...base, status: 'review', reason: 'VERIFICATION_MISMATCH' };
  }
  switch (transaction.status) {
    case 'success':
      return transaction.paidAt
        ? { ...base, status: 'paid', paidAt: transaction.paidAt }
        : { ...base, status: 'review', reason: 'PAYMENT_TIMESTAMP_MISSING' };
    case 'failed': return { ...base, status: 'failed' };
    case 'abandoned': return { ...base, status: 'abandoned' };
    case 'ongoing':
    case 'pending':
    case 'processing':
    case 'queued': return { ...base, status: 'pending' };
    default: return { ...base, status: 'review', reason: 'UNEXPECTED_PROVIDER_STATUS' };
  }
}

export function createCheckoutService(deps: CheckoutDependencies) {
  const db = deps.repository;
  const now = deps.now ?? (() => new Date());
  async function requireSales() {
    if (deps.salesReady && !await deps.salesReady()) throw new CheckoutError('Checkout is currently closed.', 503);
  }
  function paystack() {
    if (!deps.paystack) throw new CheckoutError('Paystack checkout is unavailable.', 503);
    return deps.paystack;
  }
  return {
    async quote(shopperHash: string, input: unknown) {
      await requireSales();
      const cart = await parseCart(input);
      if (deps.allowedBuyerEmail && cart.buyer.email !== deps.allowedBuyerEmail) {
        throw new CheckoutError('Use the designated test buyer email for this checkout.', 403);
      }
      if(cart.couponHash&&!deps.welcomeCoupons)throw new CheckoutError('Welcome coupons are currently unavailable.',409);
      const intentHash = await hash(JSON.stringify({ items: cart.items, buyer: cart.buyer, coupon:cart.couponHash }));
      const prior = await db.quoteForIntent(shopperHash, cart.intentId, intentHash);
      if (prior) return publicQuote(prior);
      if(cart.couponHash&&!await db.canUseWelcomeCoupon?.(cart.buyer.email,cart.couponHash))
        throw new CheckoutError('This welcome coupon is unavailable for the purchase email.',409);
      if (!Number.isSafeInteger(deps.quoteLifetimeSeconds) || deps.quoteLifetimeSeconds < 60 || deps.quoteLifetimeSeconds > 3600) {
        throw new CheckoutError('Checkout quote expiry is not configured.', 503);
      }
      const sources = await db.quoteSources(cart.items);
      if (!sources) throw new CheckoutError('Approved checkout pricing or terms are unavailable.', 503);
      let lines = buildItems(cart.items, sources);
      let welcomeDiscountCents=0;
      if(cart.couponHash){
        let runningNet=0;
        lines=lines.map(line=>{
          runningNet+=line.totalCents;
          const accumulated=Math.round(runningNet/4);
          const discount=accumulated-welcomeDiscountCents;
          welcomeDiscountCents=accumulated;
          return {...line,discountCents:line.discountCents+discount,totalCents:line.totalCents-discount};
        });
        if(!welcomeDiscountCents||lines.some(line=>line.totalCents<=0))
          throw new CheckoutError('This cart is too small for the welcome coupon.');
      }
      if (deps.kesRate && sources.currency !== 'USD') throw new CheckoutError('USD pricing is unavailable.', 503);
      const converted = deps.kesRate ? convertToKes(lines, await deps.kesRate(now())) : undefined;
      const pricing = converted ? {...converted,fx:{...converted.fx,...(cart.couponHash?{welcomeDiscountCents}:{})}}
        : { currency: sources.currency, items: lines, ...(cart.couponHash?{welcomeDiscountCents}:{}) };
      const { items } = pricing;
      const created = now();
      const quote = {
        id: crypto.randomUUID(), buyer: cart.buyer, pricingVersion: sources.pricingVersion, ...pricing,
        ...(cart.couponHash?{welcomeCouponHash:cart.couponHash}:{}),
        subtotalCents: items.reduce((sum, item) => sum + item.priceCents, 0),
        discountCents: items.reduce((sum, item) => sum + item.discountCents, 0),
        totalCents: items.reduce((sum, item) => sum + item.totalCents, 0),
        expiresAt: new Date(created.getTime() + deps.quoteLifetimeSeconds * 1000).toISOString()
      };
      const contentHash = await hash(JSON.stringify(quote));
      return publicQuote(await db.saveQuote(shopperHash, cart.intentId, intentHash, { ...quote, contentHash }));
    },
    async accept(shopperHash: string, quoteId: string, contentHash: string) {
      await requireSales();
      return db.acceptQuote(shopperHash, quoteId, contentHash, 'JT-' + randomToken().slice(0, 32), now().toISOString());
    },
    async initialize(shopperHash: string, orderReference: string, origin: string) {
      const provider = paystack();
      await requireSales();
      const { attempt, initialize } = await db.reserveAttempt(
        shopperHash, orderReference, 'JT-PS-' + randomToken().slice(0, 32), now().toISOString()
      );
      if (!initialize) return attempt;
      let authorizationUrl: string;
      try {
        authorizationUrl = await provider.initialize(attempt, origin + '/api/payment-attempts/callback');
      } catch (error) {
        // An ambiguous result may have created a provider transaction. Never issue a second initialize request.
        await db.markInitializationUncertain(attempt.reference);
        throw error;
      }
      return db.saveAuthorizationUrl(attempt.reference, authorizationUrl);
    },
    status(shopperHash: string, reference: string) { return db.shopperAttempt(shopperHash, reference); },
    async verify(shopperHash: string, reference: string) {
      const provider = paystack();
      const attempt = await db.shopperAttempt(shopperHash, reference);
      if (!attempt) throw new CheckoutError('Payment attempt not found.', 404);
      if (attempt.status === 'paid' || !(await db.claimShopperVerification(shopperHash, reference, now().toISOString()))) return attempt;
      const transaction = await provider.verify(reference);
      if (!transaction) return attempt;
      const observation = paymentObservation(attempt, transaction, now(), provider.domain);
      if (observation.status === 'review') securityAlert('payment_review');
      return db.applyObservation(reference, observation);
    },
    async receive(event: WebhookReceipt) {
      const provider = paystack();
      // An acknowledged event must have been durably recorded and processed or already marked complete.
      if (await db.recordEvent(event) === 'processed') return;
      const attempt = await db.providerAttempt(event.reference);
      if (!attempt) {
        await db.ignoreEvent(event.key);
        return;
      }
      const transaction = await provider.verify(event.reference);
      if (!transaction || transaction.status !== 'success') {
        throw new CheckoutError('Provider confirmation is still pending.', 503);
      }
      const observation = paymentObservation(attempt, transaction, now(), provider.domain);
      if (observation.status === 'review' || transaction.id !== event.transactionId) securityAlert('payment_review');
      if (transaction.id !== event.transactionId) {
        await db.applyObservation(event.reference, {
          providerStatus: observation.providerStatus, providerTransactionId: observation.providerTransactionId,
          checkedAt: observation.checkedAt, status: 'review', reason: 'WEBHOOK_TRANSACTION_MISMATCH'
        }, event.key);
        return;
      }
      await db.applyObservation(event.reference, observation, event.key);
    }
  };
}
