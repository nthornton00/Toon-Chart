from math import isclose

from app import indicators as ind


def test_sma_and_ema():
    assert ind.sma([1, 2, 3, 4], 2) == [None, 1.5, 2.5, 3.5]
    # seed = SMA(1,2,3) = 2, then alpha = 0.5
    assert ind.ema([1, 2, 3, 4, 5], 3) == [None, None, 2.0, 3.0, 4.0]


def test_rsi_extremes():
    assert ind.rsi(list(range(1, 30)))[-1] == 100.0
    assert ind.rsi(list(range(30, 1, -1)))[-1] == 0.0
    assert ind.rsi([5.0] * 30)[-1] == 50.0


def test_rsi_wilder_smoothing():
    # changes: +1, -1, +2. Seed gain 0.5, loss 0.5; next gain 1.25, loss 0.25
    out = ind.rsi([10, 11, 10, 12], period=2)
    assert out[:2] == [None, None]
    assert isclose(out[2], 50.0)
    assert isclose(out[3], 100 - 100 / 6)


def test_bollinger_uses_population_deviation():
    upper, middle, lower = ind.bollinger([2, 4, 4, 4, 5, 5, 7, 9], period=8)
    assert (upper[-1], middle[-1], lower[-1]) == (9.0, 5.0, 1.0)


def test_stoch_rsi_range_and_length():
    closes = [100 + (i % 7) * 1.5 - (i % 3) for i in range(100)]
    k, d = ind.stoch_rsi(closes)
    assert len(k) == len(d) == 100
    assert all(0 <= v <= 100 for v in k + d if v is not None)
    assert k[-1] is not None and d[-1] is not None


def test_short_history_gives_nones():
    assert ind.ema([1, 2], 20) == [None, None]
    assert ind.rsi([1]) == [None]
    assert ind.rsi([]) == []


def test_macd_of_a_steady_climb():
    # On a straight line each EMA lags by (period - 1) / 2, so MACD is 12.5 - 5.5.
    line, signal, hist = ind.macd([float(i) for i in range(100)])
    assert line[24] is None and isclose(line[-1], 7.0)
    assert signal[32] is None and isclose(signal[-1], 7.0)
    assert isclose(hist[-1], 0.0, abs_tol=1e-9)


def test_chaikin_money_flow():
    # Closing on the high is +1, on the low -1, weighted by volume.
    out = ind.cmf([2, 2], [1, 1], [2, 1], [30, 10], period=2)
    assert out == [None, 0.5]
    assert ind.cmf([1], [1], [1], [5], period=1) == [0.0]
