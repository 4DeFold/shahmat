#!/usr/bin/env python3
"""Reusable transaction risk scoring with 24 explainable features and optional Isolation Forest."""

from __future__ import annotations

import argparse
import bisect
import copy
import io
import json
import math
import sys
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np
import pandas as pd

VERSION = '1.1.0'
REQUIRED_COLUMNS = [
    'transaction_id', 'timestamp', 'sender_account', 'receiver_account', 'amount',
    'channel', 'city', 'sender_account_age_days',
]
FEATURE_NAMES = [
    'f01_amount_anomaly', 'f02_night', 'f03_rapid_series', 'f04_new_account_transit',
    'f05_transit', 'f06_incoming_diversity', 'f07_threshold_structuring',
    'f08_fixed_second_channel', 'f09_equal_incoming_amount', 'f10_fan_out',
    'f11_homogeneous_channel', 'f12_chain', 'f13_gradual_decrease', 'f14_cycle',
    'f15_split', 'f16_merge', 'f17_accumulation', 'f18_repeated_pair',
    'f19_city_switch', 'f20_network_geography', 'f21_atm_terminal',
    'f22_short_sender_history', 'f23_sender_concentration', 'f24_timestamp_coincidence',
]
FEATURE_CAPS = {
    'f01_amount_anomaly': 160, 'f02_night': 10, 'f03_rapid_series': 40,
    'f04_new_account_transit': 18, 'f05_transit': 50, 'f06_incoming_diversity': 26,
    'f07_threshold_structuring': 55, 'f08_fixed_second_channel': 42,
    'f09_equal_incoming_amount': 52, 'f10_fan_out': 34, 'f11_homogeneous_channel': 10,
    'f12_chain': 38, 'f13_gradual_decrease': 22, 'f14_cycle': 45,
    'f15_split': 45, 'f16_merge': 45, 'f17_accumulation': 18,
    'f18_repeated_pair': 8, 'f19_city_switch': 18, 'f20_network_geography': 12,
    'f21_atm_terminal': 16, 'f22_short_sender_history': 11,
    'f23_sender_concentration': 4, 'f24_timestamp_coincidence': 1,
}
FEATURE_FAMILIES = {
    'amount': ['f01_amount_anomaly', 'f07_threshold_structuring', 'f17_accumulation', 'f22_short_sender_history'],
    'timing': ['f02_night', 'f08_fixed_second_channel', 'f18_repeated_pair', 'f19_city_switch', 'f24_timestamp_coincidence'],
    'coordination': ['f03_rapid_series', 'f06_incoming_diversity', 'f09_equal_incoming_amount',
                     'f10_fan_out', 'f11_homogeneous_channel', 'f23_sender_concentration'],
    'network': ['f04_new_account_transit', 'f05_transit', 'f12_chain', 'f13_gradual_decrease',
                'f14_cycle', 'f15_split', 'f16_merge', 'f20_network_geography', 'f21_atm_terminal'],
}
DEFAULT_GROUP_CAPS = {'amount': 120.0, 'timing': 45.0, 'coordination': 85.0, 'network': 115.0}
DEFAULT_Z_ANCHORS = [[0.5, 0], [2, 50], [3, 70], [4, 85], [6, 97], [8, 100]]
# IsolationForest `-score_samples` values: ~0.5 is typical, >0.7 is a clear outlier.
DEFAULT_ANOMALY_ANCHORS = [[0.45, 0], [0.55, 20], [0.62, 50], [0.68, 75], [0.72, 90], [0.76, 100]]

DEFAULT_CONFIG = {
    'version': 1,
    'thresholds': {
        'amount_mid': 40000,
        'amount_large': 100000,
        'night_start_hour': 0,
        'night_end_hour': 4,
        'rapid_window_minutes': 75,
        'rapid_min_count': 3,
        'incoming_window_hours': 48,
        'incoming_min_distinct': 5,
        'round_thresholds': [50000, 100000, 200000, 500000, 1000000],
        'threshold_tolerance': 0.06,
        'threshold_upper_tolerance': 0.03,
        'threshold_repeat_window_hours': 24,
        'threshold_repeat_min_count': 3,
        'fixed_min_count': 8,
        'fixed_min_share': 0.8,
        'fixed_second_lift_min': 0.5,
        'equal_window_hours': 48,
        'equal_min_senders': 4,
        'transit_window_minutes': 360,
        'transit_min_amount': 20000,
        'transit_ratio_min': 0.75,
        'transit_ratio_max': 1.08,
        'chain_window_minutes': 120,
        'chain_min_amount': 75000,
        'chain_min_edges': 3,
        'chain_max_edges': 6,
        'cycle_window_minutes': 360,
        'cycle_total_hours': 12,
        'cycle_min_amount': 50000,
        'cycle_max_edges': 6,
        'split_window_minutes': 120,
        'split_min_amount': 100000,
        'split_min_recipients': 2,
        'merge_window_minutes': 60,
        'merge_min_senders': 3,
        'merge_min_each': 50000,
        'merge_min_total': 150000,
        'accumulation_min_total': 500000,
        'accumulation_min_count': 3,
        'accumulation_max_out_ratio': 0.30,
        'new_account_max_age': 30,
        'receiver_age_inference_days': 14,
        'short_history_max_count': 3,
        'city_switch_window_minutes': 120,
        'pair_repeat_min_count': 3,
        'max_window_rows': 200,
        'max_chain_paths': 20000,
        'max_cycles': 5000,
    },
    'feature_multipliers': {name: 1.0 for name in FEATURE_NAMES},
    'scoring': {
        'baseline_enabled': True,
        'saturation_start': 70,
        'saturation_scale': 42,
        'max_raw_for_100': 220,
        'group_caps': dict(DEFAULT_GROUP_CAPS),
        'corroboration_min_families': 2,
        'corroboration_min_points': 5.0,
        'single_signal_max_score': 79,
    },
    'levels': [
        {'max': 29, 'name': 'low'},
        {'max': 59, 'name': 'medium'},
        {'max': 79, 'name': 'high'},
        {'max': 100, 'name': 'critical'},
    ],
    'ml': {
        'n_estimators': 1000,
        'max_samples': 128,
        'random_state': 42,
        'contamination': 'auto',
        'hybrid_rule_weight': 0.65,
        'hybrid_mode': 'max',
        'calibration': 'absolute',
        'anomaly_anchors': [list(pair) for pair in DEFAULT_ANOMALY_ANCHORS],
        'z_anchors': [list(pair) for pair in DEFAULT_Z_ANCHORS],
        'min_rows': 20,
    },
}


def deep_merge(base: dict, override: dict) -> dict:
    result = copy.deepcopy(base)
    for key, value in override.items():
        if isinstance(value, dict) and isinstance(result.get(key), dict):
            result[key] = deep_merge(result[key], value)
        else:
            result[key] = copy.deepcopy(value)
    return result


def load_config(path: str | None) -> dict:
    if not path:
        return copy.deepcopy(DEFAULT_CONFIG)
    with open(path, encoding='utf-8-sig') as handle:
        override = json.load(handle)
    if not isinstance(override, dict):
        raise ValueError('Config must be a JSON object.')
    cfg = deep_merge(DEFAULT_CONFIG, override)
    validate_config(cfg)
    return cfg


