/* global LightweightCharts */
const { createChart, CandlestickSeries, LineSeries, HistogramSeries } = LightweightCharts;

const THEMES = {
  comic: {
    bg: "#fffaea", text: "#0b0b0b", grid: "#eadcb4", edge: "#0b0b0b",
    up: "#5ee12d", down: "#ff3b1f", width: 3,
    colors: { fng: "#00796b", sma50: "#8a5a00", sma200: "#2233d6", ema20: "#0096c7", ema50: "#ff7a00", ema200: "#d6247a", bb: "#0b0b0b", rsi: "#9333ea", stochK: "#0096c7", stochD: "#e0361c", volume: "#00b4d8", macd: "#0096c7", macdSignal: "#ff7a00", macdHist: "#5ee12d", cmf: "#1f8a3b" },
  },
  ink: {
    bg: "rgba(0,0,0,0)", text: "#000000", grid: "rgba(0,0,0,.14)", edge: "#000000",
    up: "#39ff14", down: "#ff1f4b", width: 4, outline: 9,
    colors: { fng: "#00c9a7", sma50: "#ffd000", sma200: "#3d4bff", ema20: "#00e5ff", ema50: "#ff8a00", ema200: "#ff2bd6", bb: "#000000", rsi: "#c44dff", stochK: "#00e5ff", stochD: "#ff1f4b", volume: "#00d9ff", macd: "#00e5ff", macdSignal: "#ff8a00", macdHist: "#39ff14", cmf: "#1ec94c" },
  },
  classic: {
    bg: "#131722", text: "#e6e8ee", grid: "#252b3b", edge: null,
    up: "#2fbf9b", down: "#f0616d", width: 2,
    colors: { fng: "#38d9d9", sma50: "#e5d352", sma200: "#ffffff", ema20: "#6ea8ff", ema50: "#ffb454", ema200: "#f472b6", bb: "#8189a3", rsi: "#b794f6", stochK: "#6ea8ff", stochD: "#f0616d", volume: "#5b8def", macd: "#6ea8ff", macdSignal: "#ffb454", macdHist: "#2fbf9b", cmf: "#4ade80" },
  },
};

// Each toggle controls one or more lines. "pane" toggles get their own panel.
const TOGGLES = [
  { id: "ema20", label: "EMA 20", lines: ["ema20"] },
  { id: "ema50", label: "EMA 50", lines: ["ema50"] },
  { id: "ema200", label: "EMA 200", lines: ["ema200"] },
  { id: "sma50", label: "SMA 50", lines: ["sma50"] },
  { id: "sma200", label: "SMA 200", lines: ["sma200"] },
  { id: "bb", label: "Bollinger Bands", lines: ["bbUpper", "bbMiddle", "bbLower"] },
  { id: "volume", label: "Volume", lines: ["volume"], pane: true },
  { id: "macd", label: "MACD", lines: ["macdHist", "macd", "macdSignal"], pane: true },
  { id: "cmf", label: "Chaikin Money Flow", lines: ["cmf"], pane: true },
  { id: "rsi", label: "RSI", lines: ["rsi"], pane: true },
  { id: "fng", label: "Fear & Greed", lines: ["fng"], pane: true },
  { id: "stoch", label: "Stochastic RSI", lines: ["stochK", "stochD"], pane: true },
];

function load(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}
function save(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage blocked */ }
  window.onCharterSave?.(); // sync to the account, if signed in
}

