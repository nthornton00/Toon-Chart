// Trend lines and freehand drawing. Points are stored as {time, price}, not
// screen pixels, so drawings stay on the right candles when you zoom, scroll or
// change timeframe.
window.createDrawings = function ({ chart, getSeries, getCandles, getSymbol, load, save }) {
  const COLORS = { comic: "#ff4fb0", classic: "#ffb454", ink: "#ff2bd6" };
  let tool = "move";
  let theme = "comic";
  let magnet = false;
  let strokes = load();          // { BTCUSDT: [ {type, points} ] }
  let history = [];              // earlier versions, for undo
  let active = null;             // the stroke being drawn
  let measure = null;            // the last measurement (not saved)
  let requestUpdate = () => {};
  let editor = null;             // the open note's text box
  let moving = null;             // the note being dragged

  const list = () => strokes[getSymbol()] || [];

  // Time <-> candle index, extrapolating past either end of the data.
  function timeToIndex(time) {
    const c = getCandles();
    const step = c[1].time - c[0].time;
    const last = c.length - 1;
    if (time <= c[0].time) return (time - c[0].time) / step;
    if (time >= c[last].time) return last + (time - c[last].time) / step;
    let lo = 0, hi = last;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (c[mid].time <= time) lo = mid; else hi = mid;
    }
    return lo + (time - c[lo].time) / (c[hi].time - c[lo].time);
  }
  function indexToTime(index) {
    const c = getCandles();
    const step = c[1].time - c[0].time;
    const last = c.length - 1;
    if (index <= 0) return c[0].time + index * step;
    if (index >= last) return c[last].time + (index - last) * step;
    const i = Math.floor(index);
    return c[i].time + (index - i) * (c[i + 1].time - c[i].time);
  }

  // Candle index <-> x pixel is a straight line; measure it from two candles.
  function xScale() {
    const scale = chart.timeScale();
    const zero = scale.logicalToCoordinate(0);
    return { zero, width: (scale.logicalToCoordinate(100) - zero) / 100 };
  }
  function toPixel(point) {
    const { zero, width } = xScale();
    return { x: zero + timeToIndex(point.time) * width, y: getSeries().priceToCoordinate(point.price) };
  }

  function span(seconds) {
    const hours = Math.round(Math.abs(seconds) / 3600);
    if (hours >= 48) return `${Math.round(hours / 24)} days`;
    return hours >= 1 ? `${hours} h` : `${Math.round(Math.abs(seconds) / 60)} min`;
  }

  // Shaded box from the first point to the second, labelled with the change.
  function paintMeasure(ctx, { points: [start, end] }) {
    const a = toPixel(start), b = toPixel(end);
    const change = end.price - start.price;
    const percent = (change / start.price) * 100;
    const color = change >= 0 ? "#1f9d4c" : "#d62f1f";
    const sign = change >= 0 ? "+" : "-";
    const bars = Math.abs(Math.round(timeToIndex(end.time) - timeToIndex(start.time)));
    const size = Math.abs(change);
    const digits = size >= 100 ? 2 : size >= 1 ? 4 : size >= 0.01 ? 5 : 8;
    const lines = [
      `${sign}${Math.abs(percent).toFixed(2)}%  (${sign}${size.toFixed(digits)})`,
      `${bars} bars, ${span(end.time - start.time)}`,
    ];

    ctx.save();
    ctx.fillStyle = change >= 0 ? "rgba(31,157,76,0.18)" : "rgba(214,47,31,0.18)";
    ctx.fillRect(a.x, a.y, b.x - a.x, b.y - a.y);
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();

    // Keep the label inside the chart.
    ctx.font = "700 15px system-ui, sans-serif";
    const width = Math.max(...lines.map((t) => ctx.measureText(t).width)) + 16;
    const height = 46;
    const maxX = chart.timeScale().width() - width - 2;
    const maxY = chart.panes()[0].getHeight() - height - 2;
    const x = Math.max(2, Math.min(maxX, b.x + 8));
    const y = Math.max(2, Math.min(maxY, b.y - height / 2));
    ctx.fillStyle = color;
    ctx.fillRect(x, y, width, height);
    ctx.fillStyle = "#fff";
    ctx.textBaseline = "top";
    lines.forEach((t, i) => ctx.fillText(t, x + 8, y + 7 + i * 19));
    ctx.restore();
  }

  // Notes: a box of wrapped text whose top left corner sits on a time and price.
  // Each style's note matches its panels and buttons.
  const NOTES = {
    comic: { font: '600 19px "Barlow Condensed", sans-serif', fill: "#fff1cc", text: "#0b0b0b", edge: "#0b0b0b", border: 3, shadow: 5, radius: 10 },
    classic: { font: "400 15px system-ui, sans-serif", fill: "#1a1f2e", text: "#e6e8ee", edge: "#4a5066", border: 1, shadow: 0, radius: 6 },
    ink: { font: '700 17px "Comic Neue", "Comic Sans MS", sans-serif', fill: "#fff200", text: "#000", edge: "#000", border: 5, shadow: 8, radius: [16, 10, 18, 9] },
  };
  const NOTE_WIDTH = 240, LINE = 20, PAD = 8;
  const measurer = document.createElement("canvas").getContext("2d");

  function wrap(text) {
    measurer.font = NOTES[theme].font;
    const fits = (t) => measurer.measureText(t).width <= NOTE_WIDTH;
    const out = [];
    for (const paragraph of text.split("\n")) {
      let line = "";
      for (let word of paragraph.split(" ")) {
        const joined = line ? `${line} ${word}` : word;
        if (fits(joined)) { line = joined; continue; }
        if (line) out.push(line);
        while (!fits(word)) { // a word longer than the box is cut
          let n = word.length - 1;
          while (n > 1 && !fits(word.slice(0, n))) n--;
          out.push(word.slice(0, n));
          word = word.slice(n);
        }
        line = word;
      }
      out.push(line);
    }
    return out;
  }

  function noteBox(note) {
    const { x, y } = toPixel(note.points[0]);
    const lines = wrap(note.text);
    const width = Math.max(...lines.map((t) => measurer.measureText(t).width)) + PAD * 2;
    return { x, y, width, height: lines.length * LINE + PAD * 2, lines };
  }

  const noteAt = (p) => list().findLast((s) => {
    if (s.type !== "text") return false;
    const b = noteBox(s);
    return p.x >= b.x && p.x <= b.x + b.width && p.y >= b.y && p.y <= b.y + b.height;
  });

  function paintNote(ctx, note) {
    const b = noteBox(note);
    const style = NOTES[theme];
    const shape = (dx, dy) => { ctx.beginPath(); ctx.roundRect(b.x + dx, b.y + dy, b.width, b.height, style.radius); };
    ctx.save();
    if (style.shadow) { shape(style.shadow, style.shadow); ctx.fillStyle = "#0b0b0b"; ctx.fill(); }
    shape(0, 0);
    ctx.fillStyle = style.fill;
    ctx.fill();
    ctx.strokeStyle = style.edge;
    ctx.lineWidth = style.border;
    ctx.stroke();
    ctx.fillStyle = style.text;
    ctx.font = style.font;
    ctx.textBaseline = "middle";
    b.lines.forEach((t, i) => ctx.fillText(t, b.x + PAD, b.y + PAD + i * LINE + LINE / 2));
    ctx.restore();
  }

  // A real text box over the chart. Enter or clicking away saves, Escape cancels.
  function openNote(point, note) {
    const box = element.getBoundingClientRect();
    const { x, y } = toPixel(point);
    const symbol = getSymbol(); // the coin may change before the note is saved
    const field = document.createElement("textarea");
    field.className = "note";
    field.value = note?.text || "";
    field.maxLength = 280;
    field.rows = 3;
    field.placeholder = "Type a note, then press Enter";
    field.setAttribute("aria-label", "Chart note");
    field.style.left = `${window.scrollX + Math.max(0, Math.min(box.left + x, document.documentElement.clientWidth - 270))}px`;
    field.style.top = `${window.scrollY + box.top + y}px`;
    let done = false;
    const close = (keep) => {
      if (done) return;
      done = true;
      editor = null;
      const text = field.value.trim();
      field.remove();
      if (!keep || text === (note?.text || "")) return;
      const all = strokes[symbol] || [];
      const next = { type: "text", points: [point], text };
      // An emptied note is deleted.
      change(note ? all.flatMap((s) => (s === note ? (text ? [next] : []) : [s])) : [...all, next], symbol);
    };
    field.addEventListener("blur", () => close(true));
    field.addEventListener("keydown", (event) => {
      if (event.key === "Escape") close(false);
      else if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); close(true); }
    });
    editor = { close };
    document.body.append(field);
    field.focus();
  }

  function paint(ctx) {
    if (!getSeries() || !getCandles()) return;
    ctx.save();
    ctx.lineCap = ctx.lineJoin = "round";
    const drawing = active && active.type !== "measure" ? [...list(), active] : list();
    for (const stroke of drawing) {
      if (stroke.type === "text") continue; // painted last, above the lines
      const points = stroke.points.map(toPixel);
      ctx.beginPath();
      points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
      if (theme !== "classic") { ctx.strokeStyle = "#0b0b0b"; ctx.lineWidth = theme === "ink" ? 12 : 7; ctx.stroke(); }
      ctx.strokeStyle = COLORS[theme];
      ctx.lineWidth = { comic: 4, classic: 2, ink: 6 }[theme];
      ctx.stroke();
      if (theme === "ink" && stroke.type === "trend") {
        for (const p of points) {
          ctx.beginPath();
          ctx.arc(p.x, p.y, 8, 0, 2 * Math.PI);
          ctx.fillStyle = "#fff200";
          ctx.strokeStyle = "#0b0b0b";
          ctx.lineWidth = 4;
          ctx.fill();
          ctx.stroke();
        }
      }
    }
    ctx.restore();
    for (const note of list()) if (note.type === "text") paintNote(ctx, moving?.note === note ? moving.preview : note);
    const shown = active?.type === "measure" ? active : measure;
    if (shown && shown.symbol === getSymbol() && shown.points.length > 1) paintMeasure(ctx, shown);
  }

  // Ink Blast: chunky outlined candles with a drop shadow, painted over the
  // chart's own. Skipped when zoomed out too far for outlines to be readable.
  function paintCandles(ctx) {
    const candles = getCandles(), range = chart.timeScale().getVisibleLogicalRange();
    if (theme !== "ink" || !getSeries() || !candles || !range) return;
    const { zero, width: spacing } = xScale();
    if (spacing < 8) return;
    const width = Math.round(spacing * 0.78);
    const edge = spacing < 14 ? 1.5 : spacing < 26 ? 2.5 : 4;
    const y = (price) => getSeries().priceToCoordinate(price);
    ctx.save();
    ctx.lineCap = ctx.lineJoin = "round";
    ctx.strokeStyle = "#000";
    const last = Math.min(candles.length - 1, Math.ceil(range.to));
    for (let i = Math.max(0, Math.floor(range.from)); i <= last; i++) {
      const c = candles[i], x = zero + i * spacing, left = x - width / 2;
      const top = y(Math.max(c.open, c.close));
      const height = Math.max(3, y(Math.min(c.open, c.close)) - top);
      ctx.lineWidth = edge + 1;
      ctx.beginPath();
      ctx.moveTo(x, y(c.high));
      ctx.lineTo(x, y(c.low));
      ctx.stroke();
      ctx.fillStyle = "#000";
      ctx.fillRect(left + edge, top + edge, width, height);
      ctx.fillStyle = c.close >= c.open ? "#39ff14" : "#ff1f4b";
      ctx.fillRect(left, top, width, height);
      ctx.lineWidth = edge;
      ctx.strokeRect(left, top, width, height);
      if (width > 14 && height > 10) {
        ctx.fillStyle = "#fff";
        ctx.fillRect(left + edge, top + edge, 2, height - 2 * edge);
      }
    }
    ctx.restore();
  }
  const candlePrimitive = {
    paneViews: () => [{
      zOrder: () => "normal",
      renderer: () => ({ draw: (target) => target.useMediaCoordinateSpace(({ context }) => paintCandles(context)) }),
    }],
  };

  // Ink Blast: the newest candle catches fire once it is up 2% or more from its
  // own open. It goes out when the candle closes, and the next one starts cold.
  const FIRE_AT = 0.02;
  const still = window.matchMedia("(prefers-reduced-motion: reduce)");
  let burning = false;
  let flameOn = true;              // the Flame button

  function hotCandle() {
    const c = getCandles();
    if (!flameOn || theme !== "ink" || !getSeries() || !c || c.length < 2) return null;
    const last = c[c.length - 1];
    const closes = last.time + (last.time - c[c.length - 2].time);
    if (Date.now() / 1000 >= closes) return null;
    return (last.close - last.open) / last.open >= FIRE_AT ? last : null;
  }

  // Painted underneath every candle, so the flame can never cover a neighbour.
  function paintFire(ctx) {
    const candle = hotCandle();
    burning = Boolean(candle);
    if (!candle) return;
    const { zero, width: spacing } = xScale();
    const x = zero + (getCandles().length - 1) * spacing;
    const top = getSeries().priceToCoordinate(candle.close);
    const bottom = getSeries().priceToCoordinate(candle.open);
    const half = Math.max(1, spacing * 0.39);
    const wide = half + Math.min(9, Math.max(4, spacing * 0.19)); // hugs the body
    const u = Math.min(1.5, wide / 13.4);
    const base = bottom + 8 * u, tall = base - top;
    const phase = still.matches ? 0 : performance.now() / 110;
    const wave = (n) => (still.matches ? 0 : Math.sin(phase * 1.7 + n * 2.1));

    // One flame outline. k narrows it, up is how far the tips rise above the price.
    function flame(k, up, lift) {
      const path = new Path2D();
      const X = (dx) => x + dx * k, Y = (v) => base - lift - v;
      const curve = (a, b, d, e) => path.quadraticCurveTo(X(a), Y(b), X(d), Y(e));
      const w = wide, h = tall, lick = (n) => up * (1 + 0.16 * wave(n)), sway = (n) => w * 0.08 * wave(n);
      path.moveTo(X(0), Y(0));
      curve(-w, 0, -w, h * 0.17);
      curve(-w, h * 0.3, -w * 0.95 + sway(1), h * 0.44);
      curve(-w * 0.9, h * 0.36, -w * 0.72, h * 0.34);
      curve(-w * 1.05, h * 0.55, -w, h * 0.72);
      curve(-w * 0.9, h * 0.64, -w * 0.74, h * 0.66);
      curve(-w * 1.05, h * 0.9, -w * 0.92 + sway(2), h + lick(2) * 0.62);
      curve(-w * 0.75, h + up * 0.2, -w * 0.36, h + up * 0.22);
      curve(-w * 0.55, h + up * 0.7, w * 0.14 + sway(3) * 2, h + lick(3));
      curve(-w * 0.04, h + up * 0.55, w * 0.42, h + up * 0.28);
      curve(w * 0.8, h + up * 0.34, w * 0.9 + sway(4), h + lick(4) * 0.72);
      curve(w * 1.08, h * 0.92, w, h * 0.76);
      curve(w * 0.9, h * 0.7, w * 0.74, h * 0.7);
      curve(w * 1.04, h * 0.6, w + sway(5) * 0.5, h * 0.46);
      curve(w * 0.96, h * 0.54, w * 0.74, h * 0.5);
      curve(w, h * 0.36, w, h * 0.2);
      curve(w, 0, 0, 0);
      path.closePath();
      return path;
    }

    ctx.save();
    ctx.strokeStyle = "#000";
    ctx.lineWidth = 2;
    const outer = flame(1, 30 * u, 0);
    ctx.fillStyle = "#ff2d00";
    ctx.fill(outer);
    ctx.stroke(outer);
    ctx.fillStyle = "#ff9500";
    ctx.fill(flame(0.88, 20 * u, 1));
    ctx.fillStyle = "#fff200";
    ctx.fill(flame(0.77, 11 * u, 2));
    ctx.lineWidth = 1.5;
    [[-9, 28, 2.6], [9, 33, 2.2], [-2, 38, 1.6]].forEach(([dx, v, r], n) => {
      const sx = x + dx * u, sy = base - tall - (v + 3 * wave(n + 6)) * u, size = r * u;
      ctx.beginPath();
      ctx.moveTo(sx, sy - size * 1.8);
      ctx.lineTo(sx + size, sy);
      ctx.lineTo(sx, sy + size);
      ctx.lineTo(sx - size, sy);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    });
    ctx.restore();
  }
  const firePrimitive = {
    paneViews: () => [{
      zOrder: () => "bottom",
      renderer: () => ({ draw: (target) => target.useMediaCoordinateSpace(({ context }) => paintFire(context)) }),
    }],
  };
  // Repaint while something is alight, to make it flicker.
  setInterval(() => {
    if (burning && !document.hidden && !still.matches) requestUpdate();
  }, 110);

  // A Lightweight Charts "primitive": the chart calls draw() whenever it repaints.
  const primitive = {
    attached: (params) => { requestUpdate = params.requestUpdate; },
    detached: () => { requestUpdate = () => {}; },
    paneViews: () => [{
      zOrder: () => "top",
      renderer: () => ({ draw: (target) => target.useMediaCoordinateSpace(({ context }) => paint(context)) }),
    }],
  };

  const element = chart.chartElement();

  function pointer(event) {
    const box = element.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  }
  const inPricePane = ({ x, y }) =>
    x >= 0 && x <= chart.timeScale().width() && y >= 0 && y <= chart.panes()[0].getHeight();
  function toData({ x, y }) {
    const { zero, width } = xScale();
    return { time: indexToTime((x - zero) / width), price: getSeries().coordinateToPrice(y) };
  }

  // With Magnet on, a line or measure point jumps to the open, high, low or close
  // nearest the mouse, on the candle whose column it is in.
  function place(p) {
    if (!magnet || tool === "free") return toData(p);
    const { zero, width } = xScale();
    const candle = getCandles()[Math.round((p.x - zero) / width)];
    if (!candle) return toData(p); // past either end of the data
    const gap = (price) => Math.abs(getSeries().priceToCoordinate(price) - p.y);
    const price = [candle.open, candle.high, candle.low, candle.close].reduce((a, b) => (gap(b) < gap(a) ? b : a));
    return { time: candle.time, price };
  }

  function change(next, symbol = getSymbol()) {
    history.push(JSON.stringify(strokes));
    strokes = { ...strokes, [symbol]: next };
    save(strokes);
    requestUpdate();
  }

  function distanceToSegment(p, a, b) {
    const dx = b.x - a.x, dy = b.y - a.y;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
  }

  // With a drawing tool picked, a plain drag draws. Holding Space makes it move
  // the chart instead, without leaving the tool.
  let panning = false, over = false;

  // Zooming works with every tool; only dragging inside the chart differs.
  function applyControls() {
    const drag = tool === "move" || panning;
    chart.applyOptions({
      handleScroll: { mouseWheel: true, pressedMouseMove: drag, horzTouchDrag: tool === "move", vertTouchDrag: tool === "move" },
      // The wheel stays off here: zoom.js handles it.
      handleScale: { mouseWheel: false, pinch: true, axisPressedMouseMove: true, axisDoubleClickReset: true },
    });
    element.style.cursor = panning ? "grab" : tool === "move" ? "" : tool === "text" ? "text" : "crosshair";
    element.style.touchAction = tool === "move" ? "" : "none";
  }
  function setPanning(on) {
    if (panning === on) return;
    panning = on;
    applyControls();
  }
  element.addEventListener("pointerenter", () => { over = true; });
  element.addEventListener("pointerleave", () => { over = false; });
  // Only with the mouse over the chart, so Space still works on buttons and in text.
  document.addEventListener("keydown", (event) => {
    if (event.code !== "Space" || tool === "move" || !over || event.target.matches("input, textarea")) return;
    event.preventDefault();
    setPanning(true);
  });
  document.addEventListener("keyup", (event) => {
    if (event.code !== "Space" || !panning) return;
    event.preventDefault();
    setPanning(false);
  });
  window.addEventListener("blur", () => setPanning(false));

  element.addEventListener("pointerdown", (event) => {
    // A second finger means a pinch zoom, not a drawing.
    if (event.pointerType === "touch" && !event.isPrimary) { active = moving = null; requestUpdate(); return; }
    if (panning) return;
    if (editor) { event.preventDefault(); editor.close(true); return; } // clicking away saves
    const p = pointer(event);
    if (tool === "move" || !getSeries() || !getCandles() || !inPricePane(p) || event.button !== 0) return;
    if (tool === "text") {
      event.preventDefault(); // keeps the focus for the text box
      const note = noteAt(p);
      if (!note) return openNote(toData(p));
      element.setPointerCapture(event.pointerId);
      moving = { note, preview: note, from: p, corner: toPixel(note.points[0]), moved: false };
      return;
    }
    if (tool === "erase") {
      const hit = noteAt(p) || list().findLast((s) => {
        const points = s.points.map(toPixel);
        return points.some((a, i) => i && distanceToSegment(p, points[i - 1], a) < 9);
      });
      if (hit) change(list().filter((s) => s !== hit));
      return;
    }
    element.setPointerCapture(event.pointerId);
    measure = null;
    active = { type: tool, symbol: getSymbol(), points: [place(p)] };
    requestUpdate();
  });

  element.addEventListener("pointermove", (event) => {
    if (moving) {
      const p = pointer(event);
      const dx = p.x - moving.from.x, dy = p.y - moving.from.y;
      if (!moving.moved && Math.hypot(dx, dy) < 5) return; // a click, not a drag
      moving.moved = true;
      moving.preview = { ...moving.note, points: [toData({ x: moving.corner.x + dx, y: moving.corner.y + dy })] };
      requestUpdate();
      return;
    }
    if (!active) return;
    const point = place(pointer(event));
    if (active.type !== "free") active.points[1] = point;
    else active.points.push(point);
    requestUpdate();
  });

  function finish() {
    if (moving) {
      const { note, preview, moved } = moving;
      moving = null;
      if (moved) change(list().map((s) => (s === note ? preview : s)));
      else openNote(note.points[0], note); // a click edits the note
      return;
    }
    if (!active) return;
    const done = active;
    active = null;
    if (done.type === "measure") measure = done;
    else if (done.points.length > 1) change([...list(), { type: done.type, points: done.points }]);
    requestUpdate();
  }
  element.addEventListener("pointerup", finish);
  element.addEventListener("pointercancel", () => { active = moving = null; requestUpdate(); });

  return {
    attach: () => {
      getSeries().attachPrimitive(firePrimitive);
      getSeries().attachPrimitive(candlePrimitive);
      getSeries().attachPrimitive(primitive);
    },
    setMagnet: (on) => { magnet = on; },
    setFlame: (on) => { flameOn = on; requestUpdate(); },
    setTheme: (name) => { theme = name; burning = false; requestUpdate(); },
    setTool(name) {
      editor?.close(true);
      tool = name;
      active = measure = null;
      requestUpdate();
      panning = false;
      applyControls();
    },
    undo() {
      if (!history.length) return;
      strokes = JSON.parse(history.pop());
      save(strokes);
      requestUpdate();
    },
    clear() { if (list().length) change([]); },
  };
};
