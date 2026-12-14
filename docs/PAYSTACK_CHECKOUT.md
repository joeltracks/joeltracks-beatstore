# Paystack checkout development handoff

This implementation follows sections 6, 7 and 9 of the [backend plan](../BACKEND_PLAN.md). The app only enables the new routes when an explicit checkout dependency is injected. Production entry points continue to use the default closed configuration. The test suite injects an isolated repository and a mocked Paystack HTTP transport.

## Frontend contract

Use same-origin JSON requests with browser credentials. Keep the opaque checkout session in the server-issued HttpOnly cookie. Test quotes cover the fixed, nonexclusive tiers. Send IDs and buyer details from the browser and render the monetary amounts and agreement snapshot returned by the server. All amounts are integer currency subunits. The store quote uses the approved charge-currency price schedule and 15% for two beats or 25% for three or more. No foreign exchange rate or tax policy is provided by this implementation.

| Endpoint | Input and result |
| --- | --- |
| `POST /api/quotes` | `{intentId, buyer: {name,email}, items: [{beatId,tierId}]}`. Use a fresh UUID per deliberate checkout intent and reuse it for a retry of the same cart and buyer. Returns `{quote}` with expiry, currency, allocations, agreements and a content hash. Keep initial submission single-flight so concurrent requests without a shopper cookie cannot race for distinct sessions. |
| `POST /api/quotes/:id/accept` | `{accepted:true, contentHash}` after explicit review. Returns `{order}` with an order reference and frozen total. A stale quote returns 409 and requires a fresh review. |
| `POST /api/payment-attempts` | `{orderReference}`. Returns `{payment}`, including a hosted Paystack URL when ready. The same order always returns its one reserved attempt, even after a timeout. Never start a second payment to resolve an ambiguous result. |
| `GET /api/payment-attempts/callback?reference=…` | Paystack return or cancel redirect. An authorized attempt redirects to `/?paymentReference=…#checkout`; an unrecognized or unauthorized one redirects to `/#checkout`. The redirect creates no payment or order access. |
| `POST /api/payment-attempts/:reference/verify` | Send `{}` from the return page or a deliberate status refresh. The server independently verifies Paystack and returns `{payment}`. |
| `GET /api/payment-attempts/:reference` | Read the saved payment state for this shopper. Poll this endpoint for routine status updates and use the verify endpoint at a controlled cadence. |
| `POST /api/webhooks/paystack` | Paystack only. Authenticate the raw body, durably record the receipt, verify the transaction and acknowledge after processing. Repeated confirmations do not settle the order twice. |

Payment states are `initializing`, `pending`, `paid`, `failed`, `abandoned` and `review`. `review` means the provider response needs investigation, for example when the amount, currency, order, buyer or configured Paystack domain differs. A missing verification result leaves the existing state intact. Display the server state even if the visitor returns from a cancellation page. Never grant files from a return URL, a webhook payload alone or a buyer-submitted status.

The current storefront still renders its closed checkout screen. This handoff describes the integration once the checkout dependencies are approved and connected.

## Database migration

[paystack-checkout.review.sql](../database/paystack-checkout.review.sql) is the source for migration `20261206143555_add_paystack_checkout_schema`, applied with owner approval to the Joel Tracks Beatstore Supabase project on December 6, 2026. Verification confirmed row-level security on all seven private tables, no browser-role access to those tables, and backend-only execution for all 13 checkout RPCs. A backend-role quote request returned no quote with the policy empty. Payment attempts and fulfillment records were empty. No checkout settings were populated.

The migration depends on the existing access, upload, publication and dashboard schema. Quotes and assent are insert-only under the backend role. The charge currency, pricing revision, version-matched license terms and quote lifetime must be supplied separately. An absent or disabled policy blocks new quotes and new attempts. An existing attempt remains available for reconciliation.

Checkout reuses `orders`, `order_items` and `order_files`. Keep the policy empty on the storefront project while testing. Use an isolated database with the matching schema and synthetic catalog, assets and buyers. Running test checkout against the storefront database would expose test records to existing dashboard and recovery flows.

- **Quote and assent.** The database resolves the published beat and its verified delivery files against approved tier versions, checks allocation of discount subunits, and freezes the snapshot. The backend creates the SHA-256 digest from its JSON serialization. PostgreSQL preserves that digest alongside the snapshot and checks it at assent. The same authorized checkout intent returns its existing quote, and repeated assent returns the same order.
- **Payment attempt.** Reservation checks the catalog and payment eligibility again before initializing Paystack. Each order receives one reference. A timeout or abandoned attempt requires verification or reconciliation of that reference. The draft uses database time for shopper and quote expiry, caps quotes at the existing 30-minute shopper window, and uses a 10-second per-reference verification cooldown. The app and sandbox database need synchronized clocks. Public rate limits for the remaining checkout operations are still pending.
- **Payment and fulfillment.** The server compares the verified Paystack response with the stored order and requires the domain of the configured provider. The database binds a verified capture to one order and writes payment status, purchased-file entitlements and one fulfillment outbox row in the same transaction. A missing pinned asset moves the attempt to review. Pending, failed, abandoned and review states never release files. A later verified success for the same reference can settle an unpaid order. Paid orders remain paid while refund and dispute handling await a separate policy. The outbox holds an order ID for a later worker to generate agreements, receipts and delivery email.

