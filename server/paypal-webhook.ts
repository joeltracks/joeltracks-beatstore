import { CheckoutError, isJsonObject, type PaymentAttempt } from './checkout.ts';
import type { createPayPalSandbox, PayPalObservation } from './paypal.ts';

const paymentEvents = ['CHECKOUT.ORDER.APPROVED', 'PAYMENT.CAPTURE.PENDING',
  'PAYMENT.CAPTURE.COMPLETED', 'PAYMENT.CAPTURE.DECLINED'] as const;
const reviewEvents = ['PAYMENT.CAPTURE.REFUNDED', 'PAYMENT.CAPTURE.REVERSED',
  'PAYMENT.REFUND.PENDING', 'PAYMENT.REFUND.FAILED', 'CUSTOMER.DISPUTE.CREATED',
  'CUSTOMER.DISPUTE.UPDATED', 'CUSTOMER.DISPUTE.RESOLVED'] as const;
type PaymentEvent = typeof paymentEvents[number];
type ReviewEvent = typeof reviewEvents[number];
type Disposition = 'processed' | 'review' | 'unmatched';
export interface PayPalEvent {
  id: string;
  type: PaymentEvent | ReviewEvent;
  orderId?: string;
  captureId?: string;
  occurredAt: string;
}

export interface PayPalWebhookRepository {
  recordPayPalEvent(event: PayPalEvent): Promise<'pending' | Disposition>;
  payPalAttemptForEvent(event: PayPalEvent): Promise<PaymentAttempt | null>;
  claimPayPalEventCapture(reference: string, orderId: string): Promise<boolean>;
  finishPayPalEvent(eventId: string, disposition: Disposition, reference?: string, observation?: PayPalObservation): Promise<void>;
}

const id = (value: unknown) => typeof value === 'string' && /^[A-Z0-9]{8,36}$/.test(value) ? value : undefined;

function refundCapture(resource: Record<string, unknown>) {
  const links: unknown[] = Array.isArray(resource.links) ? resource.links : [];
  for (const link of links) {
    if (!isJsonObject(link) || link.rel !== 'up' || typeof link.href !== 'string') continue;
    const capture = /^https:\/\/api(?:-m)?\.sandbox\.paypal\.com\/v2\/payments\/captures\/([A-Z0-9]{8,36})$/.exec(link.href)?.[1];
    if (capture) return capture;
  }
}

export function parsePayPalWebhook(event: Record<string, unknown>): PayPalEvent | undefined {
  const type = event.event_type as PayPalEvent['type'];
  if (!paymentEvents.includes(type as PaymentEvent) && !reviewEvents.includes(type as ReviewEvent)) return;
  const occurred = typeof event.create_time === 'string' ? Date.parse(event.create_time) : NaN;
  if (typeof event.id !== 'string' || !/^[A-Za-z0-9-]{8,96}$/.test(event.id) ||
      !Number.isFinite(occurred) || !isJsonObject(event.resource)) {
    throw new CheckoutError('Invalid PayPal webhook event.');
  }
  const resource = event.resource;
  const related = isJsonObject(resource.supplementary_data) && isJsonObject(resource.supplementary_data.related_ids)
    ? resource.supplementary_data.related_ids : {};
  const occurrence = { id: event.id, type, occurredAt: new Date(occurred).toISOString() };
  if (type === 'CHECKOUT.ORDER.APPROVED') return { ...occurrence, orderId: id(resource.id) };
  if (type.startsWith('CUSTOMER.DISPUTE.')) {
    const transactions: unknown[] = Array.isArray(resource.disputed_transactions) ? resource.disputed_transactions : [];
    const ids = [...new Set(transactions.flatMap(item => {
      const capture = isJsonObject(item) && id(item.seller_transaction_id);
      return capture ? [capture] : [];
    }))];
    return { ...occurrence, captureId: ids.length === 1 ? ids[0] : undefined };
  }
  const captureId = id(related.capture_id) ?? refundCapture(resource) ??
    (type === 'PAYMENT.CAPTURE.REFUNDED' || type.startsWith('PAYMENT.REFUND.') ? undefined : id(resource.id));
  return { ...occurrence, orderId: id(related.order_id), captureId };
}

export async function reconcilePayPalAttempt(
  provider: ReturnType<typeof createPayPalSandbox>, attempt: PaymentAttempt, orderId: string,
  mayCapture: (() => Promise<boolean>) | undefined
) {
  const found = await provider.observe(attempt, orderId);
  if (attempt.order.status === 'pending' && found.status === 'pending' && found.providerStatus === 'APPROVED' &&
      !found.captureId && mayCapture && await mayCapture()) {
    return provider.captureApproved(attempt, orderId);
  }
  return found;
}

export async function receivePayPalEvent(
  repository: PayPalWebhookRepository, provider: ReturnType<typeof createPayPalSandbox>, event: PayPalEvent
) {
  if (await repository.recordPayPalEvent(event) !== 'pending') return;
  const attempt = await repository.payPalAttemptForEvent(event);
  const orderId = attempt?.paypalOrderId;
  if (!attempt || !orderId) {
    await repository.finishPayPalEvent(event.id, 'unmatched');
    return;
  }
  if (reviewEvents.includes(event.type as ReviewEvent)) {
    await repository.finishPayPalEvent(event.id, 'review', attempt.reference);
    return;
  }
  if (attempt.status === 'paid') {
    await repository.finishPayPalEvent(event.id, 'processed', attempt.reference);
    return;
  }
  const observation = await reconcilePayPalAttempt(provider, attempt, orderId, event.type === 'CHECKOUT.ORDER.APPROVED'
    ? () => repository.claimPayPalEventCapture(attempt.reference, orderId) : undefined);
  if (observation.status !== 'review') {
    const approved = event.type === 'CHECKOUT.ORDER.APPROVED';
    const done = event.type === 'PAYMENT.CAPTURE.COMPLETED';
    if ((done && observation.status !== 'paid') || (observation.status === 'pending' && !observation.captureId)) {
      // PayPal's authenticated order API can lag behind event delivery. Leave the receipt pending.
      throw new CheckoutError('PayPal is still confirming this payment. Retry delivery.', 503);
    }
    if (!approved && (!event.captureId || observation.captureId !== event.captureId)) {
      await repository.finishPayPalEvent(event.id, 'review', attempt.reference);
      return;
    }
  }
  await repository.finishPayPalEvent(event.id, observation.status === 'review' ? 'review' : 'processed',
    attempt.reference, observation);
}
