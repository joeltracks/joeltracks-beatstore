# Store usage

Open **Studio → Usage** and refresh records for the latest snapshot. A verified owner session is required. Watch, High and Critical appear at 70%, 85% and 95%. These warnings do not stop sales or change billing.

- Database size comes from Postgres. The 500 MB reference is for this project.
- Media sums verified file records, including retained versions. This estimate omits staging and other buckets and may include records whose files no longer exist. Check Cloudflare for actual GB-months and operations.
- Email meters count successful order and access jobs retained in the database, in UTC. The 100/day and 3,000/month Resend comparisons are planning estimates. Other applications, campaigns and provider retries can change actual usage. Confirmation jobs take priority over other eligible jobs in this queue. Promotions have a separate sending path. No provider capacity is reserved.
- Check the linked provider dashboards for external billing and traffic. No billing API credentials are stored.

## Operations

Apply `database/store-efficiency.sql` once after the existing publication, SEO, listening, search and delivery migrations. The daily 03:17 UTC job expires deduplication IDs after two days and preserves 60 listening days and 30 search days. All-time beat activity remains aggregated by day. The check script is for a rollback-only local transaction with a synthetic fulfillment fixture.

Production handlers validate the current public revision in Postgres before reusing the last snapshot. Published versions, file changes, SEO edits and settings invalidate it. Existing HTML and sitemap CDN caching can delay visible changes by 60 seconds. Only 160px public artwork variants are cacheable for up to one hour at the edge. Signed audio and purchased content remain outside that cache.

Run `npm run build` to produce the hashed bundles. Only adjacent root-level classic scripts and stylesheets are combined. Keep module, vendor, analytics and relative font paths independent.
