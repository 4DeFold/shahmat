import csv
import unittest
from pathlib import Path
from analysis.risk import analyze, LABELS, FEATURE_NAMES


class RiskIntegration(unittest.TestCase):
    def setUp(self):
        with (Path(__file__).with_name('example.csv')).open(encoding='utf-8-sig') as f:
            self.rows = list(csv.reader(f))[1:]

    def test_results(self):
        self.assertEqual(set(FEATURE_NAMES), set(LABELS))
        results = analyze(self.rows)
        self.assertEqual(set(results), {row[0] for row in self.rows})
        for item in results.values():
            self.assertIn(item['score'], range(101))
            # The example file has fewer rows than ml.min_rows, so the ML half is off
            # and the hybrid score falls back to the rules.
            self.assertEqual(item['ml'], 0)
            self.assertEqual(item['score'], item['rules'])
            self.assertIn(item['ml'], range(101))
            self.assertLessEqual(len(item['reasons']), 3)
            self.assertIn(item['level'], ['Низкий','Средний','Высокий','Критический'])
        self.assertTrue(results['EX001']['reasons'])

    def test_duplicates(self):
        with self.assertRaisesRegex(ValueError, 'Duplicate'):
            analyze(self.rows * 2)

    def test_no_external_score(self):
        with self.assertRaises(ValueError):
            analyze([self.rows[0] + ['100']])
