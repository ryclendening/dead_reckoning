"""Report matched difficulty differences from one or more locked-ladder runs."""
import argparse
from collections import Counter
from itertools import product
import json
from pathlib import Path
import random
from statistics import mean

TIERS = ('easy', 'medium', 'hard')
ATTACKERS = ('direct-rush', 'flank', 'recon-strike', 'heavy-sam', 'forward-fob')
CONTROL = 'recon-denial'
RESULT = {'home-base-destroyed': 'W', 'enemy-base-destroyed': 'L',
          'mutual-destruction': 'D', 'deadline': 'D'}
SCORE = {'W': 1, 'D': .5, 'L': 0}


def load_runs(paths):
    rows, seeds, hashes = {}, set(), set()
    for path in paths:
        data = json.loads(path.read_text())
        if data['protocol'] != 'locked-ladder-v1':
            raise ValueError('Expected locked-ladder-v1')
        hashes.add((data['candidate'], data['harness']))
        batch = set(data['seeds'])
        if not batch or seeds & batch or len(batch) != len(data['seeds']):
            raise ValueError('Missing or duplicate seed')
        seeds.update(batch)
        expected = set(product(batch, (*ATTACKERS, CONTROL), TIERS))
        for row in data['rows']:
            key = row['seed'], row['policy'], row['difficulty']
            if key not in expected or row['outcome'] not in RESULT or not row['rounds']:
                raise ValueError(f'Unexpected, duplicate or invalid campaign {key}')
            expected.remove(key)
            probes = [i for i, r in enumerate(row['rounds'], 1) if r['cpuKnows']
                      and key[2] == 'medium' and key[1] != CONTROL]
            if [p['round'] for p in row['probes']] != probes:
                raise ValueError(f'Missing or duplicate planning comparison {key}')
            rows[key] = row
        if expected:
            raise ValueError(f'Missing campaigns {sorted(expected)}')
    if len(hashes) != 1:
        raise ValueError('Cannot pool different planners or benchmark versions')
    return rows, sorted(seeds), hashes.pop()


def interval(effects):
    """Each seed carries all its scripts and both tiers into each resample."""
    if len(effects) < 2:
        return 'insufficient seeds'
    rng = random.Random(42)
    draws = sorted(sum(rng.choices(effects, k=len(effects))) / len(effects) for _ in range(10000))
    return f'[{draws[250]:+.1f}, {draws[9749]:+.1f}]'


def wld(results):
    totals = Counter(results)
    return '/'.join(str(totals[key]) for key in 'WLD')


def table(headers, rows):
    print('| ' + ' | '.join(headers) + ' |')
    print('|' + '---|' * len(headers))
    for row in rows:
        print('| ' + ' | '.join(map(str, row)) + ' |')
    print()


