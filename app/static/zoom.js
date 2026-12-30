// Smooth wheel zoom. The chart library jumps a step per wheel notch; here each
// notch only moves a target, and the chart glides toward it frame by frame.
window.smoothZoom = function (chart, getCount) {
  const element = chart.chartElement();
  let target = 0;   // number of candles we want on screen
  let ratio = 0;    // where the mouse is, 0 (left edge) to 1 (right edge)
  let frame = null;
  let previous = 0; // time of the last frame

  function stop() {
    if (frame) cancelAnimationFrame(frame);
    frame = null;
  }

  function step(now) {
    const scale = chart.timeScale();
    const range = scale.getVisibleLogicalRange();
    if (!range) return stop();
    const width = range.to - range.from;
    const blend = 1 - Math.exp(-Math.max(1, now - previous) / 70);
    previous = now;
    const done = Math.abs(target / width - 1) < 0.005;
    const next = done ? target : width * (target / width) ** blend;
    const anchor = range.from + ratio * width; // the candle under the mouse stays put
    scale.setVisibleLogicalRange({ from: anchor - ratio * next, to: anchor + (1 - ratio) * next });
    frame = done ? null : requestAnimationFrame(step);
  }

  element.addEventListener("wheel", (event) => {
    // Sideways swipes still scroll, and drawing tools keep the chart still.
    if (!event.deltaY || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
    if (chart.options().handleScroll.pressedMouseMove === false) return;
    const scale = chart.timeScale();
    const range = scale.getVisibleLogicalRange();
    if (!range) return;
    event.preventDefault(); // don't scroll the page
    // Some browsers count in lines or pages. A trackpad pinch sends small ctrl+wheel steps.
    const unit = [1, 16, 400][event.deltaMode] * (event.ctrlKey ? 5 : 1);
    const delta = Math.max(-240, Math.min(240, event.deltaY * unit));
    const x = event.clientX - element.getBoundingClientRect().left;
    ratio = Math.max(0, Math.min(1, x / scale.width()));
    const from = frame ? target : range.to - range.from;
    // Don't zoom out much past the history loaded so far (more loads as you go).
    const widest = Math.max(from, Math.min(scale.width() / 0.06, getCount() * 1.3));
    target = Math.max(10, Math.min(widest, from * Math.exp(delta * 0.0018)));
    if (!frame) {
      previous = performance.now();
      frame = requestAnimationFrame(step);
    }
  }, { passive: false });
  element.addEventListener("pointerdown", stop); // grabbing the chart ends the glide
  return { stop };
};