def validate_config(cfg: dict) -> None:
    def number(value):
        return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)

    def positive_integer(value):
        return isinstance(value, int) and not isinstance(value, bool) and value >= 1

    if cfg.get('version') != 1:
        raise ValueError('Only configuration version 1 is supported.')
    for section in ['thresholds', 'scoring', 'ml']:
        if not isinstance(cfg.get(section), dict):
            raise ValueError(f'{section} must be an object.')
        unknown = set(cfg[section]) - set(DEFAULT_CONFIG[section])
        if unknown:
            raise ValueError(f'Unknown {section} keys: ' + ', '.join(sorted(unknown)))
    if not isinstance(cfg.get('feature_multipliers'), dict):
        raise ValueError('feature_multipliers must be an object.')
    unknown = set(cfg['feature_multipliers']) - set(FEATURE_NAMES)
    if unknown:
        raise ValueError('Unknown feature multipliers: ' + ', '.join(sorted(unknown)))
    for name in FEATURE_NAMES:
        value = cfg['feature_multipliers'].get(name, 1.0)
        if not number(value) or value < 0:
            raise ValueError(f'Feature multiplier must be a non-negative finite number: {name}')
    t = cfg['thresholds']
    monetary = {'amount_mid', 'amount_large', 'transit_min_amount', 'chain_min_amount', 'cycle_min_amount', 'split_min_amount', 'merge_min_each', 'merge_min_total', 'accumulation_min_total'}
    for name, default in DEFAULT_CONFIG['thresholds'].items():
        value = t[name]
        if name == 'round_thresholds':
            if not isinstance(value, list) or not value or not all(number(x) and x > 0 for x in value):
                raise ValueError('round_thresholds must be a non-empty list of positive numbers.')
        elif name in ['night_start_hour', 'night_end_hour']:
            if not isinstance(value, int) or isinstance(value, bool) or not 0 <= value <= 23:
                raise ValueError(f'{name} must be an integer between 0 and 23.')
        elif isinstance(default, int) and name not in monetary:
            if not positive_integer(value):
                raise ValueError(f'{name} must be a positive integer.')
        elif not number(value) or value <= 0:
            raise ValueError(f'{name} must be a positive finite number.')
    if t['amount_mid'] >= t['amount_large']:
        raise ValueError('amount_mid must be less than amount_large.')
    if t['threshold_tolerance'] >= 1 or t['fixed_min_share'] > 1 or t['accumulation_max_out_ratio'] > 1:
        raise ValueError('threshold_tolerance must be below 1; fixed_min_share and accumulation_max_out_ratio must not exceed 1.')
    if t['transit_ratio_min'] >= t['transit_ratio_max']:
        raise ValueError('transit_ratio_min must be less than transit_ratio_max.')
    if t['threshold_upper_tolerance'] >= 1:
        raise ValueError('threshold_upper_tolerance must be below 1.')
    for name in ['chain_min_edges', 'chain_max_edges', 'cycle_max_edges']:
        if t[name] < 3:
            raise ValueError(f'{name} must be at least 3.')
    if t['chain_min_edges'] > t['chain_max_edges']:
        raise ValueError('chain_min_edges must not exceed chain_max_edges.')
    if t['split_min_recipients'] < 2 or t['split_min_recipients'] > 8:
        raise ValueError('split_min_recipients must be between 2 and 8.')
    if t['merge_min_senders'] < 2 or t['merge_min_total'] < t['merge_min_each']:
        raise ValueError('merge_min_senders must be at least 2 and merge_min_total must not be below merge_min_each.')
    scoring = cfg['scoring']
    if not isinstance(scoring['baseline_enabled'], bool):
        raise ValueError('scoring.baseline_enabled must be true or false.')
    if not number(scoring['saturation_scale']) or scoring['saturation_scale'] <= 0:
        raise ValueError('scoring.saturation_scale must be positive.')
    if not number(scoring['saturation_start']) or not 0 <= scoring['saturation_start'] <= 100:
        raise ValueError('scoring.saturation_start must be between 0 and 100.')
    if not number(scoring['max_raw_for_100']) or scoring['max_raw_for_100'] <= scoring['saturation_start']:
        raise ValueError('scoring.max_raw_for_100 must exceed saturation_start.')
    if isinstance(scoring['group_caps'], dict) is False:
        raise ValueError('scoring.group_caps must be an object.')
    if set(scoring['group_caps']) != set(FEATURE_FAMILIES):
        raise ValueError('scoring.group_caps must define exactly: ' + ', '.join(sorted(FEATURE_FAMILIES)))
    for name, value in scoring['group_caps'].items():
        if not number(value) or value <= 0:
            raise ValueError(f'scoring.group_caps.{name} must be a positive number.')
    if not positive_integer(scoring['corroboration_min_families']):
        raise ValueError('scoring.corroboration_min_families must be a positive integer.')
    if not number(scoring['corroboration_min_points']) or scoring['corroboration_min_points'] < 0:
        raise ValueError('scoring.corroboration_min_points must be a non-negative number.')
    if not number(scoring['single_signal_max_score']) or not 0 <= scoring['single_signal_max_score'] <= 100:
        raise ValueError('scoring.single_signal_max_score must be between 0 and 100.')
    ml = cfg['ml']
    if ml['calibration'] not in ('absolute', 'zscore', 'quantile'):
        raise ValueError('ml.calibration must be absolute, zscore or quantile.')
    for key in ('anomaly_anchors', 'z_anchors'):
        points = ml[key]
        if not isinstance(points, list) or len(points) < 2 or not all(
                isinstance(pair, list) and len(pair) == 2 and number(pair[0]) and number(pair[1]) for pair in points):
            raise ValueError(f'ml.{key} must be a list of [value, score] pairs.')
        xs = [pair[0] for pair in points]
        if xs != sorted(set(xs)) or any(not 0 <= pair[1] <= 100 for pair in points):
            raise ValueError(f'ml.{key} must have ascending values and scores within 0..100.')
    if not positive_integer(ml['min_rows']) or ml['min_rows'] < 2:
        raise ValueError('ml.min_rows must be an integer of at least 2.')
    if not number(ml['hybrid_rule_weight']) or not 0 <= ml['hybrid_rule_weight'] <= 1:
        raise ValueError('ml.hybrid_rule_weight must be between 0 and 1.')
    if ml['hybrid_mode'] not in ('max', 'blend'):
        raise ValueError('ml.hybrid_mode must be max or blend.')
    if not positive_integer(ml['n_estimators']):
        raise ValueError('ml.n_estimators must be a positive integer.')
    if not (positive_integer(ml['max_samples']) or (isinstance(ml['max_samples'], float) and 0 < ml['max_samples'] <= 1)):
        raise ValueError('ml.max_samples must be a positive integer or a fraction in (0, 1].')
    if not isinstance(ml['random_state'], int) or isinstance(ml['random_state'], bool) or not 0 <= ml['random_state'] <= 2**32 - 1:
        raise ValueError('ml.random_state must be an integer between 0 and 4294967295.')
    if ml['contamination'] != 'auto' and (not number(ml['contamination']) or not 0 < ml['contamination'] <= 0.5):
        raise ValueError('ml.contamination must be auto or a number in (0, 0.5].')
    levels = cfg['levels']
    if not isinstance(levels, list) or not levels:
        raise ValueError('levels must be a non-empty list.')
    if not all(isinstance(x, dict) and isinstance(x.get('max'), int) and not isinstance(x['max'], bool) and 0 <= x['max'] <= 100 and isinstance(x.get('name'), str) and x['name'].strip() for x in levels):
        raise ValueError('Each level must have an integer max from 0 to 100 and a non-empty name.')
    maxima = [x['max'] for x in levels]
    if maxima != sorted(set(maxima)) or maxima[-1] != 100 or len({x['name'] for x in levels}) != len(levels):
        raise ValueError('levels must have distinct ascending maxima, unique names and end at max=100.')


def clip(value: float, low: float = 0.0, high: float = 1.0) -> float:
    return min(high, max(low, value))


def half_up(value: float) -> int:
    return math.floor(value + 0.5)


def set_max(values: np.ndarray, index: int, value: float) -> None:
    if value > values[index]:
        values[index] = value


def window_groups(indices: list[int], times: list[pd.Timestamp], minutes: float, min_size: int = 2,
                  max_rows: int | None = None):
    """Rolling windows that only grow; indices must be time-sorted.

    Nested windows carry no extra information for the features that use them, so only
    windows whose right edge advanced are returned. `max_rows` caps the work performed
    on accounts with huge activity inside one window.
    """
    groups = []
    right = 0
    last_right = -1
    limit = max_rows or len(indices)
    for left in range(len(indices)):
        if right < left:
            right = left
        while (right < len(indices) and right - left < limit
               and (times[indices[right]] - times[indices[left]]).total_seconds() <= minutes * 60):
            right += 1
        if right - left >= min_size and right > last_right:
            groups.append(indices[left:right])
            last_right = right
    return groups


