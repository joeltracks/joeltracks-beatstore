import { createHmac } from 'node:crypto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp, type Bindings } from '../server/app.ts';
import { CheckoutError } from '../server/checkout.ts';
import type {
  CartItem, CheckoutOrder, PaymentAttempt, PaymentObservation, QuoteSnapshot, QuoteSources, WebhookReceipt
} from '../server/checkout.ts';
import type { CheckoutRepository } from '../server/checkout-repository.ts';
import { createPaystackProvider, createProductionPaystackProvider } from '../server/paystack.ts';
import { createKesRateSource } from '../server/kes.ts';
import { hash, randomToken } from '../server/security.ts';
import type { WelcomeOffer } from '../server/welcome-offer.ts';
import type { TransactionalEmail } from '../server/resend.ts';

const env: Bindings = { APP_ORIGIN: 'https://store.example' };
const clock = new Date('2026-12-06T10:00:00Z');
const uuid = (n: number) => '10000000-0000-4000-8000-' + String(n).padStart(12, '0');
const cart = {
  intentId: uuid(1), buyer: { name: 'Sandbox Buyer', email: 'Buyer@example.test' },
  items: [{ beatId: uuid(2), tierId: 'basic' }, { beatId: uuid(3), tierId: 'premium' }],
  totalCents: 1 // Browser amounts are ignored.
};
const items: QuoteSources = {
  currency: 'KES', pricingVersion: 'sandbox-fixture-no-fx',
  items: [
    { ...cart.items[0], tierId: 'basic', priceCents: 10003, delivery: ['mp3'], assets: [{ id: uuid(8), kind: 'mp3' }] },
    { ...cart.items[1], tierId: 'premium', priceCents: 20004, delivery: ['mp3', 'wav'],
      assets: [{ id: uuid(9), kind: 'mp3' }, { id: uuid(10), kind: 'wav' }] }
  ].map((item, index) => ({
    ...item, title: 'Sandbox beat ' + index, publicationVersion: uuid(5 + index), licenseName: item.tierId,
    licenseVersion: 1, templateVersion: 'fixture', agreement: 'Synthetic agreement for tests only.', exclusive: false
  })) as QuoteSources['items']
};

class IsolatedCheckoutRepository implements CheckoutRepository {
  sources: QuoteSources | null = structuredClone(items);
  quotes = new Map<string, { shopper: string; intentHash: string; quote: QuoteSnapshot }>();
  orders = new Map<string, { shopper: string; order: CheckoutOrder }>();
  attempts = new Map<string, { shopper: string; attempt: PaymentAttempt }>();
  events = new Map<string, 'pending' | 'processed'>();
  observed: PaymentObservation[] = [];
  fulfillmentJobs = 0;
  stale = false;

