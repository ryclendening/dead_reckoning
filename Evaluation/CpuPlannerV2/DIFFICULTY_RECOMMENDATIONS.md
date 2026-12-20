# CPU difficulty review, December 19, 2026

**Prioritize how Hard chooses a strike and how it opens a campaign.** Keep Medium as the reference policy. Measure those two changes separately before changing Easy. No gameplay, intelligence, prices, force sizes or combat rules were changed in this review.

The [strike evaluation follow-up](OPPONENT_AWARE_STRIKE_RESULTS.md) measures the first recommendation. The figures below describe the original baseline.

## What is limiting progression?

[Matched results](LOCKED_LADDER_RESULTS.md) cover 12 previously exposed maps, five attacking policies and one defensive control. Medium and Hard both won 33 of 60 attacks, lost 25 and drew twice. Hard gained one win and lost one relative to Medium. The paired win-rate gap was 0 percentage points, with an approximate seed-bootstrap interval of −5 to +5. Medium beat Easy by 8.3 points, but that interval crossed zero too. The sample does not establish a consistent ladder.

- **Search effort rarely changes the decision.** On 123 rounds where Medium had recovered the enemy base, Hard evaluated more packages in 121. It issued the same assignments and geometry in 86, changed only geometry in 27 and changed assignments in 10. Either base took different damage in just eight rounds. These one-round comparisons hold Medium's purchases and campaign history fixed. They exclude changes that appear later through recovery, attrition or new intelligence.
- **The opening is predictable.** On all 12 maps all three tiers flew two static Protect missions and an Aggressive recon flight. Hard had the base report by round two in 43 of 60 attacking games. It won 31 of those 43 and only two of the other 17. Map difficulty and opponent actions also affect recovery, so test the opening directly before attributing the gap to scouting.
- **Two failure modes explain most Hard defeats.** Fourteen of 25 losses entered the last round with the target at full HP. In 13 it stayed at full HP through the end. Nine of those 14 had no CPU base order in that round. In ten other losses Hard estimated lethal damage while the opponent also ordered strikes, then lost home without releasing a base payload. Each of those ten plans paired one striker with one interceptor. That is a specific decision worth revisiting.

## Could Hard already generate a winning order?

**Yes, in nine of the ten missed finishes.** In eight of those nine, the highest-scoring immediate win ranked 61st or lower among the distinct fighter base-attack options. Even checking the top ten by the current score would have missed every immediate win in this subset. Keep different assignments alive before reranking them.

The [offline replay](finishReplay.test.ts) reconstructs each campaign, verifies that the original decision and pre-commit planning view reproduce Hard's selected plan, and generates the legal options again. It deduplicates active orders, retains packages with at least one fighter assigned to the base, and ranks them by the sum of the existing contribution terms. It then executes each against the same locked opponent and starting combat seed. Ranks are within this filtered list, before any intent preference. A continuing campaign counts as unresolved.

| Map | Opponent | Round | Options | Immediate wins | First winning rank | Draws | Continued |
|---|---|---|---|---|---|---|---|
| 3 | direct-rush | 3 | 161 | 16 | 73 | 8 | 17 |
| 3 | recon-strike | 3 | 161 | 16 | 71 | 10 | 17 |
| 3 | forward-fob | 3 | 161 | 16 | 73 | 8 | 17 |
| 29 | direct-rush | 3 | 173 | 20 | 69 | 16 | 3 |
| 29 | forward-fob | 3 | 156 | 12 | 64 | 12 | 3 |
| 71 | recon-strike | 4 | 173 | 0 | — | 12 | 9 |
| 151 | direct-rush | 3 | 173 | 6 | 61 | 24 | 15 |
| 151 | flank | 3 | 173 | 4 | 95 | 18 | 4 |
| 151 | forward-fob | 3 | 173 | 6 | 61 | 24 | 15 |
| 229 | flank | 4 | 195 | 24 | 13 | 6 | 15 |

This is a hindsight diagnostic on five maps selected by a particular failure, with repeated opponents on some layouts. It establishes that winning orders were available under the realized conditions. Different orders can change which events consume random rolls. The planner cannot know the opponent's orders or use the actual future rolls. Nine recoverable cases do not imply nine extra wins for a new policy.

## Recommended experiments in order

1. **Give Hard a second evaluation of simultaneous strikes.** In [actions.ts](../../src/game/cpu/actions.ts) and [strategy.ts](../../src/game/cpu/strategy.ts), retain representatives of a fast pair, split pair, strike plus Protect, strike plus Forward Patrol and defense only. Choose representatives by mission and release timing before applying a global score cutoff. Compare each against plausible direct attacks, divided attacks and defense using recovered sites, recent tracks and public aircraft capabilities. Model when an interceptor can actually stop a launch and whether a payload already in flight will hit. Rank by probability of winning outright, then draw risk and surviving follow-up capability. The current scorer adds damage estimates and gives a completion bonus at a threshold. A projected 20 damage against 20 HP can hide a substantial chance of firing nothing. Track missed lethal forecasts, mutual destruction and full-campaign wins. Keep a clear, undefended finish as a regression case.

2. **Make Hard compare different openings.** In [search.ts](../../src/game/cpu/search.ts) and [actions.ts](../../src/game/cpu/actions.ts), retain four complete opening candidates through final selection. Compare the current double guard with one guard plus a fighter scouting outside recon coverage, an escort plus an independent scout, and a short recon pass with a screen. Estimate the chance at least one report returns and enough payload remains to capitalize in round two. Account for scouts sharing a threat corridor. After a failed sweep, use the actual recovered search footprint and failed route as uncertain evidence. Measure round-two confirmation, own losses, opponent strike opportunities and wins together. Requiring a second scout on every map would make the opening predictable again.