def maximal_groups(groups):
    unique = sorted({tuple(group) for group in groups}, key=lambda g: (-len(g), g))
    result = []
    for group in unique:
        members = set(group)
        if not any(members.issubset(existing) for existing in result):
            result.append(members)
    return [sorted(group) for group in result]


def load_transactions(path: str, encoding: str = 'utf-8-sig', delimiter: str | None = None, timezone: str | None = None) -> pd.DataFrame:
    if path == '-':
        data = sys.stdin.read()
        stream = io.StringIO(data)
    else:
        if not Path(path).is_file():
            raise FileNotFoundError(f'Input file not found: {path}')
        stream = path
    kwargs = {'keep_default_na': False, 'dtype': {name: 'string' for name in ['transaction_id', 'timestamp', 'sender_account', 'receiver_account', 'channel', 'city']}}
    if path != '-':
        kwargs['encoding'] = encoding
    if delimiter:
        frame = pd.read_csv(stream, sep=delimiter, **kwargs)
    else:
        try:
            frame = pd.read_csv(stream, sep=None, engine='python', **kwargs)
        except pd.errors.ParserError:
            if path == '-':
                stream = io.StringIO(data)
            frame = pd.read_csv(stream, sep=',', **kwargs)
    return validate_transactions(frame, timezone=timezone)


def validate_transactions(frame: pd.DataFrame, timezone: str | None = None) -> pd.DataFrame:
    if not isinstance(frame, pd.DataFrame):
        raise ValueError('Input must be a pandas DataFrame or CSV file.')
    missing = [column for column in REQUIRED_COLUMNS if column not in frame.columns]
    if missing:
        raise ValueError('Missing required columns: ' + ', '.join(missing))
    if frame.empty:
        raise ValueError('Input contains no transactions.')
    frame = frame.copy().reset_index(drop=True)
    for column in ['transaction_id', 'sender_account', 'receiver_account']:
        frame[column] = frame[column].astype('string').str.strip()
        if frame[column].isna().any() or frame[column].eq('').any():
            raise ValueError(f'{column} must not be empty.')
    if frame.transaction_id.duplicated().any():
        duplicates = frame.loc[frame.transaction_id.duplicated(False), 'transaction_id'].unique().tolist()
        raise ValueError('Duplicate transaction_id values: ' + ', '.join(map(str, duplicates[:10])))

    frame['amount'] = pd.to_numeric(frame['amount'], errors='coerce')
    if frame.amount.isna().any() or not np.isfinite(frame.amount.to_numpy(dtype=float, na_value=np.nan)).all() or frame.amount.le(0).any():
        raise ValueError('amount must be a finite number greater than zero for every transaction.')

    raw_timestamps = frame.timestamp.astype('string').str.strip()
    aware = raw_timestamps.str.contains(r'(?:T|\s)\d{1,2}:\d{2}.*(?:Z|UTC|GMT|[+-]\d{2}(?::?\d{2})?)\s*$', case=False, regex=True, na=False)
    if aware.any() and not aware.all():
        # Invalid timestamps are reported first; valid naive and aware values may not be mixed.
        probe = pd.to_datetime(raw_timestamps, errors='coerce', format='mixed', utc=True)
        if probe.isna().any():
            bad = frame.loc[probe.isna(), 'transaction_id'].head(10).tolist()
            raise ValueError('Unparseable timestamp for: ' + ', '.join(map(str, bad)))
        raise ValueError('Do not mix timestamps with and without a timezone/offset; use one format or provide offsets for all rows.')
    parsed = pd.to_datetime(raw_timestamps, errors='coerce', format='mixed', utc=bool(aware.any()))
    if parsed.isna().any():
        bad = frame.loc[parsed.isna(), 'transaction_id'].head(10).tolist()
        raise ValueError('Unparseable timestamp for: ' + ', '.join(map(str, bad)))
    try:
        if isinstance(parsed.dtype, pd.DatetimeTZDtype):
            parsed = parsed.dt.tz_convert(timezone or 'UTC')
        elif timezone:
            parsed = parsed.dt.tz_localize(timezone)
    except Exception as exc:
        raise ValueError(f'Invalid timezone or ambiguous/nonexistent local time ({timezone}): {exc}') from exc
    frame['timestamp'] = parsed

    frame['channel'] = frame.channel.astype('string').str.strip().str.lower().replace('', pd.NA)
    frame['city'] = frame.city.astype('string').str.strip().replace('', pd.NA)
    age_text = frame.sender_account_age_days.astype('string').str.strip()
    age = pd.to_numeric(age_text, errors='coerce')
    if (age_text.notna() & age_text.ne('') & age.isna()).any():
        bad = frame.loc[age_text.notna() & age_text.ne('') & age.isna(), 'transaction_id'].head(10).tolist()
        raise ValueError('sender_account_age_days must be numeric or empty for: ' + ', '.join(map(str, bad)))
    if age.notna().any() and (age.dropna().lt(0).any() or not np.isfinite(age.dropna().to_numpy(dtype=float)).all()):
        raise ValueError('sender_account_age_days must be finite and not negative.')
    frame['sender_account_age_days'] = age
    return frame


