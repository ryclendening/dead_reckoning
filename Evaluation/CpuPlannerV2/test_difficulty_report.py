import json
from contextlib import redirect_stdout
from io import StringIO
from itertools import product
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from difficulty_report import ATTACKERS, CONTROL, TIERS, interval, load_runs, report


def fixture(seed):
    turn = dict(cpuKnows=False, tasks="[]", cpu=dict(ordered=0, released=0, bombs=0),
                player=dict(ordered=0, released=0), staged=0)
    rows = [dict(seed=seed, policy=p, difficulty=t, probes=[], rounds=[turn],
                 terrain='islands', outcome='deadline')
            for p, t in product((*ATTACKERS, CONTROL), TIERS)]
    return dict(protocol='locked-ladder-v1', candidate='game', harness='harness', seeds=[seed], rows=rows)


class Comparison(unittest.TestCase):
    def load(self, *runs):
        with TemporaryDirectory() as folder:
            paths = []
            for i, run in enumerate(runs):
                path = Path(folder) / str(i)
                path.write_text(json.dumps(run))
                paths.append(path)
            return load_runs(paths)

    def test_pairing_and_controls(self):
        data = fixture(3)
        for row in data['rows']:
            if row['policy'] == CONTROL:
                row['outcome'] = 'home-base-destroyed'
            elif row['difficulty'] == 'hard':
                row['outcome'] = 'mutual-destruction'
            elif row['difficulty'] == 'medium':
                row['outcome'] = 'enemy-base-destroyed'
        data['rows'].reverse()
        output = StringIO()
        with redirect_stdout(output):
            report(*self.load(data))
        self.assertIn('| hard | 0/0/5 | 0.0% | 50.0% | 0 | 0 | 0/0/0 | 1/0/0 |', output.getvalue())
        self.assertIn('| hard − medium | wins | +0.0 | insufficient seeds | 0 | 0 | 5 |', output.getvalue())
        self.assertIn('| hard − medium | score | +50.0 | insufficient seeds | 5 | 0 | 0 |', output.getvalue())

    def test_rejects_incomplete_duplicate_or_incompatible_batches(self):
        data = fixture(3)
        with self.assertRaises(ValueError):
            self.load(data, data)
        for key in ['candidate', 'harness', 'protocol']:
            with self.assertRaises(ValueError):
                self.load(data, {**fixture(11), key: 'other'})
        data['rows'].pop()
        with self.assertRaises(ValueError):
            self.load(data)
        data['rows'].append(data['rows'][0])
        with self.assertRaises(ValueError):
            self.load(data)

    def test_seed_resampling_retains_map_variance(self):
        self.assertEqual(interval([100, -100]), '[-100.0, +100.0]')
        self.assertEqual(interval([20] * 12), '[+20.0, +20.0]')

    def test_compares_only_matched_predecision_states(self):
        data = fixture(3)
        medium = data['rows'][1]
        turn = dict(medium['rounds'][0], cpuKnows=True, tasks='strike', orders='direct',
                    packages=10, damage=40, taken=0)
        medium['rounds'].append(turn)
        with self.assertRaises(ValueError):
            self.load(data)
        medium['probes'].append(dict(round=2, easy=dict(turn, tasks='defend', damage=0),
                                     hard=dict(turn, orders='flank', packages=12)))
        output = StringIO()
        with redirect_stdout(output):
            report(*self.load(data))
        self.assertIn('| hard − medium | 1 | 1 | 0 | 1 | 0 | 0 |', output.getvalue())
        self.assertIn('| medium − easy | 1 | 0 | 1 | 0 | 0 | 1 |', output.getvalue())


if __name__ == '__main__':
    unittest.main()
