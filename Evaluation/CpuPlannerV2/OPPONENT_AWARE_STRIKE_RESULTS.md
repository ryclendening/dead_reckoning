# Hard strike evaluation · December 19, 2026

**Hard gained three wins and avoided nine losses in 60 attacking campaigns.** Six of those saves were mutual destruction. All 33 previous wins held. Easy and Medium reproduced their campaign decisions and outcomes. All three tiers won their 12 defensive controls, which are excluded from the rates below.

| Policy | Wins | Losses | Draws | Win rate | Score with half credit for draws |
|---|---:|---:|---:|---:|---:|
| Easy | 28 | 29 | 3 | 46.7% | 49.2% |
| Medium | 33 | 25 | 2 | 55.0% | 56.7% |
| Hard before | 33 | 25 | 2 | 55.0% | 56.7% |
| Hard after | 36 | 16 | 8 | 60.0% | 66.7% |

The [plan](OPPONENT_AWARE_STRIKE_PLAN.md) targets a narrow failure. The old choice could commit a fighter to an interception that would arrive too late and lose its home field before the other fighter could fire. The new comparison estimates a direct pair, separated attackers and one attacker with a screen. It considers at most 16 complete packages. It can leave one fighter on a crossing route while the other makes a separate attack.

## What changed in the engine replays

- Against the same locked opponents, Hard released in 33 of 34 contested rounds where it forecast lethal damage, up from 24. All nine newly released strikes destroyed the target.
- Map 29 against direct rush and forward FOB, and map 229 against flank, changed from losses to wins. Map 3 against direct rush, recon strike and forward FOB, and map 151 against direct rush, flank and forward FOB, changed from losses to mutual destruction. The remaining 51 attacking campaigns were unchanged.
- Hard evaluated additional responses on 27 of 119 saved Hard decisions with a recovered target. It changed nine. Separately, on the same 123 Medium decisions, Hard changed either base's damage in 16 rounds compared with eight before.
- For the nine changed decisions, four additional combat seeds per decision were applied after locking both sides' orders. Adding 100003, 200003, 300007 and 400009 to the original execution seed gave 36 previous losses. The revised orders produced 13 wins, 11 draws and 12 losses. These repeated positions measure combat sensitivity only.
- The remaining missed release was map 71 against recon strike in round four. [Hindsight replay](finishReplay.test.ts) found zero immediate wins, 12 draws and nine continuations among 173 distinct generated fighter strike packages. That leaves earlier preparation, avoiding a loss, and new package options worth investigating.

## Interpretation

This comparison uses the same 12 exposed development maps, five attack policies, one control and [locked-order runner](difficultyCampaign.ts) as the [baseline](LOCKED_LADDER_RESULTS.md). The initial implementation had regressions when it treated a patrol as complete after one circuit. The final version repeats the patrol while range permits and keeps a favorable original choice. These maps informed development. No fresh holdouts were used.

Hard's five-point win-rate lead over Medium has a seed-bootstrap 95% interval of −3.3 to +13.3 points. With half credit for draws, its ten-point lead has an interval of +0.8 to +20.8. Direct rush and forward FOB produced the same endings across every tier and seed. The three new wins came on only two maps. The observed ranking needs confirmation on fresh layouts and more varied opponents.

**Next experiment** — compare scouting openings. In 14 of Hard's 16 remaining losses it lacked a base report by round two. This association alone cannot establish what an opening change will gain. Keep the strike comparison fixed when measuring discovery, aircraft losses and full-campaign wins.

## Worker time and reproduction

The bundled next-round worker ran in Node on two saved Hard inputs from maps 3 and 29. Each phase and version had two warmups and 12 timed calls. Both Plan cases compared 16 packages. Median Plan time moved from 160 to 161 ms. Maximum time was 190 ms before and 176 ms after. Resupply stayed below 700 ms. All measured requests completed within the 12-second deadline. This small check does not predict browser performance.