Before enabling sandbox checkout, verify the RPC grants as the browser and service roles. Exercise missing tier assets, source edits after quoting, quote expiry, exact cent allocations, simultaneous assent and initialization, retry after a lost response, failed, abandoned and pending payments, amount and currency mismatch, duplicate webhook delivery, late success and atomic rollback if fulfillment cannot be recorded. Verify outbox and order records remain isolated from the storefront database.

On December 6, 2026, the prerequisite and checkout migrations also ran on isolated local PostgreSQL 17. Using the backend role, a transaction with synthetic data exercised quote and assent retries, one attempt per order, shopper isolation, verification cooldown, successful settlement, duplicate webhook receipts, failed and abandoned outcomes, and review without fulfillment. The transaction was rolled back and the local checkout tables were verified empty. The application's 10 mocked checkout tests, including amount and currency mismatch, also passed. These checks used no Paystack or Resend account credentials.

## Paystack production preparation

Paystack is the first live provider selected by the owner. The production provider is available for integration and remains disconnected from the public entry point. Creating credentials does not enable purchases. Keep preview credentials and test data separate.

- Set the Production origin to `https://joeltracks.vercel.app` and confirm that uploads, checkout, callbacks and buyer links use that same origin. The provider checks Vercel Production, the live Supabase URL and the exact callback path before initialization.
- Keep `PAYSTACK_LIVE_SECRET_KEY` and `PAYSTACK_LIVE_WEBHOOK_SECRET` sensitive and scoped to Production. Prefer a restricted live key with only `transactions:write` (includes read) and a dedicated timestamped webhook signing secret. The hosted redirect flow needs no public key. See [Paystack API keys](https://paystack.com/docs/developer-tools/api-keys/).
- Check existing live integrations before changing webhook signing. Register the canonical HTTPS webhook only after its handler is deployed and verified. The live provider requires timestamped signatures and independently checks the verified transaction domain for both callbacks and webhook delivery.
- Before connecting the provider, replace the test-only capture namespace through a separately approved migration, connect the confirmation queue and buyer access, and approve the pricing currency, versioned terms and delivery configuration. Keep checkout closed until verification, recovery and delivery have been exercised together.

## Paystack sandbox and decisions still needed

The sandbox provider rejects non-test API keys and requires the independently verified transaction to report the test domain. The only initialize destination is Paystack’s HTTPS API. Returned checkout links are constrained to the HTTPS Paystack hosted checkout origin. The API key scopes verification to the configured integration, and the response must match the reference, buyer email, order/quote metadata, amount and currency.

Choose the webhook signature format enabled on the seller’s test account. The adapter supports documented timestamped signatures with a five-minute skew window and the explicit legacy raw-body HMAC option. Timestamped verification never falls back to the legacy header. No URL registration, signing configuration or credentials have been changed. [Paystack transaction API](https://paystack.com/docs/api/transaction/), [verification statuses](https://paystack.com/docs/payments/verify-payments/), [webhook signatures](https://paystack.com/docs/payments/webhooks/), [cancel return](https://paystack.com/docs/payments/metadata/#cancel-action).

Before connecting Paystack, approve an isolated target, choose a sandbox charge currency and fixtures, and approve secure server-side configuration of the test secret key. The hosted redirect flow uses the backend API, so it has no frontend public-key requirement. Webhook registration, deployment and any live enablement each require separate approval. Choose the live charge currency, applicable conversion and tax rules, quote expiry and approved legal terms before launch. [Paystack authentication](https://paystack.com/docs/api/authentication/).

## Purchase confirmations and delivery

The confirmation includes the order reference, paid total and currency, purchased licenses, and a 15-minute, single-use link to the private order page. [The local delivery migration](../database/checkout-delivery.sql) queues the encrypted Gmail job and one-use token together for each eligible paid order. The purchased license is served as printable HTML from the exact quote accepted at checkout. The private order page links to the agreement alongside its permitted downloads.

The local provider test at `127.0.0.1:4191` previews a sample confirmation and can submit it to `delivered@resend.dev` with the Resend test sender. The preview uses a sample order and a nonworking link. It has no database access. The user enters a sending-access key directly on the local page for one request. Resend acceptance confirms API submission. The Resend dashboard reports the resulting simulated delivery event. Sending to customers requires a verified sending domain and a deployed job runner. Keep click tracking off on one-use access links. [Resend test emails](https://resend.com/docs/dashboard/emails/send-test-emails), [Resend domain verification](https://resend.com/docs/dashboard/domains/introduction), [idempotency keys](https://resend.com/docs/dashboard/emails/idempotency-keys).

On December 6, 2026, the local page recorded an accepted simulator submission and the seller confirmed the sample appeared in Resend. This verified the Resend account and sample submission path. The payment-triggered queue, customer email, and production delivery remain pending.

On December 7, 2026, the seller chose [joeltracks.vercel.app](https://joeltracks.vercel.app/) as the storefront URL and `joeltracks2000@gmail.com` for customer replies. The Vercel project lists the storefront URL as verified, with its older hostname redirecting there. Use that storefront origin for buyer order links when those routes are deployed. Resend still needs a separate verified sending identity on an owned domain. The existing Vercel hostname is under Vercel’s shared `vercel.app` domain. [Vercel project domains](https://vercel.com/docs/domains/working-with-domains), [Resend verified domains](https://resend.com/docs/dashboard/domains/introduction).

The seller subsequently chose Gmail. [The Gmail sender](../server/gmail.ts) uses an OAuth refresh grant, the owner’s address for both headers, and a stable RFC Message-ID for reconciliation. [The Gmail migration](../database/gmail-delivery.sql) was applied to the isolated local USD sandbox on December 7, 2026. Gmail jobs keep their provider assignment across retries. Unknown submission results and expired leases are held for review. A late accepted result can close an expired lease with its original claim. The storefront database and runtime have not been changed. [Gmail API sending](https://developers.google.com/workspace/gmail/api/guides/sending).

The loopback authorization page at `127.0.0.1:4192` uses a Google Desktop OAuth client with PKCE. It verifies the owner’s email with Google and requests `gmail.send` plus basic account identity, without inbox access. Use Google Auth Platform Personal mode for the owner-only connection and enable the Gmail API in that project. The test page keeps credentials in memory and sends a sample to the owner only after the owner explicitly chooses to send it. [Personal mode](https://support.google.com/cloud/answer/15544987), [Desktop OAuth](https://developers.google.com/identity/protocols/oauth2/native-app).

On December 7, 2026, the seller confirmed the Gmail test email arrived. The isolated Paystack database recorded a real test-mode verification of KES 50.00, one entitlement and one fulfillment job. Running the local delivery worker twice produced one confirmation for that order, captured in memory. The emailed link opened a private session once, returned the original accepted license and downloaded a synthetic MP3 byte for byte. Anonymous access to the agreement and download was denied. The local worker used captured mail and synthetic file storage. Production still needs the deployed Gmail worker, secure credential configuration, private R2 delivery, and the final PDF agreement flow from the backend plan.

## Checkout design preview

The [checkout and fulfillment preview](../previews/checkout/README.md) runs at `http://127.0.0.1:4194/`. It uses server quotes from the local KES test database. The selected agreement opens in full before assent. A simulated verified purchase creates a test order, captures one confirmation and opens the matching downloads and agreement. The buyer preview and its fixtures are excluded from the production build.

## PayPal sandbox option

The PayPal adapter uses PayPal's sandbox Orders API and accepts USD quotes. It creates a hosted checkout from the stored quote, checks for buyer approval and verifies the resulting capture against the expected merchant, currency, amount and order. The PayPal wallet email can differ from the email the customer supplied for order delivery. [PayPal Orders integration](https://developer.paypal.com/whats-an-order/), [currency codes](https://developer.paypal.com/api/codes/currency).

[checkout-paypal.sql](../database/checkout-paypal.sql) was applied as migration `20261206172103` to isolated local Supabase on December 6, 2026. It binds the chosen provider at reservation, stores the PayPal order and capture IDs, and gives both providers the same atomic order, entitlement and fulfillment transaction. It retains a unique attempt per order. Synthetic database checks exercised each provider reserving first, rejection of the second provider, a single PayPal capture claim, repeated settlement, and the existing Paystack outcomes. Both test transactions rolled back. The storefront Supabase project has only the original Paystack schema.

The PayPal checkout routes run only when sandbox dependencies are configured. They use the same shopper cookie as Paystack and verify the approved order before claiming capture. A durable claim sends uncertain captures to reconciliation instead of opening a second attempt. The local USD lab at port 4189 passed a simulated quote, assent, hosted approval, callback and capture through the real database API. A callback with the wrong PayPal order ID was ignored and an unapproved order remained pending. The successful simulation created one entitlement and one fulfillment job. The separate Paystack lab remains in KES.

The existing sandbox credentials created hosted orders. A completed hosted purchase still requires approval from a separate personal PayPal sandbox buyer account and server verification on return. The business sandbox account is the seller. [PayPal sandbox account roles](https://developer.paypal.com/sandbox-testing/accounts).

[The PayPal webhook migration](../database/checkout-paypal-webhooks.sql) was applied to the isolated USD sandbox. The PayPal endpoint sends the signature envelope to PayPal's sandbox verification API. It records normalized event IDs and order/capture identifiers before acting. Approval and shopper verification share the same capture claim. Completion checks the order independently. The transaction commits the paid status, entitlements and job with the processed event. Replays leave those records alone. Refunds, reversals and disputes are recorded for review. Automatic access changes require an approved policy. [PayPal webhook integration](https://developer.paypal.com/api/rest/webhooks/rest/) · [PayPal event names](https://developer.paypal.com/api/rest/webhooks/event-names/).

The local rolled-back [database check](../database/check-paypal-webhooks.sql) verified event linkage, the shared capture claim, one entitlement and one fulfillment job, replay detection and refund review. The route tests also cover signature rejection, verifier outages, a mismatched merchant, stale provider reads and a lost response after capture. When no successful capture can be observed, the attempt remains available for reconciliation. Changes to method or currency must wait until the previous attempt is resolved.

Both providers delivered and verified signed test events through the temporary ngrok listener. A repeat PayPal capture delivery left one processed capture record and one fulfillment job for the paid order. Periodic reconciliation and the seller's refund and dispute workflow are production launch tasks.

## Vercel staging

Use a private Vercel Preview deployment and an isolated Supabase project and R2 bucket. The adapter checks the Preview environment, the configured request origin and the separate database reference before enabling checkout. It reuses the existing five-minute quote, assent, payment verification and purchase-access endpoints. The storefront opens each complete agreement on demand and uses the server quote for the amount payable. A staging checkout and its email worker accept the Joel Tracks owner inbox as the test buyer address.

| Preview variable | Purpose |
| --- | --- |
| `CHECKOUT_STAGING_ENABLED` | `true` after the environment is ready |
| `APP_ORIGIN` | Exact HTTPS origin for the test storefront and return links |
| `CHECKOUT_STAGING_PROJECT_REF`, `SUPABASE_URL`, `SUPABASE_SECRET_KEY` | Matching isolated staging database settings |
| `ACCESS_SECRET`, `CHECKOUT_STAGING_DELIVERY_SECRET` | Independent server secrets of at least 32 characters |
| `CHECKOUT_STAGING_R2_ACCOUNT_ID`, `CHECKOUT_STAGING_R2_BUCKET`, `CHECKOUT_STAGING_R2_ACCESS_KEY_ID`, `CHECKOUT_STAGING_R2_SECRET_ACCESS_KEY` | Read access to the separate bucket containing the staged beat's pinned files |
| `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_REFRESH_TOKEN` | Credentials for the authorized Gmail test sender |
| `CHECKOUT_STAGING_PROVIDER` | `paypal` or `paystack`, matching the staging database's single active pricing policy |
| `PAYPAL_SANDBOX_CLIENT_ID`, `PAYPAL_SANDBOX_CLIENT_SECRET`, `PAYPAL_SANDBOX_MERCHANT_ID`, `PAYPAL_SANDBOX_WEBHOOK_ID` | Sandbox app details for the PayPal pass |
| `PAYSTACK_TEST_SECRET_KEY`, `PAYSTACK_TEST_WEBHOOK_MODE`, `PAYSTACK_TEST_WEBHOOK_SECRET` | Paystack Test details. Choose `legacy` or `timestamped`. The signing secret is required for `timestamped`. |

Apply the reviewed migrations only to an approved staging database. Seed one approved beat, its exact file versions, draft license terms and an active policy with `quote_lifetime_seconds = 300`. Run the first pass in USD with PayPal Sandbox. Run Paystack Test with its approved test currency in a separate environment or a subsequent isolated pass. Keep provider callbacks on an approved HTTPS endpoint that reaches the staging receiver while the storefront remains protected.

After a paid test checkout, use an authenticated `POST /api/internal/staging-delivery` to run the existing Gmail queue. Pass its independent secret in the `Authorization: Bearer …` header. A `204` indicates that the queue ran; confirm receipt in the test inbox. The order route rechecks paid access and streams files from the staging R2 bucket, including byte ranges. Verify a download from each selected tier and the frozen agreement page. Test a repeat event and confirm only one fulfillment job.

Hosted provisioning, automatic delivery scheduling, the PDF artifact and live payment activation require separate work and approval.
