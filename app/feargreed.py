"""The Crypto Fear & Greed Index from alternative.me: one value per day, 0 to 100.

It describes the whole market (mostly Bitcoin), not one coin. Their terms ask
for credit next to the figures, which the page shows.
"""
import time

import httpx

from .errors import DataError

URL = "https://api.alternative.me/fng/"
KEEP_SECONDS = 3600
RETRY_SECONDS = 60

_cache: tuple[float, list] = (float("-inf"), [])  # (expires, history)


async def fetch() -> dict:
    async with httpx.AsyncClient(timeout=10) as client:
        response = await client.get(URL, params={"limit": 0})  # 0 = all history
        response.raise_for_status()
        return response.json()


async def history() -> list[list]:
    """[[day start in seconds, value, label], ...], oldest first."""
    global _cache
    expires, known = _cache
    if time.monotonic() < expires:
        if not known:
            raise DataError("Fear and greed index unavailable")
        return known
    try:
        rows = (await fetch())["data"]
        found = sorted(
            [int(r["timestamp"]), int(r["value"]), r["value_classification"]] for r in rows
        )
    except (httpx.HTTPError, ValueError, KeyError, TypeError):
        found = []
    if not found:
        _cache = (time.monotonic() + RETRY_SECONDS, known)
        if known:  # an older copy beats none
            return known
        raise DataError("Fear and greed index unavailable")
    _cache = (time.monotonic() + KEEP_SECONDS, found)
    return found
