interface Purchase {
  visitor: string;
  session: string;
  purchase: string;
  coupon: string;
  timestamp: string;
  tiers: string[];
  welcome: boolean;
  outcome: 'paid' | 'failed' | 'abandoned';
  beatIds: string[];
  lineKes: number[];
  totalKes: number;
  totalUsd: number;
  bulkUsd: number;
  welcomeUsd: number;
}

export interface PurchaseAnalyticsQueue {
  attribute(reference: string, visitor: string, session: string): Promise<void>;
  claim(): Promise<Purchase[]>;
  acknowledge(events: string[]): Promise<void>;
}

// Both the authenticated webhook and shopper verification drain the same leased rows.
// Retry with unchanged UUIDs and payment timestamps, including after a lost acknowledgement.
export async function dispatchPurchases(queue: PurchaseAnalyticsQueue, token: string, send = fetch) {
  const jobs = await queue.claim();
  if (!jobs.length) return;
  const batch = jobs.flatMap(job => {
    const properties = {
      distinct_id: job.visitor, $session_id: job.session, $process_person_profile: false,
      $geoip_disable: true, jt_environment: 'production', provider: 'paystack', source: 'verified_order'
    };
    const basket = { ...properties, tiers: job.tiers, beat_ids: job.beatIds,
      item_count: job.tiers.length, welcome_applied: job.welcome };
    if (job.outcome !== 'paid') {
      return [{ uuid: job.purchase, event: 'payment_' + job.outcome, timestamp: job.timestamp,
        properties: { ...basket, source: 'verified_attempt' } }];
    }
    const events = [{
      uuid: job.purchase, event: 'purchase_completed', timestamp: job.timestamp,
      properties: { ...basket, currency: 'KES', amount_cents: job.totalKes, line_kes_cents: job.lineKes,
        total_usd_cents: job.totalUsd, bulk_usd_cents: job.bulkUsd, welcome_usd_cents: job.welcomeUsd }
    }];
    return job.welcome ? [...events, {
      uuid: job.coupon, event: 'welcome_coupon_redeemed', timestamp: job.timestamp, properties
    }] : events;
  });
  const response = await send('https://us.i.posthog.com/batch/', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ api_key: token, batch }), signal: AbortSignal.timeout(3000),
    redirect: 'error'
  });
  if (!response.ok) throw new Error('Purchase analytics unavailable');
  await queue.acknowledge(jobs.map(job => job.purchase));
}
