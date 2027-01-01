# Joel Tracks social content generator

## Using the promo editor

In **Beat library & files**, open a published beat and select **Create promo**. Choose a platform and format. Edit the generated title, caption and hashtags, then use **Copy post** or **Copy link**. Edits stay in the open dialog for each platform and format. Closing the dialog discards them. The editor checks the published link before copying. Nothing is posted automatically.

Phase 4A and 4B cover direct public beat and collection analytics and manual copy generation. Clip rendering, account connections, scheduling and a campaign reporting dashboard remain proposals.

## First experiment

Test whether giving an artist a specific writing exercise brings more listeners to a beat than a straightforward preview. Start with two beats a week for four weeks. Alternate R&B, Afro and Trap. Compare variations of the same beat on the same platform. Rotate which variation runs first and choose comparable time slots.

| Week | Beats | What to test |
| --- | --- | --- |
| 1 | before you go and stylish | Verify links and attribution on a small pilot. Compare a chorus prompt with a plain preview. |
| 2 | Alley oop and Tell me | Repeat the comparison with different tempos. |
| 3 | Dynasty and Made men | Keep the artwork and excerpt identical across the two captions for each beat. |
| 4 | All day and Best for last | Repeat the strongest approach and review results after seven full days per post. |

Start with YouTube and one vertical channel where you already have listeners. Reuse the vertical export for other channels only after the workflow is manageable. Use the exact beat as the destination. A collection link is useful when a post compares multiple tracks.

## Example kit for before you go

- YouTube title — Blxst Type Beat | before you go | West Coast R&B · 95 BPM
- First description line — Listen in full and compare licenses for “before you go” by Joel Tracks. Follow with the direct beat link.
- Vertical version A — “Where would you come in? Sing your first line before the snare, then try it after.”
- Vertical version B — “before you go · West Coast R&B · 95 BPM · Joel Tracks”
- End card — “Hear the full beat at joeltracks.com” with the beat name visible. For a profile-link placement, pin that beat at the top of the linked destination during the test.
- Optional tags — #WestCoastRnB #BlxstTypeBeat #JoelTracks

## Build order

1. **Measure public visits.** The loader recognizes published beat and collection routes. Keep studio, private offers, recovery, access tokens and customer identifiers out. Respect denied consent and internal QA exclusions. Never capture raw query strings.
2. **Add a seller-only Create promo action** beside a published beat. Read the current public URL, title, tempo, key, tags and available licenses. Generate editable copy locally. Show the destination and buttons to copy the caption and campaign URL. Disable export for unpublished beats. Never imply an artist collaboration, exclusivity or free usage without authorization.
3. **Add exports after the copy pilot.** Let the seller pick an excerpt from the existing preview and confirm rights to audio and artwork for social distribution. Offer a 15–25 second vertical clip and a full landscape visualizer. Keep the track name and JT mark clear of platform controls. Render on demand on desktop with cancellation, progress and a still-cover fallback. Verify browser export format, platform acceptance and device performance before promising support.
4. **Keep publishing manual initially.** Use the full video description for a direct store link and the Shorts related-video control to point to the full video when available. For other channels use a supported clickable placement or a profile link. Review every asset and destination before posting. Defer scheduling integrations and paid tools.

## Campaign measurement

The editor uses the canonical beat path and a stable campaign code derived from the public beat ID without hyphens. For example, a YouTube full beat link ends with

`?utm_source=youtube&utm_medium=organic_social&utm_campaign=jt_519b92f57c1a4316a5c06631c24c3fb2&utm_content=full`

In PostHog, start with a consented entry pageview where `utm_medium` is `organic_social`. Group by `utm_source`, `utm_campaign` and `utm_content`. Compare plays and cart adds for the landing beat in the same session. The codes identify a platform, beat and format, so repeated posts using the same combination share a code. The verified payment queue is unchanged. Do not infer an item-level sale from campaign fields alone.

Use separate content codes for each clickable placement. If two posts share one profile link, report the channel total and avoid attributing sales to either clip. For YouTube Shorts that lead to one full video, measure each Short on YouTube and attribute storefront actions to the full video.

| Check | Calculation |
| --- | --- |
| Primary | Unique consented campaign sessions playing the promoted beat divided by consented sessions landing on it |
| Buyer interest | Sessions adding that beat to cart divided by sessions playing it |
| Commercial outcome | Verified orders and revenue only where a consented session and purchased beat can be joined reliably |
| Distribution | Native views, watch time and outbound clicks by platform, reported separately from store sessions |

Use the existing `beat_played`, `beat_added_to_cart` and verified `purchase_completed` events. Do not add a second purchase event. Test duplicate returns and missing attribution. Treat missing data as unknown. Show raw counts alongside rates. With sparse traffic, extend the test instead of declaring a winner from a few clicks.

After four weeks, compare equal seven-day windows. If clicks are low, improve the CTA or link placement. If visitors arrive but rarely play, check that the landing beat matches the clip. If plays are strong but carts are weak, review the file package and license presentation before producing more variants.

Reference for [YouTube’s related video control](https://support.google.com/youtube/answer/14075157?hl=en-GB).
