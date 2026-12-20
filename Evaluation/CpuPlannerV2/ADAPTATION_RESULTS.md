# CPU adaptation results, December 19, 2026

## Committed orders across three terrain types

The CPU destroyed the opposing base in **9 of 18 games against attacking scripts**, up from 3 of 18. Against a defensive script it won 9 of 9, up from 5 of 9. This comparison uses the local game before and after the CPU changes and bomb-release correction. Both runs used the same corrected opponent scripts and opening resources. The scripts plan against surveyed terrain and can issue orders to a replacement recon formation without duplicating its destroyed predecessor.

| Opponent | Original wins | Updated wins | Updated losses | Updated draws |
| --- | ---: | ---: | ---: | ---: |
| Direct rush | 2 | 6 | 3 | 0 |
| Recon and strike | 1 | 3 | 5 | 1 |
| Recon denial, defensive control | 5 | 9 | 0 | 0 |

Each row covers Easy, Medium and Hard on coast (3), islands (11) and highlands (103). The attacking scripts issued strikes in all 18 original games and 15 updated games. The draw was mutual destruction. Each difficulty won three of its six games against attacking scripts. This small sample gives no evidence of a reliable ordering by difficulty.

The CPU commits first. Direct rush uses Aggressive recon, and the other two policies use Passive recon. Each opponent tries one repair per formation and buys replacements for missing fighter or recon roles when affordable. Both sides use the normal round transitions, recovery rules, terrain knowledge and economy. The test reloads each plan, checks orders for both sides and runs without live commands. Repeating both versions reproduced all 54 outcomes and round counts.

```sh
CPU_ADAPTATION=1 npm test -- --exclude '**/.worktrees/**' Evaluation/CpuPlannerV2/plannedRecon.test.ts -t 'compares locked orders' --reporter=verbose --silent=false
```

## Endgame checks

All three difficulty levels passed each of these controlled situations.

- Against a full base, buy a bomber and launch both fighters with it. The bomber must release at the two-unit boundary to have enough fuel to return.
- Against an 80 HP base, buy a replacement for a lost fighter when the other fighter is still available. With cash one unit below the price, the CPU cannot buy the replacement.
- When home has 40 HP and an enemy fighter approaches, intercept with both fighters if the target has 100 HP. If it has 40 HP, send one fighter to defend and the other to strike. The same incoming attack destroys the undefended base.

The controlled cases check specific decisions and execution. Campaign results depend on encounters, uncertainty and recovery.

## Six-seed competitive development run

This is a separate comparison with the overnight planner. The historical competitive harness lets the script issue live return commands to recon and adapts differently during Resupply. These results should be compared only within this table. Each tier ran 30 attacking games and six defensive controls. Only destruction of the opposing base with the CPU base surviving counts as a win.

| Difficulty | Overnight wins | Updated wins | Losses | Draws | Opponent ordered strikes | Opponent launched missiles | Wins without opponent strike orders | Defensive control wins |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Easy | 17 | 18 | 8 | 4 | 16 | 15 | 12 | 6 |
| Medium | 17 | 19 | 6 | 5 | 16 | 16 | 13 | 6 |
| Hard | 17 | 18 | 10 | 2 | 14 | 14 | 15 | 6 |

The updated CPU won 55 of 90 attacking matchups, up from 51. Losses dropped from 32 to 24. In 40 of the 55 wins the scripted opponent never ordered a strike. Once the opponent ordered a strike, the CPU won 15 of 46 games. Heavy SAM defenses were the hardest matchup. The results suggest that surviving and delivering a strike after both sides have found each other still needs work.

The harness reported zero illegal CPU packages across the 108 campaigns. The project target requires at least 22 wins out of 30 against the five attacking policies on **each** difficulty. This development run does not establish a win rate against human players. No registered fresh validation cohort was used.

| Attacking script | CPU wins in 18 games | Losses | Draws |
| --- | ---: | ---: | ---: |
| direct-rush | 12 | 5 | 1 |
| flank | 14 | 2 | 2 |
| recon-strike | 11 | 5 | 2 |
| heavy-sam | 6 | 7 | 5 |
| forward-fob | 12 | 5 | 1 |

The benchmark now creates one placement validator per construction scan. Repeating all 108 games with the original validator calls produced identical campaign rows, including outcomes, orders counted, spending and work counts.

Reproduce the six-seed comparison from the project root. The command writes the current run to a separate temporary file.

