import { createClient } from '@supabase/supabase-js';
import type { PurchaseAnalyticsQueue } from './purchase-analytics.ts';
import { CheckoutError } from './checkout.ts';
import type { CartItem, CheckoutOrder, PaymentAttempt, PaymentObservation, QuoteSnapshot, QuoteSources, WebhookReceipt } from './checkout.ts';
import type { PayPalCheckoutRepository } from './paypal-checkout.ts';
import type { PayPalWebhookRepository } from './paypal-webhook.ts';

// Each mutating method is one transaction/RPC. See docs/PAYSTACK_CHECKOUT.md for its write boundaries.
export interface CheckoutRepository {
  quoteSources(items: CartItem[]): Promise<QuoteSources | null>;
  canUseWelcomeCoupon?(email:string,codeHash:string):Promise<boolean>;
  quoteForIntent(shopperHash: string, intentId: string, intentHash: string): Promise<QuoteSnapshot | null>;
  saveQuote(shopperHash: string, intentId: string, intentHash: string, quote: QuoteSnapshot): Promise<QuoteSnapshot>;
  acceptQuote(shopperHash: string, quoteId: string, contentHash: string, proposedReference: string, now: string): Promise<CheckoutOrder>;
  reserveAttempt(shopperHash: string, orderReference: string, proposedReference: string, now: string): Promise<{ attempt: PaymentAttempt; initialize: boolean }>;
  saveAuthorizationUrl(reference: string, url: string): Promise<PaymentAttempt>;
  markInitializationUncertain(reference: string): Promise<void>;
  shopperAttempt(shopperHash: string, reference: string): Promise<PaymentAttempt | null>;
  providerAttempt(reference: string): Promise<PaymentAttempt | null>;
  claimShopperVerification(shopperHash: string, reference: string, now: string): Promise<boolean>;
  recordEvent(event: WebhookReceipt): Promise<'pending' | 'processed'>;
  ignoreEvent(eventKey: string): Promise<void>;
  applyObservation(reference: string, observation: PaymentObservation, eventKey?: string): Promise<PaymentAttempt>;
}