const saved = load("charter", {});
// sessionStorage lasts as long as the tab: a refresh keeps the style, a new visit starts in Comic.
function tabStyle() {
  try {
    const style = sessionStorage.getItem("toonchart-style");
    return ["classic", "ink"].includes(style) ? style : "comic";
  } catch { return "comic"; }
}
const state = {
  symbol: saved.symbol || "BTCUSDT",
  interval: saved.interval || "4h",
  theme: tabStyle(),
  on: new Set(saved.on || ["ema20", "bb", "rsi"]),
  lists: saved.lists?.length ? saved.lists : [{ name: "Favorites", coins: saved.watch || [] }],
  list: saved.list || 0,
  magnet: saved.magnet === true,
  flame: saved.flame !== false, // on unless switched off
};
state.lists = state.lists.slice(0, 5);
state.list = Math.min(state.list, state.lists.length - 1);
let prices = {};
let coinNames = {};
let allCoins = [];
const MAX_LISTS = 5;
const MAX_COINS = 30;
const watchedCoins = () => state.lists[state.list].coins;

const $ = (id) => document.getElementById(id);
const chart = createChart($("chart"), { autoSize: true, timeScale: { timeVisible: true, minBarSpacing: 0.05 },
  handleScale: { mouseWheel: false }, // zoom.js does this, smoothly
});
const zoom = window.smoothZoom(chart, () => data?.candles.length || 0);
let candleSeries = null;
let lines = {};
let data = null;
let requestId = 0;
let generation = 0; // changes when the coin or timeframe does
let loadingOlder = false;
const caps = {}; // symbol -> { marketCap, price, at }
let fng = { history: [], at: 0 }; // [day start, value, label], oldest first

const drawings = window.createDrawings({
  chart,
  getSeries: () => candleSeries,
  getCandles: () => data?.candles,
  getSymbol: () => state.symbol,
  load: () => load("charter-drawings", {}),
  save: (value) => save("charter-drawings", value),
});
const short = (symbol) => symbol.replace("USDT", "");

let dragged = null; // the watched coin being moved

// Put one coin where another is, shifting the ones between along by one.
function moveCoin(symbol, target) {
  const coins = watchedCoins();
  const from = coins.indexOf(symbol), to = coins.indexOf(target);
  if (from < 0 || to < 0 || from === to) return;
  coins.splice(to, 0, ...coins.splice(from, 1));
  persist();
}

function showWatchlist() {
  if (dragged) return; // redrawing now would cancel the drag
  const coins = watchedCoins();
  const watched = coins.includes(state.symbol);
  $("watch").textContent = watched ? "★ Watching" : "☆ Watch";
  $("watch").setAttribute("aria-pressed", watched);
  $("watch").disabled = !watched && coins.length >= MAX_COINS;
  $("tabs").replaceChildren(...state.lists.map((list, i) => {
    const tab = document.createElement("button");
    tab.type = "button";
    tab.textContent = list.name;
    tab.setAttribute("aria-pressed", i === state.list);
    tab.addEventListener("click", () => switchList(i));
    return tab;
  }));
  $("newlist").disabled = state.lists.length >= MAX_LISTS;
  $("deletelist").disabled = state.lists.length === 1;
  if (document.activeElement !== $("listname")) $("listname").value = state.lists[state.list].name;
  $("watchlist").replaceChildren();
  if (!coins.length) {
    $("watchlist").textContent = "This list is empty. Search for a coin and press Watch.";
    return;
  }
  for (const symbol of coins) {
    const button = document.createElement("button");
    button.type = "button";
    button.title = coinNames[symbol] || symbol;
    button.setAttribute("aria-pressed", symbol === state.symbol);
    button.append(short(symbol));
    const quote = prices[symbol];
    if (quote) {
      const change = document.createElement("span");
      change.className = quote.change >= 0 ? "up" : "down";
      change.textContent = ` ${quote.change >= 0 ? "+" : ""}${quote.change.toFixed(2)}%`;
      button.append(` ${quote.price.toFixed(priceFormat(quote.price).precision)}`, change);
    }
    button.addEventListener("click", () => pickCoin(symbol));
    button.draggable = true;
    button.dataset.symbol = symbol;
    button.title += " (drag to move)";
    button.addEventListener("dragstart", (event) => {
      dragged = symbol;
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", symbol); // Firefox needs data to drag
    });
    button.addEventListener("dragover", (event) => { if (dragged) event.preventDefault(); });
    button.addEventListener("drop", (event) => {
      event.preventDefault();
      moveCoin(dragged, symbol);
      dragged = null;
      showWatchlist();
    });
    button.addEventListener("dragend", () => { dragged = null; showWatchlist(); });
    // Keyboard: Shift with the left or right arrow moves the focused coin.
    button.addEventListener("keydown", (event) => {
      const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
      if (!step || !event.shiftKey) return;
      event.preventDefault();
      moveCoin(symbol, watchedCoins()[watchedCoins().indexOf(symbol) + step]);
      showWatchlist();
      $("watchlist").querySelector(`[data-symbol="${symbol}"]`).focus();
    });
    $("watchlist").append(button);
  }
}