  async quoteSources(_cart: CartItem[]) { return this.sources; }
  async canUseWelcomeCoupon(_email: string,_codeHash: string) { return false; }
  async quoteForIntent(shopper: string, intentId: string, intentHash: string) {
    const prior = this.quotes.get(intentId);
    if (!prior) return null;
    if (prior.shopper !== shopper || prior.intentHash !== intentHash) throw new CheckoutError('Intent conflict.', 409);
    return prior.quote;
  }
  async saveQuote(shopper: string, intentId: string, intentHash: string, quote: QuoteSnapshot) {
    const previous = this.quotes.get(intentId);
    if (previous) return (await this.quoteForIntent(shopper, intentId, intentHash))!;
    this.quotes.set(intentId, { shopper, intentHash, quote });
    return quote;
  }
  async acceptQuote(shopper: string, quoteId: string, contentHash: string, reference: string, now: string) {
    const row = [...this.quotes.values()].find(entry => entry.shopper === shopper && entry.quote.id === quoteId);
    if (!row) throw new CheckoutError('Quote not found.', 404);
    const quote = row.quote;
    if (this.stale || quote.contentHash !== contentHash || quote.expiresAt <= now) throw new CheckoutError('Quote stale.', 409);
    const existing = [...this.orders.values()].find(entry => entry.order.quoteId === quoteId);
    if (existing) return existing.order;
    const order: CheckoutOrder = {
      reference, quoteId, totalCents: quote.totalCents, currency: quote.currency, buyerEmail: quote.buyer.email, status: 'pending'
    };
    this.orders.set(reference, { shopper, order });
    return order;
  }
  async reserveAttempt(shopper: string, orderReference: string, reference: string, _now: string) {
    const row = this.orders.get(orderReference);
    if (!row || row.shopper !== shopper) throw new CheckoutError('Order not found.', 404);
    const prior = [...this.attempts.values()].find(entry => entry.attempt.order.reference === orderReference);
    if (prior) return { attempt: prior.attempt, initialize: false };
    if (this.stale) throw new CheckoutError('Quote stale.', 409);
    const attempt: PaymentAttempt = { reference, order: row.order, status: 'initializing' };
    this.attempts.set(reference, { shopper, attempt });
    return { attempt, initialize: true };
  }
  async saveAuthorizationUrl(reference: string, url: string) {
    const { attempt } = this.attempts.get(reference)!;
    if (attempt.status === 'initializing') {
      attempt.status = 'pending';
      attempt.authorizationUrl = url;
    }
    return attempt;
  }
  async markInitializationUncertain(reference: string) {
    const { attempt } = this.attempts.get(reference)!;
    if (attempt.status === 'initializing') attempt.status = 'pending';
  }
  async shopperAttempt(shopper: string, reference: string) {
    const row = this.attempts.get(reference);
    return row?.shopper === shopper ? row.attempt : null;
  }
  async providerAttempt(reference: string) { return this.attempts.get(reference)?.attempt ?? null; }
  async claimShopperVerification(shopper: string, reference: string) { return Boolean(await this.shopperAttempt(shopper, reference)); }
  async recordEvent(event: WebhookReceipt) {
    const existing = this.events.get(event.key);
    if (existing) return existing;
    this.events.set(event.key, 'pending');
    return 'pending' as const;
  }
  async ignoreEvent(eventKey: string) { this.events.set(eventKey, 'processed'); }
  async applyObservation(reference: string, observation: PaymentObservation, eventKey?: string) {
    const { attempt } = this.attempts.get(reference)!;
    if (eventKey && this.events.get(eventKey) === 'processed') return attempt;
    this.observed.push(observation);
    if (attempt.status !== 'paid') {
      attempt.status = observation.status;
      const order = this.orders.get(attempt.order.reference)!.order;
      if (observation.status === 'paid') {
        order.status = 'paid';
        this.fulfillmentJobs++;
      } else if (observation.status === 'failed' || observation.status === 'abandoned') {
        order.status = 'cancelled';
      }
    }
    if (eventKey) this.events.set(eventKey, 'processed');
    return attempt;
  }
}

const production = {
  VERCEL_ENV: 'production', APP_ORIGIN: 'https://joeltracks.vercel.app',
  SUPABASE_URL: 'https://pihmwsdlbmfffjmqscbo.supabase.co',
  PAYSTACK_LIVE_SECRET_KEY: 'rk_live_' + randomToken(),
  PAYSTACK_LIVE_WEBHOOK_SECRET: 'whsec_' + randomToken()
};

