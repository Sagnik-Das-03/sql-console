"use strict";
/* Draws one measure from a query result: bars for categories, a line for dates or numbers. */

const MAX_BARS = 100;
const numeric = (value) => typeof value === "number" ? value
  : value?.type === "number" && Number.isFinite(Number(value.text)) ? Number(value.text) : null;
const label = (value) => value === null ? "NULL" : typeof value === "object" ? value.text : String(value);
const isDate = (value) => typeof value === "string" && /^\d{4}-\d{2}(-\d{2})?([ T]\d{2}:\d{2}.*)?$/.test(value)
  && !Number.isNaN(Date.parse(value));

function columnKinds({ columns, rows }) {
  return columns.map((_, i) => {
    const filled = rows.map((row) => row[i]).filter((value) => value !== null);
    if (!filled.length) return "text";
    if (filled.every((value) => numeric(value) !== null)) return "number";
    return filled.every(isDate) ? "date" : "text";
  });
}

function canChart(result) {
  return result.rows.length > 1 && result.columns.length > 1 && columnKinds(result).includes("number");
}

function chartView(result) {
  const kinds = columnKinds(result);
  let x = kinds.findIndex((kind) => kind !== "number");
  if (x < 0) x = 0;
  const y = kinds.findIndex((kind, i) => kind === "number" && i !== x);
  const picker = (choices, chosen) => {
    const select = el("select", {}, ...choices.map(([value, text]) => el("option", { value, textContent: text })));
    select.value = chosen;
    select.onchange = draw;
    return select;
  };
  const named = result.columns.map((name, i) => [i, name]);
  const type = picker([["bar", "Bars"], ["line", "Line"]], kinds[x] === "date" ? "line" : "bar");
  const across = picker(named, x);
  const measure = picker(named.filter(([i]) => kinds[i] === "number"), y < 0 ? x : y);
  const note = el("span", { className: "chart-note" });
  const plot = el("div", { className: "plot" });

  function draw() {
    const xi = Number(across.value), yi = Number(measure.value);
    let points = result.rows.map((row) => ({ name: label(row[xi]), raw: row[xi], value: numeric(row[yi]), text: label(row[yi]) }));
    const bars = type.value === "bar";
    const notes = [];
    if (result.truncated) notes.push(`only the first ${result.rows.length.toLocaleString()} rows are loaded`);
    if (bars && points.length > MAX_BARS) {
      points = points.slice(0, MAX_BARS);
      notes.push(`showing the first ${MAX_BARS} bars`);
    }
    note.textContent = notes.length ? `Note: ${notes.join("; ")}.` : "";
    plot.setAttribute("aria-label", `${result.columns[yi]} by ${result.columns[xi]}`);
    if (bars) drawBars(plot, points);
    else drawLine(plot, points, kinds[xi]);
  }

  // Redraws when shown or resized, because a line chart needs its real width.
  let width = 0;
  new ResizeObserver(() => {
    if (plot.clientWidth && plot.clientWidth !== width) { width = plot.clientWidth; draw(); }
  }).observe(plot);
  return el("div", { className: "chart" },
    el("div", { className: "chart-controls" }, type, el("label", {}, "of ", measure), el("label", {}, "by ", across), note), plot);
}

function drawBars(plot, points) {
  const values = points.map((point) => point.value ?? 0);
  const low = Math.min(0, ...values), span = Math.max(0, ...values) - low || 1;
  const percent = (value) => ((value - low) / span) * 100;
  plot.replaceChildren(el("div", { className: "bars" }, ...points.flatMap((point) => {
    const bar = el("div", { className: `bar${point.value < 0 ? " negative" : ""}` });
    bar.style.left = `${percent(Math.min(0, point.value))}%`;
    bar.style.width = `${percent(Math.abs(point.value) + low)}%`;
    const value = el("span", { className: "bar-value", textContent: point.value === null ? "NULL" : shortNumber(point.value) });
    value.style.left = `${percent(Math.max(0, point.value))}%`;
    const tip = `${point.text}\n${point.name}`;
    return [
      el("span", { className: "bar-name", textContent: point.name, title: point.name }),
      el("div", { className: "bar-track", title: tip }, el("div", { className: "bar-scale" }, bar, value)),
    ];
  })));
}

const shortNumber = (value) => Math.abs(value) >= 1e6
  ? value.toLocaleString(undefined, { notation: "compact", maximumFractionDigits: 2 })
  : value.toLocaleString(undefined, { maximumFractionDigits: 2 });

function niceTicks(low, high) {
  if (low === high) { low -= Math.abs(low) || 1; high += Math.abs(high) || 1; }
  const rough = (high - low) / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((n) => n * power).find((n) => n >= rough);
  const ticks = [];
  for (let i = Math.floor(low / step); i <= Math.ceil(high / step); i++) ticks.push(i * step);
  return ticks;
}

