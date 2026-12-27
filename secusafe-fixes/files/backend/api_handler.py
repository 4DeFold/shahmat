import json
import os
import time
from collections import defaultdict, deque
from http.server import BaseHTTPRequestHandler
from urllib.parse import quote, urlsplit

if __package__:
    from .analysis.risk import analyze_records
    from .analysis.graph import layout
else:
    from analysis.risk import analyze_records
    from analysis.graph import layout

MAX_BODY = 4 * 1024 * 1024
# Local time zone for the night feature. Aware timestamps are converted to UTC by
# default, which shifts "night" by the offset; set SECUSAFE_TIMEZONE=Asia/Almaty.
TIMEZONE = os.environ.get('SECUSAFE_TIMEZONE') or None
# Requests per minute per client address; 0 disables the limiter.
RATE_LIMIT = int(os.environ.get('SECUSAFE_RATE_LIMIT', '60'))
RATE_WINDOW = 60.0
_buckets = defaultdict(deque)


class ApiHandler(BaseHTTPRequestHandler):
    def reply(self, status, data, mime='application/json', headers=None):
        if not isinstance(data, bytes):
            data = json.dumps(data, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header('Content-Type', mime + '; charset=utf-8')
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        for name, value in (headers or {}).items():
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *args):
        # URLs can contain account and transaction IDs.
        pass

    def allow(self, address):
        if RATE_LIMIT <= 0:
            return True
        now = time.monotonic()
        bucket = _buckets[address]
        while bucket and now - bucket[0] > RATE_WINDOW:
            bucket.popleft()
        if len(bucket) >= RATE_LIMIT:
            return False
        bucket.append(now)
        if len(_buckets) > 4096:
            for key in [key for key, value in _buckets.items() if not value]:
                del _buckets[key]
        return True

    def do_POST(self):
        path = urlsplit(self.path).path
        if path not in ('/api/risk', '/api/layout') or path != getattr(self, 'route', path):
            return self.reply(404, {})
        host = self.headers.get('Host')
        origin = self.headers.get('Origin')
        if not host or (origin and origin not in (f'https://{host}', f'http://{host}')):
            return self.reply(403, {})
        if self.headers.get_content_type() != 'application/json':
            return self.reply(415, {})
        if not self.allow(getattr(self, 'client_address', ('unknown', 0))[0]):
            return self.reply(429, {'error': 'Слишком много запросов. Повторите через минуту.'},
                              headers={'Retry-After': '60'})
        headers = {}
        try:
            size = int(self.headers.get('Content-Length', 0))
            if not 0 < size <= MAX_BODY:
                return self.reply(413, {'error': 'Недопустимый размер данных.'})
            payload = json.loads(self.rfile.read(size))
            if not isinstance(payload, list) or not payload:
                raise ValueError('Нет данных для анализа.')
            if path == '/api/layout':
                if not all(isinstance(e, list) and len(e) == 2 and
                           all(type(i) is int and i >= 0 for i in e) for e in payload):
                    raise ValueError('Некорректные связи.')
                if len({i for e in payload for i in e}) > 1500:
                    raise ValueError('Граф превышает 1500 счетов.')
                result = layout(payload)
            else:
                result, meta = analyze_records(payload, timezone=TIMEZONE)
                warnings = meta.get('warnings', [])
                if warnings:
                    headers['X-Secusafe-Warnings'] = quote(json.dumps(warnings, ensure_ascii=False))[:3800]
                headers['X-Secusafe-Ml-Reliable'] = '1' if meta.get('ml_reliable') else '0'
                headers['X-Secusafe-Calibration'] = str(meta.get('calibration', ''))
        except ValueError as exc:
            msg = str(exc)
            for source, target in [
                ('Duplicate transaction_id values:', 'Повторяются номера операций:'),
                ('Unparseable timestamp for:', 'Некорректная дата операции:'),
                ('amount must be', 'Проверьте положительную сумму.'),
                ('sender_account_age_days must be', 'Проверьте возраст счёта отправителя.'),
                ('Do not mix timestamps', 'Используйте единый формат часового пояса.'),
            ]:
                if msg.startswith(source):
                    msg = target + (msg[len(source):] if source.endswith(':') else '')
                    break
            return self.reply(422, {'error': msg[:400]})
        except Exception:
            return self.reply(500, {'error': 'Ошибка расчёта риска.'})
        self.reply(200, result, headers=headers)