function fixture(mode: 'legacy' | 'timestamped' = 'legacy', domain: 'test' | 'live' = 'test', kesRate?: ReturnType<typeof createKesRateSource>, welcome?: WelcomeOffer) {
  const env = { APP_ORIGIN: domain === 'live' ? production.APP_ORIGIN : 'https://store.example' };
  const db = new IsolatedCheckoutRepository();
  const apiKey = domain === 'live' ? production.PAYSTACK_LIVE_SECRET_KEY : 'sk_test_' + randomToken();
  const signingSecret = domain === 'live' ? production.PAYSTACK_LIVE_WEBHOOK_SECRET : 'whsec_' + randomToken();
  const outgoing: Record<string, unknown>[] = [];
  let failInitialization = false;
  let verificationOverrides: Record<string, unknown> = {};
  let verifies = 0;
  const transport: typeof fetch = async (target, init) => {
    const url = new URL(String(target));
    assert.equal(url.origin, 'https://api.paystack.co');
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer ' + apiKey);
    assert.equal(init?.redirect, 'error');
    if (url.pathname === '/transaction/initialize') {
      assert.equal(init?.method, 'POST');
      const request = JSON.parse(String(init?.body));
      outgoing.push(request);
      if (failInitialization) throw new Error('Fixture: provider response lost');
      return Response.json({ status: true, data: { reference: request.reference, authorization_url: 'https://checkout.paystack.com/fixture' } });
    }
    assert.equal(init?.method, 'GET');
    verifies++;
    const reference = url.pathname.split('/').at(-1);
    const request = outgoing.find(row => row.reference === reference);
    if (!request) return Response.json({ status: false }, { status: 404 });
    return Response.json({ status: true, data: {
      id: 123456, domain, status: 'success', reference,
      amount: Number(request.amount), currency: request.currency, metadata: request.metadata,
      customer: { email: request.email }, paid_at: clock.toISOString(), ...verificationOverrides
    } });
  };
  const options = { now: () => clock, fetch: transport };
  const paystack = domain === 'live' ? createProductionPaystackProvider(production, options) : createPaystackProvider({
    ...options, testSecretKey: apiKey, webhook: mode === 'legacy' ? { mode } : { mode, signingSecrets: [signingSecret] }
  });
  const attributed:string[][]=[];
  const analytics={
    async attribute(...ids:string[]){attributed.push(ids);},
    async claim(){return [];}, async acknowledge(){}
  };
  const app = createApp({ welcome, checkout: { analytics, repository: db, paystack, quoteLifetimeSeconds: kesRate ? 300 : 900, kesRate, welcomeCoupons:Boolean(welcome), now: () => clock } });
  let cookie = '';
  function send(path: string, data?: unknown, session = cookie) {
    return app.fetch(new Request(env.APP_ORIGIN + path, {
      method: data === undefined ? 'GET' : 'POST', headers: {
        Cookie: session, ...(data === undefined ? {} : { Origin: env.APP_ORIGIN, 'Content-Type': 'application/json' })
      }, body: data === undefined ? undefined : JSON.stringify(data)
    }), env);
  }
  async function quote(data = cart) {
    const response = await send('/api/quotes', data);
    assert.equal(response.status, 201);
    const set = response.headers.get('Set-Cookie')!;
    assert.match(set, /__Host-jt-checkout=/);
    assert.match(set, /; Secure\b/i);
    assert.match(set, /; HttpOnly\b/i);
    cookie = set.split(';')[0];
    return (await response.json()).quote;
  }
  async function order() {
    const q = await quote();
    const response = await send('/api/quotes/' + q.id + '/accept', { accepted: true, contentHash: q.contentHash });
    assert.equal(response.status, 200);
    return { quote: q, order: (await response.json()).order };
  }
  async function initialize() {
    const value = await order();
    const response = await send('/api/payment-attempts', { orderReference: value.order.reference });
    assert.equal(response.status, 200);
    return { ...value, payment: (await response.json()).payment };
  }
  function webhook(reference: string, time = Math.floor(clock.getTime() / 1000), tamper = false, legacy = mode === 'legacy', eventDomain = domain) {
    const body = '{ "event": "charge.success", "data": { "id": 123456, "domain": "' + eventDomain + '", "reference": "' + reference + '" } }';
    const hmac = createHmac('sha512', legacy ? apiKey : signingSecret).update(legacy ? body : time + '.' + body).digest('hex');
    const headers = new Headers({ 'Content-Type': 'application/json' });
    if (legacy) headers.set('x-paystack-signature', hmac);
    else headers.set('paystack-signature', 't=' + time + ',v1=key_1:' + hmac);
    return app.fetch(new Request(env.APP_ORIGIN + '/api/webhooks/paystack', {
      method: 'POST', headers,
      body: tamper ? body.trim() + '\n' : body
    }), env);
  }
  return {
    app, db, send, quote, order, initialize, outgoing, webhook, verifies: () => verifies,
    attributed, cookie:()=>cookie,
    override: (data: Record<string, unknown>) => { verificationOverrides = data; },
    loseInitializeResponse: () => { failInitialization = true; }
  };
}