async function refreshPrices() {
  const coins = watchedCoins();
  if (!coins.length) return;
  try {
    const response = await fetch(`/api/prices?symbols=${coins.join(",")}`);
    if (response.ok) Object.assign(prices, (await response.json()).prices);
  } catch { /* keep the last prices */ }
  showWatchlist();
}

function switchList(index) {
  state.list = index;
  persist();
  showWatchlist();
  refreshPrices();
}

function showResults() {
  const text = $("coin").value.trim().toLowerCase();
  // Best first: the exact ticker or name, then ones starting with the text.
  const rank = (c) => {
    const words = [short(c.symbol), c.name, ...(c.others || [])].map((w) => w.toLowerCase());
    return words.includes(text) ? 0 : words.some((w) => w.startsWith(text)) ? 1 : 2;
  };
  const matches = allCoins
    .filter((c) => [short(c.symbol), c.name, ...(c.others || [])].some((w) => w.toLowerCase().includes(text)))
    .sort((a, b) => (text ? rank(a) - rank(b) : 0))
    .slice(0, 10);
  $("results").replaceChildren(...matches.map((coin) => {
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    // Show whichever of the coin's names was typed.
    const has = (name) => name.toLowerCase().includes(text);
    const name = (text && !has(coin.name) && coin.others?.find(has)) || coin.name;
    button.textContent = name === short(coin.symbol) ? name : `${name} (${short(coin.symbol)})`;
    button.addEventListener("click", () => pickCoin(coin.symbol));
    item.append(button);
    return item;
  }));
  if (!matches.length) $("results").textContent = "No coin found";
  $("results").hidden = false;
}

function pickCoin(symbol) {
  state.symbol = symbol;
  $("coin").value = short(symbol);
  $("results").hidden = true;
  persist();
  showWatchlist();
  refresh({ reset: true });
}

const theme = () => THEMES[state.theme];
const colorFor = (name) => theme().colors[name.startsWith("bb") ? "bb" : name];
const HISTOGRAMS = new Set(["volume", "macdHist"]);
const DASHED = new Set(["bbUpper", "bbMiddle", "bbLower", "stochD"]);
const TITLES = { fng: "Fear & Greed", rsi: "RSI", stochK: "Stoch %K", stochD: "Stoch %D", volume: "Volume", macdHist: "Histogram", macd: "MACD", macdSignal: "Signal", cmf: "CMF" };

function persist() {
  save("charter", { ...state, on: [...state.on] });
}

// Show enough decimals for cheap coins such as SHIB.
function priceFormat(price) {
  const precision = price >= 100 ? 2 : price >= 1 ? 4 : price >= 0.01 ? 5 : 8;
  return { type: "price", precision, minMove: Number((10 ** -precision).toFixed(precision)) };
}

// The index is daily: each candle gets the latest day that began before it ended.
// Candles from before the index started (2018) are left blank.
function fearGreedAt(time, end) {
  const history = fng.history;
  let lo = 0, hi = history.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (history[mid][0] < end) lo = mid + 1; else hi = mid;
  }
  const day = history[lo - 1];
  return day && day[0] > time - 86400 ? day : null;
}

