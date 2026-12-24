export interface TransactionalEmail {
  to: string;
  subject: string;
  text: string;
  idempotencyKey: string;
}

export interface PurchaseReceipt {
  reference: string;
  currency: string;
  totalCents: number;
  items: readonly { title: string; license: string }[];
}

// Delivery jobs contain a scoped access link, never private storage URLs or attachments.
export function purchaseConfirmationEmail(
  job: { id: string; email: string; url: string },
  receipt: PurchaseReceipt
): TransactionalEmail {
  const singleLine = (value: string) => value.replace(/[\u0000-\u001f\u007f]/g, ' ');
  const reference = singleLine(receipt.reference);
  const total = new Intl.NumberFormat('en-US', {
    style: 'currency', currency: receipt.currency, currencyDisplay: 'code'
  }).format(receipt.totalCents / 100);
  return {
    to: job.email,
    idempotencyKey: 'purchase-confirmation/' + job.id,
    subject: 'Joel Tracks purchase confirmed · ' + reference,
    text: [
      'Thanks for your purchase.',
      'Order ' + reference,
      ...receipt.items.map(({ title, license }) => singleLine(title) + ' · ' + singleLine(license)),
      'Total paid: ' + total,
      'Open your secure order page to download your license PDF and beat files:',
      job.url,
      'Use this link within 15 minutes. It can be used once. To request a new link, use the same purchase email and order reference on the Joel Tracks purchases page.',
      'Joel Tracks'
    ].join('\n\n')
  };
}

export function orderAccessEmail(job: { id: string; email: string; url: string }): TransactionalEmail {
  return {
    to: job.email,
    idempotencyKey: 'order-access/' + job.id,
    subject: 'Access your Joel Tracks purchase',
    text: 'Open your secure purchase page:\n\n' + job.url + '\n\nConfirm access on the page to view your files and agreement. This link expires 15 minutes after it was requested and can be used once. If you did not request it, you can ignore this email.\n\nJoel Tracks'
  };
}

// The purchase queue calls exactly one provider per job. An ambiguous send
// must stay in review rather than generate a second access email via Gmail.
export function createOrderSender(apiKey: string, send: typeof fetch = fetch) {
  return (email: TransactionalEmail) => sendResendEmail({
    apiKey, from: 'Joel Tracks <orders@joeltracks.com>', replyTo: 'hello@joeltracks.com'
  }, email, send);
}

export class ResendMailError extends Error {
  readonly status: number;
  constructor(status: number) {
    super('EMAIL_UNAVAILABLE');
    this.status = status;
  }
}

export async function sendResendEmail(
  config: { apiKey: string; from: string; replyTo?: string },
  email: TransactionalEmail,
  send: typeof fetch = fetch
): Promise<string> {
  const response = await send('https://api.resend.com/emails', {
    method: 'POST',
    redirect: 'error',
    headers: {
      Authorization: 'Bearer ' + config.apiKey,
      'Content-Type': 'application/json',
      'Idempotency-Key': email.idempotencyKey
    },
    body: JSON.stringify({
      from: config.from, to: [email.to], subject: email.subject, text: email.text,
      ...(config.replyTo && { reply_to: config.replyTo })
    }),
    signal: AbortSignal.timeout(12000)
  });
  if (!response.ok) throw new ResendMailError(response.status);
  const result: unknown = await response.json().catch(() => null);
  if (!result || typeof result !== 'object' || !('id' in result) || typeof result.id !== 'string' ||
      !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(result.id)) {
    throw new Error('EMAIL_UNAVAILABLE');
  }
  return result.id;
}