```sh
CPU_BENCHMARK=full CPU_OPPONENTS=competitive CPU_V2_ONLY=1 CPU_SEEDS=3,11,29,47,71,89 CPU_OUTPUT=/tmp/dead-reckoning-development.json npm test -- --exclude '**/.worktrees/**' Evaluation/CpuPlannerV2/benchmark.test.ts
```

## Package-level strike timing candidate

The December 19 baseline game fingerprint starts `c229dcf9e059`, the timing candidate starts `b6b9547e6472`, and both competitive runs used harness `32eeb2867bd5`. The candidate moves the timing estimate to the assembled package. It uses recent nearby fighter evidence, the existing aircraft protection estimate, and pre-release ground coverage. It scores fighter and bomber payloads at their own release times. A possible draw discounts the completion reward when both sides could release. The timing curve retains its existing half-second transition around the earliest estimated impact.

The diagnostic Hard direct-rush games on seeds 3 and 29 both changed from losses to mutual destruction in round 3. This reduced early defeats across the development set, but the candidate missed the offensive-win target on every tier.

| Difficulty | Baseline W–L–D | Candidate W–L–D | Target wins |
| --- | ---: | ---: | ---: |
| Easy | 18–8–4 | 18–9–3 | 22 |
| Medium | 19–6–5 | 19–2–9 | 22 |
| Hard | 18–10–2 | 17–5–8 | 22 |
| Total | 55–24–11 | 54–16–20 | 66 |

One draw became a win, nine losses became draws, and two wins became a draw and a loss. The offensive win-rate change was −1.1 percentage points. A percentile bootstrap over the six paired map seeds gave a 95% interval of −3.3 to 0 percentage points. The small number of maps and their uneven geography mix limit interpretation. Every changed result is below.

| Difficulty | Seed | Geography | Opponent | Baseline → candidate |
| --- | ---: | --- | --- | --- |
| Easy | 3 | Coast | Flank | Win → Loss |
| Easy | 3 | Coast | Recon and strike | Draw → Win |
| Medium | 3 | Coast | Direct rush | Loss → Draw |
| Medium | 3 | Coast | Recon and strike | Loss → Draw |
| Medium | 3 | Coast | Heavy SAM | Loss → Draw |
| Medium | 3 | Coast | Forward FOB | Loss → Draw |
| Hard | 3 | Coast | Direct rush | Loss → Draw |
| Hard | 3 | Coast | Flank | Win → Draw |
| Hard | 3 | Coast | Forward FOB | Loss → Draw |
| Hard | 29 | Islands | Direct rush | Loss → Draw |
| Hard | 29 | Islands | Flank | Loss → Draw |
| Hard | 29 | Islands | Forward FOB | Loss → Draw |

Round 3–4 losses fell from 23 to 15. Losses after the CPU dealt exactly 80 damage fell from 17 to 9. The same 46 opponents ordered strikes and the same 45 launched at least one missile. CPU wins in the ordered-strike subset fell from 15 to 14. Heavy SAM results moved from 6–7–5 to 6–6–6, with four cases lacking a recovered base report in either run. The two planners won all 18 defensive controls and produced zero illegal CPU packages across all 108 matched games.

The separate 27-game locked-order protocol yielded 9–8–1 against attackers at baseline and 9–6–3 with the candidate. Both won all nine defensive controls.

### Additional switching opponent diagnostic

The frozen candidate and baseline played nine matched locked-order campaigns on three additional layouts. The opponent searched until it recovered the CPU base, then changed to direct or split strikes based on the available aircraft and recovered defense reports. Its choice was recomputed each round. These layouts are separate from the reserved offensive holdout.

| Seed | Geography | Easy baseline → candidate | Medium baseline → candidate | Hard baseline → candidate |
| --- | --- | --- | --- | --- |
| 1710 | Coast | Loss → Loss | Win → Loss | Win → Win |
| 1732 | Highlands | Loss → Loss | Loss → Loss | Loss → Loss |
| 1775 | Islands | Win → Win | Loss → Loss | Loss → Loss |

The candidate won two of nine, versus three for the baseline. Both passed every shared order-validation, save/reload, and once-only settlement check. The generalization check offers no evidence of improved offensive wins on additional layouts. The formal holdout remains reserved.

### Headless verification and timing

The game and benchmark-support suites passed 478 tests, with the opt-in locked-order comparison also passing separately. The production build passed with the existing bundle-size warning. The matcher reused both recorded Hard inputs for each worker phase with two warmups and 12 sequential measured messages per variant in Node 24.16.0. The worker returned the expected request, round, and phase and reported an invalid request through its error response. No measured request reached the 12-second limit. The existing hold-order fallback passed its unit test. Browser timeout behavior was outside this headless check.

