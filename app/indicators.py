"""Technical indicators in plain Python.

Every function returns a list the same length as its input, with None where
there is not enough history yet.
"""
from math import sqrt
from typing import Optional

Series = list[Optional[float]]


def _apply_after_gap(values: Series, func) -> Series:
    """Run func on the part of the series after the leading Nones."""
    start = next((i for i, v in enumerate(values) if v is not None), len(values))
    return [None] * start + func(values[start:])


def sma(values: Series, period: int) -> Series:
    def run(data):
        return [
            sum(data[i - period + 1 : i + 1]) / period if i >= period - 1 else None
            for i in range(len(data))
        ]

    return _apply_after_gap(values, run)


def _smoothed(values: Series, period: int, alpha: float) -> Series:
    """Exponential smoothing, seeded with the SMA of the first `period` values."""

    def run(data):
        if len(data) < period:
            return [None] * len(data)
        out = [None] * (period - 1)
        prev = sum(data[:period]) / period
        out.append(prev)
        for value in data[period:]:
            prev = alpha * value + (1 - alpha) * prev
            out.append(prev)
        return out

    return _apply_after_gap(values, run)


def ema(values: Series, period: int) -> Series:
    return _smoothed(values, period, 2 / (period + 1))


def rsi(closes: list[float], period: int = 14) -> Series:
    """Relative Strength Index with Wilder's smoothing."""
    if not closes:
        return []
    changes = [b - a for a, b in zip(closes, closes[1:])]
    gains = _smoothed([max(c, 0.0) for c in changes], period, 1 / period)
    losses = _smoothed([max(-c, 0.0) for c in changes], period, 1 / period)
    out: Series = [None]
    for gain, loss in zip(gains, losses):
        if gain is None:
            out.append(None)
        elif loss == 0:
            out.append(100.0 if gain > 0 else 50.0)
        else:
            out.append(100 - 100 / (1 + gain / loss))
    return out


def stoch_rsi(closes, rsi_period=14, stoch_period=14, k_period=3, d_period=3):
    """Return (%K, %D) on a 0-100 scale."""
    values = rsi(closes, rsi_period)
    raw: Series = []
    for i in range(len(values)):
        window = values[max(0, i - stoch_period + 1) : i + 1]
        if len(window) < stoch_period or any(v is None for v in window):
            raw.append(None)
            continue
        low, high = min(window), max(window)
        raw.append(100 * (values[i] - low) / (high - low) if high > low else 0.0)
    k = sma(raw, k_period)
    return k, sma(k, d_period)


def bollinger(closes: list[float], period: int = 20, mult: float = 2.0):
    """Return (upper, middle, lower) using the population standard deviation."""
    middle = sma(closes, period)
    upper: Series = []
    lower: Series = []
    for i, mean in enumerate(middle):
        if mean is None:
            upper.append(None)
            lower.append(None)
            continue
        window = closes[i - period + 1 : i + 1]
        deviation = sqrt(sum((v - mean) ** 2 for v in window) / period)
        upper.append(mean + mult * deviation)
        lower.append(mean - mult * deviation)
    return upper, middle, lower


def macd(closes: list[float], fast: int = 12, slow: int = 26, signal: int = 9):
    """Return (MACD line, signal line, histogram)."""
    line = [
        f - s if s is not None else None
        for f, s in zip(ema(closes, fast), ema(closes, slow))
    ]
    signal_line = ema(line, signal)
    histogram = [
        m - s if s is not None else None for m, s in zip(line, signal_line)
    ]
    return line, signal_line, histogram


def cmf(highs, lows, closes, volumes, period: int = 20) -> Series:
    """Chaikin Money Flow: volume-weighted close position, from -1 to 1."""
    flow = [
        ((c - l) - (h - c)) / (h - l) * v if h > l else 0.0
        for h, l, c, v in zip(highs, lows, closes, volumes)
    ]
    out: Series = []
    for i in range(len(closes)):
        if i < period - 1:
            out.append(None)
            continue
        total = sum(volumes[i - period + 1 : i + 1])
        out.append(sum(flow[i - period + 1 : i + 1]) / total if total else 0.0)
    return out