test('only consented, valid anonymous IDs are attributed before redirect in either settlement order',async()=>{
  for(const webhookFirst of [true,false]){
    const f=fixture();
    const {order}=await f.order();
    const analytics={visitor:crypto.randomUUID(),session:crypto.randomUUID()};
    const initialize=(choice:string,session:string=analytics.session)=>f.send('/api/payment-attempts',
      {orderReference:order.reference,analytics:{...analytics,session}},f.cookie()+'; __Host-jt-cookie-choice='+choice);
    await initialize('v1.denied');
    await initialize('v2.granted','invalid');
    assert.equal(f.attributed.length,0);
    const {payment}=await (await initialize('v2.granted')).json();
    assert.deepEqual(f.attributed,[[payment.reference,analytics.visitor,analytics.session]]);
    const verify=()=>f.send('/api/payment-attempts/'+payment.reference+'/verify',{});
    const webhook=()=>f.webhook(payment.reference);
    for(const action of webhookFirst?[webhook,verify]:[verify,webhook])assert.equal((await action()).status,200);
    assert.equal((await (await verify()).json()).payment.status,'paid');
    assert.equal(f.attributed.length,1);
  }
});

test('a welcome email code stacks after the bulk deal and a verified payment consumes its eligibility', async () => {
  const inbox:TransactionalEmail[]=[];
  let issuedHash='', confirmHash='', unsubscribeHash='', subscribed=false;
  const welcome:WelcomeOffer={
    secret:randomToken(),async available(){return true;},async allow(){return true;},
    async issue(email,code){assert.equal(email,'buyer@example.test');issuedHash=code;return true;},
    async requestSubscription(_email,confirm,unsubscribe){confirmHash=confirm;unsubscribeHash=unsubscribe;return true;},
    async updateSubscription(action,token){
      if(action==='confirm'&&token===confirmHash&&!subscribed){subscribed=true;return true;}
      if(action==='unsubscribe'&&token===unsubscribeHash&&subscribed){subscribed=false;return true;}
      return false;
    },
    async send(message){inbox.push(message);}
  };
  const f=fixture('legacy','test',undefined,welcome);
  f.db.sources!.items=f.db.sources!.items.map(line=>({...line,priceCents:5000}));
  f.db.canUseWelcomeCoupon=async(email,code)=>email==='buyer@example.test'&&code===issuedHash&&
    ![...f.db.orders.values()].some(({order})=>order.buyerEmail===email&&order.status==='paid');
  assert.equal((await (await f.send('/api/catalog')).json()).welcomeOfferAvailable,true);
  assert.equal((await f.send('/api/welcome-offer',{email:'Buyer@example.test',marketingOptIn:true})).status,202);
  assert.equal(inbox.length,1);
  const code=inbox[0].text.match(/JT-[A-F0-9]{20}/)![0];
  assert.equal(await hash(code),issuedHash);
  const confirm=inbox[0].text.match(/welcome-confirm=([a-f0-9]{64})/)![1];
  const unsubscribe=inbox[0].text.match(/welcome-unsubscribe=([a-f0-9]{64})/)![1];
  assert.equal(subscribed,false);
  assert.equal((await f.send('/api/welcome-offer/confirm',{token:confirm})).status,200);
  assert.equal(subscribed,true);
  const quoteInput={...cart,couponCode:code};
  const q=await f.quote(quoteInput);
  assert.equal(q.totalCents,6375);
  assert.equal(q.welcomeDiscountCents,2125);
  assert.equal(q.discountCents,3625);
  assert.equal(q.welcomeCouponHash,undefined);
  assert.equal((await f.send('/api/quotes',{...cart,intentId:uuid(998),buyer:{...cart.buyer,email:'other@example.test'},couponCode:code})).status,409);
  const {order}=await (await f.send('/api/quotes/'+q.id+'/accept',{accepted:true,contentHash:q.contentHash})).json();
  const {payment}=await (await f.send('/api/payment-attempts',{orderReference:order.reference})).json();
  assert.equal(f.outgoing[0].amount,'6375');
  assert.equal((await f.webhook(payment.reference)).status,200);
  assert.equal(f.db.fulfillmentJobs,1);
  assert.equal((await f.send('/api/quotes',{...cart,intentId:uuid(999),couponCode:code})).status,409);
  assert.equal((await f.send('/api/welcome-offer/unsubscribe',{token:unsubscribe})).status,200);
  assert.equal(subscribed,false);
});

