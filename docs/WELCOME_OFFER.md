# Welcome offer

The storefront displays the one-time prompt only when the catalog response includes `welcomeOfferAvailable: true`. The prompt sends `POST /api/welcome-offer` with the requested email and a separate `marketingOptIn` boolean. The checked option is a request to subscribe. Only confirmed addresses appear in `jt_private.active_marketing_subscribers`. Withdrawn addresses are excluded.

The checkout form submits a nonempty `couponCode` with the existing quote request. The form requires the server’s frozen quote to show a positive `welcomeDiscountCents` in the same currency as `discountCents`. For a USD-priced cart converted to KES, the UI reads both of these breakdown values from `quote.fx` in USD. The offer takes 25% off the remaining eligible subtotal after the existing bulk discount. A $100 two-beat subtotal becomes $63.75 before currency conversion.

Apply `database/welcome-offer.sql`, then `database/welcome-checkout.sql` after the environment's checkout migrations. Coupon pricing is part of the frozen quote. The database reserves the code when it creates the provider attempt, so abandoning a quote before opening payment leaves the code available. An existing attempt keeps its reservation and can be verified or retried through the existing payment flow. A second payment request cannot use the same code.

The Vercel app advertises the offer only when `WELCOME_OFFER_ENABLED=true`, a separate stable `WELCOME_OFFER_SECRET` of at least 32 characters is configured, Gmail delivery is configured, and checkout and the coupon schema are available. Keep the secret private and stable so codes already sent can be reissued. Staging only sends these messages to its configured test buyer. Keep the secret configured if the promotion is paused so previously mailed unsubscribe links can still work.

The SQL checks create synthetic addresses and orders inside transactions and roll them back:

```powershell
Get-Content -Raw database/check-welcome-offer.sql | docker exec -i jt-checkout-postgres psql -X -v ON_ERROR_STOP=1 -U postgres -d postgres -f -
Get-Content -Raw database/check-welcome-checkout.sql | docker exec -i jt-checkout-postgres psql -X -v ON_ERROR_STOP=1 -U postgres -d postgres -f -
```
