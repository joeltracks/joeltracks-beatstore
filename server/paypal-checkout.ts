import { CheckoutError, type PaymentAttempt } from './checkout.ts';
import type { CheckoutRepository } from './checkout-repository.ts';
import { randomToken } from './security.ts';
import type { createPayPalSandbox, PayPalObservation } from './paypal.ts';
import { reconcilePayPalAttempt, type PayPalWebhookRepository } from './paypal-webhook.ts';

export interface PayPalCheckoutRepository {
  reservePayPal(shopperHash: string, orderReference: string, proposedReference: string): Promise<{ attempt: PaymentAttempt; initialize: boolean }>;
  savePayPalOrder(reference: string, orderId: string, url: string): Promise<PaymentAttempt>;
  claimPayPalCapture(shopperHash: string, reference: string, orderId: string): Promise<boolean>;
  applyPayPalObservation(reference: string, observation: PayPalObservation, checkedAt: string): Promise<PaymentAttempt>;
}

export interface PayPalCheckoutDependencies {
  repository: CheckoutRepository & PayPalCheckoutRepository & PayPalWebhookRepository;
  provider: ReturnType<typeof createPayPalSandbox>;
  now?: () => Date;
}

export function createPayPalCheckoutService({ repository: db, provider, now = () => new Date() }: PayPalCheckoutDependencies) {
  async function find(shopperHash: string, reference: string) {
    const attempt = await db.shopperAttempt(shopperHash, reference);
    return attempt?.provider === 'paypal' ? attempt : null;
  }

  return {
    async initialize(shopperHash: string, orderReference: string, origin: string) {
      const { attempt, initialize } = await db.reservePayPal(shopperHash, orderReference, 'JT-PP-' + randomToken().slice(0, 32));
      if (!initialize) return attempt;
      const callback = new URL('/api/payment-attempts/paypal/callback', origin);
      callback.searchParams.set('reference', attempt.reference);
      const cancel = new URL(callback);
      cancel.searchParams.set('cancel', '1');
      // An ambiguous initialization keeps the reserved attempt for reconciliation.
      const created = await provider.initialize(attempt, callback.href, cancel.href);
      return db.savePayPalOrder(attempt.reference, created.providerOrderId, created.authorizationUrl);
    },
    status: find,
    async verify(shopperHash: string, reference: string) {
      const attempt = await find(shopperHash, reference);
      if (!attempt) throw new CheckoutError('Payment attempt not found.', 404);
      const orderId = attempt.paypalOrderId;
      if (!orderId || attempt.status === 'paid') return attempt;
      if (!await db.claimShopperVerification(shopperHash, reference, now().toISOString())) return attempt;
      const observation = await reconcilePayPalAttempt(provider, attempt, orderId,
        () => db.claimPayPalCapture(shopperHash, reference, orderId));
      return db.applyPayPalObservation(reference, observation, now().toISOString());
    }
  };
}
