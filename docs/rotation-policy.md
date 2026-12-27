# Preference scoring and rotation

The live planner, private test and meeting simulator use the same allocation rules.

## Selection order

1. Seat as many willing attendees as possible at legal tables.
2. Maximise the total across all tables. Will play earns 1 point, Want earns 2 and an eligible priority earns 3 plus waiting credit. The 3 already includes the 2 for Want.
3. If the total is tied, prefer the larger sum of priority bonuses including waiting credit.
4. Prefer more matches for meeting-specific table sizes.
5. Prefer greater personal rotation, then more accommodation credit for players getting a Want after recent Will plays.
6. Resolve exact ties with the stable meeting draw.

For example, a priority and a Will play tie two Wants at 4 points and win on priority. A priority and three Will plays score 6 and lose to four Wants at 8. Pass and unrated games always remain ineligible.

Each recorded, feasible miss for the same eligible pick earns 0.25, up to 1 extra point. The planner checks up to four recent non-reserved plays, stopping at a different pick or a fulfilment. A missed meeting or an infeasible pick earns nothing. Fixed assignments contribute only their base ratings to the total.

## Personal replay choices

Recording a meeting removes the played title from each participant’s active ratings, including reserved players. A copy lender who played something else keeps their rating. Games stay available to other members and offers remain intact. Proposing, confirming or privately testing a plan makes no change to ratings.

The member can leave the game off, restore Want or Will play immediately, or skip 1–12 full calendar months following the month of play. A 31 December play with a two-month pause returns for meetings from March onwards. The form suggests one month. Only explicit opt-in schedules a return. Before the return month the planner excludes the game for that member, even when a seat would otherwise go empty. Once eligible, it uses the usual scores and personal rotation tie-break. The schedule works without a sign-in.

## Priority rest

After a person actually plays their selected game, that game's base and waiting boost rest until that person has completed four other plays. Recording the play clears a matching star. Opting back in does not restore that star. If the member stars the game again during the rest period it counts as Want. The fifth subsequent allocation can apply its boost again. Playing the same game sooner restarts its rest period. During rest it earns no waiting credit. On returning to eligibility, only subsequently missed eligible opportunities can earn waiting credit.

A recent play counts even if it was pre-arranged or the person chose that priority later. Dates passing or meetings not attended do not age the rest. A member who has not played the game still receives their own eligible priority boost. Reservations also require each player’s active consent.

## Rotation score and history scope

For each assigned player, a game absent from their supplied last 24 valid recorded plays scores 25; otherwise it scores the number of that person's subsequent plays since the most recent play (0–23). Add these contributions across the arrangement. This tie-break cannot overrule a higher preference total. It does not infer lifetime play counts or import BGG play history. Reserved plays count for recency, but do not earn fairness bonuses. Fixed tables contribute a constant rotation score and cannot be changed by the draw.

The score exposes the overall total in `preferencePoints`. The `desire` field holds the base ratings and `priority` holds only the extra points including waiting credit. `priorityAndFairness` remains a diagnostic sum of priority and accommodation for compatibility. Accommodation only breaks ties.

## Persistence and rollout

Nothing is written during private tests. Each series starts again from the real history and carries dummy results forward only in memory. The normal workflow needs actual completed plays recorded before later live recommendations can rotate. Apply the additive migration `0007_replay_choices.sql` before deployment. It starts empty, leaving earlier preferences and plans untouched. Recording actual play saves the history, clears the corresponding preferences and invalidates later upcoming plans in one transaction.

## Validation

Run `npm test`. The allocation tests exercise priority ties, wider preference gaps and quarter-point differences. The table-size checks compare mixed arrangements against an independent exhaustive search.
