interface Purchase {
  visitor: string;
  session: string;
  purchase: string;
  coupon: string;
  timestamp: string;
  tiers: string[];
  welcome: boolean;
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
    const events = [{
      uuid: job.purchase, event: 'purchase_completed', timestamp: job.timestamp,
      properties: { ...properties, tiers: job.tiers, item_count: job.tiers.length, welcome_applied: job.welcome }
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
