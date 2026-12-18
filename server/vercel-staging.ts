import { createHash, timingSafeEqual } from 'node:crypto';
import { createApp, processAccessEmails, type Bindings } from './app.ts';
import { createCheckoutRepository } from './checkout-repository.ts';
import { createGmailSender, GmailMailError, sellerMailbox } from './gmail.ts';
import { createPayPalSandbox } from './paypal.ts';
import { createKesRateSource } from './kes.ts';
import { createPaystackProvider } from './paystack.ts';
import { createPublicationStorage } from './publications.ts';
import { createRepository } from './repository.ts';
import { createPurchasedFileStorage } from './vercel-staging-files.ts';
import { createWelcomeOffer } from './welcome-offer.ts';

const liveDatabase = 'pihmwsdlbmfffjmqscbo';
const deliveryPath = '/api/internal/staging-delivery';
const reply = (status: number, body?: object) => new Response(body ? JSON.stringify(body) : null, {
  status, headers: { 'Cache-Control': 'private, no-store', 'Content-Type': 'application/json' }
});
const digest = (value: string) => createHash('sha256').update(value).digest();

function httpsOrigin(value: string | undefined) {
  try {
    const url = new URL(value ?? '');
    if (url.protocol === 'https:' && (value === url.origin || value === url.origin + '/')) return url.origin;
  } catch { /* Invalid configuration. */ }
}