function fearGreedPoints() {
  const candles = data.candles;
  const step = candles.length > 1 ? candles.at(-1).time - candles.at(-2).time : 86400;
  return candles.map((c, i) => {
    const day = fearGreedAt(c.time, candles[i + 1]?.time ?? c.time + step);
    return day ? { time: c.time, value: day[1] } : { time: c.time };
  });
}

async function refreshFearGreed() {
  if (!state.on.has("fng") || Date.now() - fng.at < (fng.history.length ? 3600000 : 60000)) return;
  fng = { ...fng, at: Date.now() };
  try {
    const response = await fetch("/api/feargreed");
    if (!response.ok) return;
    fng = { history: (await response.json()).history, at: Date.now() };
    if (data && lines.fng) lines.fng.setData(fearGreedPoints());
    showStatus();
  } catch { /* the panel stays empty and is retried */ }
}

function points(key) {
  const name = key.split("~")[0]; // "~outline" series repeat a line's values
  if (name === "fng") return fearGreedPoints();
  return data.candles.map((c, i) => {
    const value = data.indicators[name][i];
    if (value === null) return { time: c.time };
    // Volume follows the candle's direction; the MACD histogram follows its sign.
    if (HISTOGRAMS.has(name)) {
      const rising = name === "volume" ? c.close >= c.open : value >= 0;
      return { time: c.time, value, color: rising ? theme().up : theme().down };
    }
    return { time: c.time, value };
  });
}

// Open, high, low, close and % change of the candle under the mouse, or of the
// newest candle when the mouse is off the chart.
const legend = document.createElement("div");
legend.id = "ohlc";
let hovered = null; // time of the candle under the mouse

function showLegend() {
  const candles = data?.candles;
  legend.hidden = !candles;
  if (!candles) return;
  let i = hovered === null ? -1 : candles.findIndex((c) => c.time === hovered);
  if (i < 0) i = candles.length - 1;
  const c = candles[i];
  const way = c.close >= c.open ? "up" : "down";
  // Measured from the previous close, as TradingView does; the very first candle has none.
  const before = i ? candles[i - 1].close : c.open;
  const change = ((c.close - before) / before) * 100;
  const digits = priceFormat(candles.at(-1).close).precision;
  const number = (value) => value.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  const part = (label, text, colour = way) => {
    const span = document.createElement("span");
    const name = document.createElement("b");
    name.textContent = label;
    const value = document.createElement("span");
    value.className = colour;
    value.textContent = text;
    if (label) span.append(name);
    span.append(value);
    return span;
  };
  legend.replaceChildren(
    part("O", number(c.open)), part("H", number(c.high)), part("L", number(c.low)), part("C", number(c.close)),
    part("", `${change < 0 ? "" : "+"}${change.toFixed(2)}%`, change < 0 ? "down" : "up"),
  );
}

chart.subscribeCrosshairMove((event) => {
  hovered = event.point && event.time !== undefined ? event.time : null;
  showLegend();
});

