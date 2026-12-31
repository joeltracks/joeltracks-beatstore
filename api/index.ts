import { databasePulse, protectStore } from '../server/store-protection.ts';
import { thumbnail } from '../server/thumbnail.ts';
import { readFile } from 'node:fs/promises';
import { monitorApi } from '../server/monitoring.ts';
import { responseSignal, securityAlert } from '../server/security-alerts.ts';
import { createApp, type Bindings } from '../server/app.ts';
import { createStagingHandler } from '../server/vercel-staging.ts';
import { createProductionHandler } from '../server/vercel-production.ts';

const app = createApp();
let template:Promise<string>|undefined;
const env: Bindings = {
  thumbnail,
  storefrontTemplate:()=>template??=readFile('dist/index.html','utf8'),
  APP_ORIGIN: process.env.APP_ORIGIN || '',
  GSC_SERVICE_ACCOUNT_JSON: process.env.VERCEL_ENV==='production'?process.env.GSC_SERVICE_ACCOUNT_JSON:undefined,
  SUPABASE_URL: process.env.SUPABASE_URL,
  SUPABASE_SECRET_KEY: process.env.SUPABASE_SECRET_KEY,
  SUPABASE_PUBLISHABLE_KEY: process.env.SUPABASE_PUBLISHABLE_KEY,
  SELLER_SESSION_SECRET: process.env.SELLER_SESSION_SECRET,
  R2_ACCESS_KEY_ID: process.env.R2_ACCESS_KEY_ID,
  R2_SECRET_ACCESS_KEY: process.env.R2_SECRET_ACCESS_KEY
};
const production = createProductionHandler(process.env, env);
const handler = createStagingHandler(process.env) ?? (production
  ? protectStore(production, databasePulse(env.SUPABASE_URL!, env.SUPABASE_SECRET_KEY!))
  : undefined);
export default {
  fetch(request: Request) {
    return monitorApi(async () => {
      const response = await (handler ? handler(request) : app.fetch(request, env));
      const signal = responseSignal(new URL(request.url).pathname, response.status);
      if (signal) securityAlert(signal);
      return response;
    });
  }
};
