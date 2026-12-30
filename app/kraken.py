"""Public candle data from Kraken (at most 720 candles). No API key needed."""
import os

import httpx

from .errors import DataError

BASE_URL = os.getenv("KRAKEN_BASE_URL", "https://api.kraken.com")
MINUTES = {"15m": 15, "1h": 60, "4h": 240, "1d": 1440, "1w": 10080}
# Kraken uses its own codes for a few coins.
CODES = {"BTC": "XBT", "DOGE": "XDG"}


def pair_for(symbol: str) -> str:
    base = symbol.removesuffix("USDT")
    return CODES.get(base, base) + "USD"


async def get_candles(symbol: str, interval: str) -> list[dict]:
    try:
        async with httpx.AsyncClient(base_url=BASE_URL, timeout=10) as client:
            response = await client.get(
                "/0/public/OHLC",
                params={"pair": pair_for(symbol), "interval": MINUTES[interval]},
            )
            response.raise_for_status()
        body = response.json()
        if body.get("error"):
            raise DataError(f"Kraken: {body['error']}")
        # The result has one list of rows (keyed by pair name) plus "last".
        rows = next(v for k, v in body["result"].items() if k != "last")
        candles = [
            {
                "time": int(row[0]),
                "open": float(row[1]),
                "high": float(row[2]),
                "low": float(row[3]),
                "close": float(row[4]),
                "volume": float(row[6]),
            }
            for row in rows
        ]
    except (httpx.HTTPError, ValueError, TypeError, IndexError, KeyError, StopIteration) as exc:
        raise DataError(f"Kraken: {exc}") from exc
    if not candles:
        raise DataError("Kraken returned no candles")
    return candles
