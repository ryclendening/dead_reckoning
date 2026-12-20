# Offensive campaign evaluation

For Easy, Medium and Hard comparisons in the ten-round game, use the
[locked-order difficulty benchmark](DIFFICULTY_RECOMMENDATIONS.md#benchmark-audit-and-reproduction)
and its [paired results](LOCKED_LADDER_RESULTS.md). The historical offensive
target below measures absolute wins. Its live-command opponents and earlier
six-round results are separate from the current locked-order comparison.

The completion gate is **greater than 70% base-destruction victories on each of
Easy, Medium and Hard** against the five attacking policies. A victory requires
both CPU victory under the existing campaign rules and player base health zero.
Deadline and aircraft-elimination victories are separate; recon-denial is a
non-attacking control and is excluded from the denominator.

Development seeds: 3, 11, 29, 47, 71, 89. Previously evaluated comparison seeds:
103, 127, 151, 173, 197, 229. Neither group is an untouched holdout.

The next fresh validation cohort is registered before running it: **263, 307,
349, 401, 443, 487, 541, 599, 647, 701, 751, 809**. Run it only after freezing
the candidate. Report every seed and every attacking policy, including failures.
If it informs further tuning it becomes development data; do not describe it as
an untouched holdout afterward. Repeated execution of unchanged code cannot
improve the deterministic result. No filtering seeds, weakening opponents,
changing combat odds/forces, or counting survival as offensive success.

Campaigns use the real deployment, order validation, fixed-tick combat, recovery,
intelligence, settlement, finite economy, and six-round conclusion. CPU orders
are committed before scripted player orders. Scripts consume authorized player
knowledge, never hidden CPU positions. Their limitations remain material: they
are fixed policies, not human or search-based opponents. They do not establish
human competitive strength.

The raw records include attempted strikes and launched missiles for both sides,
base damage, recovered intelligence, construction, budgets, recovery, illegal
orders and strategic decisions. They also distinguish player recon sorties,
recoveries, lost base reports and whether the player ever confirmed the CPU base;
absence of a strike is not automatically labeled successful intelligence denial.
Every v2 campaign checks repeated settlement and Adapt are no-ops. Source hashes
cover all production game TypeScript, the harness, and the preserved baseline. The preserved v1 planner and maintenance policy provide paired-seed
comparisons through the same current engine by default. This isolates planning
from shared engine corrections. `CPU_BASELINE_ENGINE=historical` separately
reproduces the original-engine comparison; do not pool the two rulesets. Raw
rows label their ruleset and outputs identify both production and harness hashes. Uncertainty must be calculated across campaign seeds, not by
treating all policy/difficulty matches as independent observations.

The original v2 evaluation remains in `results.json`; new runs write
`offensive-results.json` by default. `CPU_SEEDS`, `CPU_DIFFICULTY`, `CPU_POLICY`,
and `CPU_V2_ONLY` permit explicitly labeled diagnostic subsets. `CPU_TRACE=1`
prints post-resolution diagnostic state and decision traces. No diagnostic
state is fed into the CPU planning snapshot.

## Script compatibility correction — 2026-11-08

Policy version `fixed-policies-v2-compatible-recovery` validates all player orders
as a package. The original scripts validated individual orders and could
overbook a FOB. When their proposed orders conflict, the corrected script
enumerates at most eight hold/order subsets and retains the highest-priority
legal combination: unknown-base reconnaissance, strikes, staging, then patrol.
It adds no information or resources. Both v1 and v2 face the corrected scripts,
and raw rows count package adjustments. Older policy-version results that did
not check collective player capacity remain historical, provisional evidence.
The scripts still do not make midflight RTB decisions or adapt like a human.


## Competitive opponent revision — 2026-11-08

The user has reaffirmed **rapid destruction of the enemy base** as the objective;
force elimination and deadline survival remain separate outcomes. The old
`fixed-policies-v2-compatible-recovery` suite remains a historical comparison.
Its intended attacking policies frequently never attacked and cannot establish
a competitive win rate. Do not pool it with the stronger suite.

`CPU_OPPONENTS=competitive` selects `competitive-v1` on the current shared engine:

- Direct/flank policies collect with two fighters plus recon until confirmation,
  then assign both fighters legal base strikes.
- Recon-strike/heavy-SAM policies put one fighter on the collection corridor and
  use the other to collect; forward-FOB can physically stage before confirmation.
- Strike candidates compare alternate legal releases and one-bend routes against
  only confirmed SAM/AAA coordinates. No hidden CPU plan enters the script.
- Player recon uses real next-tick RTB commands after a legitimate live base
  sighting, critical own condition, or a sensed threat. The sensor adapter uses
  the engine's exact fixed-site observation radius; remote hidden sites have no
  effect on commands.
- Paid SAM construction ranks legal sites on observed/confirmed inbound
  approaches. Resources, recovery, combat and six-round limits are unchanged.

This suite remains scripted. Report how many campaigns actually issued strikes
and launched missiles, and how many CPU base kills occurred with no player
strike. Intelligence denial can prevent attacks, but such matches alone do not
establish strength against an attacking human. Keep all policy/seed failures.
Run both the original v1 and the immediately previous CPU v2 (`f7f9998`) against
the same new opponents when assessing this revision. The registered fresh seeds
remain untouched until the candidate passes development validation.

## Equal-rules comparison — 2026-11-08

The user has explicitly authorized changing the previously unequal opening
forces, site condition, strike-authorization gate and campaign endings. This is
a gameplay correction, superseding the earlier no-force-change constraint for
this comparison. It is not evidence of improvement from strategy weights alone.
The candidate uses the matching player opening, plans both fighters through the
same capability library, requires recovered coordinates for either side, and
counts deadline survival and mutual destruction as draws. Offensive wins require
exclusive player-base destruction; mutual destruction is excluded.

Compare the unchanged `competitive-v1` scripts on seeds 3, 11, 29, 47, 71, 89
against the preserved `route-search-results.json`. New rows are labeled
`symmetric-current`; do not pool them with the old `shared-current` ruleset.
The historical v1 planner assumes two CPU formations and is not a symmetric
three-formation baseline; use the archived before-parity v2 rows for this test.
All three difficulties and the non-attacking control remain reported. Run the
registered fresh cohort only after development passes, without tuning the frozen
candidate on those results. Opponents are fixed scripts, not human players.

## Validation cohort 1 used for further development — 2026-11-08

The frozen `36ed6f9` candidate scored 42/60 (70%) on Easy on the registered
263–809 cohort, missing the strict >70% gate. Its complete results are retained;
Medium scored 46/60 (76.7%) and Hard 44/60 (73.3%). This cohort now informs the next revision
and must not be described as untouched validation for that revision.

The next untouched cohort is registered before use: **853, 907, 953, 1009, 1061,
1109, 1153, 1201, 1259, 1307, 1361, 1409**. Run every seed against every attacking
policy on all three difficulties only after the revised candidate passes the
expanded development comparison. Report failures and controls separately. Do
not pool an exposed development cohort with the next untouched cohort to pass
the gate.


## Freeze after anti-overfitting instruction — 2026-11-08

The user explicitly requested avoiding overoptimization to these cases. The
release-timing/terminal-package candidate is frozen with unchanged difficulty
budgets and seeded Easy choice. Registered cohort 2 is run exactly once, with
all outcomes reported separately. Its result ends this evaluation regardless
of whether every difficulty exceeds 70%. No further tuning, seed selection,
opponent changes, or pooling is permitted to obtain a passing headline. An
isolated Easy effort experiment was cancelled and never adopted; incomplete
progress is not a measured rate.


## Frozen evaluation complete

Candidate `8252ae3`, cohort 2: Easy 41/60 (68.3%), Medium 43/60 (71.7%),
Hard 41/60 (68.3%). The strict all-difficulties gate is not met. Full raw rows
and source fingerprints are in `validation-2-results.json`; the final report
is `FAIR_CPU_RESULTS.md`. No tuning or repeat was performed after these results.
