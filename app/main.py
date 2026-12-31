"""Toon Chart API and static page."""
import time
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from . import accounts, binance, coingecko, db, feargreed, indicators, market, prices
from .errors import DataError

STATIC = Path(__file__).parent / "static"
INTERVALS = ["15m", "1h", "4h", "1d", "1w"]
# Names for the popular coins. Every other coin is listed by its ticker.
COINS = {
    "BTCUSDT": "Bitcoin", "ETHUSDT": "Ethereum", "BNBUSDT": "BNB",
    "SOLUSDT": "Solana", "XRPUSDT": "XRP", "DOGEUSDT": "Dogecoin",
    "ADAUSDT": "Cardano", "AVAXUSDT": "Avalanche", "LINKUSDT": "Chainlink",
    "DOTUSDT": "Polkadot", "LTCUSDT": "Litecoin", "TRXUSDT": "TRON",
    "BCHUSDT": "Bitcoin Cash", "SUIUSDT": "Sui", "SHIBUSDT": "Shiba Inu",
    "TAOUSDT": "Bittensor",
    "HBARUSDT": "Hedera",
    "XLMUSDT": "Stellar",
    "TONUSDT": "Toncoin",
    "UNIUSDT": "Uniswap",
    "AAVEUSDT": "Aave",
    "NEARUSDT": "NEAR Protocol",
    "APTUSDT": "Aptos",
    "ARBUSDT": "Arbitrum",
    "OPUSDT": "Optimism",
    "ATOMUSDT": "Cosmos",
    "FILUSDT": "Filecoin",
    "ICPUSDT": "Internet Computer",
    "ETCUSDT": "Ethereum Classic",
    "PEPEUSDT": "Pepe",
    "RENDERUSDT": "Render",
    "INJUSDT": "Injective",
    "SEIUSDT": "Sei",
    "TIAUSDT": "Celestia",
    "ALGOUSDT": "Algorand",
    "VETUSDT": "VeChain",
    "ONDOUSDT": "Ondo",
    "ENAUSDT": "Ethena",
    "FETUSDT": "Artificial Superintelligence Alliance",
    "GRTUSDT": "The Graph",
    "ZECUSDT": "Zcash",
    "XMRUSDT": "Monero",
    "DASHUSDT": "Dash",
    "WIFUSDT": "dogwifhat",
    "BONKUSDT": "Bonk",
    "WLDUSDT": "Worldcoin",
    "JUPUSDT": "Jupiter",
    "STXUSDT": "Stacks",
    "IMXUSDT": "Immutable",
    "LDOUSDT": "Lido DAO",
    "CRVUSDT": "Curve DAO",
    "SANDUSDT": "The Sandbox",
    "MANAUSDT": "Decentraland",
    "POLUSDT": "Polygon",
    "QNTUSDT": "Quant",
}
SHOWN = 500  # newest candles sent first; earlier ones only warm up the indicators
PAGE = 1000  # candles per request when scrolling back through history
MAX_WATCHED = 30
POPULAR = list(COINS)[:15]  # offered if Binance's coin list can't be loaded
SYMBOLS_CACHE_SECONDS = 3600

_symbols: tuple[float, list[str]] = (float("-inf"), [])


async def known_symbols() -> list[str]:
    """Every coin that can be searched. Falls back to the popular ones."""
    global _symbols
    loaded_at, symbols = _symbols
    if symbols and time.monotonic() - loaded_at < SYMBOLS_CACHE_SECONDS:
        return symbols
    try:
        symbols = await binance.get_symbols()
    except DataError:
        return symbols or POPULAR
    _symbols = (time.monotonic(), symbols)
    return symbols



@asynccontextmanager
async def lifespan(app):
    db.create_tables()
    yield


app = FastAPI(title="Toon Chart", lifespan=lifespan)
app.include_router(accounts.router)
app.mount("/static", StaticFiles(directory=STATIC), name="static")


@app.get("/")
def index():
    return FileResponse(STATIC / "index.html")


@app.get("/api/coins")
async def coins():
    symbols = await known_symbols()
    return {
        "coins": [
            {"symbol": s, "name": COINS.get(s, s.removesuffix("USDT"))}
            for s in symbols
        ],
        "intervals": INTERVALS,
    }


@app.get("/api/names")
async def names():
    """Full names by ticker, so coins can be searched by name.

    "names" has the large coins. "others" lists every name CoinGecko has for the
    remaining tickers on Binance, since small coins often share a ticker.
    """
    names = await coingecko.names()
    every = await coingecko.all_names()
    tickers = [s.removesuffix("USDT") for s in await known_symbols()]
    return {
        "names": names,
        "others": {t: every[t] for t in tickers if t not in names and t in every},
    }


@app.get("/api/prices")
async def watch_prices(symbols: str):
    wanted = list(dict.fromkeys(symbols.split(",")))
    known = set(await known_symbols())
    if len(wanted) > MAX_WATCHED or any(s not in known for s in wanted):
        raise HTTPException(400, "Unknown coin")
    try:
        return {"prices": await prices.get_prices(wanted)}
    except DataError:
        raise HTTPException(502, "Could not load prices")


@app.get("/api/marketcap")
async def marketcap(symbol: str):
    if symbol not in await known_symbols():
        raise HTTPException(400, "Unknown coin")
    return await coingecko.market_cap(symbol)


@app.get("/api/feargreed")
async def fear_greed():
    try:
        return {"history": await feargreed.history()}
    except DataError:
        raise HTTPException(502, "Could not load the fear and greed index")


@app.get("/api/chart")
async def chart(symbol: str = "BTCUSDT", interval: str = "4h", before: int | None = None):
    if interval not in INTERVALS or symbol not in await known_symbols():
        raise HTTPException(400, "Unknown coin or timeframe")
    try:
        if before is None:
            result = await market.get_candles(symbol, interval)
            candles, shown = result["candles"], SHOWN
        else:
            candles, shown = await market.get_older(symbol, interval, before), PAGE
            result = {"source": "Binance", "pair": symbol}
    except DataError:
        raise HTTPException(502, "Could not load price data")

    closes = [c["close"] for c in candles]
    upper, middle, lower = indicators.bollinger(closes)
    k, d = indicators.stoch_rsi(closes)
    macd, signal, histogram = indicators.macd(closes)
    volumes = [c["volume"] for c in candles]
    cmf = indicators.cmf(
        [c["high"] for c in candles], [c["low"] for c in candles], closes, volumes
    )
    series = {
        "macd": macd, "macdSignal": signal, "macdHist": histogram,
        "volume": volumes, "cmf": cmf,
        "sma50": indicators.sma(closes, 50),
        "sma200": indicators.sma(closes, 200),
        "ema20": indicators.ema(closes, 20),
        "ema50": indicators.ema(closes, 50),
        "ema200": indicators.ema(closes, 200),
        "bbUpper": upper, "bbMiddle": middle, "bbLower": lower,
        "rsi": indicators.rsi(closes),
        "stochK": k, "stochD": d,
    }
    return {
        "symbol": result["pair"],
        "source": result["source"],
        "interval": interval,
        # True if scrolling further left can load earlier candles.
        "more": result["source"] == "Binance" and len(candles) > shown,
        "candles": candles[-shown:],
        "indicators": {name: values[-shown:] for name, values in series.items()},
    }