class RiskEngine:
    def __init__(self, config: dict | None = None):
        self.config = deep_merge(DEFAULT_CONFIG, config or {})
        validate_config(self.config)
        self.thresholds = self.config['thresholds']
        self.last_meta = {'warnings': [], 'rows': 0, 'ml_reliable': False}

    @staticmethod
    def _sender_ratios(frame: pd.DataFrame) -> np.ndarray:
        outgoing = defaultdict(list)
        amounts = frame.amount.to_numpy(dtype=float)
        senders = frame.sender_account.tolist()
        for i, sender in enumerate(senders):
            outgoing[sender].append(i)
        ratios = np.ones(len(frame), dtype=float)
        for i, sender in enumerate(senders):
            other = [amounts[j] for j in outgoing[sender] if j != i]
            if not other:
                continue
            median = float(np.median(other))
            if len(other) >= 3:
                low = [value for value in other if value < median * 0.35]
                if len(low) >= 3 and len(low) >= 0.35 * len(other):
                    median = float(np.median(low))
            ratios[i] = amounts[i] / max(1000.0, median)
        return ratios

    def extract_features(self, frame: pd.DataFrame) -> tuple[pd.DataFrame, np.ndarray, dict]:
        return self._extract_features(validate_transactions(frame))

    def _extract_features(self, frame: pd.DataFrame) -> tuple[pd.DataFrame, np.ndarray, dict]:
        n = len(frame)
        times = frame.timestamp.tolist()
        amounts = frame.amount.to_numpy(dtype=float)
        senders = frame.sender_account.tolist()
        receivers = frame.receiver_account.tolist()
        channels = frame.channel.tolist()
        cities = frame.city.tolist()
        ages = frame.sender_account_age_days.to_numpy(dtype=float, na_value=np.nan)
        seconds = frame.timestamp.dt.second.to_numpy(dtype=int)
        hours = frame.timestamp.dt.hour.to_numpy(dtype=int)
        order = sorted(range(n), key=lambda i: (times[i], i))

        outgoing = defaultdict(list)
        incoming = defaultdict(list)
        related = defaultdict(list)
        pairs = defaultdict(list)
        for i in order:
            outgoing[senders[i]].append(i)
            incoming[receivers[i]].append(i)
            related[senders[i]].append(i)
            related[receivers[i]].append(i)
            pairs[(senders[i], receivers[i])].append(i)

        incoming_times = {account: [times[i] for i in indices] for account, indices in incoming.items()}
        warnings = []
        f = {name: np.zeros(n, dtype=float) for name in FEATURE_NAMES}
        cfg = self.thresholds
        ratios = self._sender_ratios(frame)
        baseline = 0.4 + 4.1 * (1 - np.exp(-amounts / 16000)) if self.config['scoring']['baseline_enabled'] else np.zeros(n)

        def is_night(hour):
            start, end = cfg['night_start_hour'], cfg['night_end_hour']
            return start <= hour <= end if start <= end else hour >= start or hour <= end

        def age_at(account, at):
            if account not in outgoing:
                return None
            nearest = min(outgoing[account], key=lambda j: abs((times[j] - at).total_seconds()))
            if abs((times[nearest] - at).total_seconds()) > cfg['receiver_age_inference_days'] * 86400:
                return None
            if not np.isfinite(ages[nearest]):
                return None
            return ages[nearest] + (at - times[nearest]).days

        # 1. Absolute and sender-relative amount anomaly.
        for i, amount in enumerate(amounts):
            absolute = 0.0
            if amount >= cfg['amount_mid']:
                if amount < cfg['amount_large']:
                    absolute = 10 * (amount - cfg['amount_mid']) / max(1, cfg['amount_large'] - cfg['amount_mid'])
                else:
                    absolute = min(95.0, 12 + 15 * math.log2(amount / cfg['amount_large']))
                    if amount >= 1_000_000:
                        absolute += min(25.0, 8 + 8 * math.log2(amount / 1_000_000))
            other = [amounts[j] for j in outgoing[senders[i]] if j != i]
            relative = 0.0
            if len(other) >= 3:
                ratio = ratios[i]
                if ratio > 2:
                    strength = min(1.0, math.log2(ratio / 2) / math.log2(100))
                    confidence = min(1.0, (len(other) - 1) / 5)
                    relative = (3.5 + 36.5 * strength) * confidence
            elif other and ratios[i] > 3 and amount >= 50000:
                relative = min(14.0, 3 + 2.5 * math.log2(ratios[i] / 3)) * (0.62 if len(other) == 1 else 0.78)
            f['f01_amount_anomaly'][i] = absolute + relative

        # 2. Night operation; isolated low amounts remain low risk.
        for i in range(n):
            if is_night(hours[i]):
                f['f02_night'][i] = 8 + 2 * (1 - math.exp(-amounts[i] / 25000))

        # 8. Fixed second + channel across an account (not a global timestamp coincidence).
        second_counts = Counter(seconds.tolist())
        fixed_accounts = {}
        for account, indices in related.items():
            if len(indices) < cfg['fixed_min_count']:
                continue
            counts = Counter((seconds[i], channels[i]) for i in indices if pd.notna(channels[i]))
            if not counts:
                continue
            (second, channel), count = counts.most_common(1)[0]
            share = count / len(indices)
            # Compare against the file without this account's own rows: only a second
            # that is rare elsewhere is evidence. With truncated timestamps every row
            # shares second 00, the lift is zero and f08 stays off.
            others = n - len(indices)
            if others > 0:
                baseline = (second_counts.get(second, 0) - count) / others
            else:
                baseline = second_counts.get(second, 0) / n
            lift = share - baseline
            if count >= cfg['fixed_min_count'] and share >= cfg['fixed_min_share'] and lift >= cfg['fixed_second_lift_min']:
                fixed_accounts[account] = (second, channel, count, len(indices))
                for i in indices:
                    if (seconds[i], channels[i]) == (second, channel):
                        f['f08_fixed_second_channel'][i] = 42 * clip((count - 5) / 6) * clip(
                            (lift - cfg['fixed_second_lift_min']) / 0.4)

        # 9. Exact equal incoming amount from many distinct senders.
        for account, indices in incoming.items():
            for group in window_groups(indices, times, cfg['equal_window_hours'] * 60, cfg['equal_min_senders'], cfg['max_window_rows']):
                by_amount = defaultdict(list)
                for i in group:
                    by_amount[amounts[i]].append(i)
                for value, equal in by_amount.items():
                    distinct = len({senders[i] for i in equal})
                    if distinct < cfg['equal_min_senders']:
                        continue
                    span = (times[equal[-1]] - times[equal[0]]).total_seconds() / 3600
                    strength = min(52.0, 22 + 2.6 * (distinct - 4) + 4 * math.exp(-span / 36) + (4 if distinct >= 10 else 0))
                    for i in equal:
                        set_max(f['f09_equal_incoming_amount'], i, strength)

        # 3, 10, 11. Rapid outgoing activity, distinct fan, and homogeneous channel only in anomalous groups.
        for account, indices in outgoing.items():
            groups = maximal_groups([g for g in window_groups(indices, times, cfg['rapid_window_minutes'], cfg['rapid_min_count'], cfg['max_window_rows'])])
            for group in groups:
                if len(group) < cfg['rapid_min_count']:
                    continue
                distinct = len({receivers[i] for i in group})
                span = (times[group[-1]] - times[group[0]]).total_seconds() / 60
                density = math.exp(-span / 110)
                series = (8 + 6 * min(3, len(group) - 3) + 0.5 * max(0, len(group) - 6)) * (0.72 + 0.28 * density)
                if distinct < 3:
                    series *= 0.70
                fan = 0.0
                if distinct >= 3:
                    fan = min(34.0, (6 + 6.5 * min(3, distinct - 3) + max(0, distinct - 6)) * (0.77 + 0.23 * density))
                night_count = sum(is_night(hours[i]) for i in group)
                if night_count >= 3 and distinct >= 4 and span <= 40:
                    series += (5 + 3 * min(3, night_count - 3)) * (0.75 + 0.25 * math.exp(-span / 30))
                channel_values = [channels[i] for i in group if pd.notna(channels[i])]
                homogeneous = 0.0
                if channel_values and distinct >= 3:
                    channel, count = Counter(channel_values).most_common(1)[0]
                    share = count / len(group)
                    if share >= 0.8:
                        homogeneous = (4 + 3 * clip((len(group) - 3) / 5)) * clip((share - 0.7) / 0.3)
                        if channel == 'web' and len(group) >= 8:
                            homogeneous += 3
                for i in group:
                    set_max(f['f03_rapid_series'], i, series)
                    set_max(f['f10_fan_out'], i, fan)
                    set_max(f['f11_homogeneous_channel'], i, homogeneous)

        # 6. Incoming diversity; ordinary monthly hubs are dampened.
        for account, indices in incoming.items():
            groups = maximal_groups([g for g in window_groups(indices, times, cfg['incoming_window_hours'] * 60, 3, cfg['max_window_rows'])])
            for group in groups:
                distinct = len({senders[i] for i in group})
                if distinct < 3:
                    continue
                span = (times[group[-1]] - times[group[0]]).total_seconds() / 3600
                total = sum(amounts[i] for i in group)
                median = float(np.median([amounts[i] for i in group]))
                by_amount = defaultdict(list)
                for i in group:
                    by_amount[amounts[i]].append(i)
                equal_count = max((len({senders[i] for i in g}) for g in by_amount.values()), default=0)
                fixed = account in fixed_accounts
                strong = fixed or equal_count >= 4 or (distinct >= 8 and total >= 150000) or (span <= 6 and total >= 150000) or (distinct >= 5 and (total >= 200000 or median >= 30000))
                if len(group) >= cfg['incoming_min_distinct'] or (len(group) >= 3 and span <= 2 and total >= 100000):
                    diversity = (8 + 2 * min(9, distinct - 3) + 3 * math.exp(-span / 28)) * (1 if strong else 0.28)
                    if distinct >= 5 and not strong:
                        diversity = min(5.0, diversity)
                    if len(group) == 3 and span <= 2 and total >= 100000:
                        diversity = min(diversity, 11.0)
                    for i in group:
                        set_max(f['f06_incoming_diversity'], i, min(26.0, diversity))
                if strong and len(group) >= 5 and not fixed:
                    values = [channels[i] for i in group if pd.notna(channels[i])]
                    if values:
                        _, count = Counter(values).most_common(1)[0]
                        share = count / len(group)
                        if share >= 0.8:
                            for i in group:
                                set_max(f['f11_homogeneous_channel'], i, 6 * clip((share - 0.7) / 0.3))

        # 7 and 18. Threshold proximity/structuring and repeated directed pairs.
        def threshold_info(amount):
            for threshold in cfg['round_thresholds']:
                low = threshold * (1 - cfg['threshold_tolerance'])
                high = threshold * (1 + cfg['threshold_upper_tolerance'])
                if low <= amount <= high:
                    return threshold, abs(threshold - amount) / threshold
            return None, None

        for i, amount in enumerate(amounts):
            threshold, distance = threshold_info(amount)
            if threshold is not None:
                strength = clip((cfg['threshold_tolerance'] - distance) / max(0.001, cfg['threshold_tolerance'] - 0.005))
                f['f07_threshold_structuring'][i] = 1 + 5 * strength

        for (sender, receiver), indices in pairs.items():
            if len(indices) >= 2:
                values = [amounts[i] for i in indices]
                median = float(np.median(values))
                cv = float(np.std(values) / max(median, 1))
                span_days = (times[indices[-1]] - times[indices[0]]).total_seconds() / 86400
                if len(indices) >= cfg['pair_repeat_min_count']:
                    if span_days <= 7 and cv <= 0.35:
                        repetition = min(8.0, 4 + 1.5 * (len(indices) - 3))
                    elif span_days <= 14 and cv <= 0.35:
                        repetition = min(6.0, 3 + 0.7 * (len(indices) - 3))
                    else:
                        repetition = min(4.0, 1.5 + 0.5 * (len(indices) - 3))
                    for i in indices:
                        set_max(f['f18_repeated_pair'], i, repetition)
                elif span_days <= 1 and cv <= 0.2:
                    for i in indices:
                        set_max(f['f18_repeated_pair'], i, 2.0)

            by_threshold = defaultdict(list)
            for i in indices:
                threshold, _ = threshold_info(amounts[i])
                if threshold is not None:
                    by_threshold[threshold].append(i)
            for threshold, candidates in by_threshold.items():
                for group in maximal_groups([g for g in window_groups(candidates, times, cfg['threshold_repeat_window_hours'] * 60, cfg['threshold_repeat_min_count'], cfg['max_window_rows'])]):
                    values = [amounts[i] for i in group]
                    if max(values) - min(values) > threshold * 0.035:
                        continue
                    span = (times[group[-1]] - times[group[0]]).total_seconds() / 3600
                    closeness = float(np.mean([abs(threshold - value) / threshold for value in values]))
                    strength = 41 + 3 * min(3, len(group) - 3) + 3 * math.exp(-span / 8) + 3 * clip((0.035 - closeness) / 0.035)
                    for i in group:
                        set_max(f['f07_threshold_structuring'], i, strength)
                    channel_values = [channels[i] for i in group if pd.notna(channels[i])]
                    if channel_values:
                        _, count = Counter(channel_values).most_common(1)[0]
                        share = count / len(group)
                        if share >= 0.8:
                            for i in group:
                                set_max(f['f11_homogeneous_channel'], i, 6 * clip((share - 0.7) / 0.3))

        # 19. Same-account outgoing city switch.
        for account, indices in outgoing.items():
            for pos, j in enumerate(indices):
                for i in reversed(indices[:pos]):
                    gap = (times[j] - times[i]).total_seconds() / 60
                    if gap > cfg['city_switch_window_minutes']:
                        break
                    if pd.notna(cities[i]) and pd.notna(cities[j]) and cities[i] != cities[j]:
                        strength = 10 + 8 * (1 - gap / cfg['city_switch_window_minutes'])
                        set_max(f['f19_city_switch'], i, strength)
                        set_max(f['f19_city_switch'], j, strength)

        # 23. Incoming concentration on one sender (weak on its own).
        for account, indices in incoming.items():
            if len(indices) < 4:
                continue
            by_sender = defaultdict(list)
            for i in indices:
                by_sender[senders[i]].append(i)
            sender, group = max(by_sender.items(), key=lambda item: len(item[1]))
            share = len(group) / len(indices)
            if len(group) >= 3 and share >= 0.60:
                strength = 2 + 3 * (share - 0.60) / 0.40
                for i in group:
                    set_max(f['f23_sender_concentration'], i, strength)

        # 22. Short sender history with a large outgoing operation.
        for i in range(n):
            count = len(outgoing[senders[i]])
            if amounts[i] >= cfg['amount_large'] and count <= cfg['short_history_max_count']:
                base = 11 if count == 1 else 10 if count == 2 else 7
                f['f22_short_sender_history'][i] = base * (0.75 + 0.25 * clip((amounts[i] - cfg['amount_large']) / 400000))

        # 4, 5, 20. Direct temporal pass-through; age and geography are contextual.
        direct_links = []
        for account, out_indices in outgoing.items():
            for j in out_indices:
                if amounts[j] < cfg['transit_min_amount']:
                    continue
                entries = incoming.get(account, [])
                if entries:
                    stamps = incoming_times[account]
                    left = bisect.bisect_left(stamps, times[j] - pd.Timedelta(minutes=cfg['transit_window_minutes']))
                    window = entries[left:bisect.bisect_right(stamps, times[j])]
                else:
                    window = []
                for i in window:
                    if i == j or senders[i] == account or receivers[j] == account:
                        continue
                    gap = (times[j] - times[i]).total_seconds() / 60
                    if gap < 0 or gap > cfg['transit_window_minutes'] or amounts[i] < cfg['transit_min_amount']:
                        continue
                    ratio = amounts[j] / amounts[i]
                    if not cfg['transit_ratio_min'] <= ratio <= cfg['transit_ratio_max']:
                        continue
                    quality = 1 - min(1.0, abs(1 - ratio) / 0.25)
                    if quality < 0.08:
                        continue
                    strength = (20 + 19 * math.exp(-gap / 80) + 10 * quality) * (0.90 + 0.10 * clip((min(amounts[i], amounts[j]) - 20000) / 100000))
                    if gap <= 3 and ratio >= 0.9:
                        strength += 8
                    direct_links.append((i, j, gap, ratio, strength))
                    set_max(f['f05_transit'], i, strength)
                    set_max(f['f05_transit'], j, strength)
                    if pd.notna(cities[i]) and pd.notna(cities[j]) and cities[i] != cities[j]:
                        geo = 4 + 3 * math.exp(-gap / 120)
                        set_max(f['f20_network_geography'], i, geo)
                        set_max(f['f20_network_geography'], j, geo)
                    age = age_at(account, times[j])
                    if age is not None and 0 <= age <= cfg['new_account_max_age'] and min(amounts[i], amounts[j]) >= 50000:
                        young = (8 + 6 * math.exp(-gap / 130) + 4 * clip((min(amounts[i], amounts[j]) - 50000) / 250000)) * (0.75 + 0.25 * (cfg['new_account_max_age'] - age) / cfg['new_account_max_age'])
                        set_max(f['f04_new_account_transit'], i, young)
                        set_max(f['f04_new_account_transit'], j, young)

        # 5. Aggregate incoming funds followed by a near-full outgoing transfer.
        for account, out_indices in outgoing.items():
            for j in out_indices:
                if amounts[j] < cfg['amount_large']:
                    continue
                for window in [36 * 60, 48 * 60]:
                    group = [i for i in incoming.get(account, []) if 0 <= (times[j] - times[i]).total_seconds() / 60 <= window]
                    if len(group) < 3 or len({senders[i] for i in group}) < 3:
                        continue
                    total = sum(amounts[i] for i in group)
                    ratio = amounts[j] / total if total else 0
                    if not 0.75 <= ratio <= 1.08:
                        continue
                    quality = 1 - min(1.0, abs(1 - ratio) / 0.25)
                    span = (times[group[-1]] - times[group[0]]).total_seconds() / 3600
                    outgoing_strength = (14 + 8 * quality) * (0.9 + 0.1 * math.exp(-span / 36))
                    set_max(f['f05_transit'], j, outgoing_strength)
                    for i in group:
                        incoming_strength = (8 + 3 * quality) * (0.82 + 0.18 * clip(amounts[i] / max(1, total / len(group))))
                        set_max(f['f05_transit'], i, incoming_strength)
                    age = age_at(account, times[j])
                    if age is not None and 0 <= age <= cfg['new_account_max_age']:
                        young = 12 + 3 * math.exp(-span / 36) + 2 * quality
                        set_max(f['f04_new_account_transit'], j, young)
                        for i in group:
                            set_max(f['f04_new_account_transit'], i, 2 + 3 * quality)

        # 12, 13, 14, 20. Temporal multi-hop chains and cycles.
        adjacency = defaultdict(list)
        cycle_adjacency = defaultdict(list)
        for i, j, gap, ratio, _ in direct_links:
            if gap <= cfg['chain_window_minutes'] and 0.78 <= ratio <= 1.04 and min(amounts[i], amounts[j]) >= cfg['chain_min_amount']:
                adjacency[i].append(j)
            if gap <= cfg['cycle_window_minutes'] and 0.78 <= ratio <= 1.08 and min(amounts[i], amounts[j]) >= cfg['cycle_min_amount']:
                cycle_adjacency[i].append(j)
        for graph in [adjacency, cycle_adjacency]:
            for i in graph:
                graph[i] = sorted(set(graph[i]))

        predecessors = {node: 0 for node in adjacency}
        for targets in adjacency.values():
            for target in targets:
                predecessors[target] = predecessors.get(target, 0) + 1
        roots = [node for node in adjacency if predecessors.get(node, 0) == 0]
        path_budget = [int(cfg['max_chain_paths'])]

        def enumerate_paths(start):
            stack = [([start], [senders[start], receivers[start]])]
            while stack and path_budget[0] > 0:
                path, visited = stack.pop()
                last = path[-1]
                extended = False
                for j in adjacency.get(last, []):
                    if receivers[j] in visited or len(path) >= cfg['chain_max_edges']:
                        continue
                    if (times[j] - times[start]).total_seconds() > 10 * 3600:
                        continue
                    stack.append((path + [j], visited + [receivers[j]]))
                    extended = True
                if not extended or len(path) >= cfg['chain_min_edges']:
                    path_budget[0] -= 1
                    yield path

        for start in roots:
            for path in enumerate_paths(start):
                if len(path) < cfg['chain_min_edges']:
                    continue
                chain = 13 if len(path) == 3 else min(38.0, 28 + 5 * (len(path) - 4))
                distinct_cities = len({cities[i] for i in path if pd.notna(cities[i])})
                geo = 3 + 3 * (distinct_cities - 1) if distinct_cities >= 2 else 0
                decreasing = all(amounts[b] < amounts[a] and 0.72 <= amounts[b] / amounts[a] <= 0.9995 for a, b in zip(path, path[1:]))
                reduction = 1 - amounts[path[-1]] / amounts[path[0]]
                decrease = 7 + 5 * min(2, len(path) - 2) + 5 * clip((reduction - 0.025) / 0.18) if decreasing and reduction >= 0.05 else 0
                for i in path:
                    set_max(f['f12_chain'], i, chain)
                    set_max(f['f13_gradual_decrease'], i, decrease)
                    set_max(f['f20_network_geography'], i, geo)

        cycles = set()
        cycle_budget = [int(cfg['max_cycles'])]
        for start in range(n):
            if cycle_budget[0] <= 0:
                break
            origin = senders[start]
            stack = [([start], [origin, receivers[start]])]
            while stack and cycle_budget[0] > 0:
                path, visited = stack.pop()
                last = path[-1]
                if len(path) >= 3 and receivers[last] == origin:
                    cycles.add(tuple(sorted(path)))
                    cycle_budget[0] -= 1
                    continue
                if len(path) >= cfg['cycle_max_edges']:
                    continue
                for j in cycle_adjacency.get(last, []):
                    if j in path or (times[j] - times[start]).total_seconds() > cfg['cycle_total_hours'] * 3600:
                        continue
                    if receivers[j] == origin:
                        if len(path) >= 2:
                            stack.append((path + [j], visited + [receivers[j]]))
                    elif receivers[j] not in visited:
                        stack.append((path + [j], visited + [receivers[j]]))
        for cycle in cycles:
            path = sorted(cycle)
            span = (max(times[i] for i in path) - min(times[i] for i in path)).total_seconds() / 3600
            retention = min(amounts[i] for i in path) / max(amounts[i] for i in path)
            strength = 34 + 4 * math.exp(-span / 8) + 4 * clip((retention - 0.75) / 0.25) + 3 * (len(path) - 3)
            distinct_cities = len({cities[i] for i in path if pd.notna(cities[i])})
            for i in path:
                set_max(f['f14_cycle'], i, strength)
                if distinct_cities >= 2:
                    set_max(f['f20_network_geography'], i, 3 + 3 * (distinct_cities - 1))

        # 15. Split of one large input into multiple recipients.
        split_events = []
        for account, in_indices in incoming.items():
            outs = outgoing.get(account, [])
            for i in in_indices:
                if amounts[i] < cfg['split_min_amount']:
                    continue
                group = [j for j in outs if 0 <= (times[j] - times[i]).total_seconds() / 60 <= cfg['split_window_minutes'] and amounts[j] >= 0.10 * amounts[i]]
                unique = {}
                for j in group:
                    unique.setdefault(receivers[j], j)
                group = list(unique.values())
                if len(group) < cfg['split_min_recipients'] or len(group) > 8:
                    continue
                ratio = sum(amounts[j] for j in group) / amounts[i]
                if not 0.70 <= ratio <= 1.10:
                    continue
                span = (times[group[-1]] - times[group[0]]).total_seconds() / 60
                quality = 1 - min(1.0, abs(1 - ratio) / 0.30)
                strength = 27 + 6 * min(3, len(group) - 2) + 4 * quality + 3 * math.exp(-span / 45)
                set_max(f['f15_split'], i, strength)
                for j in group:
                    set_max(f['f15_split'], j, strength)
                age = age_at(account, times[i])
                if age is not None and 0 <= age <= cfg['new_account_max_age']:
                    young = 11 + 3 * math.exp(-cfg['split_window_minutes'] / 120) + 3 * quality
                    set_max(f['f04_new_account_transit'], i, young)
                    for j in group:
                        set_max(f['f04_new_account_transit'], j, young)
                split_events.append((i, tuple(group), account))

        # 16. Multiple distinct high-value branches converge.
        merge_events = []
        for account, indices in incoming.items():
            for group in maximal_groups([g for g in window_groups(indices, times, cfg['merge_window_minutes'], cfg['merge_min_senders'], cfg['max_window_rows'])]):
                large = [i for i in group if amounts[i] >= cfg['merge_min_each']]
                distinct = len({senders[i] for i in large})
                total = sum(amounts[i] for i in large)
                if distinct < cfg['merge_min_senders'] or total < cfg['merge_min_total']:
                    continue
                span = (times[large[-1]] - times[large[0]]).total_seconds() / 60
                strength = 27 + 5 * min(3, distinct - 3) + 5 * math.exp(-span / 45) + 3 * clip((total - 150000) / 650000)
                for i in large:
                    set_max(f['f16_merge'], i, strength)
                merge_events.append((account, tuple(large)))

        # Split -> near-full branch relays -> merge: contextual bonus within features 15/16.
        for source, split_group, split_account in split_events:
            for merge_account, merge_group in merge_events:
                if merge_account == split_account:
                    continue
                matched = [(i, j) for i in split_group for j in merge_group if receivers[i] == senders[j] and 0 <= (times[j] - times[i]).total_seconds() / 60 <= 120 and 0.75 <= amounts[j] / amounts[i] <= 1.08]
                if len(matched) < 2:
                    continue
                linked = [source] + [i for i, _ in matched] + [j for _, j in matched]
                bonus = 4 + min(2, len(matched) - 2)
                for i in linked:
                    if f['f15_split'][i] > 0:
                        set_max(f['f15_split'], i, f['f15_split'][i] + bonus)
                    if f['f16_merge'][i] > 0:
                        set_max(f['f16_merge'], i, f['f16_merge'][i] + bonus)
                distinct_cities = len({cities[i] for i in linked if pd.notna(cities[i])})
                if distinct_cities >= 2:
                    for i in linked:
                        set_max(f['f20_network_geography'], i, 3 + 3 * (distinct_cities - 1))

        # 17. Material incoming flow to a receiver with low observed outflow.
        for account, indices in incoming.items():
            if len(indices) < cfg['accumulation_min_count']:
                continue
            total_in = sum(amounts[i] for i in indices)
            total_out = sum(amounts[i] for i in outgoing.get(account, []))
            if total_in < cfg['accumulation_min_total'] or total_out / total_in > cfg['accumulation_max_out_ratio']:
                continue
            for i in indices:
                share = amounts[i] / total_in
                if share < 0.08 or amounts[i] < 50000:
                    continue
                strength = (7 + 5 * math.log2(total_in / cfg['accumulation_min_total'])) * (0.55 + 0.45 * clip(share / 0.60))
                strength += 2 * (1 - min(1, total_out / total_in / cfg['accumulation_max_out_ratio']))
                set_max(f['f17_accumulation'], i, min(18.0, strength))

        # 21. Large ATM at the end of a chain; ATM alone is not proof.
        for i in range(n):
            if pd.notna(channels[i]) and channels[i] == 'atm' and amounts[i] >= cfg['amount_large']:
                if (f['f12_chain'][i] or f['f14_cycle'][i]) and not adjacency.get(i):
                    f['f21_atm_terminal'][i] = 13 + 3 * clip((amounts[i] - cfg['amount_large']) / 500000)
                elif f['f05_transit'][i]:
                    f['f21_atm_terminal'][i] = 6

        # 24. Exact timestamp coincidence is never a standalone risk.
        by_time = defaultdict(list)
        for i in range(n):
            by_time[times[i]].append(i)
        timestamp_share = max((len(group) for group in by_time.values()), default=0) / n if n else 0.0
        if timestamp_share > 0.5:
            warnings.append('Большая часть отметок времени совпадает до секунды: признак f24 отключён как артефакт точности данных.')
        for group in ([] if timestamp_share > 0.5 else by_time.values()):
            if len(group) < 2:
                continue
            for i in group:
                for j in group:
                    if i == j:
                        continue
                    shared = {senders[i], receivers[i]} & {senders[j], receivers[j]}
                    strong = any(f[name][k] for name in ['f12_chain', 'f14_cycle', 'f15_split', 'f16_merge'] for k in [i, j])
                    if shared and strong:
                        set_max(f['f24_timestamp_coincidence'], i, 1.0)

        for name in FEATURE_NAMES:
            f[name] = np.clip(f[name], 0, FEATURE_CAPS[name])
        features = pd.DataFrame(f, index=frame.index)
        if n and any(value / n >= 0.9 for value in second_counts.values()):
            warnings.append('Секунды в отметках времени почти всегда одинаковы: совпадение секунды не считается аномалией (f08).')
        details = {'sender_ratio': ratios, 'direct_links': direct_links, 'cycles': cycles,
                   'split_events': split_events, 'merge_events': merge_events,
                   'warnings': warnings, 'rows': n}
        return features, baseline, details

    def rule_scores(self, features: pd.DataFrame, baseline: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        components = self.rule_components(features, baseline)
        return components['score'], components['raw']

    def rule_components(self, features: pd.DataFrame, baseline: np.ndarray) -> dict:
        """Additive rule score with per-family caps and a corroboration ceiling.

        Correlated features describe the same flow, so each family is capped before the
        sum. A score above `single_signal_max_score` then requires at least
        `corroboration_min_families` families to fire, which stops one huge amount from
        reaching the critical band on its own.
        """
        weighted = features.copy()
        for name in FEATURE_NAMES:
            weighted[name] *= self.config['feature_multipliers'].get(name, 1.0)
        scoring = self.config['scoring']
        family_points = {family: weighted[columns].sum(axis=1).to_numpy(dtype=float)
                         for family, columns in FEATURE_FAMILIES.items()}
        total = np.zeros(len(features), dtype=float)
        capped = np.zeros(len(features), dtype=float)
        for family, points in family_points.items():
            total += points
            capped += np.minimum(points, float(scoring['group_caps'][family]))
        raw = capped + baseline
        fired = np.zeros(len(features), dtype=int)
        for points in family_points.values():
            fired += (points >= float(scoring['corroboration_min_points'])).astype(int)
        scores = []
        for value, families in zip(raw, fired):
            if value <= scoring['saturation_start']:
                score = value
            elif value >= scoring['max_raw_for_100']:
                score = 100
            else:
                score = scoring['saturation_start'] + (100 - scoring['saturation_start']) * (1 - math.exp(-(value - scoring['saturation_start']) / scoring['saturation_scale']))
            score = min(100, max(0, score))
            if families < scoring['corroboration_min_families']:
                score = min(score, float(scoring['single_signal_max_score']))
            scores.append(half_up(score))
        return {'score': np.array(scores, dtype=int), 'raw': raw, 'adjustment': total - capped, 'families': fired}

    def ml_scores(self, frame: pd.DataFrame, features: pd.DataFrame, details: dict) -> tuple[np.ndarray, np.ndarray, bool]:
        try:
            from sklearn.ensemble import IsolationForest
        except ImportError as exc:
            raise RuntimeError('Isolation Forest requires scikit-learn. Install requirements.txt or use --method rules.') from exc
        amount = frame.amount.to_numpy(dtype=float)
        matrix = pd.DataFrame({
            'amount_log': np.log1p(np.maximum(amount, 5000) / 10000),
            'amount_above_40k': np.log1p(np.maximum(amount - 40000, 0) / 40000),
            'amount_above_100k': np.log1p(np.maximum(amount - 100000, 0) / 100000),
            'sender_relative_excess': np.log1p(np.maximum(details['sender_ratio'] - 1, 0)),
            'night': (features.f02_night > 0).astype(int),
        })
        for name in FEATURE_NAMES:
            matrix[name] = np.clip(features[name].to_numpy(dtype=float) / FEATURE_CAPS[name], 0, 1)
        coordination = ['f03_rapid_series', 'f06_incoming_diversity', 'f07_threshold_structuring', 'f08_fixed_second_channel', 'f09_equal_incoming_amount', 'f10_fan_out', 'f11_homogeneous_channel', 'f18_repeated_pair', 'f23_sender_concentration']
        network = ['f04_new_account_transit', 'f05_transit', 'f12_chain', 'f13_gradual_decrease', 'f14_cycle', 'f15_split', 'f16_merge', 'f17_accumulation', 'f20_network_geography', 'f21_atm_terminal']
        matrix['coordination_count'] = (features[coordination] > 0).sum(axis=1)
        matrix['network_count'] = (features[network] > 0).sum(axis=1)
        params = self.config['ml']
        max_samples = params['max_samples']
        if isinstance(max_samples, int):
            max_samples = min(max_samples, len(frame))
        else:
            max_samples = max(1, int(max_samples * len(frame)))
        model = IsolationForest(n_estimators=params['n_estimators'], max_samples=max_samples, contamination=params['contamination'], random_state=params['random_state'], n_jobs=1)
        model.fit(matrix)
        anomaly = -model.score_samples(matrix)
        # A forest fitted on fewer rows than `min_rows` only ranks noise, so the ML
        # half is switched off and the hybrid score falls back to the rules.
        reliable = len(frame) >= int(params['min_rows'])
        if not reliable:
            return np.zeros(len(frame), dtype=int), anomaly, False
        return self._calibrate_ml(anomaly), anomaly, True

    def _calibrate_ml(self, anomaly: np.ndarray) -> np.ndarray:
        params = self.config['ml']
        if params['calibration'] == 'quantile':
            # Legacy behaviour: fixed quantile anchors, which flag ~16% of every batch.
            lo, hi = float(anomaly.min()), float(anomaly.max())
            if hi <= lo:
                calibrated = np.zeros(len(anomaly))
            else:
                quantiles = [0, .50, .75, .80, .83, .84, .85, .90, .95, .99, 1]
                anchors = [0, 3, 10, 15, 20, 70, 75, 80, 88, 97, 100]
                points = np.quantile(anomaly, quantiles)
                unique_points, unique_anchors = [], []
                for point, anchor in zip(points, anchors):
                    if not unique_points or point > unique_points[-1]:
                        unique_points.append(point)
                        unique_anchors.append(anchor)
                calibrated = np.interp(anomaly, unique_points, unique_anchors)
            return np.floor(np.clip(calibrated, 0, 100) + 0.5).astype(int)
        if float(np.ptp(anomaly)) <= 1e-12:
            # Every row is equally anomalous: there is nothing to rank.
            return np.zeros(len(anomaly), dtype=int)
        if params['calibration'] == 'absolute':
            # Absolute anchors on -score_samples. A clean batch stays low, so the
            # flagged share is no longer fixed at ~16% of every file.
            pairs = np.array(params['anomaly_anchors'], dtype=float)
            calibrated = np.interp(anomaly, pairs[:, 0], pairs[:, 1])
            return np.floor(np.clip(calibrated, 0, 100) + 0.5).astype(int)
        # Z-score calibration: the median is the zero point, the MAD is the unit.
        center = float(np.median(anomaly))
        spread = float(np.median(np.abs(anomaly - center))) * 1.4826
        if spread <= 1e-12:
            q75, q25 = np.quantile(anomaly, [0.75, 0.25])
            spread = float(q75 - q25) / 1.349
        if spread <= 1e-12:
            spread = float(np.std(anomaly))
        if spread <= 1e-12:
            return np.zeros(len(anomaly), dtype=int)
        z = (anomaly - center) / spread
        pairs = np.array(params['z_anchors'], dtype=float)
        calibrated = np.interp(z, pairs[:, 0], pairs[:, 1])
        return np.floor(np.clip(calibrated, 0, 100) + 0.5).astype(int)

    def score(self, frame: pd.DataFrame, method: str = 'rules', explain: bool = False,
              include_level: bool = True, timezone: str | None = None) -> pd.DataFrame:
        if method not in ('rules', 'isolation-forest', 'hybrid'):
            raise ValueError('method must be rules, isolation-forest, or hybrid.')
        frame = validate_transactions(frame, timezone=timezone)
        features, baseline, details = self._extract_features(frame)
        components = self.rule_components(features, baseline)
        rule, raw = components['score'], components['raw']
        ml = None
        anomaly = None
        ml_reliable = False
        if method in ('isolation-forest', 'hybrid'):
            ml, anomaly, ml_reliable = self.ml_scores(frame, features, details)
        if method == 'rules':
            score = rule
        elif method == 'isolation-forest':
            score = ml
        elif method == 'hybrid':
            weight = self.config['ml']['hybrid_rule_weight']
            if ml is None or not ml_reliable:
                # Unreliable (too small) batch: do not dilute the rules with noise.
                score = rule
            elif self.config['ml']['hybrid_mode'] == 'blend':
                # Legacy: a flat 0.65/0.35 mix, which also lowers rule-only rows.
                score = np.floor(np.clip(weight * rule + (1 - weight) * ml, 0, 100) + 0.5).astype(int)
            else:
                # Default: the model can lift a row, but a zero model score never
                # demotes a row that the rules already consider suspicious.
                blended = weight * rule + (1 - weight) * ml
                score = np.floor(np.clip(np.maximum(rule, blended), 0, 100) + 0.5).astype(int)
        else:
            raise ValueError('method must be rules, isolation-forest, or hybrid.')
        if method != 'isolation-forest':
            # The corroboration ceiling also applies to the hybrid result: without a
            # second rule family the model cannot promote a row to the critical band.
            scoring = self.config['scoring']
            ceiling = np.where(components['families'] < scoring['corroboration_min_families'],
                               scoring['single_signal_max_score'], 100)
            score = np.minimum(score, ceiling).astype(int)
        warnings = list(details.get('warnings', []))
        if getattr(frame.timestamp.dt, 'tz', None) is None and timezone is None:
            warnings.append('Отметки времени без часового пояса: ночные часы считаются по времени как записано.')
        elif getattr(frame.timestamp.dt, 'tz', None) is not None and timezone is None:
            warnings.append('Часовой пояс не задан: время приведено к UTC, ночные часы могут не совпадать с местными.')
        if len(frame) < int(self.config['ml']['min_rows']) and method != 'rules':
            warnings.append(f'В файле {len(frame)} операций: ML-оценка отключена (нужно {int(self.config["ml"]["min_rows"])}), итог считается только по правилам.')
        self.last_meta = {'warnings': warnings, 'rows': len(frame), 'ml_reliable': bool(ml_reliable),
                          'calibration': self.config['ml']['calibration'], 'version': VERSION}
        output = pd.DataFrame({'transaction_id': frame.transaction_id, 'risk_score': score})
        if include_level or explain:
            output['risk_level'] = [self.level(int(value)) for value in score]
        if explain:
            output['raw_rule_score'] = np.round(raw, 4)
            output['baseline'] = np.round(baseline, 4)
            output['group_adjustment'] = np.round(components['adjustment'], 4)
            output['families_fired'] = components['families']
            if ml is not None:
                output['rule_score'] = rule
                output['ml_score'] = ml
                output['ml_reliable'] = int(ml_reliable)
                output['isolation_forest_anomaly'] = np.round(anomaly, 8)
            for name in FEATURE_NAMES:
                output[name] = np.round(features[name] * self.config['feature_multipliers'].get(name, 1.0), 4)
        return output

    def level(self, score: int) -> str:
        for level in self.config['levels']:
            if score <= level['max']:
                return level['name']
        return self.config['levels'][-1]['name']


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description='Score all transactions with 24 explainable risk features.')
    parser.add_argument('input_path', nargs='?', help='Input CSV path, or - for stdin.')
    parser.add_argument('--input', dest='input_flag', help='Input CSV path (alternative to positional input).')
    parser.add_argument('-o', '--output', default='risk_scores.csv', help='Output CSV path, or - for stdout (default: risk_scores.csv).')
    parser.add_argument('--method', choices=['rules', 'isolation-forest', 'hybrid'], default='rules', help='Scoring method (default: rules).')
    parser.add_argument('--config', help='Optional JSON config overriding defaults.')
    levels = parser.add_mutually_exclusive_group()
    levels.add_argument('--include-level', '--levels', dest='include_level', action='store_true', help='Include risk_level (default).')
    levels.add_argument('--no-level', '--no-levels', dest='include_level', action='store_false', help='Return only transaction_id and risk_score unless --explain is set.')
    parser.set_defaults(include_level=True)
    parser.add_argument('--explain', action='store_true', help='Add risk level, raw score, baseline and 24 feature contributions.')
    parser.add_argument('--encoding', default='utf-8-sig', help='Input encoding (default: utf-8-sig).')
    parser.add_argument('--delimiter', help='CSV delimiter; auto-detected by default.')
    parser.add_argument('--timezone', help='Timezone for timestamp parsing, e.g. Asia/Almaty.')
    parser.add_argument('--seed', type=int, help='Override ML random seed.')
    parser.add_argument('--trees', type=int, help='Override Isolation Forest tree count.')
    parser.add_argument('--max-samples', type=int, help='Override Isolation Forest sample size.')
    parser.add_argument('--version', action='version', version=VERSION)
    return parser


