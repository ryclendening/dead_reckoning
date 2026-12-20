# Locked-order CPU difficulty results

Game `5c3bab5fbf17ca0d80a0463dee2b650d85c11b5b0510329f0196ea51311846f9`

Harness `246a9c6c0e4f391cd3769270bc9ff3d776befc9af13d5abe7498ecb567bd8819`

12 development seeds, 60 attacking games per tier. W/L/D uses the CPU perspective. Draws earn half a point only in score.

| Tier | W/L/D | Wins | Score | Opponent ordered | Opponent released | W/L/D when ordered | Control W/L/D |
|---|---|---|---|---|---|---|---|
| easy | 28/29/3 | 46.7% | 49.2% | 50 | 48 | 19/29/2 | 12/0/0 |
| medium | 33/25/2 | 55.0% | 56.7% | 50 | 49 | 23/25/2 | 12/0/0 |
| hard | 33/25/2 | 55.0% | 56.7% | 51 | 50 | 24/25/2 | 12/0/0 |

## Opening decisions and discovery

| Tier | Distinct first assignments | Base known by R2 | Known W/L/D | Unknown W/L/D |
|---|---|---|---|---|
| easy | 1 | 43 | 26/15/2 | 2/14/1 |
| medium | 1 | 46 | 30/14/2 | 3/11/0 |
| hard | 1 | 43 | 31/11/1 | 2/14/1 |

## Paired differences in percentage points

Approximate 95% percentile intervals resample whole seeds 10,000 times. Better, worse and tied count matched games under each metric.

| Comparison | Metric | Delta | Interval | Better | Worse | Tied |
|---|---|---|---|---|---|---|
| medium − easy | wins | +8.3 | [-11.7, +31.7] | 13 | 8 | 39 |
| medium − easy | score | +7.5 | [-10.8, +29.2] | 13 | 8 | 39 |
| hard − medium | wins | +0.0 | [-5.0, +5.0] | 1 | 1 | 58 |
| hard − medium | score | +0.0 | [-3.3, +4.2] | 1 | 2 | 57 |
| hard − easy | wins | +8.3 | [-10.0, +30.0] | 13 | 8 | 39 |
| hard − easy | score | +7.5 | [-10.0, +29.2] | 13 | 8 | 39 |

## Plan replay on Medium states with a confirmed target

| Comparison | Rounds | More packages | Assignment changed | Geometry only | Same orders | Base damage changed |
|---|---|---|---|---|---|---|
| medium − easy | 123 | 17 | 18 | 88 | 17 | 17 |
| hard − medium | 123 | 121 | 10 | 27 | 86 | 8 |
| hard − easy | 123 | 119 | 20 | 78 | 25 | 10 |

More packages counts rounds where the higher tier evaluated more packages. Damage changed if either base lost a different amount that round.

## Campaign diagnostics against attacking scripts

| Tier | Base orders | Releases | Bombs | Forecast lethal | Actually lethal | Exclusive wins | Player FOB landings |
|---|---|---|---|---|---|---|---|
| easy | 157 | 125 | 0 | 38 | 20 | 20 | 18 |
| medium | 156 | 132 | 0 | 48 | 34 | 33 | 19 |
| hard | 149 | 128 | 0 | 44 | 33 | 32 | 18 |

Forecast lethal means the selected attack estimated at least the actual remaining target HP. The next table restricts those rounds to simultaneous enemy base orders.

| Tier | Contested forecasts | No release | No release and home destroyed | Exclusive wins |
|---|---|---|---|---|
| easy | 26 | 15 | 15 | 11 |
| medium | 36 | 11 | 10 | 23 |
| hard | 34 | 10 | 10 | 23 |

## Outcomes by script and layout

| Script | easy | medium | hard |
|---|---|---|---|
| direct-rush | 5/6/1 | 8/4/0 | 8/4/0 |
| flank | 9/3/0 | 7/4/1 | 8/4/0 |
| recon-strike | 4/8/0 | 4/8/0 | 4/8/0 |
| heavy-sam | 5/6/1 | 6/5/1 | 5/5/2 |
| forward-fob | 5/6/1 | 8/4/0 | 8/4/0 |

forward-fob and direct-rush produced the same endings on every seed and tier.

Each cell lists Easy, Medium and Hard in order. M denotes mutual destruction and D a deadline.

| Seed | Terrain | direct-rush | flank | recon-strike | heavy-sam | forward-fob | recon-denial |
|---|---|---|---|---|---|---|---|
| 3 | coast | LLL | LLW | WLL | WMM | LLL | WWW |
| 11 | islands | MWW | WWW | LLL | LLL | MWW | WWW |
| 29 | islands | WLL | WWW | LLL | LLL | WLL | WWW |
| 47 | islands | WWW | WWW | WWW | WWW | WWW | WWW |
| 71 | islands | WWW | WWW | WLL | WWW | WWW | WWW |
| 89 | islands | LWW | WLL | LLL | DWD | LWW | WWW |
| 103 | highlands | WWW | WWW | LLL | LLL | WWW | WWW |
| 127 | highlands | WWW | WWW | WWW | WWW | WWW | WWW |
| 151 | highlands | LLL | WML | LLL | LLL | LLL | WWW |
| 173 | islands | LLL | LLL | LLL | LLL | LLL | WWW |
| 197 | islands | LWW | LWW | LWW | LWW | LWW | WWW |
| 229 | highlands | LWW | WLL | LWW | WWW | LWW | WWW |
