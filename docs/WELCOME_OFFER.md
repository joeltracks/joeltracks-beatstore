# Welcome offer

The storefront displays the one-time prompt only when the catalog response includes `welcomeOfferAvailable: true`. The prompt sends `POST /api/welcome-offer` with the requested email and a separate `marketingOptIn` boolean. The checked option is a request to subscribe. Only confirmed addresses appear in `jt_private.active_marketing_subscribers`. Withdrawn addresses are excluded.

The checkout form submits a nonempty `couponCode` with the existing quote request. The form requires the server’s frozen quote to show a positive `welcomeDiscountCents` in the same currency as `discountCents`. For a USD-priced cart converted to KES, the UI reads both of these breakdown values from `quote.fx` in USD. The offer takes 25% off the remaining eligible subtotal after the existing bulk discount. A $100 two-beat subtotal becomes $63.75 before currency conversion.

The current local migration adds service-role-only coupon and subscriber storage. The reservation function is intended to run inside the checkout assent transaction after pricing, buyer and coupon eligibility have been checked. The live API does not advertise the offer. Before enabling it, connect the welcome request to rate-limited email delivery, confirmation and unsubscribe links, and connect reservation and first-purchase validation to the frozen quote and payment flow. Test a verified purchase and retries with the same checkout configuration used for staging.

The local SQL check creates synthetic addresses and orders inside a transaction and rolls them back:

```powershell
Get-Content -Raw database/check-welcome-offer.sql | docker exec -i jt-checkout-postgres psql -X -v ON_ERROR_STOP=1 -U postgres -d postgres -f -
```