test('the KES charge converts the discounted USD total and keeps its welcome savings in USD', async()=>{
  const code='JT-AAAAAAAAAAAAAAAAAAAA';
  const welcome:WelcomeOffer={
    secret:randomToken(),async available(){return true;},async allow(){return true;},
    async issue(){return true;},async requestSubscription(){return false;},
    async updateSubscription(){return false;},async send(){}
  };
  const rate=createKesRateSource(async()=>Response.json({base:'USD',quote:'KES',date:'2026-12-06',rate:130.06}));
  const f=fixture('timestamped','live',rate,welcome);
  f.db.sources!.currency='USD';
  f.db.sources!.items=f.db.sources!.items.map(line=>({...line,priceCents:5000}));
  const codeHash=await hash(code);
  f.db.canUseWelcomeCoupon=async(_email,hash)=>hash===codeHash;
  const input={...cart,couponCode:code.toLowerCase()};
  const quote=await f.quote(input);
  assert.equal(quote.currency,'KES');
  assert.equal(quote.fx.totalCents,6375);
  assert.equal(quote.fx.welcomeDiscountCents,2125);
  assert.equal(quote.totalCents,829133);
  assert.equal(quote.items.reduce((total: number,item: QuoteSnapshot['items'][number])=>total+item.totalCents,0),829133);
});

test('the production handler acknowledges a signed Paystack ping without a purchase or fulfillment', async () => {
  const f = fixture('timestamped', 'live');
  const time = Math.floor(clock.getTime() / 1000);
  const body = JSON.stringify({event:'ping', data:{}});
  const signature = createHmac('sha512', production.PAYSTACK_LIVE_WEBHOOK_SECRET).update(time + '.' + body).digest('hex');
  const send = (payload: string) => f.app.fetch(new Request(production.APP_ORIGIN + '/api/webhooks/paystack', {
    method: 'POST', body: payload, headers: {
      'Content-Type': 'application/json', 'Paystack-Signature': 't=' + time + ',v1=whk_test:' + signature
    }
  }), production);
  assert.equal((await send(body + ' ')).status, 401);
  assert.equal((await send(body)).status, 200);
  assert.equal(f.verifies(), 0);
  assert.equal(f.db.events.size, 0);
  assert.equal(f.db.orders.size, 0);
  assert.equal(f.db.fulfillmentJobs, 0);
});

test('quotes use server prices, integer discounts and the frozen content required for assent', async () => {
  const f = fixture();
  const q = await f.quote();
  assert.equal(q.subtotalCents, 30007);
  assert.equal(q.discountCents, 4501);
  assert.equal(q.totalCents, 25506);
  assert.equal(q.items.reduce((sum: number, item: {totalCents: number}) => sum + item.totalCents, 0), q.totalCents);
  assert.equal(Object.hasOwn(q.items[0], 'assets'), false);
  assert.equal((await f.quote()).id, q.id);
  assert.equal((await f.send('/api/quotes/' + q.id + '/accept', { accepted: true, contentHash: 'a'.repeat(64) })).status, 409);
  assert.equal((await f.send('/api/quotes/' + q.id + '/accept', { contentHash: q.contentHash })).status, 400);
  assert.equal((await f.send('/api/quotes/' + q.id + '/accept', { accepted: true, contentHash: q.contentHash }, '')).status, 404);
  f.db.stale = true;
  assert.equal((await f.send('/api/quotes/' + q.id + '/accept', { accepted: true, contentHash: q.contentHash })).status, 409);
  assert.equal(f.db.orders.size, 0);
});

