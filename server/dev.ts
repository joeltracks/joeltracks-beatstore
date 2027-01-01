import { serve } from '@hono/node-server';
import { readFile } from 'node:fs/promises';
import { extname, resolve, relative, sep } from 'node:path';
import { createApp, processAccessEmails, type Bindings } from './app.ts';

const root = resolve('.');
const extensions = new Set(['.wasm', '.html', '.css', '.js', '.svg', '.jpg', '.png', '.ico', '.woff2', '.txt']);
const types: Record<string, string> = { '.wasm': 'application/wasm', '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain' };
const runtimeFiles = new Set(['index.html', 'feedback.js', 'feedback.css', 'listening.js', 'listening.css', 'saved-cart.js', 'app.js', 'seller-auth.js', 'seller-uploads.js', 'seller-publishing.js', 'seller-workspace.js', 'store-management.js', 'seller-audio-worker.js', 'catalog.js', 'design.js', 'license-settings.js', 'storefront.js', 'graphics.js', 'license-proposals.js', 'beat-details.js', 'footer.js', 'bulk-deals.js', 'motion.js', 'launch.js', 'launch.css', 'style.css', 'type-motion.css', 'refresh.css', 'refinement.css', 'storefront.css', 'beat-details.css', 'footer.css', 'bulk-deals.css', 'design-system/tokens.css']);
for (const file of ['seller-seo.css','seller-seo.js','store-portal.css', 'store-portal.js', 'store-showcase.js', 'effects/runtime.js', 'effects/support.js', 'effects/effects/portal.js', 'cookie-consent.css', 'cookie-consent.js', 'category-theme.css', 'seller-audience.js','seller-audience.css','seller-analytics.js', 'seller-analytics.css', 'playlist.js', 'playlist.css', 'welcome-offer.js']) runtimeFiles.add(file);
runtimeFiles.add('guides.js');
runtimeFiles.add('seller-promos.js');
runtimeFiles.add('seller-video.js');
runtimeFiles.add('promo-art.js');
const env: Bindings = {
  storefrontTemplate:()=>readFile(resolve(root,'index.html'),'utf8'),
  APP_ORIGIN: process.env.APP_ORIGIN || 'http://127.0.0.1:4173',
  SUPABASE_URL: process.env.SUPABASE_URL, SUPABASE_SECRET_KEY: process.env.SUPABASE_SECRET_KEY,
  SUPABASE_PUBLISHABLE_KEY: process.env.SUPABASE_PUBLISHABLE_KEY, SELLER_SESSION_SECRET: process.env.SELLER_SESSION_SECRET,
  R2_ACCESS_KEY_ID: process.env.R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY: process.env.R2_SECRET_ACCESS_KEY,
  ACCESS_SECRET: process.env.ACCESS_SECRET, RESEND_API_KEY: process.env.RESEND_API_KEY, MAIL_FROM: process.env.MAIL_FROM,
  ASSETS: { async fetch(request) {
    let path: string;
    try { path = decodeURIComponent(new URL(request.url).pathname).replace(/^\//, '') || 'index.html'; } catch { return new Response('Not found', { status: 404 }); }
    if(path==='promo-codecs.js')return new Response(await readFile(resolve(root,'node_modules/mediabunny/dist/bundles/mediabunny.min.mjs')),{headers:{'Content-Type':types['.js']}});
    const full = resolve(root, path);
    if (!full.startsWith(root + sep) || !extensions.has(extname(path))) return new Response('Not found', { status: 404 });
    const canonicalPath = relative(root, full).split(sep).join('/');
    if (!runtimeFiles.has(canonicalPath) && !/^(assets\/(?:fonts|vendor|graphics\/(?:icons|footer)|branding\/cut-angle)\/)[^?]*$/.test(canonicalPath)) return new Response('Not found', { status: 404 });
    try { return new Response(await readFile(full), { headers: { 'Content-Type': types[extname(path)] || 'application/octet-stream' } }); }
    catch { return new Response('Not found', { status: 404 }); }
  } }
};
if (new URL(env.APP_ORIGIN).hostname !== '127.0.0.1' && new URL(env.APP_ORIGIN).hostname !== 'localhost') throw new Error('Local development must use a loopback APP_ORIGIN.');
const app = createApp();
serve({ fetch: request => app.fetch(request, env), hostname: '127.0.0.1', port: Number(new URL(env.APP_ORIGIN).port || 4173) });
// Only configured real credentials enable sends. No fake order or development email is seeded.
const timer = setInterval(() => processAccessEmails(env).catch(() => console.error('Access mail processing unavailable.')), 15000);
timer.unref();
console.log('Joel Tracks local app: ' + env.APP_ORIGIN);
