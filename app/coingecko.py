"""Market capitalization from CoinGecko. Binance's public market data has none."""
import os
import time

import httpx

BASE_URL = "https://api.coingecko.com/api/v3"
KEEP_SECONDS = 600  # the keyless limit is only a few calls a minute
RETRY_SECONDS = 60

NAME_PAGES = 2  # the 500 largest coins
NAMES_KEEP_SECONDS = 86400

_cache: dict[str, tuple[float, dict]] = {}  # coin -> (expires, result)
_names: tuple[float, dict] = (float("-inf"), {})  # (expires, {TICKER: name})
_all: tuple[float, dict] = (float("-inf"), {})  # (expires, {TICKER: [names]})
# Copies of another coin that reuse its ticker.
COPIES = ("wrapped", "bridged", "peg")


async def get(params: dict, path: str = "/coins/markets") -> list[dict]:
    key = os.getenv("COINGECKO_API_KEY")  # optional free "demo" key
    headers = {"x-cg-demo-api-key": key} if key else {}
    async with httpx.AsyncClient(base_url=BASE_URL, timeout=10, headers=headers) as client:
        response = await client.get(path, params=params)
        response.raise_for_status()
        return response.json()


async def fetch(coin: str) -> list[dict]:
    return await get({"vs_currency": "usd", "symbols": coin})


async def fetch_page(page: int) -> list[dict]:
    return await get({"vs_currency": "usd", "order": "market_cap_desc", "per_page": 250, "page": page})


async def fetch_list() -> list[dict]:
    return await get({}, "/coins/list")  # every coin, in one call


async def names() -> dict[str, str]:
    """{"TAO": "Bittensor", ...}. The larger coin wins a shared ticker."""
    global _names
    expires, known = _names
    if time.monotonic() < expires:
        return known
    found, keep = {}, NAMES_KEEP_SECONDS
    try:
        for page in range(1, NAME_PAGES + 1):
            for row in await fetch_page(page):
                found.setdefault(row["symbol"].upper(), row["name"])
    except (httpx.HTTPError, ValueError, KeyError, TypeError, AttributeError):
        keep = RETRY_SECONDS
    _names = (time.monotonic() + keep, {**known, **found})
    return _names[1]


async def all_names() -> dict[str, list[str]]:
    global _all
    expires, known = _all
    if time.monotonic() < expires:
        return known
    found = {}
    try:
        for row in await fetch_list():
            if not any(word in row["id"] for word in COPIES):
                found.setdefault(row["symbol"].upper(), []).append(row["name"])
    except (httpx.HTTPError, ValueError, KeyError, TypeError, AttributeError):
        _all = (time.monotonic() + RETRY_SECONDS, known)
        return known
    _all = (time.monotonic() + NAMES_KEEP_SECONDS, found)
    return found


async def market_cap(symbol: str) -> dict:
    """{"marketCap", "price"} for a pair such as BTCUSDT; both None if unknown."""
    coin = symbol.removesuffix("USDT").lower()
    hit = _cache.get(coin)
    if hit and time.monotonic() < hit[0]:
        return hit[1]
    result, keep = {"marketCap": None, "price": None}, KEEP_SECONDS
    try:
        for row in await fetch(coin):
            if row["symbol"] == coin and row.get("market_cap"):
                result = {"marketCap": row["market_cap"], "price": row["current_price"]}
                break
    except (httpx.HTTPError, ValueError, KeyError, TypeError):
        keep = RETRY_SECONDS
        if hit:
            result = hit[1]  # an older figure beats none
    _cache[coin] = (time.monotonic() + keep, result)
    return result
