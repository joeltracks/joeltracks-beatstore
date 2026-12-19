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
console.log('Vercel storefront built to dist/. Backend sources and secrets are excluded.');

if (process.env.VERCEL_ENV === 'production') {
  const { verifyWebhook } = await import('./verify-paystack-webhook.mjs');
  const outcome = await verifyWebhook(process.env);
  if (outcome !== 'skipped') console.log('JT_PAYSTACK_CHECK ' + outcome);
}
