import asyncio

import httpx
import pytest

from app import binance, prices
from app.errors import DataError


@pytest.fixture(autouse=True)
def clean(monkeypatch):
    monkeypatch.setattr(binance, "_paused_until", 0.0)
    prices._cache.clear()


def test_nothing_is_sent_while_binance_says_to_wait(monkeypatch):
    sent = []

    def reply(request):
        sent.append(request.url.path)
        return httpx.Response(429, headers={"Retry-After": "120"})

    real = httpx.AsyncClient
    monkeypatch.setattr(binance.httpx, "AsyncClient",
                        lambda **kw: real(transport=httpx.MockTransport(reply), **kw))
    for _ in range(3):
        with pytest.raises(DataError):
            asyncio.run(binance.get_candles("BTCUSDT", "1h"))
    with pytest.raises(DataError):
        asyncio.run(binance.get_prices(["BTCUSDT"]))
    assert len(sent) == 1


def test_prices_are_shared_batched_and_kept_during_a_pause(monkeypatch):
    calls = []

    async def fake(symbols):
        calls.append(len(symbols))
        return {s: {"price": 1.0, "change": 0.0} for s in symbols}

    async def paused(symbols):
        raise DataError("paused")

    coins = [f"C{i}USDT" for i in range(30)]
    monkeypatch.setattr(binance, "get_prices", fake)
    assert len(asyncio.run(prices.get_prices(coins))) == 30
    assert len(asyncio.run(prices.get_prices(coins[:5]))) == 5
    assert calls == [20, 10]

    monkeypatch.setattr(prices, "FRESH_SECONDS", 0)
    monkeypatch.setattr(binance, "get_prices", paused)
    assert len(asyncio.run(prices.get_prices(coins[:5]))) == 5
    with pytest.raises(DataError):
        asyncio.run(prices.get_prices(["NEWUSDT"]))
