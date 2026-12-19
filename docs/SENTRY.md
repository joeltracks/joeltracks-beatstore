# Joel Tracks monitoring

Monitoring is off when its two DSNs are absent. Use the project client keys in the
Joel Tracks Sentry organization. Never use a Sentry auth token as a DSN.

| Variable | Sentry project | Where it is read |
| --- | --- | --- |
| JT_SENTRY_BROWSER_DSN | joeltracks-frontend | Vercel build, public browser bundle |
| JT_SENTRY_SERVER_DSN | joeltracks-backend | Node API entry at runtime |

Set the variables only for the environment being enabled. Rebuild after changing
the browser value. Removing both and redeploying turns off reporting. For a local
check, build with `npm run build`, serve `dist` on loopback and use the Node API
entry in `api/index.ts`. The static source preview skips browser instrumentation.

The browser loads the SDK after optional consent. Withdrawal blocks new events.
Server reporting covers unexpected exceptions reaching Hono's error handler or
escaping the API entry. Handled failures and routine HTTP errors are excluded.
The event filters retain code locations and replace raw exception messages.
Only storefront render and API request timings are allowed. Sampling is 100%
in development and 5% elsewhere. No replay, profiling or console collection.

Before enabling for visitors, review privacy disclosures, Sentry IP retention
and quotas. Check the environment and Git release tags in both projects. Exercise
the browser with optional cookies declined and granted. Never use customer data
for a monitoring test.