test('a hosted return alone never pays an order; verified success settles the scoped attempt once', async () => {
  const f = fixture(), { order, payment } = await f.initialize();
  assert.equal(payment.status, 'pending');
  assert.equal(f.outgoing[0].amount, '25506');
  assert.equal(f.outgoing[0].currency, 'KES');
  const path = '/api/payment-attempts/' + payment.reference;
  const callback = await f.send('/api/payment-attempts/callback?reference=' + payment.reference);
  assert.equal(callback.status, 303);
  assert.equal(callback.headers.get('Location'), '/?paymentReference=' + payment.reference + '#checkout');
  assert.equal((await f.send('/api/payment-attempts/callback?reference=' + payment.reference, undefined, '')).headers.get('Location'), '/#checkout');
  assert.equal(f.db.orders.get(order.reference)?.order.status, 'pending');
  assert.equal(f.verifies(), 0);
  assert.equal((await f.send(path + '/verify', {}, '')).status, 404);
  assert.equal((await (await f.send(path + '/verify', {})).json()).payment.status, 'paid');
  assert.equal(f.db.orders.get(order.reference)?.order.status, 'paid');
  assert.equal(f.db.fulfillmentJobs, 1);
  assert.equal((await (await f.send(path + '/verify', {})).json()).payment.status, 'paid');
  assert.equal(f.verifies(), 1);
});

test('provider failed, abandoned and pending states are distinguished and never fulfill an order', async () => {
  for (const status of ['failed', 'abandoned', 'pending']) {
    const f = fixture(), { payment, order } = await f.initialize();
    f.override({ status, paid_at: null });
    const verified = await f.send('/api/payment-attempts/' + payment.reference + '/verify', {});
    assert.equal((await verified.json()).payment.status, status);
    assert.equal(f.db.orders.get(order.reference)?.order.status, status === 'pending' ? 'pending' : 'cancelled');
    assert.equal(f.db.fulfillmentJobs, 0);
  }
});

test('signed duplicate webhooks and callback races keep one paid order and one fulfillment job', async () => {
  const f = fixture('timestamped'), { payment, order } = await f.initialize();
  const results = await Promise.all([f.webhook(payment.reference), f.webhook(payment.reference),
    f.send('/api/payment-attempts/' + payment.reference + '/verify', {})]);
  assert.deepEqual(results.map(response => response.status), [200, 200, 200]);
  assert.equal(f.db.events.size, 1);
  assert.equal(f.db.orders.get(order.reference)?.order.status, 'paid');
  assert.equal(f.db.fulfillmentJobs, 1);
  const calls = f.verifies();
  assert.equal((await f.webhook(payment.reference)).status, 200);
  assert.equal(f.verifies(), calls);
});

test('a server-side verification amount mismatch never marks the order paid', async () => {
  const f = fixture(), { payment, order } = await f.initialize();
  f.override({ amount: 25505 });
  assert.equal((await f.webhook(payment.reference)).status, 200);
  const state = await f.send('/api/payment-attempts/' + payment.reference);
  assert.equal((await state.json()).payment.status, 'review');
  assert.equal(f.db.orders.get(order.reference)?.order.status, 'pending');
  assert.equal(f.db.fulfillmentJobs, 0);
});

test('wrong currency, order binding, and live-mode transactions require review', async () => {
  for (const overrides of [{ currency: 'USD' }, { metadata: {} }, { domain: 'live' }]) {
    const f = fixture(), { payment } = await f.initialize();
    f.override(overrides);
    const state = await f.send('/api/payment-attempts/' + payment.reference + '/verify', {});
    assert.equal((await state.json()).payment.status, 'review');
    assert.equal(f.db.fulfillmentJobs, 0);
  }
});

test('tampered, stale and legacy headers in timestamped mode cannot reach the event ledger', async () => {
  const f = fixture('timestamped'), { payment } = await f.initialize();
  const time = Math.floor(clock.getTime() / 1000);
  assert.equal((await f.webhook(payment.reference, time, true)).status, 401);
  assert.equal((await f.webhook(payment.reference, time - 301)).status, 401);
  assert.equal((await f.webhook(payment.reference, time, false, true)).status, 401);
  assert.equal(f.db.events.size, 0);
  assert.equal(f.verifies(), 0);
});

