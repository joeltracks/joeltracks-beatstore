# Local checkout and fulfillment test

This preview uses the application’s checkout and purchase-access routes with the isolated Paystack test database. It simulates Paystack responses, captures confirmation emails in memory and serves generated audio files from memory. The production storefront and storage are outside this test.

The Windows launcher requires the existing `jt-checkout-postgres` and `jt-checkout-rest` containers, with the checkout, Gmail and checkout delivery schemas already applied. It validates their loopback ports before running the test. Use `-Seed` to add the two synthetic beats and missing sample license tiers. The seed does not replace existing files or agreements.

```powershell
# Run the fulfillment matrix
./previews/checkout/start-fulfillment.ps1 -Seed

# Open http://127.0.0.1:4194/ for the buyer preview
./previews/checkout/start-fulfillment.ps1 -Serve
```

Choose Basic, Premium or Unlimited, select **Use sample details** and review the expanded agreement. To test the delivery step, accept the sample terms, select **Payment verified**, then **Open test purchase**.

The matrix verifies the exact bytes and filenames for each tier and a mixed cart. It also checks the accepted license text and hash, confirms that replaying verification creates no second email, and verifies that failed, pending and unrelated orders cannot open the purchased files.

For the expanded [Joel Tracks review draft](../../licenses/README.md), run `./previews/checkout/start-fulfillment.ps1 -RefreshLicenseDrafts -CheckLicenseDrafts` with the existing local test fixtures. This replaces only the three synthetic tier templates and reruns the matrix. Previously accepted quotes and orders keep their saved versions.
