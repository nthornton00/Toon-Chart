"""Watch list prices, saved in memory and shared by everyone using the app."""
import asyncio
import time

from . import binance
from .errors import DataError

FRESH_SECONDS = 10     # how long a price is reused
STALE_SECONDS = 600    # how old a price may be shown while Binance can't be asked
# Binance charges far more for one request naming over 20 coins than for two smaller ones.
BATCH = 20

_cache: dict[str, tuple[float, dict]] = {}  # symbol -> (saved at, quote)
_lock = asyncio.Lock()  # visitors arriving together wait for one request


async def get_prices(symbols: list[str]) -> dict:
    def saved(max_age: float) -> dict:
        now = time.monotonic()
        return {
            s: _cache[s][1] for s in symbols
            if s in _cache and now - _cache[s][0] < max_age
        }

    async with _lock:
        fresh = saved(FRESH_SECONDS)
        missing = [s for s in symbols if s not in fresh]
        try:
            for start in range(0, len(missing), BATCH):
                found = await binance.get_prices(missing[start:start + BATCH])
                now = time.monotonic()
                _cache.update({s: (now, quote) for s, quote in found.items()})
        except DataError:
            older = saved(STALE_SECONDS)
            if not older:
                raise
            return older
        return saved(STALE_SECONDS)
