"""Regression tests for the 1.1.0 calibration, corroboration and artefact fixes."""
import random
import unittest
from datetime import datetime, timedelta
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1] / 'analysis'
import sys
sys.path.insert(0, str(ROOT))
from risk_algorithm import (FEATURE_CAPS, FEATURE_FAMILIES, FEATURE_NAMES, DEFAULT_CONFIG,
                            RiskEngine, validate_transactions)

BASE = datetime(2026, 10, 5, 10, 0, 0)


def boring(rows=300, seconds=True, seed=11):
    """Ordinary retail traffic: business hours, habitual channel/city, ordinary amounts."""
    random.seed(seed)
    accounts = [f'ACC{i:03d}' for i in range(30)]
    channel = {a: random.choice(['mobile', 'web', 'pos']) for a in accounts}
    city = {a: random.choice(['Almaty', 'Astana', 'Shymkent']) for a in accounts}
    age = {a: random.randint(200, 3000) for a in accounts}
    data = []
    for k in range(rows):
        sender = random.choice(accounts)
        receiver = random.choice([a for a in accounts if a != sender])
        moment = BASE + timedelta(days=random.randint(0, 40), hours=random.randint(0, 8),
                                  minutes=random.randint(0, 59),
                                  seconds=random.randint(0, 59) if seconds else 0)
        amount = round(min(90000, max(1500, random.lognormvariate(9.8, 0.5))), 2)
        data.append({'transaction_id': f'T{k:05d}', 'timestamp': moment.isoformat(sep=' '),
                     'sender_account': sender, 'receiver_account': receiver, 'amount': amount,
                     'channel': channel[sender], 'city': city[sender], 'age': age[sender]})
    frame = pd.DataFrame(data)
    frame['sender_account_age_days'] = frame['age'].astype(str)
    return frame.drop(columns=['age'])


def row(identifier, sender='A', receiver='B', amount=1000, minute=0, channel='card',
        city='Алматы', age=500):
    return {'transaction_id': identifier, 'timestamp': (BASE + timedelta(minutes=minute)).isoformat(sep=' '),
            'sender_account': sender, 'receiver_account': receiver, 'amount': amount, 'channel': channel,
            'city': city, 'sender_account_age_days': age}


def frame(rows):
    return pd.DataFrame(rows)


class CalibrationTests(unittest.TestCase):
    def test_clean_file_does_not_reach_red(self):
        engine = RiskEngine({'ml': {'n_estimators': 128, 'max_samples': 64}})
        result = engine.score(boring(300), method='hybrid', explain=True)
        self.assertLess(int(result.risk_score.max()), 70)
        self.assertLess((result.ml_score >= 70).mean(), 0.05)

    def test_legacy_quantile_calibration_is_still_available(self):
        engine = RiskEngine({'ml': {'calibration': 'quantile', 'n_estimators': 128, 'max_samples': 64}})
        result = engine.score(boring(300), method='isolation-forest', explain=True)
        self.assertGreaterEqual((result.risk_score >= 70).mean(), 0.10)

    def test_minute_precision_does_not_trigger_fixed_second(self):
        data = pd.DataFrame([row(str(i), f'S{i}', 'H', 5000, i * 3, 'mobile') for i in range(12)])
        data['timestamp'] = [f'2026-11-01 10:{i*4:02d}:00' for i in range(12)]
        engine = RiskEngine()
        output = engine.score(data, explain=True)
        self.assertTrue((output.f08_fixed_second_channel == 0).all())
        self.assertTrue(any('f08' in message for message in engine.last_meta['warnings']))

    def test_small_batch_falls_back_to_rules(self):
        engine = RiskEngine({'ml': {'n_estimators': 64, 'max_samples': 32}})
        result = engine.score(boring(12), method='hybrid', explain=True)
        self.assertTrue((result.ml_score == 0).all())
        self.assertTrue((result.ml_reliable == 0).all())
        self.assertTrue((result.risk_score == result.rule_score).all())
        self.assertFalse(engine.last_meta['ml_reliable'])
        self.assertTrue(engine.last_meta['warnings'])


