import { createHash, timingSafeEqual } from 'node:crypto';
import { createApp, processAccessEmails, type Bindings } from './app.ts';
import { createCheckoutRepository } from './checkout-repository.ts';
import { createSellerRecovery } from './seller-recovery.ts';
import { createGmailSender } from './gmail.ts';
import { createOrderSender } from './resend.ts';
import { createKesRateSource } from './kes.ts';
import { createProductionPaystackProvider } from './paystack.ts';
import { createRepository } from './repository.ts';
import { keyedHash } from './security.ts';
import { createPurchasedFileStorage } from './vercel-staging-files.ts';
import { cartService } from './cart-reminders.ts';
import { createWelcomeOffer } from './welcome-offer.ts';
import { dispatchPurchases } from './purchase-analytics.ts';

import { isStorefront, studioOrigin, storefrontOrigin } from './domains.ts';
const database = 'https://pihmwsdlbmfffjmqscbo.supabase.co';
const digest = (value: string) => createHash('sha256').update(value).digest();
const reply = (status: number, data?: object) => new Response(data ? JSON.stringify(data) : null, {
  status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' }
});

export function createProductionHandler(vars: NodeJS.ProcessEnv, base: Bindings) {
  if (vars.VERCEL_ENV !== 'production' || !isStorefront(base.APP_ORIGIN) || base.APP_ORIGIN !== vars.APP_ORIGIN || base.SUPABASE_URL !== database ||
      !base.SUPABASE_SECRET_KEY || !base.R2_ACCESS_KEY_ID || !base.R2_SECRET_ACCESS_KEY ||
      vars.CHECKOUT_STAGING_ENABLED === 'true') return;
  const access = vars.ACCESS_SECRET, cron = vars.CRON_SECRET;
  const clientId = vars.GMAIL_CLIENT_ID, clientSecret = vars.GMAIL_CLIENT_SECRET, refreshToken = vars.GMAIL_REFRESH_TOKEN;
  const ready = access && access.length >= 32 && cron && cron.length >= 32 && access !== cron &&
    access !== base.SELLER_SESSION_SECRET && clientId && clientSecret && refreshToken;
  const repository = createRepository(database, base.SUPABASE_SECRET_KEY);
  const orders = createCheckoutRepository(database, base.SUPABASE_SECRET_KEY);
  let paystack: ReturnType<typeof createProductionPaystackProvider> | undefined;
  try { paystack = createProductionPaystackProvider(vars); }
  catch { /* Buyer access and the storefront remain available during payment configuration. */ }
  const salesReady = async () => Boolean(ready && paystack && vars.CHECKOUT_LIVE_ENABLED === 'true' &&
    await orders.salesReady() === true);
  const submit = clientId && clientSecret && refreshToken ? createGmailSender({ clientId, clientSecret, refreshToken }) : undefined;
  const welcomeSecret=vars.WELCOME_OFFER_SECRET;
  const welcomeEnabled=vars.WELCOME_OFFER_ENABLED==='true'&&Boolean(submit);
  const welcome=welcomeSecret&&welcomeSecret.length>=32
    ?createWelcomeOffer(database,base.SUPABASE_SECRET_KEY,welcomeSecret,submit??(async()=>{throw new Error('Email is unavailable.');}),
      async()=>welcomeEnabled&&await salesReady()):undefined;
  const token = vars.POSTHOG_HOST === 'https://us.i.posthog.com' && vars.POSTHOG_PROJECT_TOKEN;
  const analytics = token ? orders.analytics : undefined;
  const dependencies = {
    welcome,
    carts: ready && submit && access ? cartService(database,base.SUPABASE_SECRET_KEY,access,submit) : undefined,
    offerMail: submit,
    campaignMail: welcome ? submit : undefined,
    sellerRecovery: submit && base.SUPABASE_PUBLISHABLE_KEY
      ? createSellerRecovery(database, base.SUPABASE_PUBLISHABLE_KEY, base.SUPABASE_SECRET_KEY, submit) : undefined,
    repository,
    checkout: paystack ? { repository: orders, paystack, analytics, quoteLifetimeSeconds: 300, kesRate: createKesRateSource(), salesReady, welcomeCoupons:welcomeEnabled&&Boolean(welcome) } : undefined,
    purchaseConfirmations: repository,
    gmail: ready && submit ? {
      queue: repository,
      submit: vars.JT_ORDER_EMAIL_PROVIDER === 'resend' && vars.RESEND_API_KEY
        ? createOrderSender(vars.RESEND_API_KEY) : submit
    } : undefined,
    async renderAgreementPdf(...args: Parameters<typeof import('./order-agreement-pdf.ts').renderPurchasedAgreementPdf>) {
      const { renderPurchasedAgreementPdf } = await import('./order-agreement-pdf.ts');
      return renderPurchasedAgreementPdf(...args);
    }
  };
  const env: Bindings = {
    TURNSTILE_SECRET: vars.TURNSTILE_SECRET || '',
    ...base, VERCEL_HOSTED: true, ACCESS_SECRET: ready ? access : undefined,
    STORE_ORIGIN: storefrontOrigin, STUDIO_ORIGIN: studioOrigin,
    PRIVATE_FILES: createPurchasedFileStorage('1b4bc53beb85cda4d8618ee8a695585f', 'joeltracks-private',
      base.R2_ACCESS_KEY_ID, base.R2_SECRET_ACCESS_KEY)
  };
  const app = createApp(dependencies);
  async function deliverEmails() {
    try { await processAccessEmails(env, dependencies); return true; }
    catch { console.error(JSON.stringify({ event: 'purchase_delivery_failed' })); return false; }
  }

  async function dispatch() {
    const [delivered] = await Promise.all([
      deliverEmails(),
      token && dispatchPurchases(orders.analytics, token).catch(() => console.warn('purchase_analytics_deferred'))
    ]);
    return delivered;
  }

  return async (request: Request) => {
    const url = new URL(request.url);
    const path = url.pathname;
    const origin = url.origin;
    if (!isStorefront(origin) && origin !== studioOrigin) return reply(404);
    if (path === '/studio' || path.startsWith('/studio/')) return Response.redirect(studioOrigin+'/#studio',303);
    if (origin === studioOrigin) {
      if (!path.startsWith('/api/seller/') && !path.startsWith('/api/media/') &&
          !['/robots.txt','/api/catalog','/api/access/status','/api/csp-report'].includes(path)) return reply(404);
    } else if (path.startsWith('/api/seller/')) return reply(404);
    if (path === '/api/internal/purchase-delivery') {
      if (!ready || request.method !== 'GET' ||
          !timingSafeEqual(digest(request.headers.get('Authorization') ?? ''), digest('Bearer ' + cron))) return reply(404);
      return reply(await dispatch() ? 204 : 503);
    }
    if (path === '/api/checkout/config' && request.method === 'GET') {
      try { return reply(200, { provider: 'paystack', test: false, open: await salesReady() }); }
      catch { return reply(503, { error: 'Checkout is temporarily unavailable.' }); }
    }
    if (request.method === 'POST' && (path.startsWith('/api/quotes') || path.startsWith('/api/payment-attempts'))) {
      if (request.headers.get('Origin') !== origin) return reply(403);
      if (!access || !paystack) return reply(503, { error: 'Checkout is unavailable.' });
      const ip = request.headers.get('x-vercel-forwarded-for') || 'unknown';
      try {
        if (!await orders.allowRequest(await keyedHash(access, 'checkout:' + ip))) {
          return reply(429, { error: 'Too many checkout requests. Please try again later.' });
        }
      } catch { return reply(503, { error: 'Checkout is temporarily unavailable.' }); }
    }
    // Keep cookies, challenge checks and payment returns on the exact requesting host.
    const response = await app.fetch(request, { ...env, APP_ORIGIN: origin });
    // Settlement is durable before Gmail runs. Retrying a webhook never creates another entitlement or email job.
    if (ready && request.method === 'POST' && response.ok &&
        (path === '/api/webhooks/paystack' || path === '/api/access/request' ||
         /^\/api\/payment-attempts\/JT-PS-[a-f0-9]{32}\/verify$/.test(path))) {
      await dispatch();
    }
    return response;
  };
}
