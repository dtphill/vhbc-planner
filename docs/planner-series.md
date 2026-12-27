# Private consecutive meeting simulation — 1.8.0

In **Organise → Private algorithm test → Open private test**, choose **Simulate several meetings**. Pick 2–12 dummy meetings (default 6), choose what happens after each play, then select **Run dummy meetings**.

## Replay choices

- **Leave the game off each player’s list** is the default. A completed play removes that game’s rating for each player at its table, including pre-arranged tables. It also clears each fulfilled priority. Other players keep their ratings and everyone can still lend a copy.
- **All opt back in immediately** restores each player’s previous Want or Will play rating. The simulator never puts a cleared priority back or chooses a replacement.
- **All opt back in after 1–12 months** skips that number of whole calendar months after the play. For example, a one-month pause after January skips February and restores the rating in March. The simulator honours existing scheduled returns from the live snapshot in every mode.
- **Compare old rules** keeps ratings and priorities. After a fulfilled priority its bonus rests for four other attended plays. See the [scoring rules](rotation-policy.md).

## Reading the results

Each run takes a fresh copy of attendance, ratings, saved pauses, history, player counts and teaching and copy offers for the next meeting. It uses the live allocator and records completed dummy plays in the copy. Reservations apply to the first meeting only. Later meetings use the fourth Sunday of successive months for dates and tie-breaks.

The progression grid shows each member’s assignment, waiting bonus, replay outcome and priority fulfilment. Expand a round for its tables and **Bonus changes and priority eligibility**, including waiting credit and the separate accommodation tie-break.

Unseated players or validation warnings stop the series. A partial round is shown but adds no plays to history. If players run out of rated games, try a shorter pause or immediate opt-in. An empty meeting generates no plays.

## Isolation and security

`POST /api/admin/planner-series` requires the same origin and checks the organiser’s current access through an internal HEAD request to the private page. It reads the snapshot via the SELECT-only D1 guard. The endpoint accepts `meetings` and an optional `replayMonths` (null or omitted for no opt-in, otherwise an integer from 0 to 12). For compatibility, `clearFulfilled` can replace `replayMonths`. False selects the old rules and true is equivalent to immediate opt-in. Client-supplied participants, history, roles, dates and tie-break seeds are rejected. Bodies are capped at 1 KiB.

The simulation writes nothing to the database or browser storage. Responses are private and uncached. **Clear simulation** cancels the page request and discards the displayed results. Running the test again starts from current live data.

## Verification

Run `node --test tests/planner-series.test.mjs tests/rotation.test.mjs` to check the real allocator with synthetic fixtures. Tests cover replay defaults, scheduled returns, priority clearing, reservations, copy lending, year boundaries, history progression, first-round equivalence, incomplete plans, request validation and read-only access.
