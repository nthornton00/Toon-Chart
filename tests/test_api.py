import pytest
from fastapi.testclient import TestClient

import httpx

from app import binance, coingecko, feargreed, market
from app.errors import DataError
from app import main
from app.main import app

client = TestClient(app)


@pytest.fixture(autouse=True)
def symbols(monkeypatch):
    async def fake():
        return ["BTCUSDT", "ETHUSDT", "PEPEUSDT"]

    monkeypatch.setattr(binance, "get_symbols", fake)
    monkeypatch.setattr(main, "_symbols", (float("-inf"), []))


def fake_candles(n):
    return [{"time": i * 3600, "open": 1.0, "high": 2.0, "low": 0.5, "close": 1.0 + i % 5, "volume": 10.0} for i in range(n)]


def test_chart_returns_aligned_series(monkeypatch):
    async def fake(symbol, interval):
        return {"source": "Binance", "pair": symbol, "candles": fake_candles(1000)}

    monkeypatch.setattr(market, "get_candles", fake)
    body = client.get("/api/chart?symbol=ETHUSDT&interval=1h").json()
    assert len(body["candles"]) == 500
    assert all(len(v) == 500 for v in body["indicators"].values())


def test_rejects_unknown_coin():
    assert client.get("/api/chart?symbol=NOPE").status_code == 400


def test_data_failure_is_a_502(monkeypatch):
    async def fail(symbol, interval):
        raise DataError("down")

    monkeypatch.setattr(market, "get_candles", fail)
    assert client.get("/api/chart").status_code == 502


def test_watchlist_prices(monkeypatch):
    async def fake(symbols):
        return {s: {"price": 1.0, "change": 2.0} for s in symbols}

    monkeypatch.setattr(binance, "get_prices", fake)
    body = client.get("/api/prices?symbols=BTCUSDT,ETHUSDT").json()
    assert list(body["prices"]) == ["BTCUSDT", "ETHUSDT"]
    assert client.get("/api/prices?symbols=NOPE").status_code == 400


def test_search_list_includes_every_coin():
    coins = client.get("/api/coins").json()["coins"]
    assert {"symbol": "PEPEUSDT", "name": "Pepe"} in coins
    assert {"symbol": "BTCUSDT", "name": "Bitcoin"} in coins


def test_search_list_falls_back_to_popular(monkeypatch):
    async def fail():
        raise DataError("down")

    monkeypatch.setattr(binance, "get_symbols", fail)
    assert len(client.get("/api/coins").json()["coins"]) == 15


def test_scrolling_back_returns_earlier_candles(monkeypatch):
    history = fake_candles(2500)

    async def fake(symbol, interval, before=None):
        return [c for c in history if before is None or c["time"] < before][-1000:]

    monkeypatch.setattr(binance, "get_candles", fake)
    first = client.get(f"/api/chart?before={history[-500]['time']}").json()
    assert first["more"] is True and len(first["candles"]) == 1000
    assert first["candles"][-1]["time"] == history[-501]["time"]
    last = client.get(f"/api/chart?before={first['candles'][0]['time']}").json()
    assert last["more"] is False
    assert last["candles"][0]["time"] == 0 and len(last["candles"]) == 1000
    assert all(len(v) == 1000 for v in last["indicators"].values())


def test_market_cap_is_cached_and_survives_coingecko_failing(monkeypatch):
    calls = []

    async def fake(coin):
        calls.append(coin)
        return [{"symbol": "btc", "market_cap": 2_000_000, "current_price": 100}]

    async def broken(coin):
        raise httpx.ConnectError("down")

    coingecko._cache.clear()
    monkeypatch.setattr(coingecko, "fetch", fake)
    expected = {"marketCap": 2_000_000, "price": 100}
    assert client.get("/api/marketcap?symbol=BTCUSDT").json() == expected
    assert client.get("/api/marketcap?symbol=BTCUSDT").json() == expected
    assert calls == ["btc"]
    monkeypatch.setattr(coingecko, "fetch", broken)
    assert client.get("/api/marketcap?symbol=ETHUSDT").json() == {"marketCap": None, "price": None}
    assert client.get("/api/marketcap?symbol=NOPE").status_code == 400


def test_full_names_for_search(monkeypatch):
    async def page(number):
        return [{"symbol": "tao", "name": "Bittensor"}] if number == 1 else [{"symbol": "tao", "name": "Copycat"}]

    async def every():
        return [
            {"id": "pepe-a", "symbol": "pepe", "name": "Pepe"},
            {"id": "pepe-b", "symbol": "pepe", "name": "Pepe Two"},
            {"id": "wrapped-pepe", "symbol": "pepe", "name": "Wrapped Pepe"},
            {"id": "off-binance", "symbol": "zzz", "name": "Not listed"},
        ]

    monkeypatch.setattr(coingecko, "_names", (float("-inf"), {}))
    monkeypatch.setattr(coingecko, "_all", (float("-inf"), {}))
    monkeypatch.setattr(coingecko, "fetch_page", page)
    monkeypatch.setattr(coingecko, "fetch_list", every)
    assert client.get("/api/names").json() == {
        "names": {"TAO": "Bittensor"}, "others": {"PEPE": ["Pepe", "Pepe Two"]},
    }


def test_fear_and_greed_history(monkeypatch):
    async def fake():
        return {"data": [
            {"timestamp": "172800", "value": "70", "value_classification": "Greed"},
            {"timestamp": "86400", "value": "20", "value_classification": "Extreme Fear"},
        ]}

    async def broken():
        raise httpx.ConnectError("down")

    monkeypatch.setattr(feargreed, "_cache", (float("-inf"), []))
    monkeypatch.setattr(feargreed, "fetch", broken)
    assert client.get("/api/feargreed").status_code == 502
    monkeypatch.setattr(feargreed, "_cache", (float("-inf"), []))
    monkeypatch.setattr(feargreed, "fetch", fake)
    assert client.get("/api/feargreed").json() == {
        "history": [[86400, 20, "Extreme Fear"], [172800, 70, "Greed"]]
    }