class ScoringTests(unittest.TestCase):
    def test_one_signal_cannot_be_critical(self):
        engine = RiskEngine()
        data = frame([row('large', 'A', 'B', 4200000), row('small', 'X', 'Y', 1000, 60)])
        output = engine.score(data, explain=True).set_index('transaction_id')
        self.assertEqual(int(output.loc['large', 'risk_score']), 79)
        self.assertEqual(output.loc['large', 'risk_level'], 'high')

    def test_two_families_can_be_critical(self):
        engine = RiskEngine()
        data = frame([
            row('a', 'A', 'B', 200000, 0, 'card', 'Алматы', 500),
            row('b', 'B', 'C', 195000, 10, 'card', 'Астана', 12),
            row('c', 'C', 'D', 190000, 20, 'atm', 'Шымкент', 10),
        ])
        output = engine.score(data, explain=True).set_index('transaction_id')
        self.assertGreaterEqual(int(output.loc['b', 'families_fired']), 2)
        self.assertGreaterEqual(int(output.loc['b', 'risk_score']), 80)

    def test_group_caps_limit_correlated_flow(self):
        engine = RiskEngine({'scoring': {'baseline_enabled': False}})
        data = frame([row('x')])
        features = pd.DataFrame([{name: FEATURE_CAPS[name] for name in FEATURE_NAMES}])
        components = engine.rule_components(features, np.zeros(1))
        limit = sum(engine.config['scoring']['group_caps'].values())
        self.assertLessEqual(float(components['raw'][0]), limit)
        self.assertGreater(float(components['adjustment'][0]), 0)
        self.assertEqual(int(components['score'][0]), 100)
        self.assertTrue(len(data) == 1)

    def test_above_threshold_structuring_is_detected(self):
        engine = RiskEngine()
        data = frame([row('a', 'S', 'R', 102000, 0), row('b', 'S', 'R', 101500, 20),
                     row('c', 'S', 'R', 103000, 40)])
        output = engine.score(data, explain=True).set_index('transaction_id')
        self.assertTrue((output.f07_threshold_structuring > 40).all())
        self.assertTrue((output.f18_repeated_pair > 0).all())

    def test_night_uses_requested_timezone(self):
        engine = RiskEngine()
        data = frame([row('night', 'A', 'B', 1000), row('day', 'X', 'Y', 1000, 600)])
        data['timestamp'] = ['2026-11-01T02:00:00+05:00', '2026-11-01T12:00:00+05:00']
        utc = engine.score(data, explain=True).set_index('transaction_id')
        self.assertEqual(utc.loc['night', 'f02_night'], 0)
        local = engine.score(data, explain=True, timezone='Asia/Almaty').set_index('transaction_id')
        self.assertGreater(local.loc['night', 'f02_night'], 0)
        self.assertEqual(local.loc['day', 'f02_night'], 0)

    def test_config_rejects_unknown_groups(self):
        with self.assertRaises(ValueError):
            RiskEngine({'scoring': {'group_caps': {'amount': 10, 'bogus': 1}}})
        with self.assertRaises(ValueError):
            RiskEngine({'ml': {'calibration': 'magic'}})


class MetadataTests(unittest.TestCase):
    def test_warnings_explain_coarse_seconds(self):
        data = frame([row(str(i), f'S{i}', 'H', 5000, i * 3, 'mobile') for i in range(12)])
        data['timestamp'] = [f'2026-11-01 10:{i*4:02d}:00' for i in range(12)]
        engine = RiskEngine()
        engine.score(data, method='hybrid')
        joined = ' '.join(engine.last_meta['warnings'])
        self.assertIn('f08', joined)
        self.assertIn('ML', joined)

    def test_naive_timestamps_produce_a_warning(self):
        engine = RiskEngine()
        engine.score(frame([row('a'), row('b', minute=5)]), method='rules')
        self.assertTrue(any('час' in message.lower() for message in engine.last_meta['warnings']))


if __name__ == '__main__':
    unittest.main()