// Rebuild all series. Called when the theme or the set of indicators changes.
function draw() {
  const t = theme();
  const range = chart.timeScale().getVisibleLogicalRange();
  if (candleSeries) chart.removeSeries(candleSeries);
  Object.values(lines).forEach((series) => chart.removeSeries(series));
  candleSeries = null;
  lines = {};
  chart.applyOptions({
    layout: { background: { color: t.bg }, textColor: t.text, fontSize: 14 },
    grid: { vertLines: { color: t.grid }, horzLines: { color: t.grid } },
  });
  $("chart").append(legend);
  showLegend();
  if (!data) return;

  candleSeries = chart.addSeries(CandlestickSeries, {
    upColor: t.up, downColor: t.down,
    wickUpColor: t.edge || t.up, wickDownColor: t.edge || t.down,
    borderUpColor: t.edge || t.up, borderDownColor: t.edge || t.down,
    priceFormat: priceFormat(data.candles.at(-1).close),
  }, 0);
  candleSeries.setData(data.candles);
  drawings.attach();

  let pane = 0;
  for (const toggle of TOGGLES.filter((x) => state.on.has(x.id))) {
    const paneIndex = toggle.pane ? ++pane : 0;
    for (const name of toggle.lines) {
      const price = priceFormat(data.candles.at(-1).close);
      const format = name === "volume" ? { type: "volume" }
        : name === "cmf" ? { type: "price", precision: 2, minMove: 0.01 }
        : name === "fng" ? { type: "price", precision: 0, minMove: 1 }
        : name === "rsi" || name.startsWith("stoch") ? undefined
        : price;
      // Ink Blast: a wider black line underneath gives each line a comic outline.
      if (t.outline && !HISTOGRAMS.has(name) && !DASHED.has(name)) {
        const under = chart.addSeries(LineSeries, {
          color: "#000000", lineWidth: t.outline, priceLineVisible: false,
          lastValueVisible: false, crosshairMarkerVisible: false,
          ...(format ? { priceFormat: format } : {}),
        }, paneIndex);
        under.setData(points(name));
        lines[`${name}~outline`] = under;
      }
      const series = chart.addSeries(HISTOGRAMS.has(name) ? HistogramSeries : LineSeries, {
        color: colorFor(name),
        ...(HISTOGRAMS.has(name) ? {} : { lineWidth: t.width, lineStyle: DASHED.has(name) ? 2 : 0 }),
        priceLineVisible: false,
        lastValueVisible: Boolean(toggle.pane),
        title: toggle.pane ? TITLES[name] : "",
        ...(format ? { priceFormat: format } : {}),
      }, paneIndex);
      if (name === "cmf") series.createPriceLine({ price: 0, color: t.text, lineWidth: 1, lineStyle: 2, axisLabelVisible: false });
      if (name === "fng") {
        for (const price of [25, 75]) series.createPriceLine({ price, color: t.text, lineWidth: 1, lineStyle: 2, axisLabelVisible: false });
      }
      series.setData(points(name));
      lines[name] = series;
    }
  }
  // Grow the chart as indicator panels are added, so none gets squashed.
  $("chart").style.height = `${Math.max(520, window.innerHeight - 400, 380 + 130 * pane)}px`;
  chart.panes().forEach((p, i) => p.setStretchFactor(i === 0 ? 3 : 1));
  if (range) chart.timeScale().setVisibleLogicalRange(range);
}

// The first `keep` candles of `head`, followed by all of `tail`.
function join(head, keep, tail, more) {
  const indicators = {};
  for (const name in tail.indicators) {
    indicators[name] = head.indicators[name].slice(0, keep).concat(tail.indicators[name]);
  }
  return { ...tail, more, candles: head.candles.slice(0, keep).concat(tail.candles), indicators };
}

function setAll() {
  candleSeries.setData(data.candles);
  showLegend();
  Object.entries(lines).forEach(([name, series]) => series.setData(points(name)));
}

// Load the next older page when the view gets close to the first candle.
async function loadOlder() {
  const range = chart.timeScale().getVisibleLogicalRange();
  if (loadingOlder || !data?.more || !candleSeries || !range || range.from > 100) return;
  loadingOlder = true;
  const started = generation;
  let wait = 300;
  try {
    const response = await fetch(`/api/chart?symbol=${state.symbol}&interval=${state.interval}&before=${data.candles[0].time}`);
    if (!response.ok) throw new Error();
    const older = await response.json();
    if (started !== generation) return;
    const view = chart.timeScale().getVisibleLogicalRange();
    const added = older.candles.length;
    data = { ...join({ ...older }, added, data, older.more), source: data.source, symbol: data.symbol };
    setAll();
    // Stay on the same candles: their positions moved by the number added.
    chart.timeScale().setVisibleLogicalRange({ from: view.from + added, to: view.to + added });
  } catch {
    wait = 5000;
  }
  setTimeout(() => {
    if (started !== generation) return;
    loadingOlder = false;
    loadOlder();
  }, wait);
}

