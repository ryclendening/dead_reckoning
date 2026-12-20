# CPU difficulty progression

Hard should turn additional planning effort into better decisions when known defenses, surveyed terrain, or a shared approach make the straightforward route risky. Easy and Medium currently remain competitive. Preserve their policy and measure Hard against both the current Hard baseline and the unchanged lower tiers.

## First implementation

1. **Nest Hard’s route samples.** Reuse Medium’s release angles and keep a bounded set of wider Hard angles. Preserve the 11-angle total for Hard and the existing 64/180/420 A* expansion limits. This preserves Medium’s sampled geometry as an option within Hard’s search. Medium and Hard still have different whole-package searches. Running Medium again inside each Hard decision would duplicate work.
2. **Keep one useful alternative for the confirmed base strike on Hard.** Preserve the fastest and lower-risk routes already retained. When validated alternatives offer a materially different ingress or release bearing, keep one representative through target pruning and the two-fighter shortlist. Compare actual approach geometry rather than relying on route or formation IDs. Fit the alternate within the 12-entry joint shortlist and the existing 10,000 Resupply work threshold. Preserve the default package, single-strike and strike-plus-defense choices. Feed every admitted package through existing recovery validation and scoring.
3. **Keep selection policy fixed for this pass.** Different ingress can improve the available choices, while shared approaches can still be faster or better protected. Record whether an alternative was generated, retained, scored and selected. If alternatives survive but the scorer continually overvalues shared exposure, isolate that finding for a separate scoring change. Shared rules, CpuPlanningView, campaign timing, saved plans, and seeded Easy choices carry through the implementation.

This is an experiment on the current local package-timing candidate, fingerprint b6b9547e6472. Compare incremental effects against that candidate. The December 19 baseline at c229dcf9e059 remains a separate comparison.

## Acceptance and comparison

- Verify that Hard samples every Medium angle and keeps a legal, meaningfully different approach through joint scoring when the fixture permits one. Use at least two distinct layouts or rotated threat configurations.
- Pair a defended crossing where the alternative has value with a clear or fuel-limited route where the direct plan should stay competitive. Check legal release geometry, recovery, package caps, determinism, and execution through the shared engine. Assert a specific order only when the conditions make it clearly preferable.
- Confirm matched Easy and Medium orders and outcomes are unchanged. Compare Hard’s results on the same fixed scripts and development seeds, then on the existing three-geography switching-opponent diagnostic. Report win, draw and loss transitions, payload releases, failed recovery, and wall time. Keep competitive live recon and locked-order outcomes separate.
- Measure route and package work and compare Plan and Resupply latency on the same inputs. Existing route-expansion caps and Resupply work thresholds still apply. The original 22/30 offensive-win target per tier remains the development gate. Keep the registered holdout untouched until a frozen candidate clears that gate.
- If this pass improves route availability without improving decisions, use traces to choose between a focused shared-exposure scorer and keeping the present Hard policy. Consider simpler Easy or Medium searches only after measuring Hard on matched layouts. Preserve their basic finish, defense, and recovery decisions.
