import io
import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from api.layout import handler as Layout
from api.risk import handler as Risk


class FunctionTests(unittest.TestCase):
    def post(self, cls, payload, origin='https://demo.vercel.app'):
        body = json.dumps(payload).encode()
        fn = cls.__new__(cls)
        fn.path = cls.route
        from email.message import Message
        fn.headers = Message()
        fn.headers['Content-Type'] = 'application/json'
        fn.headers['Content-Length'] = str(len(body))
        fn.headers['Host'] = 'demo.vercel.app'
        fn.headers['Origin'] = origin
        fn.rfile = io.BytesIO(body)
        result = []
        fn.reply = lambda status, data, mime='application/json', headers=None: result.extend([status, data])
        fn.do_POST()
        return result

    def test_layout(self):
        code, data = self.post(Layout, [[0, 1], [1, 2]])
        self.assertEqual(code, 200)
        self.assertEqual(len(data['spring']), 3)

    def test_risk(self):
        code, data = self.post(Risk, [['T1', '2026-11-01 12:00:00', 'A', 'B', '2000', 'web', 'City', '10']])
        self.assertEqual(code, 200)
        self.assertIn('ml', data['T1'])

    def test_errors(self):
        self.assertEqual(self.post(Layout, [['a', 2]])[0], 422)
        self.assertEqual(self.post(Risk, [], 'https://other.example')[0], 403)