function svg(tag, attributes, text) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  if (text !== undefined) node.textContent = text;
  return node;
}

function drawLine(plot, all, kind) {
  let points = all.filter((point) => point.raw !== null);
  points.forEach((point, i) => {
    point.at = kind === "number" ? numeric(point.raw) : kind === "date" ? Date.parse(point.raw) : i;
  });
  points.sort((a, b) => a.at - b.at);
  const values = points.map((point) => point.value).filter((value) => value !== null);
  if (!values.length) return plot.replaceChildren(el("p", { className: "hint", textContent: "Nothing to draw." }));

  const width = Math.max(plot.clientWidth, 280), height = 300;
  const ticks = niceTicks(values.reduce((a, b) => Math.min(a, b)), values.reduce((a, b) => Math.max(a, b)));
  const tickText = ticks.map((tick) => Math.abs(ticks.at(-1)) >= 10000 || Math.abs(ticks[0]) >= 10000
    ? tick.toLocaleString(undefined, { notation: "compact" }) : tick.toLocaleString(undefined, { maximumSignificantDigits: 6 }));
  const left = 18 + 7 * Math.max(...tickText.map((text) => text.length)), right = width - 20, top = 14, bottom = height - 30;
  const first = points[0].at, range = points.at(-1).at - first || 1;
  const px = (point) => left + ((point.at - first) / range) * (right - left);
  const py = (value) => bottom - ((value - ticks[0]) / (ticks.at(-1) - ticks[0])) * (bottom - top);

  const root = svg("svg", { width, height, role: "img", tabindex: 0, "aria-label": plot.getAttribute("aria-label") });
  ticks.forEach((tick, i) => root.append(
    svg("line", { x1: left, x2: right, y1: py(tick), y2: py(tick), class: "gridline" }),
    svg("text", { x: left - 8, y: py(tick) + 4, "text-anchor": "end" }, tickText[i])));

  // Labels sit under real data points, only where there is room for them.
  const last = points.at(-1);
  const room = 24 + 7 * points.reduce((most, point) => Math.max(most, Math.min(point.name.length, 16)), 0);
  let used = -Infinity;
  for (const point of points) {
    const isLast = point === last, at = px(point);
    if (!isLast && (at - used < room || right - at < room * 1.5)) continue;
    root.append(svg("text", { x: at, y: height - 8, "text-anchor": isLast && points.length > 1 ? "end" : used === -Infinity ? "start" : "middle" },
      point.name.length > 16 ? `${point.name.slice(0, 15)}…` : point.name));
    used = at + (used === -Infinity ? room / 2 : 0);
  }

  let path = "", drawing = false;
  for (const point of points) {
    if (point.value === null) { drawing = false; continue; }
    path += `${drawing ? "L" : "M"}${px(point)},${py(point.value)}`;
    drawing = true;
  }
  const cross = svg("line", { y1: top, y2: bottom, class: "crosshair", visibility: "hidden" });
  const dot = svg("circle", { r: 5, class: "dot", visibility: "hidden" });
  root.append(cross, svg("path", { d: path, class: "series" }), dot);
  points.forEach((point, i) => {
    const alone = point.value !== null && (points[i - 1]?.value ?? null) === null && (points[i + 1]?.value ?? null) === null;
    if (alone) root.append(svg("circle", { cx: px(point), cy: py(point.value), r: 4, class: "dot" }));
  });

  const tip = el("div", { className: "tip", hidden: true });
  let current = -1;
  const show = (index) => {
    current = index;
    const point = points[index], at = px(point);
    cross.setAttribute("x1", at); cross.setAttribute("x2", at); cross.setAttribute("visibility", "visible");
    dot.setAttribute("visibility", point.value === null ? "hidden" : "visible");
    dot.setAttribute("cx", at); dot.setAttribute("cy", py(point.value ?? 0));
    tip.replaceChildren(el("strong", { textContent: point.text }), el("span", { textContent: point.name }));
    tip.hidden = false;
    tip.style.left = `${at > width / 2 ? at - tip.offsetWidth - 12 : at + 12}px`;
  };
  const hide = () => { current = -1; tip.hidden = true; for (const mark of [cross, dot]) mark.setAttribute("visibility", "hidden"); };
  root.onpointermove = (event) => {
    const at = event.clientX - root.getBoundingClientRect().left;
    let best = 0;
    points.forEach((point, i) => { if (Math.abs(px(point) - at) < Math.abs(px(points[best]) - at)) best = i; });
    show(best);
  };
  root.onpointerleave = root.onblur = hide;
  root.onkeydown = (event) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!step) return;
    event.preventDefault();
    show(Math.max(0, Math.min(points.length - 1, current + step)));
  };
  plot.replaceChildren(root, tip);
}
