# Storefront safeguards

Apply database/store-protection.sql after store-efficiency.sql. This adds two private aggregate tables, a service-only sampler and a seller report that checks a verified seller session. The Security tab uses /api/seller/security on the studio host. Refresh records to reload it.

## Traffic

The Vercel project has a separate deny rule for eight exact paths unrelated to this store. Retain the other method and cross-site restrictions. WAF denials stop before the app and are excluded from its chart.

The production handler redirects extraneous query parameters only on public beat and genre pages, sitemap, robots and artwork. Keep the root, scripts, styles, signed media links, buyer access, coupons, checkout, Paystack returns and internal jobs outside this cleanup. The original Vercel host remains in use for cart reminders and is also an accepted callback origin.

Token buckets refill continuously per Vercel client address and warm instance. A full bucket allows 90 catalog requests, 360 artwork requests, 90 preview links, 180 analytics posts or 15 public form submissions per minute for each group. A denied request returns HTTP 429. There is no permanent IP ban. Only salted keys are used in the bounded in-memory map. Instance recycling resets the map. Direct R2 reads after a signed URL has been issued do not pass through this handler.

## Monitoring

Active traffic drives usage samples. A database lock limits measurement to once per five minutes. There is no synthetic polling job. Hourly event totals are best effort. The first block starts a flush and later counts can be batched until another request arrives. Cleanup removes buckets older than 30 days at the next sample. No addresses, submitted form data, search terms or file links are stored in these aggregates.

The budgets are 500 MB of database space, 10 GB of verified media, and 100 daily or 3,000 monthly order and access messages counted from retained jobs. UTC applies. Verify actual provider usage separately. Crossing 70%, 85% or 95% raises a Sentry security warning, subject to the existing alert cooldown. At 95% of the database budget optional analytics submissions are deferred without replay. New campaigns are held at 95% database or email usage. Media usage is advisory. Active campaigns, delivery, sign-in, paid downloads and checkout continue. Stale pressure readings expire after ten minutes. Monitoring failure must not disable the store.

To roll back, restore the previous application deployment and remove only the added WAF rule if needed. The additive database objects can remain idle. Do not disable the whole firewall or remove payment hostnames.