export function createStagingHandler(vars: NodeJS.ProcessEnv) {
  if (vars.VERCEL_ENV !== 'preview' || vars.CHECKOUT_STAGING_ENABLED !== 'true') return;

  const origin = httpsOrigin(vars.APP_ORIGIN);
  const project = vars.CHECKOUT_STAGING_PROJECT_REF ?? '';
  const database = httpsOrigin(vars.SUPABASE_URL);
  const databaseKey = vars.SUPABASE_SECRET_KEY;
  const accessSecret = vars.ACCESS_SECRET;
  const deliverySecret = vars.CHECKOUT_STAGING_DELIVERY_SECRET;
  const account = vars.CHECKOUT_STAGING_R2_ACCOUNT_ID ?? '';
  const bucket = vars.CHECKOUT_STAGING_R2_BUCKET ?? '';
  const r2Key = vars.CHECKOUT_STAGING_R2_ACCESS_KEY_ID;
  const r2Secret = vars.CHECKOUT_STAGING_R2_SECRET_ACCESS_KEY;
  const gmailId = vars.GMAIL_CLIENT_ID;
  const gmailSecret = vars.GMAIL_CLIENT_SECRET;
  const gmailRefresh = vars.GMAIL_REFRESH_TOKEN;
  const provider = vars.CHECKOUT_STAGING_PROVIDER;
  const unavailable = () => reply(503, { error: 'Staging checkout is not configured.' });
  if (!origin || !/^[a-z0-9]{20}$/.test(project) || project === liveDatabase || database !== `https://${project}.supabase.co` ||
      !databaseKey || !accessSecret || accessSecret.length < 32 || !deliverySecret || deliverySecret.length < 32 ||
      deliverySecret === accessSecret || !/^[a-f0-9]{32}$/.test(account) ||
      !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket) || ['joeltracks-private', 'joeltracks-media'].includes(bucket) ||
      !r2Key || !r2Secret || !gmailId || !gmailSecret || !gmailRefresh || (provider !== 'paypal' && provider !== 'paystack')) {
    return unavailable;
  }

  const checkoutRepository = createCheckoutRepository(database, databaseKey);
  const welcomeEnabled=vars.WELCOME_OFFER_ENABLED==='true';
  const welcomeTestBuyer=welcomeEnabled?'joeltracks2000+welcome-stage@gmail.com':sellerMailbox;
  const checkout = { repository: checkoutRepository, quoteLifetimeSeconds: 300, allowedBuyerEmail: welcomeTestBuyer };
  let payment;
  try {
    if (provider === 'paypal') {
      const webhookId = vars.PAYPAL_SANDBOX_WEBHOOK_ID ?? '';
      if (!/^[A-Z0-9]{8,36}$/.test(webhookId)) return unavailable;
      payment = { paypal: { repository: checkoutRepository, provider: createPayPalSandbox({
        sandboxClientId: vars.PAYPAL_SANDBOX_CLIENT_ID ?? '', sandboxClientSecret: vars.PAYPAL_SANDBOX_CLIENT_SECRET ?? '',
        sandboxMerchantId: vars.PAYPAL_SANDBOX_MERCHANT_ID ?? '', sandboxWebhookId: webhookId
      }) } };
    } else {
      const mode = vars.PAYSTACK_TEST_WEBHOOK_MODE;
      if (mode !== 'legacy' && mode !== 'timestamped') return unavailable;
      payment = { kesRate: createKesRateSource(), paystack: createPaystackProvider({ testSecretKey: vars.PAYSTACK_TEST_SECRET_KEY ?? '', webhook:
        mode === 'legacy' ? { mode } : { mode, signingSecrets: [vars.PAYSTACK_TEST_WEBHOOK_SECRET ?? ''] }
      }) };
    }
  } catch { return unavailable; }

  const repository = createRepository(database, databaseKey);
  const send = createGmailSender({ clientId: gmailId, clientSecret: gmailSecret, refreshToken: gmailRefresh });
  const welcomeSecret=vars.WELCOME_OFFER_SECRET;
  const welcome=welcomeSecret&&welcomeSecret.length>=32
    ?createWelcomeOffer(database,databaseKey,welcomeSecret,message=>{
      if(message.to!==welcomeTestBuyer)throw new GmailMailError('rejected');
      return send({...message,to:sellerMailbox});
    },async()=>welcomeEnabled,welcomeTestBuyer):undefined;
  const dependencies = {
    repository, welcome, checkout: { ...checkout, ...payment, welcomeCoupons:welcomeEnabled&&Boolean(welcome) }, purchaseConfirmations: repository,
    async renderAgreementPdf(...args: Parameters<typeof import('./order-agreement-pdf.ts').renderPurchasedAgreementPdf>) {
      const { renderPurchasedAgreementPdf } = await import('./order-agreement-pdf.ts');
      return renderPurchasedAgreementPdf(...args);
    },
    publicationStorage: createPublicationStorage(account, r2Key, r2Secret, undefined, bucket),
    gmail: { queue: repository, async submit(email: Parameters<typeof send>[0]) {
      if (email.to !== sellerMailbox && email.to !== welcomeTestBuyer) throw new GmailMailError('rejected');
      return send(email);
    } }
  };
  const env: Bindings = {
    APP_ORIGIN: origin, SUPABASE_URL: database, SUPABASE_SECRET_KEY: databaseKey, ACCESS_SECRET: accessSecret,
    PRIVATE_FILES: createPurchasedFileStorage(account, bucket, r2Key, r2Secret)
  };
  const app = createApp(dependencies);
  const expected = digest('Bearer ' + deliverySecret);

  return async (request: Request) => {
    const url = new URL(request.url);
    if (url.origin !== origin) return reply(404);
    if (request.method === 'GET' && url.pathname === '/api/checkout/config') return reply(200, { provider, test: true, open: true, ...(welcomeEnabled?{testBuyerEmail:welcomeTestBuyer}:{}) });
    if (request.method === 'GET' && url.pathname === '/api/staging-checkout') return reply(200, { provider });
    if (url.pathname !== deliveryPath) return app.fetch(request, env);
    if (request.method !== 'POST' || !timingSafeEqual(digest(request.headers.get('Authorization') ?? ''), expected)) return reply(404);
    try {
      await processAccessEmails(env, dependencies);
      return reply(204);
    } catch {
      console.error(JSON.stringify({ event: 'staging_delivery_processing_failed' }));
      return reply(503, { error: 'The staging delivery queue is temporarily unavailable.' });
    }
  };
}