test('a lost initialization response and repeated clicks never issue a second provider initialization', async () => {
  const f = fixture(), q = await f.quote();
  const accept = () => f.send('/api/quotes/' + q.id + '/accept', { accepted: true, contentHash: q.contentHash });
  const accepted = await Promise.all([accept(), accept()]);
  const [{ order }, duplicate] = await Promise.all(accepted.map(response => response.json()));
  assert.equal(duplicate.order.reference, order.reference);
  f.loseInitializeResponse();
  const pair = await Promise.all([
    f.send('/api/payment-attempts', { orderReference: order.reference }),
    f.send('/api/payment-attempts', { orderReference: order.reference })
  ]);
  assert.ok(pair.some(response => response.status === 503));
  const retry = await f.send('/api/payment-attempts', { orderReference: order.reference });
  const { payment } = await retry.json();
  assert.equal(payment.status, 'pending');
  assert.equal(payment.authorizationUrl, undefined);
  assert.equal(f.outgoing.length, 1);
  assert.equal(f.db.attempts.size, 1);
  assert.equal(f.db.orders.size, 1);
});

test('missing files, unavailable pricing, and live secrets fail closed', async () => {
  const f = fixture();
  f.db.sources!.items[1].assets.pop();
  assert.equal((await f.send('/api/quotes', cart)).status, 409);
  f.db.sources = null;
  assert.equal((await f.send('/api/quotes', cart)).status, 503);
  assert.throws(() => createPaystackProvider({ testSecretKey: 'sk_live_' + randomToken(), webhook: { mode: 'legacy' } }), /test secret/);
});

test('checkout stays closed without injected dependencies and shopper writes remain same-origin', async () => {
  const request = (origin: string) => new Request(env.APP_ORIGIN + '/api/quotes', {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(cart)
  });
  const app = createApp();
  assert.equal((await app.fetch(request(env.APP_ORIGIN), env)).status, 503);
  const f = fixture();
  const verifyRequest = new Request(env.APP_ORIGIN + '/api/webhooks/paystack/other', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}'
  });
  assert.equal((await f.app.fetch(verifyRequest, env)).status, 403);
  assert.equal(f.db.quotes.size, 0);
  assert.equal((await f.app.fetch(request('https://other.example'), env)).status, 403);
});

test('production Paystack requires isolated live credentials, the storefront origin and the live project', () => {
  for (const override of [
    { VERCEL_ENV: 'preview' }, { CHECKOUT_STAGING_ENABLED: 'true' }, { APP_ORIGIN: 'https://other.example' },
    { SUPABASE_URL: 'https://staging.supabase.co' }, { PAYSTACK_LIVE_SECRET_KEY: '' },
    { PAYSTACK_LIVE_SECRET_KEY: 'sk_test_' + randomToken() }, { PAYSTACK_LIVE_SECRET_KEY: 'pk_live_' + randomToken() },
    { PAYSTACK_LIVE_WEBHOOK_SECRET: '' }, { PAYSTACK_LIVE_WEBHOOK_SECRET: production.PAYSTACK_LIVE_SECRET_KEY }
  ]) assert.throws(() => createProductionPaystackProvider({ ...production, ...override }), CheckoutError);
});

test('simulated live checkout verifies only live charges and fulfills once across duplicate notifications', async () => {
  const f = fixture('timestamped', 'live'), { payment } = await f.initialize();
  assert.equal(f.outgoing[0].callback_url, production.APP_ORIGIN + '/api/payment-attempts/callback');
  assert.equal((await f.webhook(payment.reference, undefined, false, true)).status, 401);
  assert.equal((await f.webhook(payment.reference, undefined, false, false, 'test')).status, 200);
  assert.equal(f.db.events.size, 0);
  assert.equal(f.verifies(), 0);
  assert.equal((await f.webhook(payment.reference)).status, 200);
  assert.equal((await f.webhook(payment.reference)).status, 200);
  assert.equal(f.verifies(), 1);
  assert.equal(f.db.fulfillmentJobs, 1);
});

