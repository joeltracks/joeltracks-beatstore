import { CheckoutError, isCheckoutAmount, isJsonObject, type QuoteItem } from './checkout.ts';

export interface ExchangeRate { source: 'Frankfurter'; date: string; rateMicros: number }
export interface Totals { subtotalCents: number; discountCents: number; totalCents: number }
const unavailable = () => new CheckoutError('A current KES exchange rate is unavailable. Please try again later.', 503);
const pair = 'https://api.frankfurter.dev/v2/rate/USD/KES';
const day = 86400000;

function validDate(date: string, now: Date) {
  const time = Date.parse(date + 'T00:00:00Z');
  const age = Math.floor(now.getTime() / day) - time / day;
  return age >= 0 && age <= 4 && new Date(time).toISOString().slice(0, 10) === date;
}

// Only the currency pair leaves the server. Cache a reference rate, never buyer data or quotes.
export function createKesRateSource(send: typeof fetch = fetch) {
  let cache: { rate: ExchangeRate; until: number } | undefined;
  let pending: Promise<ExchangeRate> | undefined;
  async function load(now: Date): Promise<ExchangeRate> {
    const response = await send(pair, { redirect: 'error', signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw unavailable();
    const result: unknown = await response.json();
    if (!isJsonObject(result) || result.base !== 'USD' || result.quote !== 'KES' ||
        typeof result.date !== 'string' || !validDate(result.date, now) ||
        typeof result.rate !== 'number' || !Number.isFinite(result.rate) || result.rate < 50 || result.rate > 300) {
      throw unavailable();
    }
    const rate: ExchangeRate = { source: 'Frankfurter', date: result.date, rateMicros: Math.round(result.rate * 1e6) };
    cache = { rate, until: now.getTime() + 300000 };
    return rate;
  }
  return (now: Date) => {
    if (cache && cache.until > now.getTime() && validDate(cache.rate.date, now)) return Promise.resolve(cache.rate);
    return pending ??= load(now).catch(() => { throw unavailable(); }).finally(() => { pending = undefined; });
  };
}

// Convert cumulative amounts to make independently rounded order totals and license fees agree.
export function convertToKes(lines: QuoteItem[], rate: ExchangeRate) {
  const convert = (cents: number) => Number((BigInt(cents) * BigInt(rate.rateMicros) + 500000n) / 1000000n);
  let usd = 0, usdNet = 0, gross = 0, net = 0;
  const items = lines.map(line => {
    usd += line.priceCents;
    usdNet += line.totalCents;
    const priceCents = convert(usd) - gross;
    const totalCents = convert(usdNet) - net;
    gross += priceCents;
    net += totalCents;
    if (!isCheckoutAmount(gross) || !isCheckoutAmount(totalCents)) throw unavailable();
    return { ...line, priceCents, totalCents, discountCents: priceCents - totalCents };
  });
  return { currency: 'KES' as const, items,
    fx: { ...rate, itemPricesCents: lines.map(line => line.priceCents),
      subtotalCents: usd, discountCents: usd - usdNet, totalCents: usdNet } };
}
