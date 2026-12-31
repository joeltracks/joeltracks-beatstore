import { reportError } from './report-error.ts';

export const securityMessages = {
  budget_watch: 'Store usage reached 70%',
  budget_high: 'Store usage reached 85%',
  budget_critical: 'Store usage reached 95%',
  metrics_unavailable: 'Protection metrics unavailable',
  store_rate_limit: 'Store request limit reached',
  seller_limit: 'Seller sign-in or recovery limit reached',
  seller_auth_unavailable: 'Seller authentication unavailable',
  checkout_limit: 'Checkout request limit reached',
  coupon_limit: 'Welcome coupon request limit reached',
  payment_review: 'Paystack verification requires review',
  webhook_signature: 'Paystack webhook signature rejected',
  verification_unavailable: 'Turnstile verification service unavailable'
} as const;
type Signal = keyof typeof securityMessages;
export class SecurityAlert extends Error {
  readonly signal: Signal;
  constructor(signal: Signal) {
    super(securityMessages[signal]);
    this.signal = signal;
  }
}

// Bound duplicate reports per warm instance. Sentry applies the email cooldown across instances.
const nextReport = new Map<Signal,number>();
export function securityAlert(signal: Signal) {
  const now = Date.now();
  if ((nextReport.get(signal) ?? 0) > now) return;
  nextReport.set(signal, now + 300000);
  try { reportError(new SecurityAlert(signal)); } catch { /* Never interrupt payments or login. */ }
}

export function responseSignal(path: string, status: number): Signal | undefined {
  if (status === 401 && path === '/api/webhooks/paystack') return 'webhook_signature';
  if (status !== 429) return;
  if (/^\/api\/seller\/(login|verify|enroll|recovery\/)/.test(path)) return 'seller_limit';
  if (/^\/api\/(quotes|payment-attempts)(\/|$)/.test(path)) return 'checkout_limit';
}
