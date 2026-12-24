import './prepare-web.mjs';
import { cp, mkdir, rm, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

// Vercel publishes only this generated directory, never the repository root.
const project = resolve('.');
const output = resolve(project, 'dist');
if (output !== resolve('dist') || output === project) throw new Error('Invalid output directory.');
await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
await cp(resolve('web/public'), output, { recursive: true });
await cp(resolve('web/index.html'), resolve(output, 'index.html'));
const sitekey = process.env.TURNSTILE_SITE_KEY;
if (sitekey || process.env.TURNSTILE_SECRET || process.env.VERCEL_ENV === 'production') {
  if (!sitekey || !/^[a-zA-Z0-9_-]+$/.test(sitekey) || !process.env.TURNSTILE_SECRET)
    throw new Error('Both Turnstile credentials are required.');
  await cp('monitoring/turnstile.js', resolve(output,'jt-turnstile.js'));
  const entry = resolve(output,'index.html');
  const html = await readFile(entry,'utf8');
  await writeFile(entry,html.replace('</head>',`<script defer src="/jt-turnstile.js" data-sitekey="${sitekey}"></script>\n</head>`));
}
if (process.env.JT_SENTRY_BROWSER_DSN) {
  const { build } = await import('vite');
  await build({
    configFile: false, publicDir: false, envDir: false,
    define: {
      JT_BROWSER_DSN: JSON.stringify(process.env.JT_SENTRY_BROWSER_DSN),
      JT_ENVIRONMENT: JSON.stringify(process.env.VERCEL_ENV || 'development'),
      JT_RELEASE: JSON.stringify(process.env.VERCEL_GIT_COMMIT_SHA || 'local')
    },
    build: {
      outDir: output, emptyOutDir: false,
      lib: { entry: resolve('monitoring/browser.ts'), formats: ['es'], fileName: () => 'jt-monitor.js' }
    }
  });
  await cp('monitoring/load.js', resolve(output, 'jt-monitor-load.js'));
  const entry = resolve(output, 'index.html');
  const page = await readFile(entry, 'utf8');
  await writeFile(entry, page.replace('</head>', '  <script defer src="/jt-monitor-load.js"></script>\n</head>'));
}
if (process.env.POSTHOG_PROJECT_TOKEN && process.env.POSTHOG_HOST) {
  const { build } = await import('vite');
  await build({
    configFile:false, publicDir:false, envDir:false,
    define:{
      JT_PH_TOKEN:JSON.stringify(process.env.POSTHOG_PROJECT_TOKEN),
      JT_PH_HOST:JSON.stringify(process.env.POSTHOG_HOST),
      JT_PH_ENV:JSON.stringify(process.env.VERCEL_ENV || 'local')
    },
    build:{outDir:output,emptyOutDir:false,
      lib:{entry:resolve('monitoring/posthog.js'),formats:['es'],fileName:()=> 'jt-analytics.js'}}
  });
  await cp('monitoring/analytics-load.js',resolve(output,'jt-analytics-load.js'));
  const entry=resolve(output,'index.html');
  const page=await readFile(entry,'utf8');
  await writeFile(entry,page.replace('<script defer src="app.js',
    '<script defer src="/jt-analytics-load.js"></script>\n  <script defer src="app.js'));
}
console.log('Vercel storefront built to dist/. Backend sources and secrets are excluded.');

if (process.env.VERCEL_ENV === 'production') {
  // Single owner-only smoke test before the production provider switch.
  if (process.env.VERCEL_PROJECT_ID === 'prj_1Bj5725BEd2wSG5bKOvZuDn02WBd' &&
      process.env.VERCEL_GIT_COMMIT_REF === 'main' &&
      process.env.VERCEL_GIT_COMMIT_MESSAGE?.trim() === 'Verify branded order delivery with an owner-only test receipt' &&
      Date.now() < Date.parse('2026-12-24T13:00:00Z')) {
    const { createOrderSender, purchaseConfirmationEmail } = await import('../server/resend.ts');
    if (!process.env.RESEND_API_KEY) throw new Error('Missing Resend configuration');
    const receipt = purchaseConfirmationEmail({
      id:'owner-mail-test-20261224', email:'joeltracks2000@gmail.com',
      url:'https://www.joeltracks.com/#purchases'
    }, { reference:'JT-TEST-2412', currency:'USD', totalCents:10000,
      items:[{title:'Test beat',license:'Premium License'}] });
    receipt.subject='[TEST] '+receipt.subject;
    receipt.text='Test only. No payment was taken and no files are available.\n\n'+receipt.text;
    await createOrderSender(process.env.RESEND_API_KEY)(receipt);
    console.log('Owner-only test receipt accepted');
  }
  const { verifyWebhook } = await import('./verify-paystack-webhook.mjs');
  const outcome = await verifyWebhook(process.env);
  if (outcome !== 'skipped') console.log('JT_PAYSTACK_CHECK ' + outcome);
}
