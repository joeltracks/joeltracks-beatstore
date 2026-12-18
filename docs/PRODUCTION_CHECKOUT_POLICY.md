# Joel Tracks production checkout policy

Draft for seller approval · December 19, 2026

## Pricing and payment

- List prices in USD. Basic is $50 for MP3, Premium is $100 for MP3 and WAV, and Unlimited is $500 for MP3, WAV and stems. Offer a tier only when all its files are available. A custom license uses its accepted offer, selected files and negotiated terms.
- Apply the bulk discount first. Two beats receive 15% off and three or more receive 25% off. An eligible first purchase receives a further 25% off the discounted subtotal. For example, two Basic licenses total $63.75 after both discounts. A coupon is tied to the purchase email and can be redeemed once. Buyers can get the coupon without subscribing to marketing. Marketing requires separate confirmation and includes an unsubscribe link.
- Keep the cart and review totals in USD. Show the exact KES charge before sending the buyer to Paystack. The buyer’s card issuer may apply its own conversion or fees. At launch, use Paystack only. Convert on the server using the Frankfurter USD/KES reference rate and hold the amount for the five-minute quote. Request a fresh review when the quote expires. Pause checkout if a valid rate is unavailable. [Frankfurter reference rates](https://frankfurter.dev/)
- Confirm tax treatment before opening checkout. The current checkout has no separate tax line. The seller should confirm whether displayed prices can be used as the final pre-conversion total for launch or whether the store needs to calculate and display tax before payment.

## Agreements and delivery

- Use the final Joel Tracks Kenya templates as written and the accepted custom terms for custom licenses. Show the applicable agreement and file package before payment. Record the buyer’s acceptance and preserve the exact version with the order. Checkout requires acceptance without a separate signature step. The downloadable PDF retains the templates’ signing section.
- Verify payment server-side against the reference, order, KES currency and quoted amount before granting access. Handle pending, failed and abandoned attempts without releasing files. A repeated verification or webhook must produce one fulfillment record for the order. [Paystack payment verification](https://paystack.com/docs/payments/verify-payments/)
- Email the confirmation after verified payment. The secure order link opens the purchased files, browser agreement preview and PDF. An expired or used link can be replaced from Purchases. Handle refund requests and disputes according to the accepted license and applicable requirements. Route them to the seller for review.

## Approval and release

The approval covers the pricing and payment policy above and use of the final templates. Confirm the tax treatment with the approval. Before opening checkout, load the final fixed-tier templates at the current dashboard prices, verify the live Paystack configuration and checkout availability, and confirm the delivery workflow is ready. The welcome offer has its own production switch and depends on checkout being open. Keep both switches off while approval is pending.