function money(value) {
  const [size, unit] = [[1e12, "T"], [1e9, "B"], [1e6, "M"], [1e3, "K"]].find(([s]) => value >= s) || [1, ""];
  return `$${(value / size).toFixed(2)}${unit}`;
}

function showStatus() {
  if (!data) return;
  const last = data.candles.at(-1).close;
  const cap = caps[state.symbol];
  // Tickers are not unique: hide a figure whose price is far from the chart's.
  const matches = Boolean(cap?.marketCap) && Math.abs(cap.price / last - 1) < 0.2;
  const today = state.on.has("fng") ? fng.history.at(-1) : null;
  // [style name, text]. Ink Blast draws the named parts as badges.
  const parts = [
    ["name", `${data.source} ${data.symbol}`],
    ["", state.interval],
    ["", `last price ${last.toFixed(priceFormat(last).precision)}`],
    ...(matches ? [["cap", `market cap ${money(cap.marketCap)}`]] : []),
    ...(today ? [["fear", `fear & greed ${today[1]} (${today[2]})`]] : []),
    ["", `updated ${new Date().toLocaleTimeString()}`],
  ];
  $("status").replaceChildren(...parts.flatMap(([kind, text], i) => {
    const part = document.createElement("span");
    part.className = kind;
    part.textContent = text;
    if (!i) return [part];
    const dot = document.createElement("span");
    dot.className = "dot";
    dot.textContent = " · ";
    return [dot, part];
  }));
  $("capsource").hidden = !matches;
  $("fngsource").hidden = !today;
}

// Fetched apart from the candles, so a slow or missing figure never delays the chart.
async function refreshCap() {
  const symbol = state.symbol;
  const cap = caps[symbol];
  if (cap && Date.now() - cap.at < (cap.marketCap ? 600000 : 60000)) return;
  caps[symbol] = { marketCap: null, ...cap, at: Date.now() };
  try {
    const response = await fetch(`/api/marketcap?symbol=${symbol}`);
    if (!response.ok) return;
    const next = await response.json();
    if (next.marketCap) caps[symbol] = { ...next, at: Date.now() };
    if (symbol === state.symbol) showStatus();
  } catch { /* leave it out of the status line */ }
}

// Ink Blast only: a comic burst and speech bubble for the 24-hour move.
function showStickers() {
  const quote = state.theme === "ink" ? prices[state.symbol] : null;
  $("stickers").hidden = !quote;
  if (!quote) $("why").hidden = true;
  if (!quote) return;
  const move = quote.change;
  $("burst").firstElementChild.textContent = move >= 2 ? "PUMP!" : move <= -2 ? "DUMP!" : "CHILL!";
  $("bubble").textContent = `${short(state.symbol)} ${move >= 0 ? "+" : ""}${move.toFixed(2)}% in 24h`;
  $("bubble").className = move >= 0 ? "up" : "down";
  const name = short(state.symbol);
  const size = `${Math.abs(move).toFixed(2)}%`;
  $("why").textContent = move >= 2
    ? `PUMP! ${name} is up ${size} in the last 24 hours. A rise of 2% or more shows PUMP.`
    : move <= -2
      ? `DUMP! ${name} is down ${size} in the last 24 hours. A drop of 2% or more shows DUMP.`
      : `CHILL! ${name} has not moved 2% or more in the last 24 hours (${move >= 0 ? "+" : "-"}${size}), so just chill.`;
  $("why").hidden = $("burst").getAttribute("aria-expanded") !== "true";
}

async function refreshStickers() {
  showStickers();
  if (state.theme !== "ink") return;
  const symbol = state.symbol;
  try {
    const response = await fetch(`/api/prices?symbols=${symbol}`);
    if (response.ok) Object.assign(prices, (await response.json()).prices);
  } catch { /* no sticker without a price */ }
  showStickers();
}