test('a test transaction cannot settle a live order via shopper verification or a signed live event', async () => {
  for (const viaWebhook of [true, false]) {
    const f = fixture('timestamped', 'live'), { payment } = await f.initialize();
    f.override({ domain: 'test' });
    if (viaWebhook) await f.webhook(payment.reference);
    else await f.send('/api/payment-attempts/' + payment.reference + '/verify', {});
    assert.equal(f.db.observed[0].status, 'review');
    assert.equal(f.db.fulfillmentJobs, 0);
  }
});

test('the accepted USD discount and KES charge stay frozen across retries, payment and fulfillment', async () => {
  let requests = 0;
  const source = createKesRateSource(async url => {
    assert.equal(String(url), 'https://api.frankfurter.dev/v2/rate/USD/KES');
    requests++;
    return Response.json({ date: '2026-12-04', base: 'USD', quote: 'KES', rate: 130.06789 });
  });
  const f = fixture('timestamped', 'live', source);
  f.db.sources!.currency = 'USD';
  const { quote, payment } = await f.initialize();
  assert.deepEqual(quote.fx, { source: 'Frankfurter', date: '2026-12-04', rateMicros: 130067890,
    subtotalCents: 30007, discountCents: 4501, totalCents: 25506 });
  assert.equal(quote.currency, 'KES');
  assert.equal(Date.parse(quote.expiresAt) - clock.getTime(), 300000);
  assert.equal(quote.totalCents, Math.round(25506 * 130.06789));
  assert.equal(quote.items.reduce((n: number, item: {totalCents:number}) => n + item.totalCents, 0), quote.totalCents);
  assert.equal(f.outgoing[0].amount, String(quote.totalCents));
  assert.equal(f.outgoing[0].currency, 'KES');
  assert.deepEqual(await f.quote(), quote);
  assert.equal(requests, 1);
  assert.equal((await f.webhook(payment.reference)).status, 200);
  assert.equal(f.db.fulfillmentJobs, 1);
});

test('unavailable, stale, wrong-pair and invalid rates block quotes before payment', async () => {
  const valid = { date: '2026-12-04', base: 'USD', quote: 'KES', rate: 130 };
  for (const value of [{ date: '2026-11-30' }, { date: '2026-12-07' }, { date: 'bad' }, { base: 'EUR' },
    { quote: 'USD' }, { rate: 0 }, { rate: '130' }, { rate: 999 }, null]) {
    const f = fixture('timestamped', 'live', createKesRateSource(async () => {
      if (!value) throw new Error('network');
      return Response.json({ ...valid, ...value });
    }));
    f.db.sources!.currency = 'USD';
    assert.equal((await f.send('/api/quotes', cart)).status, 503);
    assert.equal(f.db.quotes.size, 0);
    assert.equal(f.outgoing.length, 0);
  }
});

test('custom quote uses only the accepted proposal for this token, beat and email',async()=>{
 const f=fixture(),token='a'.repeat(64);
 const digest=await import('../server/security.ts').then(m=>m.hash(token));
 const line={...items.items[0],tierId:'custom' as const,agreement:'Frozen terms',offerHash:digest};
 f.db.quoteSources=async rows=>{
   assert.deepEqual(rows,[{tierId:'custom',beatId:uuid(2),email:'buyer@example.test',offerHash:digest}]);
   return {...items,items:[line]};
 };
 const data={...cart,items:[{tierId:'custom',beatId:uuid(2),price:1,agreement:'Forged',token}]};
 const quote=await f.quote(data);
 assert.equal(quote.items[0].agreement,'Frozen terms');
 assert.equal(quote.totalCents,line.priceCents);
 assert.equal(quote.items[0].offerHash,undefined);
 assert.equal(JSON.stringify(quote).includes(token),false);
 assert.equal((await f.send('/api/quotes',{...data,items:[{...data.items[0],token:''}]})).status,400);
});