The [reproduction commands](DIFFICULTY_RECOMMENDATIONS.md#benchmark-audit-and-reproduction) use the unchanged harness. Compare against the [baseline rows](locked-ladder-results.json) by map, script and tier. The following report includes the measured source and harness fingerprints.

## Locked-order CPU difficulty results

Game `d2e7b40e8b97d242a18b25fdaa203f267d3f7c1277b8d2fca4e1ed33db7dc778`

Harness `246a9c6c0e4f391cd3769270bc9ff3d776befc9af13d5abe7498ecb567bd8819`

12 development seeds, 60 attacking games per tier. W/L/D uses the CPU perspective. Draws earn half a point only in score.

| Tier | W/L/D | Wins | Score | Opponent ordered | Opponent released | W/L/D when ordered | Control W/L/D |
|---|---|---|---|---|---|---|---|
| easy | 28/29/3 | 46.7% | 49.2% | 50 | 48 | 19/29/2 | 12/0/0 |
| medium | 33/25/2 | 55.0% | 56.7% | 50 | 49 | 23/25/2 | 12/0/0 |
| hard | 36/16/8 | 60.0% | 66.7% | 51 | 50 | 27/16/8 | 12/0/0 |

### Opening decisions and discovery

| Tier | Distinct first assignments | Base known by R2 | Known W/L/D | Unknown W/L/D |
|---|---|---|---|---|
| easy | 1 | 43 | 26/15/2 | 2/14/1 |
| medium | 1 | 46 | 30/14/2 | 3/11/0 |
| hard | 1 | 43 | 34/2/7 | 2/14/1 |

### Paired differences in percentage points

Approximate 95% percentile intervals resample whole seeds 10,000 times. Better, worse and tied count matched games under each metric.

| Comparison | Metric | Delta | Interval | Better | Worse | Tied |
|---|---|---|---|---|---|---|
| medium − easy | wins | +8.3 | [-11.7, +31.7] | 13 | 8 | 39 |
| medium − easy | score | +7.5 | [-10.8, +29.2] | 13 | 8 | 39 |
| hard − medium | wins | +5.0 | [-3.3, +13.3] | 4 | 1 | 55 |
| hard − medium | score | +10.0 | [+0.8, +20.8] | 9 | 1 | 50 |
| hard − easy | wins | +13.3 | [-5.0, +35.0] | 13 | 5 | 42 |
| hard − easy | score | +17.5 | [+2.5, +36.7] | 17 | 5 | 38 |

### Plan replay on Medium states with a confirmed target

| Comparison | Rounds | More packages | Assignment changed | Geometry only | Same orders | Base damage changed |
|---|---|---|---|---|---|---|
| medium − easy | 123 | 17 | 18 | 88 | 17 | 17 |
| hard − medium | 123 | 121 | 19 | 23 | 81 | 16 |
| hard − easy | 123 | 119 | 29 | 72 | 22 | 18 |

More packages counts rounds where the higher tier evaluated more packages. Damage changed if either base lost a different amount that round.

### Campaign diagnostics against attacking scripts

| Tier | Base orders | Releases | Bombs | Forecast lethal | Actually lethal | Exclusive wins | Player FOB landings |
|---|---|---|---|---|---|---|---|
| easy | 157 | 125 | 0 | 38 | 20 | 20 | 18 |
| medium | 156 | 132 | 0 | 48 | 34 | 33 | 19 |
| hard | 158 | 137 | 0 | 44 | 42 | 35 | 22 |

Forecast lethal means the selected attack estimated at least the actual remaining target HP. The next table restricts those rounds to simultaneous enemy base orders.

| Tier | Contested forecasts | No release | No release and home destroyed | Exclusive wins |
|---|---|---|---|---|
| easy | 26 | 15 | 15 | 11 |
| medium | 36 | 11 | 10 | 23 |
| hard | 34 | 1 | 1 | 26 |

### Outcomes by script and layout

| Script | easy | medium | hard |
|---|---|---|---|
| direct-rush | 5/6/1 | 8/4/0 | 9/1/2 |
| flank | 9/3/0 | 7/4/1 | 9/2/1 |
| recon-strike | 4/8/0 | 4/8/0 | 4/7/1 |
| heavy-sam | 5/6/1 | 6/5/1 | 5/5/2 |
| forward-fob | 5/6/1 | 8/4/0 | 9/1/2 |

forward-fob and direct-rush produced the same endings on every seed and tier.

Each cell lists Easy, Medium and Hard in order. M denotes mutual destruction and D a deadline.

| Seed | Terrain | direct-rush | flank | recon-strike | heavy-sam | forward-fob | recon-denial |
|---|---|---|---|---|---|---|---|
| 3 | coast | LLM | LLW | WLM | WMM | LLM | WWW |
| 11 | islands | MWW | WWW | LLL | LLL | MWW | WWW |
| 29 | islands | WLW | WWW | LLL | LLL | WLW | WWW |
| 47 | islands | WWW | WWW | WWW | WWW | WWW | WWW |
| 71 | islands | WWW | WWW | WLL | WWW | WWW | WWW |
| 89 | islands | LWW | WLL | LLL | DWD | LWW | WWW |
| 103 | highlands | WWW | WWW | LLL | LLL | WWW | WWW |
| 127 | highlands | WWW | WWW | WWW | WWW | WWW | WWW |
| 151 | highlands | LLM | WMM | LLL | LLL | LLM | WWW |
| 173 | islands | LLL | LLL | LLL | LLL | LLL | WWW |
| 197 | islands | LWW | LWW | LWW | LWW | LWW | WWW |
| 229 | highlands | LWW | WLW | LWW | WWW | LWW | WWW |
