"""Public candle data from Binance. No API key needed."""
import json
import os
import time

import httpx

from .errors import DataError

# Binance's public market-data host. api.binance.com rejects US IP
# addresses, so it is not the default.
BASE_URL = os.getenv("BINANCE_BASE_URL", "https://data-api.binance.vision")

# When Binance answers 429 (slow down) or 418 (banned), asking again only makes
# the ban longer, so nothing is sent until the time it gives has passed.
DEFAULT_PAUSE_SECONDS = 60
_paused_until = 0.0


async def _get(path: str, params: dict | None = None) -> httpx.Response:
    global _paused_until
    if time.monotonic() < _paused_until:
        raise DataError("Binance: paused after a rate limit warning")
    async with httpx.AsyncClient(base_url=BASE_URL, timeout=10) as client:
        response = await client.get(path, params=params)
    if response.status_code in (418, 429):
        try:
            wait = int(response.headers["Retry-After"])
        except (KeyError, ValueError):
            wait = DEFAULT_PAUSE_SECONDS
        _paused_until = max(_paused_until, time.monotonic() + wait)
    response.raise_for_status()
    return response


async def get_candles(symbol: str, interval: str, before: int | None = None) -> list[dict]:
    """Up to 1000 candles: the newest, or those opening before `before` (seconds)."""
    params = {"symbol": symbol, "interval": interval, "limit": 1000}
    if before is not None:
        params["endTime"] = before * 1000 - 1
    try:
        response = await _get("/api/v3/klines", params)
        candles = [
            {
                "time": row[0] // 1000,  # ms to seconds
                "open": float(row[1]),
                "high": float(row[2]),
                "low": float(row[3]),
                "close": float(row[4]),
                "volume": float(row[5]),
            }
            for row in response.json()
        ]
    except (httpx.HTTPError, ValueError, TypeError, IndexError, KeyError) as exc:
        raise DataError(f"Binance: {exc}") from exc
    if not candles and before is None:
        raise DataError("Binance returned no candles")
    return candles


async def get_prices(symbols: list[str]) -> dict:
    """Return {symbol: {"price", "change"}}; change is the 24-hour percentage."""
    try:
        response = await _get(
            "/api/v3/ticker/24hr",
            {"symbols": json.dumps(symbols, separators=(",", ":"))},
        )
        return {
            row["symbol"]: {
                "price": float(row["lastPrice"]),
                "change": float(row["priceChangePercent"]),
            }
            for row in response.json()
        }
    except (httpx.HTTPError, ValueError, TypeError, KeyError) as exc:
        raise DataError(f"Binance: {exc}") from exc


async def get_symbols() -> list[str]:
    """All USDT pairs that traded in the last 24 hours, busiest first."""
    try:
        response = await _get("/api/v3/ticker/24hr")
        rows = [
            r for r in response.json()
            if r["symbol"].endswith("USDT") and r["count"] > 0
        ]
        rows.sort(key=lambda r: float(r["quoteVolume"]), reverse=True)
        return [r["symbol"] for r in rows]
    except (httpx.HTTPError, ValueError, TypeError, KeyError) as exc:
        raise DataError(f"Binance: {exc}") from exc