async function refresh({ reset = false } = {}) {
  const id = ++requestId;
  if (reset) {
    generation++;
    zoom.stop();
    loadingOlder = false;
    data = null;
    draw();
    $("status").textContent = "Loading…";
    $("stickers").hidden = true;
    $("why").hidden = true;
    $("burst").setAttribute("aria-expanded", "false"); // closed for the next coin
    $("capsource").hidden = true;
    $("fngsource").hidden = true;
  }
  try {
    const response = await fetch(`/api/chart?symbol=${state.symbol}&interval=${state.interval}`);
    if (!response.ok) throw new Error((await response.json()).detail);
    const next = await response.json();
    if (id !== requestId) return; // the user already picked something else
    // Keep the history already scrolled back to, and replace only the newest part.
    const start = next.candles[0].time;
    if (data && next.source === data.source && start <= data.candles.at(-1).time) {
      const keep = data.candles.filter((c) => c.time < start).length;
      data = join(data, keep, next, data.more);
    } else data = next;
    if (reset || !candleSeries) {
      draw();
      chart.timeScale().setVisibleLogicalRange({ from: data.candles.length - 150, to: data.candles.length + 3 });
    } else {
      setAll();
    }
    showStatus();
    refreshCap();
    refreshFearGreed();
    refreshStickers();
  } catch (error) {
    if (id === requestId) $("status").textContent = `${error.message || "Could not load data"}. Retrying shortly.`;
  }
}

function applyTheme() {
  document.body.dataset.theme = state.theme;
  drawings.setTheme(state.theme);
  drawings.setFlame(state.flame);
  $("flame").hidden = state.theme !== "ink";
  $("flame").setAttribute("aria-pressed", state.flame);
  document.querySelector("h1").textContent = state.theme === "classic" ? "Toon Chart Classic" : "Toon Chart";
  $("theme").value = state.theme;
  for (const toggle of TOGGLES) {
    const swatch = document.querySelector(`[data-swatch="${toggle.id}"]`);
    swatch.style.background = colorFor(toggle.lines[0]);
  }
  draw();
  refreshStickers();
}

function buildToggles() {
  for (const toggle of TOGGLES) {
    const button = document.createElement("button");
    button.type = "button";
    button.innerHTML = `<span class="swatch" data-swatch="${toggle.id}"></span>${toggle.label}`;
    button.setAttribute("aria-pressed", state.on.has(toggle.id));
    button.addEventListener("click", () => {
      state.on.has(toggle.id) ? state.on.delete(toggle.id) : state.on.add(toggle.id);
      button.setAttribute("aria-pressed", state.on.has(toggle.id));
      persist();
      draw();
      showStatus();
      refreshFearGreed();
    });
    $("toggles").append(button);
  }
}

// Off: the crosshair follows the mouse. On: it snaps to the open, high, low or
// close of whichever candle's column the mouse is in.
function applyMagnet() {
  const { Normal, MagnetOHLC } = LightweightCharts.CrosshairMode;
  chart.applyOptions({ crosshair: { mode: state.magnet ? MagnetOHLC : Normal } });
  drawings.setMagnet(state.magnet);
  $("magnet").setAttribute("aria-pressed", state.magnet);
}

// Full names arrive after the chart, so a slow reply never holds it up.
async function loadNames() {
  try {
    const { names, others } = await (await fetch("/api/names")).json();
    for (const coin of allCoins) {
      const ticker = short(coin.symbol);
      if (coin.name !== ticker) continue; // already has a built-in name
      if (names[ticker]) coin.name = names[ticker];
      else if (others[ticker]?.length === 1) coin.name = others[ticker][0];
      else coin.others = others[ticker];
      coinNames[coin.symbol] = coin.name;
    }
    if (!$("results").hidden) showResults();
    showWatchlist();
  } catch { /* search by ticker and the built-in names */ }
}