def main(argv=None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    input_path = args.input_flag or args.input_path
    if not input_path:
        parser.error('Provide an input CSV path, for example: python risk_algorithm.py transactions.csv -o risk_scores.csv')
    try:
        config = load_config(args.config)
        if args.seed is not None:
            config['ml']['random_state'] = args.seed
        if args.trees is not None:
            config['ml']['n_estimators'] = args.trees
        if args.max_samples is not None:
            config['ml']['max_samples'] = args.max_samples
        if args.output != '-' and input_path != '-' and Path(args.output).resolve() == Path(input_path).resolve():
            raise ValueError('Input and output paths must be different; refusing to overwrite the source CSV.')
        frame = load_transactions(input_path, encoding=args.encoding, delimiter=args.delimiter, timezone=args.timezone)
        engine = RiskEngine(config)
        result = engine.score(frame, method=args.method, explain=args.explain,
                              include_level=args.include_level, timezone=args.timezone)
        for message in engine.last_meta.get('warnings', []):
            print(f'Warning: {message}', file=sys.stderr)
        if args.output == '-':
            result.to_csv(sys.stdout, index=False, lineterminator='\n')
        else:
            output = Path(args.output)
            output.parent.mkdir(parents=True, exist_ok=True)
            result.to_csv(output, index=False, lineterminator='\n')
            print(f'Wrote {len(result)} rows to {output} (method={args.method}).', file=sys.stderr)
        return 0
    except (ValueError, OSError, RuntimeError, pd.errors.ParserError) as exc:
        print(f'Error: {exc}', file=sys.stderr)
        return 2


if __name__ == '__main__':
    raise SystemExit(main())
