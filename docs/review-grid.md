# New-game review and preference saves

The quick-review action on Next meeting opens a dedicated comparison view. It captures the current member's unrated games as a stable batch, renders them together and keeps every card in position after a choice. Done returns to the previous page. There is no pagination or automatic progression to a next card.

Each card contains a cover (or the existing cover placeholder), title, exact offered teaching counts, and Want, Will play and Pass. Counts are a sorted union of teacher offers: 2 and 4 are displayed as 2, 4 and do not imply 3. An owner-only offer does not invent a supported teaching count. Games with no teaching offer show “No teaching offer”.

The view uses the existing purple and ochre theme, four columns at desktop widths, and fewer columns on smaller screens. Interest totals and owner/teacher/admin controls are excluded from this comparison view. The full Available games page retains its controls.

## Immediate choices, ordered saves

Preference buttons update immediately in both the review and the catalogue. A small save status appears with each changed game. The frontend keeps confirmed preferences separately from the ordered pending operations. It applies pending operations over that confirmed state, so an earlier response cannot overwrite a later choice.

Rating, priority and undo share one queue. A priority still implies Want; passing that game clears the priority. Undo uses ordered writes and retains any acknowledged first step if a later step is rejected. It does not restore an entire old page snapshot.

Definite rejections remove the failed operation and leave other choices queued. Unconfirmed network/server outcomes pause the queue, preserve the visible choices and expose an explicit retry. Retrying repeats the same value-setting operation before proceeding. It does not claim an uncertain write failed or succeeded.

Actions using the main planner mutation helper and bootstrap refreshes wait for pending preferences. Closing the page with outstanding saves uses the browser's normal unsaved-change prompt. No member preferences are written to localStorage or sessionStorage.

The frontend patches buttons, badges, counts and statuses in place. It does not rebuild the review grid after each preference. Interest-count projections use the difference between confirmed and pending member ratings.

## Less work per save

Standing rating and priority writes retain their original authentication, origin, active-catalogue checks and upcoming-plan invalidation. They no longer resolve or create a meeting. Successful responses name the affected game IDs, so the catalogue layer fetches totals only for those games. Bootstrap still fetches full statistics. A statistics failure after a successful write remains a successful mutation.

## Checks

- `tests/preference-queue.checks.mjs`: portable asynchronous checks for immediate state, serial requests, newer-choice protection, priority, undo, definite failures, uncertain outcomes and retry.
- `tests/preferences-latency.test.mjs`: SQLite-backed checks for scoped statistics and successful-save/error handling.
- `tests/preference-api.integration.test.mjs`: Worker integration checks for authentication, archive protections, meeting bypass and existing plan invalidation.
- The actual served app is transformed by `src/planner-client-upgrade.mjs`; check that transformed output as well as the base source.

Run the project's build and relevant test files before publishing. A browser check should exercise the review at desktop and phone widths, confirm covers stay mounted while saving, and check focus and error/retry controls.

## Retry ordering

Each page queue identifies its writes with a random client ID and an increasing sequence. A D1 receipt is claimed inside the same transaction as the rating, priority and plan-invalidation updates. Repeating an acknowledged write is a no-op; a delayed older request cannot apply after a newer sequence from that queue. Apply migration 0006 before deploying this feature. Older clients without write metadata retain their existing behavior.

Preference requests have a 15-second client timeout. A timeout is treated as an unconfirmed result, never as proof that the server did not save it. The queue pauses until Retry saves is selected.

## Validation checkpoint — 23 November 2026

The complete `npm test` run passes: 248 tests, zero failures, including a fresh production build and the real compiled Worker with Miniflare D1. The suite covers nine database write-order scenarios, six scoped-statistics scenarios, 12 portable queue scenarios, 15 client scenarios, stable-batch rendering/count/escaping, and the transformed served client.

The Worker integration verifies matching applied and replayed receipts, rejects stale or mismatched writes, and confirms that duplicate retries leave a replacement confirmed plan and stored preferences untouched. New writes still invalidate the appropriate future plan. Authentication, active-catalogue checks and legacy clients remain covered.

An isolated HTTP fixture serves the actual built assets with 12 synthetic game offers and a 700 ms save delay. HTML, app, preference modules and review CSS return 200; receipts and exact 5-only and discrete 2-and-4 teaching counts are correct. All API routes terminate in the fixture, with no production database or secrets. Browser layout inspection was unavailable because the cloud browser cannot reach the execution session's localhost; this is not recorded as a visual pass.

Migration 0006 must be applied before activating the updated Worker. Its additive receipt table does not alter existing ratings, attendance or play history.
