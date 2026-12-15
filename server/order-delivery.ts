import type { AccessAgreement, AccessOrder, PurchaseConfirmationQueue } from './repository.ts';
import { hash, randomToken, seal } from './security.ts';

export async function preparePurchaseConfirmations(queue: PurchaseConfirmationQueue, origin: string, secret: string) {
  for (let count = 0; count < 3; count++) {
    const pending = await queue.nextConfirmation();
    if (!pending) return;
    const { orderId, email, ...receipt } = pending;
    const token = randomToken();
    const url = new URL('/access', origin);
    url.hash = 'token=' + token;
    const payload = await seal(secret, { email, url: url.href, receipt });
    // The database creates the token and email job together and accepts each order once.
    await queue.queueConfirmation(orderId, email, await hash(token), payload);
  }
}

export function purchasedAgreementFields(order: AccessOrder, agreement: AccessAgreement) {
  const amount = new Intl.NumberFormat('en-US', { style: 'currency', currency: order.currency, currencyDisplay: 'code' })
    .format(agreement.totalCents / 100);
  const dates: [string, string][] = [];
  if (agreement.templateVersion.startsWith('jt-kenya-')) {
    const paid = new Date(order.paidAt);
    dates.push(['Payment verified', paid.toISOString()]);
    if (agreement.templateVersion === 'jt-kenya-standard-v1') {
      const expires = new Date(paid);
      expires.setUTCFullYear(paid.getUTCFullYear() + 10);
      if (expires.getUTCMonth() !== paid.getUTCMonth()) expires.setUTCDate(0);
      dates.push(['License expires', expires.toISOString()]);
    }
  }
  return [
    ['Order', order.reference], ['Buyer', agreement.buyerName], ['License fee', amount],
    ['Accepted', new Date(agreement.acceptedAt).toISOString()], ['Template version', agreement.templateVersion],
    ['Accepted quote hash', agreement.contentHash], ...dates
  ] as const;
}

export function renderPurchasedAgreement(order: AccessOrder, agreement: AccessAgreement) {
  const escape = (value: string) => value.replace(/[&<>"']/g, char =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);
  const fields = purchasedAgreementFields(order, agreement);
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escape(agreement.license)} · Joel Tracks</title>
<style>
  body { margin: 2rem auto; padding: 0 1rem; max-width: 46rem; font: 16px/1.55 system-ui,sans-serif; color: #16191a; overflow-wrap: anywhere; }
  h1 { margin: 0; } dl { display: grid; grid-template-columns: max-content 1fr; gap: .5rem 1rem; }
  dd { margin: 0; } .terms { white-space: pre-wrap; }
  @media print { body { margin: 0; padding: 0; } }
</style>
<main>
  <p>Joel Tracks</p>
  <h1>${escape(agreement.license)}</h1>
  <p>${escape(agreement.title)}</p>
  <dl>${fields.map(([label, value]) => '<dt>' + label + '</dt><dd>' + escape(value) + '</dd>').join('')}</dl>
  <h2>Accepted license terms</h2>
  <div class="terms">${escape(agreement.text)}</div>
</main>
</html>`;
}