interface ProductionControls {
  salesReady(): Promise<boolean>;
  allowRequest(hash: string): Promise<boolean>;
}
export function createCheckoutRepository(url: string, secret: string): CheckoutRepository & PayPalCheckoutRepository & PayPalWebhookRepository & ProductionControls & { analytics: PurchaseAnalyticsQueue } {
  const client = createClient(url, secret, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
  });
  async function rpc<T>(name: string, params: Record<string, unknown>): Promise<T> {
    const { data, error } = await client.rpc(name, params);
    if (error) {
      if (error.code === 'P0001') {
        if (error.message === 'CHECKOUT_NOT_FOUND') throw new CheckoutError('Checkout record not found.', 404);
        if (error.message === 'CHECKOUT_STALE') throw new CheckoutError('Review a fresh quote before paying.', 409);
        if (error.message === 'WELCOME_COUPON_UNAVAILABLE') throw new CheckoutError('This welcome coupon is no longer available. Review a fresh quote.',409);
        if (error.message === 'WELCOME_PAYMENT_IN_PROGRESS') throw new CheckoutError('A payment for this email is already in progress. Check it before opening another checkout.',409);
        if (error.message === 'CHECKOUT_EVENT_CONFLICT') throw new CheckoutError('The PayPal event does not match its recorded payment.', 409);
        if (error.message === 'CHECKOUT_PROVIDER_CONFLICT') {
          throw new CheckoutError('This order already has a payment attempt with another method. Check that payment before trying again.', 409);
        }
        if (error.message === 'CHECKOUT_INTENT_CONFLICT') {
          throw new CheckoutError('This checkout request has already been used. Restart checkout to continue.', 409);
        }
      }
      throw new CheckoutError('Checkout storage is temporarily unavailable.', 503);
    }
    return data as T;
  }
  return {
    analytics: {
      attribute: (reference, visitor, session) => rpc('jt_attribute_paystack', {
        p_reference: reference, p_visitor: visitor, p_session: session
      }),
      claim: () => rpc('jt_claim_paystack_analytics_v2', {}),
      acknowledge: events => rpc('jt_ack_paystack_analytics', { p_events: events })
    },
    salesReady: () => rpc('jt_checkout_sales_ready', {}),
    allowRequest: hash => rpc('jt_allow_checkout_request', { p_hash: hash }),
    quoteSources: items => rpc('jt_checkout_quote_sources', { p_cart: items }),
    canUseWelcomeCoupon:(email,codeHash)=>rpc('jt_can_use_welcome_coupon',{p_email:email,p_code_hash:codeHash}),
    quoteForIntent: (shopperHash, intentId, intentHash) => rpc('jt_checkout_quote_for_intent', {
      p_shopper_hash: shopperHash, p_intent_id: intentId, p_intent_hash: intentHash
    }),
    saveQuote: (shopperHash, intentId, intentHash, quote) => rpc(quote.welcomeCouponHash?'jt_checkout_save_welcome_quote':'jt_checkout_save_quote', {
      p_shopper_hash: shopperHash, p_intent_id: intentId, p_intent_hash: intentHash, p_quote: quote
    }),
    acceptQuote: (shopperHash, quoteId, contentHash, proposedReference, now) => rpc('jt_checkout_accept_quote', {
      p_shopper_hash: shopperHash, p_quote_id: quoteId, p_content_hash: contentHash,
      p_order_reference: proposedReference, p_now: now
    }),
    reserveAttempt: (shopperHash, orderReference, proposedReference, now) => rpc('jt_checkout_reserve_attempt', {
      p_shopper_hash: shopperHash, p_order_reference: orderReference, p_provider_reference: proposedReference, p_now: now
    }),
    saveAuthorizationUrl: (reference, url) => rpc('jt_checkout_save_authorization_url', { p_reference: reference, p_url: url }),
    markInitializationUncertain: reference => rpc('jt_checkout_mark_initialization_uncertain', { p_reference: reference }),
    shopperAttempt: (shopperHash, reference) => rpc('jt_checkout_shopper_attempt', { p_shopper_hash: shopperHash, p_reference: reference }),
    providerAttempt: reference => rpc('jt_checkout_provider_attempt', { p_reference: reference }),
    claimShopperVerification: (shopperHash, reference, now) => rpc('jt_checkout_claim_shopper_verification', {
      p_shopper_hash: shopperHash, p_reference: reference, p_now: now
    }),
    recordEvent: event => rpc('jt_checkout_record_event', { p_event: event }),
    ignoreEvent: eventKey => rpc('jt_checkout_ignore_event', { p_event_key: eventKey }),
    applyObservation: (reference, observation, eventKey) => rpc('jt_checkout_apply_observation', {
      p_reference: reference, p_observation: observation, p_event_key: eventKey ?? null
    }),
    reservePayPal: (shopperHash, orderReference, proposedReference) => rpc('jt_checkout_reserve_paypal', {
      p_shopper_hash: shopperHash, p_order_reference: orderReference, p_provider_reference: proposedReference
    }),
    savePayPalOrder: (reference, orderId, url) => rpc('jt_checkout_save_paypal_order', {
      p_reference: reference, p_paypal_order_id: orderId, p_url: url
    }),
    claimPayPalCapture: (shopperHash, reference, orderId) => rpc('jt_checkout_claim_paypal_capture', {
      p_shopper_hash: shopperHash, p_reference: reference, p_paypal_order_id: orderId
    }),
    applyPayPalObservation: (reference, observation, checkedAt) => rpc('jt_checkout_apply_paypal_observation', {
      p_reference: reference, p_observation: observation, p_checked_at: checkedAt
    }),
    recordPayPalEvent: event => rpc('jt_checkout_record_paypal_event', { p_event: event }),
    payPalAttemptForEvent: event => rpc('jt_checkout_paypal_attempt_for_event', { p_id: event.id }),
    claimPayPalEventCapture: (reference, orderId) => rpc('jt_checkout_claim_paypal_event_capture', {
      p_reference: reference, p_order_id: orderId
    }),
    finishPayPalEvent: (eventId, disposition, reference, observation) => rpc('jt_checkout_finish_paypal_event', {
      p_id: eventId, p_disposition: disposition, p_reference: reference ?? null, p_observation: observation ?? null
    })
  };
}