| Phase | Baseline median / p95 / max | Candidate median / p95 / max |
| --- | ---: | ---: |
| Plan | 156 / 173 / 173 ms | 158 / 175 / 175 ms |
| Resupply | 609 / 667 / 667 ms | 619 / 684 / 684 ms |

## Hard route progression candidate

The implementation follows the [difficulty progression plan](./DIFFICULTY_PROGRESSION_PLAN.md). The comparison starts from the package-timing candidate at game fingerprint `b6b9547e6472`. The Hard route candidate is `5c3bab5fbf17`, and the competitive harness stayed at `32eeb2867bd5`.

| Difficulty | Package timing W–L–D | Hard route candidate W–L–D |
| --- | ---: | ---: |
| Easy | 18–9–3 | 18–9–3 |
| Medium | 19–2–9 | 19–2–9 |
| Hard | 17–5–8 | 22–2–6 |

All 72 Easy and Medium campaign rows, including work counts and defensive controls, were identical. The combined run produced zero illegal CPU packages. On Hard, early losses fell from five to two, losses after dealing 80 damage fell from three to zero, and base missile releases rose from 80 to 85. The seven changed offensive outcomes were:

| Seed | Geography | Opponent | Package timing → Hard routes |
| --- | --- | --- | --- |
| 3 | Coast | Flank | Draw → Win |
| 3 | Coast | Recon and strike | Loss → Draw |
| 3 | Coast | Heavy SAM | Loss → Draw |
| 29 | Islands | Direct rush | Draw → Win |
| 29 | Islands | Flank | Draw → Win |
| 29 | Islands | Forward FOB | Draw → Win |
| 47 | Islands | Heavy SAM | Loss → Win |

The fixed predecision inputs from seeds 3 and 29 each grew from two distinct split-route pairs in joint scoring to six. The winning package shapes were still two strikes on seed 3 and a strike plus patrol on seed 29. The probe also confirmed identical Easy and Medium plans and Resupply decisions on both inputs.

### Separate locked-order results

Against the original locked-order attackers, Hard moved from **4–2–0 to 2–2–2** across six campaigns. On coast seed 3, direct rush changed from win to loss and recon and strike changed from loss to draw. On islands seed 11, direct rush changed from win to draw. All nine defensive controls remained wins.

On the switching-opponent diagnostic, Hard moved from **1–2–0 to 0–3–0** across coast, highlands, and islands. The changed result was the coast game, where both versions reached round 4 with home at 20 HP and the target at 26 HP. The previous policy finished the target and survived, while the new policy lost its base without releasing a payload at the target. Easy and Medium matched their previous outcomes in both diagnostics.

Hard reached 22 offensive wins in the competitive development run. The decline in locked-order results and the additional switching-opponent loss leave broader difficulty progression unverified. The formal holdout remains reserved.

### Isolated route changes

| Hard variant | Competitive development W–L–D | Switching opponent W–L–D |
| --- | ---: | ---: |
| Package timing baseline | 17–5–8 | 1–2–0 |
| Nested bearings only | 19–2–9 | 0–3–0 |
| Distinct ingress retention only | 18–5–7 | 1–2–0 |
| Combined | 22–2–6 | 0–3–0 |

The nested-bearing change alone reproduced the coast regression against the switching opponent. The previous Hard policy used a release bearing offset of −1.0 radian and paired that strike with a patrol. The strike released at 9.20 s and the patrol helped stop the opposing release. The new grid removed that bearing to preserve the eleven-sample cap. Both fighters then used an identical approach with a projected release at 10.18 s. The opposing strike hit at 7.60 s and neither CPU fighter released. This identifies a trade-off between sharing Medium’s sample points and preserving useful Hard options. It is one diagnostic campaign, so it does not justify tuning a single bearing to recover that result.

### Verification and worker timing

The integrated build passed and 482 headless tests passed, with the opt-in locked-order campaign run passing separately. The worker check sent 12 measured requests per phase per variant after warmup on the two recorded Hard decisions. All responses arrived within the 12-second fallback window.

| Phase | Package timing median / p95 / max | Hard routes median / p95 / max |
| --- | ---: | ---: |
| Plan | 155/177/177 ms | 163/193/193 ms |
| Resupply | 620/680/680 ms | 633/711/711 ms |
