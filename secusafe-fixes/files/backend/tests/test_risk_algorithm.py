import importlib.util
import subprocess
import sys
import tempfile
import unittest
from datetime import datetime, timedelta
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1] / 'analysis'
sys.path.insert(0, str(ROOT))
from risk_algorithm import FEATURE_NAMES, REQUIRED_COLUMNS, RiskEngine, load_transactions, validate_transactions


BASE = datetime(2026, 11, 1, 10, 0, 0)


def row(identifier, sender='A', receiver='B', amount=1000, minute=0, channel='card', city='Алматы', age=500):
    return {
        'transaction_id': identifier, 'timestamp': (BASE + timedelta(minutes=minute)).isoformat(sep=' '),
        'sender_account': sender, 'receiver_account': receiver, 'amount': amount, 'channel': channel,
        'city': city, 'sender_account_age_days': age,
    }


def frame(rows):
    return pd.DataFrame(rows, columns=REQUIRED_COLUMNS)


def indexed(result):
    return result.set_index('transaction_id')


class RulesTests(unittest.TestCase):
    def setUp(self):
        self.engine = RiskEngine()

    def test_output_order_levels_and_all_features(self):
        data = frame([row('Z'), row('A', sender='X', receiver='Y', minute=10)])
        output = self.engine.score(data)
        self.assertEqual(list(output.columns), ['transaction_id', 'risk_score', 'risk_level'])
        self.assertEqual(output.transaction_id.tolist(), ['Z', 'A'])
        self.assertTrue(output.risk_score.between(0, 100).all())
        self.assertTrue(pd.api.types.is_integer_dtype(output.risk_score))
        self.assertEqual(output.risk_level.tolist(), ['low', 'low'])
        explained = self.engine.score(data, explain=True)
        self.assertEqual(len(FEATURE_NAMES), 24)
        self.assertEqual(list(explained.columns[7:]), FEATURE_NAMES)
        self.assertEqual(len(explained.columns), 31)
        self.assertIn('group_adjustment', explained.columns)
        self.assertIn('families_fired', explained.columns)
        self.assertEqual(list(self.engine.score(data, include_level=False).columns), ['transaction_id', 'risk_score'])

    def test_timestamp_coincidence_and_weak_threshold(self):
        data = frame([row('one', 'A', 'B', 2500, 0, 'mobile'), row('two', 'X', 'Y', 2800, 0, 'mobile', 'Шымкент'), row('threshold', 'Q', 'R', 49900, 60)])
        output = indexed(self.engine.score(data, explain=True))
        self.assertEqual(output.loc['one', 'f24_timestamp_coincidence'], 0)
        self.assertEqual(output.loc['two', 'f24_timestamp_coincidence'], 0)
        self.assertEqual(output.loc['one', 'risk_level'], 'low')
        self.assertEqual(output.loc['two', 'risk_level'], 'low')
        self.assertGreater(output.loc['threshold', 'f07_threshold_structuring'], 0)
        self.assertLess(output.loc['threshold', 'f07_threshold_structuring'], 10)
        self.assertEqual(output.loc['threshold', 'risk_level'], 'low')

    def test_threshold_series(self):
        data = frame([row('a', 'S', 'R', 49700, 0), row('b', 'S', 'R', 49800, 20), row('c', 'S', 'R', 49900, 40)])
        output = indexed(self.engine.score(data, explain=True))
        self.assertTrue((output.f07_threshold_structuring > 40).all())
        self.assertTrue((output.f18_repeated_pair > 0).all())
        self.assertTrue((output.risk_score >= 60).all())

    def test_fan_out_night(self):
        data = frame([row(str(i), 'S', f'R{i}', 10000, i * 3, 'web', 'Алматы', 500) for i in range(5)])
        data['timestamp'] = [f'2026-11-01 01:{i*3:02d}:00' for i in range(5)]
        output = indexed(self.engine.score(data, explain=True))
        for feature in ['f02_night', 'f03_rapid_series', 'f10_fan_out', 'f11_homogeneous_channel']:
            self.assertTrue((output[feature] > 0).all(), feature)

    def test_fixed_second_equal_incoming(self):
        data = frame([row(str(i), f'S{i}', 'H', 5000, i * 3, 'mobile') for i in range(10)])
        data['timestamp'] = [f'2026-11-01 10:{i*3:02d}:37' for i in range(10)]
        # Decoy rows with other seconds, so a fixed second is actually unusual here.
        decoys = frame([row(f'd{i}', f'D{i}', f'G{i}', 5000, 200 + i * 3, 'mobile') for i in range(30)])
        decoys['timestamp'] = [f'2026-11-01 14:{i % 60:02d}:{(i * 7) % 60:02d}' for i in range(30)]
        data = pd.concat([data, decoys], ignore_index=True)
        output = indexed(self.engine.score(data, explain=True))
        pattern = output.loc[[str(i) for i in range(10)]]
        self.assertTrue((pattern.f08_fixed_second_channel >= 30).all())
        self.assertTrue((pattern.f09_equal_incoming_amount >= 30).all())
        self.assertTrue((pattern.f06_incoming_diversity > 0).all())

    def test_chain_and_contextual_timestamp(self):
        data = frame([
            row('a', 'A', 'B', 200000, 0, 'card', 'Алматы', 500),
            row('b', 'B', 'C', 195000, 0, 'card', 'Астана', 12),
            row('c', 'C', 'D', 190000, 10, 'card', 'Шымкент', 10),
            row('d', 'D', 'E', 185000, 20, 'atm', 'Алматы', 8),
        ])
        output = indexed(self.engine.score(data, explain=True))
        for feature in ['f05_transit', 'f12_chain', 'f13_gradual_decrease', 'f20_network_geography']:
            self.assertTrue((output[feature] > 0).all(), feature)
        self.assertGreater(output.loc['d', 'f21_atm_terminal'], 0)
        self.assertGreater(output.loc['b', 'f04_new_account_transit'], 0)
        self.assertEqual(output.loc['a', 'f24_timestamp_coincidence'], 1)
        self.assertEqual(output.loc['b', 'f24_timestamp_coincidence'], 1)
        self.assertEqual(output.loc['c', 'f24_timestamp_coincidence'], 0)

    def test_cycle_is_independent_of_input_order(self):
        data = frame([
            row('a', 'A', 'B', 100000, 0), row('b', 'B', 'C', 98000, 10), row('c', 'C', 'A', 96000, 20),
        ])
        expected = indexed(self.engine.score(data, explain=True)).sort_index()
        shuffled = data.iloc[[2, 0, 1]].reset_index(drop=True)
        actual = indexed(self.engine.score(shuffled, explain=True)).sort_index()
        pd.testing.assert_frame_equal(actual, expected)
        self.assertTrue((actual.f14_cycle > 0).all())
        self.assertTrue((actual.f05_transit > 0).all())

    def test_split_and_merge(self):
        data = frame([
            row('source', 'A', 'H', 900000, 0),
            row('split1', 'H', 'B', 300000, 5), row('split2', 'H', 'C', 290000, 6), row('split3', 'H', 'D', 280000, 7),
            row('merge1', 'B', 'M', 291000, 20), row('merge2', 'C', 'M', 281000, 21), row('merge3', 'D', 'M', 271000, 22),
        ])
        output = indexed(self.engine.score(data, explain=True))
        self.assertTrue((output.loc[['source', 'split1', 'split2', 'split3'], 'f15_split'] > 0).all())
        self.assertTrue((output.loc[['merge1', 'merge2', 'merge3'], 'f16_merge'] > 0).all())

    def test_accumulation_concentration_and_long_repetition(self):
        data = frame([
            row('in1', 'S1', 'H', 200000, 0), row('in2', 'S2', 'H', 200000, 60), row('in3', 'S3', 'H', 200000, 120),
            row('c1', 'S', 'R', 1000, 0), row('c2', 'S', 'R', 1000, 1440 * 7), row('c3', 'S', 'R', 1000, 1440 * 14), row('c4', 'S', 'R', 1000, 1440 * 21),
        ])
        output = indexed(self.engine.score(data, explain=True))
        self.assertTrue((output.loc[['in1', 'in2', 'in3'], 'f17_accumulation'] > 0).all())
        self.assertTrue((output.loc[['c1', 'c2', 'c3', 'c4'], 'f23_sender_concentration'] > 0).all())
        self.assertTrue((output.loc[['c1', 'c2', 'c3', 'c4'], 'f18_repeated_pair'] > 0).all())
        self.assertTrue((output.loc[['c1', 'c2', 'c3', 'c4'], 'risk_score'] < 30).all())

    def test_city_switch_looks_beyond_last_three(self):
        data = frame([row('old', 'A', 'R0', 1000, 0, city='Алматы')] + [row(str(i), 'A', f'R{i}', 1000, 10+i, city='Астана') for i in range(1, 5)])
        output = indexed(self.engine.score(data, explain=True))
        self.assertGreater(output.loc['old', 'f19_city_switch'], 0)
        self.assertGreater(output.loc['4', 'f19_city_switch'], 0)

    def test_short_history_large_amount_and_feature_caps(self):
        data = frame([row('large', 'A', 'B', 4200000), row('small', 'X', 'Y', 1000, 60)])
        output = indexed(self.engine.score(data, explain=True))
        self.assertGreater(output.loc['large', 'f01_amount_anomaly'], 100)
        self.assertGreater(output.loc['large', 'f22_short_sender_history'], 0)
        # A single amount-only signal is capped by the corroboration ceiling.
        self.assertEqual(output.loc['large', 'risk_score'], 79)
        self.assertEqual(output.loc['large', 'risk_level'], 'high')
        self.assertEqual(output.loc['small', 'f22_short_sender_history'], 0)
        self.assertEqual(output.loc['small', 'risk_level'], 'low')

    def test_config_and_level_boundaries(self):
        engine = RiskEngine({'scoring': {'baseline_enabled': False}, 'feature_multipliers': {'f02_night': 0}})
        data = frame([row('night', 'A', 'B', 1000)])
        data['timestamp'] = '2026-11-01 02:00:00'
        output = indexed(engine.score(data, explain=True))
        self.assertEqual(output.loc['night', 'f02_night'], 0)
        self.assertEqual(output.loc['night', 'risk_score'], 0)
        self.assertEqual([engine.level(i) for i in [0, 29, 30, 59, 60, 79, 80, 100]], ['low', 'low', 'medium', 'medium', 'high', 'high', 'critical', 'critical'])
        with self.assertRaises(ValueError):
            RiskEngine({'feature_multipliers': {'typo': 1}})

    def test_validation_and_timezone(self):
        data = frame([row('x', '001', 'NA', 1000), row('y', '002', '003', 2000, 10)])
        data.loc[0, 'channel'] = ''
        data.loc[0, 'city'] = ''
        data['sender_account_age_days'] = data.sender_account_age_days.astype('string')
        data.loc[0, 'sender_account_age_days'] = ''
        result = validate_transactions(data, timezone='Asia/Almaty')
        self.assertEqual(result.loc[0, 'sender_account'], '001')
        self.assertEqual(result.loc[0, 'receiver_account'], 'NA')
        self.assertTrue(pd.isna(result.loc[0, 'channel']))
        self.assertTrue(pd.isna(result.loc[0, 'city']))
        self.assertTrue(pd.isna(result.loc[0, 'sender_account_age_days']))
        self.assertEqual(result.timestamp.dt.hour.tolist(), [10, 10])
        for invalid in [frame([row('same'), row('same')]), frame([row('x', amount=-1)]), frame([row('x', age=-1)])]:
            with self.assertRaises(ValueError):
                validate_transactions(invalid)
        data = frame([row('a'), row('b', minute=10)])
        data['timestamp'] = ['2026-11-01T10:00:00+05:00', '2026-11-01T11:00:00+06:00']
        utc = validate_transactions(data)
        self.assertEqual(utc.timestamp.dt.hour.tolist(), [5, 5])
        local = validate_transactions(data, timezone='Asia/Almaty')
        self.assertEqual(local.timestamp.dt.hour.tolist(), [10, 10])
        data.loc[1, 'timestamp'] = '2026-11-01 11:00:00'
        with self.assertRaises(ValueError):
            validate_transactions(data)

    def test_csv_preserves_text_ids_and_cli(self):
        with tempfile.TemporaryDirectory() as directory:
            directory = Path(directory)
            source = directory / 'input.csv'
            target = directory / 'output.csv'
            frame([row('0001', '001', 'NA', 1000), row('0002', '002', '003', 2000, 10)]).to_csv(source, index=False)
            loaded = load_transactions(str(source))
            self.assertEqual(loaded.transaction_id.tolist(), ['0001', '0002'])
            self.assertEqual(loaded.sender_account.tolist(), ['001', '002'])
            self.assertEqual(loaded.receiver_account.tolist(), ['NA', '003'])
            proc = subprocess.run([sys.executable, str(ROOT / 'risk_algorithm.py'), str(source), '-o', str(target)], capture_output=True, text=True)
            self.assertEqual(proc.returncode, 0, proc.stderr)
            self.assertEqual(list(pd.read_csv(target).columns), ['transaction_id', 'risk_score', 'risk_level'])
            proc = subprocess.run([sys.executable, str(ROOT / 'risk_algorithm.py'), str(source), '-o', '-', '--no-level'], capture_output=True, text=True)
            self.assertEqual(proc.returncode, 0, proc.stderr)
            self.assertEqual(proc.stdout.splitlines()[0], 'transaction_id,risk_score')
            proc = subprocess.run([sys.executable, str(ROOT / 'risk_algorithm.py'), str(source), '-o', str(source)], capture_output=True, text=True)
            self.assertNotEqual(proc.returncode, 0)
            self.assertIn('refusing to overwrite', proc.stderr)


