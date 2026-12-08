import { createApp, type Bindings } from '../server/app.ts';
import { createStagingHandler } from '../server/vercel-staging.ts';

const app = createApp();
const staging = createStagingHandler(process.env);

// Vercel's public storefront and seller routes use the base adapter.
// The separate Preview configuration owns test payments and delivery.
export default {
  fetch(request: Request) {
    if (staging) return staging(request);
    const env: Bindings = {
      APP_ORIGIN: process.env.APP_ORIGIN || '',
      SUPABASE_URL: process.env.SUPABASE_URL,
      SUPABASE_SECRET_KEY: process.env.SUPABASE_SECRET_KEY,
      SUPABASE_PUBLISHABLE_KEY: process.env.SUPABASE_PUBLISHABLE_KEY,
      SELLER_SESSION_SECRET: process.env.SELLER_SESSION_SECRET,
      R2_ACCESS_KEY_ID: process.env.R2_ACCESS_KEY_ID,
      R2_SECRET_ACCESS_KEY: process.env.R2_SECRET_ACCESS_KEY
    };
    return app.fetch(request, env);
  }
};
