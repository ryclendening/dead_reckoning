# Opponent-aware strike evaluation for Hard

## Objective and scope

Increase exclusive base-destruction wins when both sides can plausibly finish this round. The [development baseline](DIFFICULTY_RECOMMENDATIONS.md) has ten Hard losses with a projected finish and zero releases. Generated options won nine of these in hindsight. The current top ten contained no immediate winners in these cases.

Start with Hard's final Plan decision. Keep Easy, Medium, Resupply, scouting, the engine, recovery and strike validation, resources and fog of war unchanged. Use the existing tactical library. Do not introduce hidden information, seed-specific tactics, a second game simulation in the worker, or a new save requirement.

## Implementation sequence

1. After generating validated orders, identify a credible race using a recovered live base, feasible finishing payload, evidence of strike pressure and vulnerable home HP. Handle past home damage even without a precise visual bearing as weaker evidence. Retain the existing decision in routine or uncertain cases.
2. Keep a small, deterministic set of complete packages before any overall score cutoff. Include the incumbent, fastest legal base release, paired direct and separated approaches, strike plus Protect, strike plus Forward Patrol, and defense alone where available. Preserve distinct timing and geometry within the cap. Use the orders and actual launch fields. A route identifier alone cannot distinguish the approaches.
3. Model plausible direct, split and defended responses with shared flight speed, release distance and impact delay. Use recovered coordinates, public opening capabilities, recent observed traffic and own losses only. Compare crossing times and interceptor reach before release, shared exposure and incoming payloads. Account for both sides' already released ordnance, recovery at forward fields and possible mutual destruction. Keep timing and defense credit separate from the existing aggregate risk estimate to avoid double counting.
4. Rank by likely exclusive finish and exposure to defeat or draw. Use existing utility for close calls and nonterminal value. Require a meaningful improvement to displace the incumbent. Keep fallback, intent, selected effects and private trace consistent. Record why a change occurred and bounded work. No live opponent orders, evaluation fixtures, future rolls or privileged match data enter planning.
5. Test distinct routes, an undefended finish, an urgent strike race, timely versus late interception, simultaneous release, weak or stale evidence, deterministic bounds, legal recovery and information isolation. Exercise actual engine outcomes and preserve existing endgame and parity checks. Add no special cases for the benchmark maps.

## Acceptance and measurement

- The implementation agent owns the CPU modules and focused tests. The primary agent owns the benchmark, independent verification, gameplay documentation and final integration.
- Verify on the locked 12-map development set against the existing raw rows. Compare all 60 attacking games and 12 controls per tier, transitions, missed releases, one-round changes and timing. Confirm Easy and Medium behavior and check the worker deadline. Run tests and build headlessly. Leave holdouts untouched.
- Treat improved Hard wins without increased losses as the desired direction. Report neutral or adverse outcomes. Any regression needs investigation before keeping a behavior change. The replay subset diagnoses available options and cannot establish a general win-rate gain.

## Implementation handoff

The implementation subagent built the bounded [package shortlist](../../src/game/cpu/strikeRace.ts) and generated-order coverage. The primary agent integrated the [response comparison](../../src/game/cpu/strikeForecast.ts) into final Plan selection, refined route diversity and patrol timing, added [race tests](../../src/game/cpu/strikeForecast.test.ts), and ran the [matched evaluation](OPPONENT_AWARE_STRIKE_RESULTS.md).