async function start() {
  buildToggles();
  applyTheme();
  applyMagnet();
  $("flame").addEventListener("click", () => {
    state.flame = !state.flame;
    persist();
    drawings.setFlame(state.flame);
    $("flame").setAttribute("aria-pressed", state.flame);
  });
  $("magnet").addEventListener("click", () => {
    state.magnet = !state.magnet;
    persist();
    applyMagnet();
  });
  const { coins, intervals } = await (await fetch("/api/coins")).json();
  allCoins = coins;
  coinNames = Object.fromEntries(coins.map((c) => [c.symbol, c.name]));
  loadNames();
  for (const interval of intervals) $("interval").add(new Option(interval, interval));
  $("coin").value = short(state.symbol);
  $("interval").value = state.interval;

  $("coin").addEventListener("focus", () => { $("coin").value = ""; showResults(); });
  $("coin").addEventListener("input", showResults);
  $("coin").addEventListener("keydown", (event) => {
    if (event.key === "Enter") $("results").querySelector("button")?.click();
    if (event.key === "Escape") $("coin").blur();
  });
  document.querySelector(".search").addEventListener("focusout", (event) => {
    if (event.currentTarget.contains(event.relatedTarget)) return;
    // Wait a moment: some browsers don't focus a button when it is clicked.
    setTimeout(() => {
      if (document.activeElement === $("coin")) return;
      $("results").hidden = true;
      $("coin").value = short(state.symbol);
    }, 200);
  });
  $("interval").addEventListener("change", (event) => {
    state.interval = event.target.value;
    persist();
    refresh({ reset: true });
  });
  $("watch").addEventListener("click", () => {
    const list = state.lists[state.list];
    list.coins = list.coins.includes(state.symbol)
      ? list.coins.filter((c) => c !== state.symbol)
      : [...list.coins, state.symbol].slice(0, MAX_COINS);
    persist();
    showWatchlist();
    refreshPrices();
  });
  $("newlist").addEventListener("click", () => {
    if (state.lists.length >= MAX_LISTS) return;
    state.lists.push({ name: `List ${state.lists.length + 1}`, coins: [] });
    switchList(state.lists.length - 1);
  });
  $("listname").addEventListener("change", () => {
    state.lists[state.list].name = $("listname").value.trim() || `List ${state.list + 1}`;
    $("listname").blur();
    persist();
    showWatchlist();
  });
  $("deletelist").addEventListener("click", () => {
    const list = state.lists[state.list];
    if (state.lists.length === 1 || (list.coins.length && !confirm(`Delete "${list.name}"?`))) return;
    state.lists.splice(state.list, 1);
    switchList(Math.max(0, state.list - 1));
  });
  for (const button of document.querySelectorAll("[data-tool]")) {
    button.addEventListener("click", () => {
      drawings.setTool(button.dataset.tool);
      document.querySelectorAll("[data-tool]").forEach((b) => b.setAttribute("aria-pressed", b === button));
    });
  }
  $("undo").addEventListener("click", drawings.undo);
  document.addEventListener("keydown", (event) => {
    // Ctrl+Z (Cmd+Z on a Mac). Inside a text box it still undoes typing.
    if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.key.toLowerCase() !== "z") return;
    if (event.target.matches("input, textarea")) return;
    event.preventDefault();
    drawings.undo();
  });
  $("clear").addEventListener("click", drawings.clear);
  showWatchlist();
  refreshPrices();
  $("burst").addEventListener("click", () => {
    $("burst").setAttribute("aria-expanded", $("burst").getAttribute("aria-expanded") !== "true");
    showStickers();
  });
  $("theme").addEventListener("change", (event) => {
    state.theme = event.target.value;
    try { sessionStorage.setItem("toonchart-style", state.theme); } catch { /* storage blocked */ }
    persist();
    applyTheme();
  });

  chart.timeScale().subscribeVisibleLogicalRangeChange(loadOlder);
  await refresh({ reset: true });
  setInterval(() => {
    if (document.hidden) return;
    refresh();
    refreshPrices();
  }, 10000);
}

start();