def report(rows, seeds, hashes):
    def result(seed, policy, tier):
        return RESULT[rows[seed, policy, tier]['outcome']]

    games = list(product(seeds, ATTACKERS))
    probes = []
    for seed, policy in games:
        m = rows[seed, policy, 'medium']
        for p in m['probes']:
            probes.append({**p, 'medium': m['rounds'][p['round'] - 1]})

    print('# Locked-order CPU difficulty results\n')
    print(f'Game `{hashes[0]}`\n\nHarness `{hashes[1]}`\n')
    print(f'{len(seeds)} development seed{"s" if len(seeds) != 1 else ""}, {len(games)} attacking games per tier. '
          'W/L/D uses the CPU perspective. Draws earn half a point only in score.\n')
    totals = []
    for tier in TIERS:
        runs = [rows[s, p, tier] for s, p in games]
        outcomes = [RESULT[r['outcome']] for r in runs]
        contested = [r for r in runs if any(t['player']['ordered'] for t in r['rounds'])]
        launched = sum(any(t['player']['released'] for t in r['rounds']) for r in runs)
        totals.append([tier, wld(outcomes), f"{outcomes.count('W')/len(runs):.1%}",
                       f'{mean(map(SCORE.get, outcomes)):.1%}', len(contested), launched,
                       wld(RESULT[r['outcome']] for r in contested),
                       wld(result(s, CONTROL, tier) for s in seeds)])
    table(['Tier', 'W/L/D', 'Wins', 'Score', 'Opponent ordered', 'Opponent released',
           'W/L/D when ordered', 'Control W/L/D'], totals)
    print('## Opening decisions and discovery\n')
    openings = []
    for tier in TIERS:
        runs = [rows[s, p, tier] for s, p in games]
        early = [r for r in runs if len(r['rounds']) > 1 and r['rounds'][1]['cpuKnows']]
        late = [r for r in runs if len(r['rounds']) > 1 and not r['rounds'][1]['cpuKnows']]
        openings.append([tier, len({r['rounds'][0]['tasks'] for r in runs}), len(early),
                         wld(RESULT[r['outcome']] for r in early), wld(RESULT[r['outcome']] for r in late)])
    table(['Tier', 'Distinct first assignments', 'Base known by R2', 'Known W/L/D', 'Unknown W/L/D'], openings)

    comparisons, plans = [], []
    for low, high in [('easy', 'medium'), ('medium', 'hard'), ('easy', 'hard')]:
        label = f'{high} − {low}'
        def differences(metric):
            return [metric[result(s, p, high)] - metric[result(s, p, low)] for s, p in games]
        scores = differences(SCORE)
        for name, deltas in [('wins', differences({'W': 1, 'D': 0, 'L': 0})), ('score', scores)]:
            n = len(ATTACKERS)
            effects = [100 * mean(deltas[i:i+n]) for i in range(0, len(deltas), n)]
            comparisons.append([label, name, f'{mean(effects):+.1f}', interval(effects),
                                sum(x > 0 for x in deltas), sum(x < 0 for x in deltas), deltas.count(0)])
        pairs = [(p[low], p[high]) for p in probes]
        same = [(a, b) for a, b in pairs if a['tasks'] == b['tasks']]
        plans.append([label, len(pairs), sum(b['packages'] > a['packages'] for a, b in pairs),
                      len(pairs)-len(same), sum(a['orders'] != b['orders'] for a, b in same),
                      sum(a['orders'] == b['orders'] for a, b in same),
                      sum((a['damage'], a['taken']) != (b['damage'], b['taken']) for a, b in pairs)])
    print('## Paired differences in percentage points\n')
    print('Approximate 95% percentile intervals resample whole seeds 10,000 times. '
          'Better, worse and tied count matched games under each metric.\n')
    table(['Comparison', 'Metric', 'Delta', 'Interval', 'Better', 'Worse', 'Tied'], comparisons)
    print('## Plan replay on Medium states with a confirmed target\n')
    table(['Comparison', 'Rounds', 'More packages', 'Assignment changed', 'Geometry only', 'Same orders', 'Base damage changed'], plans)
    print('More packages counts rounds where the higher tier evaluated more packages. '
          'Damage changed if either base lost a different amount that round.\n')
    print('## Campaign diagnostics against attacking scripts\n')
    diagnostics, races = [], []
    for tier in TIERS:
        turns = [r for s, p in games for r in rows[s, p, tier]['rounds']]
        finish = [r for r in turns if r['cpu']['ordered'] and r['forecast'] >= r['target']]
        contested = [r for r in finish if r['player']['ordered']]
        races.append([tier, len(contested), sum(not r['cpu']['released'] for r in contested),
                      sum(r['taken'] >= r['home'] and not r['cpu']['released'] for r in contested),
                      sum(r['damage'] >= r['target'] and r['taken'] < r['home'] for r in contested)])
        diagnostics.append([tier, sum(r['cpu']['ordered'] for r in turns), sum(r['cpu']['released'] for r in turns),
                            sum(r['cpu']['bombs'] for r in turns), len(finish),
                            sum(r['damage'] >= r['target'] for r in finish),
                            sum(r['damage'] >= r['target'] and r['taken'] < r['home'] for r in finish),
                            sum(r['staged'] for r in turns)])
    table(['Tier', 'Base orders', 'Releases', 'Bombs', 'Forecast lethal', 'Actually lethal', 'Exclusive wins',
           'Player FOB landings'], diagnostics)
    print('Forecast lethal means the selected attack estimated at least the actual remaining target HP. '
          'The next table restricts those rounds to simultaneous enemy base orders.\n')
    table(['Tier', 'Contested forecasts', 'No release', 'No release and home destroyed', 'Exclusive wins'], races)
    print('## Outcomes by script and layout\n')
    table(['Script', *TIERS], [[p, *(wld(result(s, p, t) for s in seeds) for t in TIERS)] for p in ATTACKERS])
    for i, policy in enumerate(ATTACKERS):
        for other in ATTACKERS[:i]:
            if all(rows[s, policy, t]['outcome'] == rows[s, other, t]['outcome'] for s, t in product(seeds, TIERS)):
                print(f'{policy} and {other} produced the same endings on every seed and tier.\n')
    print('Each cell lists Easy, Medium and Hard in order. M denotes mutual destruction and D a deadline.\n')
    def codes(s, p):
        return ''.join('M' if rows[s, p, t]['outcome'] == 'mutual-destruction' else result(s, p, t) for t in TIERS)
    table(['Seed', 'Terrain', *ATTACKERS, CONTROL], [
        [s, rows[s, CONTROL, 'medium']['terrain'], *(codes(s, p) for p in (*ATTACKERS, CONTROL))] for s in seeds])


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('paths', type=Path, nargs='+')
    report(*load_runs(parser.parse_args().paths))