class MLTests(unittest.TestCase):
    @unittest.skipUnless(importlib.util.find_spec('sklearn'), 'scikit-learn is optional')
    def test_tied_anomalies_do_not_get_high_risk(self):
        data = frame([row(str(i), f'S{i}', f'R{i}', 1000, i * 1440) for i in range(25)])
        engine = RiskEngine({'ml': {'n_estimators': 32, 'max_samples': 16}})
        result = engine.score(data, method='isolation-forest', explain=True)
        self.assertTrue((result.risk_score == 0).all())
        self.assertTrue((result.ml_score == 0).all())
        self.assertTrue((result.risk_level == 'low').all())
        self.assertTrue(np.isfinite(result.isolation_forest_anomaly).all())

    @unittest.skipUnless(importlib.util.find_spec('sklearn'), 'scikit-learn is optional')
    def test_hybrid_seed_and_small_batch(self):
        data = frame([row('normal', 'A', 'B', 1000), row('large', 'X', 'Y', 4200000, 60)])
        engine = RiskEngine({'ml': {'n_estimators': 32, 'max_samples': 16, 'random_state': 42}})
        first = engine.score(data, method='hybrid', explain=True)
        second = engine.score(data, method='hybrid', explain=True)
        pd.testing.assert_frame_equal(first, second)
        self.assertTrue(first.risk_score.between(0, 100).all())
        # Two rows are below ml.min_rows: the ML half is off and the hybrid equals the rules.
        self.assertTrue((first.ml_score == 0).all())
        self.assertTrue((first.ml_reliable == 0).all())
        self.assertTrue((first.risk_score == first.rule_score).all())
        self.assertTrue(engine.last_meta['warnings'])
        single = engine.score(data.iloc[[0]], method='isolation-forest')
        self.assertEqual(single.risk_score.tolist(), [0])


if __name__ == '__main__':
    unittest.main()
