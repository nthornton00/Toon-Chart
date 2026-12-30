import asyncio

import pytest

from app import binance, kraken, market
from app.errors import DataError

CANDLES = [{"time": 0, "open": 1.0, "high": 1.0, "low": 1.0, "close": 1.0}]


@pytest.fixture(autouse=True)
def clean(monkeypatch):
    market._cache.clear()
    monkeypatch.setattr(market, "_binance_failed_at", float("-inf"))
    monkeypatch.setattr(market, "SOURCE", "auto")


async def ok(symbol, interval):
    return CANDLES


async def down(symbol, interval):
    raise DataError("down")


def run():
    return asyncio.run(market.get_candles("BTCUSDT", "4h"))


def test_binance_is_primary(monkeypatch):
    monkeypatch.setattr(binance, "get_candles", ok)
    monkeypatch.setattr(kraken, "get_candles", down)
    assert run()["source"] == "Binance"


def test_falls_back_to_kraken(monkeypatch):
    monkeypatch.setattr(binance, "get_candles", down)
    monkeypatch.setattr(kraken, "get_candles", ok)
    result = run()
    assert (result["source"], result["pair"]) == ("Kraken", "BTCUSD")


def test_both_down(monkeypatch):
    monkeypatch.setattr(binance, "get_candles", down)
    monkeypatch.setattr(kraken, "get_candles", down)
    with pytest.raises(DataError):
        run()


def test_kraken_pair_codes():
    assert kraken.pair_for("BTCUSDT") == "XBTUSD"
    assert kraken.pair_for("DOGEUSDT") == "XDGUSD"
    assert kraken.pair_for("AVAXUSDT") == "AVAXUSD"
