import pandas as pd
from . import RiskEngine, REQUIRED_COLUMNS, FEATURE_NAMES

LEVELS = {'low': 'Низкий', 'medium': 'Средний', 'high': 'Высокий', 'critical': 'Критический'}
LABELS = {
    'f01_amount_anomaly': 'Размер перевода выделяется по сумме или относительно истории отправителя',
    'f02_night': 'Операция проведена ночью',
    'f03_rapid_series': 'Несколько переводов подряд от одного отправителя',
    'f04_new_account_transit': 'Деньги прошли через недавно открытый счёт',
    'f05_transit': 'За поступлением быстро последовал перевод сопоставимой суммы',
    'f06_incoming_diversity': 'Поступления от разных отправителей за короткое время',
    'f07_threshold_structuring': 'Сумма близка к порогу, который проверяет модель',
    'f08_fixed_second_channel': 'Время операций повторяется до секунды в одном канале',
    'f09_equal_incoming_amount': 'Одинаковые суммы от разных отправителей',
    'f10_fan_out': 'Быстрые переводы нескольким получателям',
    'f11_homogeneous_channel': 'Один канал используется во всей серии',
    'f12_chain': 'Операция входит в цепочку переводов',
    'f13_gradual_decrease': 'Суммы в цепочке постепенно уменьшаются',
    'f14_cycle': 'Цепочка переводов возвращается к исходному счёту',
    'f15_split': 'Поступление разделено между несколькими получателями',
    'f16_merge': 'Несколько крупных переводов сходятся на одном счёте',
    'f17_accumulation': 'В файле видны крупные поступления без сопоставимых расходов',
    'f18_repeated_pair': 'Повторные переводы между этими счетами',
    'f19_city_switch': 'За короткое время у отправителя изменился город операции',
    'f20_network_geography': 'В связанных переводах участвуют разные города',
    'f21_atm_terminal': 'Крупная операция через банкомат в конце цепочки',
    'f22_short_sender_history': 'В файле мало операций отправителя при крупном переводе',
    'f23_sender_concentration': 'Основная часть поступлений от одного отправителя',
    'f24_timestamp_coincidence': 'Время связанных операций совпадает',
}
# A reason is only shown when the feature contributes at least this many points.
REASON_MIN_POINTS = 2.0


def analyze_records(records, timezone=None, config=None):
    """Score records and return (per-transaction analysis, diagnostics)."""
    if not isinstance(records, list) or not all(
        isinstance(row, list) and len(row) == len(REQUIRED_COLUMNS)
        and all(isinstance(v, str) for v in row) for row in records
    ):
        raise ValueError('Ожидаются восемь полей в каждой строке.')
    frame = pd.DataFrame(records, columns=REQUIRED_COLUMNS)
    engine = RiskEngine(config)
    result = engine.score(frame, method='hybrid', explain=True, timezone=timezone)
    analysis = {}
    for entry in result.to_dict('records'):
        strongest = sorted(FEATURE_NAMES, key=entry.get, reverse=True)
        reasons = [LABELS[name] for name in strongest
                   if entry[name] >= REASON_MIN_POINTS][:3]
        analysis[entry['transaction_id']] = {
            'score': entry['risk_score'],
            'rules': entry['rule_score'],
            'ml': entry['ml_score'],
            'level': LEVELS[entry['risk_level']],
            'reasons': reasons,
        }
    return analysis, engine.last_meta


def analyze(records, timezone=None, config=None):
    return analyze_records(records, timezone=timezone, config=config)[0]