3. **Give Hard one round of follow-through in Resupply.** In [purchases.ts](../../src/game/cpu/purchases.ts), reserve at least one complete option for repairing a wing, buying a replacement, adding a bomber when reachable, improving defense and saving. Re-evaluate the best few against two next-round states, one with a surviving wing and one after losing a striker. Price the actual affordable recovery plan. Today a shared work budget can be spent on routes before all spending choices compete, and [strategy.ts](../../src/game/cpu/strategy.ts) repeats a fixed follow-up damage estimate. No CPU bomber released a bomb at a base in these 180 attacking games. Investigate affordability, feasible range, pruning and selection separately before changing bomber value. Keep the worker deadline and record p95 runtime and fallback frequency.

4. **Make the tier distinction visible.** Keep Medium's current joint optimization. Let Hard anticipate responses and compare multi-round plans. If Easy still overlaps after those changes, test an Easy policy that picks one straightforward objective, a direct or safe route and one support task. Preserve legal targeting, emergency defense, recovery and obvious finishers. Currently Easy's seeded choice is between close intentions after each intention has already picked its best package. It can still execute sophisticated combinations. Measure Easy separately and retain its existing offensive baseline as a guard against artificial weakening.

## How to judge a change

Keep the historical >70% offensive target separate from difficulty separation. Three identical policies can pass that target. For a first design target, aim for **at least five percentage points more exclusive wins per adjacent tier**, a positive paired lower confidence bound on a larger frozen sample, and no gain purchased by turning wins into draws. Five points is a proposed minimum, not an existing product requirement. Use draw-adjusted score as a diagnostic. A higher win rate against the same opponent matters more than the number of candidate plans.

Use one change per run, preserve all scripts and compare against both the previous version of that tier and its neighbor. Before a release decision, preselect more maps balanced across coast, highlands and islands, vary legal player deployments and combat rolls separately, and add an adaptive opponent that switches between splitting and screening. Keep repeated rolls and policy matches grouped under their map. Freeze the planner before running fresh validation. Treat the current results as development evidence only.

## Benchmark audit and reproduction

The earlier [competitive benchmark](benchmark.test.ts) remains useful for like-for-like historical comparisons. It can issue midflight recon recalls through the engine even though current players choose a condition before launch. It also rebuilds round state manually, bypassing the usual reset of recovery selections and CPU AAA relocation, and checks package range against role defaults without surveyed terrain. The older [offensive protocol](OFFENSIVE_PROTOCOL.md) describes a six-round campaign in its original sections. The current engine has ten rounds. The [prior locked diagnostic](plannedRecon.test.ts) already covers both postures, but only compares two attackers on three maps. Keep all three protocols separate.

The new [locked campaign runner](difficultyCampaign.ts) uses the normal deployment validator, paid Resupply, next-round transition, CPU planning and fixed-tick execution. Both sides' packages must pass recovery checks with surveyed terrain, per-formation range and authorized target geometry. The runner checks CPU plan persistence and once-only settlement, and rejects live commands. It counts bombs and missiles against bases. `home-base-destroyed` is an exclusive **CPU** win because the game labels the player's base as home. Mutual destruction and deadlines remain draws. The defensive control never enters the attacking denominator. A repeat reproduced all 216 campaign rows and 123 paired Plan probes. The outcomes and probes are retained in [the raw run](locked-ladder-results.json).

The attacking scripts use existing competitive order proposals with reported coordinates. Rush, flank, recon-strike and forward-FOB use Aggressive recon. Heavy SAM and the control use Passive. The player repairs as affordable, replaces missing fighter and search capability, considers the policy's infrastructure, then tries to restore a second fighter. Forward Transit explicitly selects the FOB for landing. These changes and the locked posture make the new rates incomparable to the earlier live-command runs. Each tier faces the same policies, seeds and starting player layout per map. No script conditions its decisions on the CPU plan.

The [report generator](difficulty_report.py) checks for missing combinations, duplicate seeds, incompatible fingerprints and missing Plan probes. It pairs games by layout and policy and resamples whole maps. The 123 probes use Medium's state just before Plan and lock the same opposing orders for each tier's execution. An assignment records formation, mission, targets, recovery field and recon condition. The geometry comparison covers route, recovery waypoints and Protect location and radius. The actual simulated outcomes stay outside the planner.

**Limits.** Seven maps are islands, four highlands and one coast. The same map also fixes the combat random stream. Direct rush and forward-FOB yielded identical endings in all 36 matched cases even with recorded forward landings. The report flags this overlap and keeps both in the prespecified denominator. Opponent strike rates are descriptive and can change with CPU behavior. The small number of distinct maps, fixed deployments and scripted opponents limit generalization. No human win rate or browser performance is inferred.

Run from the repository root. The default includes all twelve exposed maps. To split a run, supply disjoint comma-separated `CPU_SEEDS` subsets with separate output files and pass all paths to the report command.

```sh
CPU_LADDER_OUTPUT=/tmp/ladder.json npm test -- --exclude '**/.worktrees/**' Evaluation/CpuPlannerV2/difficulty.test.ts
python3 -B Evaluation/CpuPlannerV2/difficulty_report.py /tmp/ladder.json
python3 -B Evaluation/CpuPlannerV2/test_difficulty_report.py
CPU_FINISH_INPUT=/tmp/ladder.json CPU_FINISH_OUTPUT=/tmp/finishes.json npm test -- --exclude '**/.worktrees/**' Evaluation/CpuPlannerV2/finishReplay.test.ts
```
