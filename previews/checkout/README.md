# Local checkout and fulfillment test

This preview uses the application’s checkout and purchase-access routes with the isolated Paystack test database. It simulates Paystack responses, captures confirmation emails in memory and serves generated audio files from memory. The production storefront and storage are outside this test.

The Windows launcher requires the existing `jt-checkout-postgres` and `jt-checkout-rest` containers, with the checkout, Gmail and checkout delivery schemas already applied. It validates their loopback ports before running the test. Use `-Seed` to add the two synthetic beats and missing sample license tiers. The seed does not replace existing files or agreements.

```powershell
# Run the fulfillment matrix
./previews/checkout/start-fulfillment.ps1 -Seed

# Open http://127.0.0.1:4194/ for the buyer preview
./previews/checkout/start-fulfillment.ps1 -Serve
```

Choose Basic, Premium or Unlimited for each test beat in the cart and continue to delivery. Select **Use sample details**, then **Review agreements**. The same cart selections carry into the quote, including any automatic discount. Open **Read full agreement** for the complete terms before acceptance.

Choose a simulated payment result. Pending orders recheck automatically. Use **Set simulated outcome** to test how the same order responds when Paystack later verifies the payment. A failed payment offers a new quote and another attempt while keeping the current cart and delivery details. After a verified payment, use **Access your purchase** to open the files and agreements, or **Request a new link** to try recovery through the local test inbox.

The matrix verifies the quoted discount, exact file bytes and names for each tier and a mixed cart. It also checks frozen license text and hash, guards against duplicate confirmations and payment attempts, verifies replacement access for a paid order, and checks that pending, failed and unrelated orders cannot open the purchased files.

For the expanded [Joel Tracks review draft](../../licenses/README.md), run `./previews/checkout/start-fulfillment.ps1 -RefreshLicenseDrafts -CheckLicenseDrafts` with the existing local test fixtures. This replaces only the three synthetic tier templates and reruns the matrix. Previously accepted quotes and orders keep their saved versions.
