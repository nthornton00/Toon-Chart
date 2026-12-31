# Toon Chart

Crypto candlestick charts with toggleable indicators, in a comic style, a classic dark style or the loud Ink Blast style.
FastAPI backend, indicators written in Python, data from Binance's public market-data API with Kraken as a fallback.

## Run it

    python -m venv .venv
    source .venv/bin/activate        # Windows: .venv\Scripts\activate
    pip install -r requirements-dev.txt
    uvicorn app.main:app --reload

Open http://localhost:8000. Run the tests with `python -m pytest`.

## Put it online (Railway)

1. Push this folder to a GitHub repository.
2. In Railway, create a project from that repository.
3. In the same project, add a PostgreSQL database.
4. On the app service, add the variables `DATABASE_URL` = `${{Postgres.DATABASE_URL}}`
   and `SECRET_KEY` = a long random string
   (`python -c "import secrets; print(secrets.token_hex(32))"`).
5. In the service's networking settings, generate a domain.

Locally, accounts are stored in a `charter.db` SQLite file, so nothing extra is needed.

Ctrl+Z (Cmd+Z on a Mac) does the same as the Undo button.

## Candle readout

Hover over a candle to see its open, high, low, close and percentage change
from the previous close in the top-left of the chart, dressed to match the style. Off the chart it shows the newest candle.

## Moving and zooming

The scroll wheel (or a pinch) zooms with any tool picked, and dragging the price
or time scale stretches it. With a drawing tool picked, a drag draws; hold Space
and drag to move the chart without switching back to Move.

## Magnet

Off by default, so the crosshair moves freely. With Magnet on, hover anywhere
above or below a candle and the crosshair snaps to its open, high, low or close,
whichever is nearest. Trend lines and measurements snap the same way.

## Notes

Pick Text and click the chart to write a note. Enter saves it (Shift+Enter starts
a new line), Escape cancels. With Text picked, click a note to edit it or drag it
to move it. Eraser, Undo and Clear drawings work on notes too. Notes are kept per
coin and saved like other drawings.

## Measuring

Pick Measure and drag from one point to another to see the percentage and price
change, the number of candles and the time between them.

## Indicators

EMA 20/50/200, SMA 50/200, Bollinger Bands (20, 2), Volume, MACD (12, 26, 9), Chaikin Money
Flow (20), RSI (14) and Stochastic RSI (14, 14, 3, 3).

## Styles

The Style menu switches between Comic, Classic and Ink Blast. A new visit opens in
Comic; refreshing the page keeps the style you are on.

In Ink Blast the newest candle catches fire once it is up 2% or more from its
own open. The flame goes out when the candle closes, and the next candle starts
without one. This follows the timeframe on screen, so it can differ from the
PUMP burst, which always measures the last 24 hours. The Flame button, shown in
Ink Blast, switches it off; the choice is remembered.

## History

The chart opens on the newest 500 candles. Scroll left or zoom out and older
ones load, back to the coin's first candle on Binance. (Kraken, the fallback,
offers only its latest 720.)

## Fear & Greed Index

A panel with the daily index from
[alternative.me](https://alternative.me/crypto/fear-and-greed-index/), with lines
at 25 and 75. It measures the whole market, so it is the same for every coin.
Keep the credit next to the figures: their terms require it.

## Market cap

The status line shows the coin's market cap from
[CoinGecko](https://www.coingecko.com), since Binance's public data has none.
It is cached for 10 minutes and left out when unavailable.

## API limits

Binance limits requests per IP address. Candles are cached for 5 seconds and
watch list prices for 10, in the server's memory, so visitors share them. If
Binance answers 429 or 418, nothing more is sent until its `Retry-After` time has
passed: saved prices are shown and charts fall back to Kraken. With several
servers, the cache would move to something shared such as Redis.

## Settings

- `COINGECKO_API_KEY`: optional free demo key, if market cap often goes missing
  (the keyless limit is a few calls a minute, shared by everyone on an IP address).
- `DATA_SOURCE`: `auto` (default: Binance, then Kraken if it fails), `binance` or `kraken`.
- `BINANCE_BASE_URL`: default `https://data-api.binance.vision`.

The status line shows which exchange the chart is using. Kraken is queried in
USD rather than USDT and returns at most 720 candles, so prices and long EMAs
can differ slightly.

## Search, watch lists and drawings

Search any coin with a USDT pair on Binance, by ticker or full name. Names come
from CoinGecko's full coin list, plus a built-in list for common ones. Keep up to 5 watch lists of 30
coins each. Drag a coin to reorder its list (or focus it and press Shift with an
arrow key). Signed out, lists and drawings are saved in your browser. Signed in, they are
saved to your account and follow you to any device. Drawings are kept per coin, as time and
price points.

## Not built yet

Email verification and password reset.

Charts use TradingView's Lightweight Charts (Apache 2.0, see app/static/vendor).
