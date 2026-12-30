"""Candle data layer: one interface, two exchanges.

DATA_SOURCE=auto (default) uses Binance and falls back to Kraken if it fails.
Set it to "binance" or "kraken" to force one.
"""
import os
import time

from . import binance, kraken
from .errors import DataError

SOURCE = os.getenv("DATA_SOURCE", "auto")
CACHE_SECONDS = 5
RETRY_PRIMARY_AFTER = 60  # don't wait on a failing Binance at every refresh

_cache: dict[tuple, tuple[float, dict]] = {}
_binance_failed_at = float("-inf")


async def get_candles(symbol: str, interval: str) -> dict:
    """Return {"source", "pair", "candles"} for a symbol such as BTCUSDT."""
    global _binance_failed_at
    key = (symbol, interval)
    hit = _cache.get(key)
    if hit and time.monotonic() - hit[0] < CACHE_SECONDS:
        return hit[1]

    result = None
    cooling = time.monotonic() - _binance_failed_at < RETRY_PRIMARY_AFTER
    if SOURCE == "binance" or (SOURCE == "auto" and not cooling):
        try:
            candles = await binance.get_candles(symbol, interval)
            result = {"source": "Binance", "pair": symbol, "candles": candles}
        except DataError:
            if SOURCE == "binance":
                raise
            _binance_failed_at = time.monotonic()
    if result is None:
        candles = await kraken.get_candles(symbol, interval)
        # Kraken is queried against US dollars rather than USDT.
        pair = symbol.removesuffix("USDT") + "USD"
        result = {"source": "Kraken", "pair": pair, "candles": candles}

    _cache[key] = (time.monotonic(), result)
    return result


async def get_older(symbol: str, interval: str, before: int) -> list[dict]:
    """Up to 2000 candles before a time. Binance only: Kraken can't page back."""
    newer = await binance.get_candles(symbol, interval, before=before)
    if len(newer) < 1000:
        return newer
    older = await binance.get_candles(symbol, interval, before=newer[0]["time"])
    return older + newer
