const SVG_NS = "http://www.w3.org/2000/svg";

function svg(tag, attrs = {}, ...children) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined && v !== null && v !== false) el.setAttribute(k, String(v));
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

function niceMax(v) {
  if (v <= 0) return 100;
  const p = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 2, 2.5, 5, 10]) if (v <= m * p) return m * p;
  return 10 * p;
}

function scoreAt(points, t) {
  let s = 0;
  for (const p of points) {
    if (p.t <= t) s = p.score;
    else break;
  }
  return s;
}

function renderScoreChart(box, data) {
  if (box._scObserver) box._scObserver.disconnect();
  const series = data.series.filter((s) => s.points.length);
  if (!series.length) {
    box.replaceChildren(
      h("div", { class: "sc-head" }, h("span", { class: "sc-title" }, "Top 5 · 점수 변화")),
      h("p", { class: "sc-empty" }, "아직 점수를 얻은 참가자가 없어요."));
    return;
  }

  const legend = h("div", { class: "sc-legend" }, series.map((s) =>
    h("span", { class: `sc-key s${s.slot}${s.isMe ? " is-me" : ""}` }, h("i"), s.username)));
  const plot = h("div", { class: "sc-plot" });
  const tip = h("div", { class: "sc-tip", role: "status" });
  plot.append(tip);
  box.replaceChildren(
    h("div", { class: "sc-head" }, h("span", { class: "sc-title" }, "Top 5 · 점수 변화"), legend),
    plot);

  const draw = () => {
    plot.querySelector("svg")?.remove();
    const W = Math.max(320, plot.clientWidth);
    const H = W < 600 ? 220 : 280;
    const m = { top: 14, right: W < 600 ? 16 : 120, bottom: 30, left: 44 };
    const t0 = data.startsAt;
    const t1 = Math.max(t0 + 3600e3, Math.min(data.now, data.endsAt));
    const allScores = series.flatMap((s) => s.points.map((p) => p.score));
    const yMin = Math.min(0, ...allScores);
    const yMax = niceMax(Math.max(...allScores, 1));
    const x = (t) => m.left + ((t - t0) / (t1 - t0)) * (W - m.left - m.right);
    const y = (v) => m.top + (1 - (v - yMin) / (yMax - yMin)) * (H - m.top - m.bottom);

    const grid = svg("g", { class: "sc-grid" });
    for (let i = 0; i <= 4; i++) {
      const v = yMin + ((yMax - yMin) * i) / 4;
      grid.append(
        svg("line", { x1: m.left, x2: W - m.right, y1: y(v), y2: y(v) }),
        svg("text", { x: m.left - 10, y: y(v), "text-anchor": "end", "dominant-baseline": "middle" }, Math.round(v)));
    }
    const span = t1 - t0;
    for (let i = 0; i <= 4; i++) {
      const t = t0 + (span * i) / 4;
      const d = new Date(t);
      const label = span > 2 * 86400e3
        ? `${d.toLocaleString("en-US", { month: "short" })}.${String(d.getDate()).padStart(2, "0")}`
        : `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
      grid.append(svg("text", { x: x(t), y: H - 8, "text-anchor": i === 0 ? "start" : i === 4 ? "end" : "middle" }, label));
    }

    const lines = svg("g", { class: "sc-lines" });
    const ends = [];
    for (const s of series) {
      let d = `M${x(t0)},${y(0)}`;
      for (const p of s.points) d += `H${x(p.t)}V${y(p.score)}`;
      d += `H${x(t1)}`;
      lines.append(svg("path", { d, class: `sc-line s${s.slot}${s.isMe ? " is-me" : ""}` }));
      const last = s.points[s.points.length - 1].score;
      lines.append(svg("circle", { cx: x(t1), cy: y(last), r: 4, class: `sc-dot s${s.slot}` }));
      ends.push({ s, y: y(last) });
    }

    const labels = svg("g", { class: "sc-labels" });
    if (m.right > 40) {
      ends.sort((a, b) => a.y - b.y);
      for (let i = 1; i < ends.length; i++) ends[i].y = Math.max(ends[i].y, ends[i - 1].y + 14);
      for (const e of ends) {
        labels.append(svg("text", { x: x(t1) + 10, y: e.y, "dominant-baseline": "middle", class: e.s.isMe ? "is-me" : null }, e.s.username));
      }
    }

    const cross = svg("line", { class: "sc-cross", y1: m.top, y2: H - m.bottom, x1: m.left, x2: m.left, visibility: "hidden" });
    const hit = svg("rect", { x: m.left, y: 0, width: W - m.left - m.right, height: H, class: "sc-hit" });
    const times = [...new Set([t0, t1, ...series.flatMap((s) => s.points.map((p) => p.t))])].sort((a, b) => a - b);

    hit.addEventListener("pointermove", (ev) => {
      const r = hit.getBoundingClientRect();
      const tRaw = t0 + ((ev.clientX - r.left) / r.width) * (t1 - t0);
      const t = times.reduce((best, v) => (Math.abs(v - tRaw) < Math.abs(best - tRaw) ? v : best), times[0]);
      const cx = x(t);
      cross.setAttribute("x1", cx);
      cross.setAttribute("x2", cx);
      cross.setAttribute("visibility", "visible");
      const rows = series.map((s) => ({ s, v: scoreAt(s.points, t) })).sort((a, b) => b.v - a.v);
      tip.replaceChildren(
        h("div", { class: "sc-tip-time mono" }, fmtDate(t)),
        ...rows.map(({ s, v }) => h("div", { class: `sc-tip-row s${s.slot}` },
          h("i"), h("span", {}, s.username), h("b", { class: "mono" }, v))));
      tip.classList.add("is-on");
      const left = (cx / W) * plot.clientWidth;
      tip.style.left = `${Math.min(Math.max(left + 14, 0), plot.clientWidth - tip.offsetWidth)}px`;
    });
    hit.addEventListener("pointerleave", () => {
      tip.classList.remove("is-on");
      cross.setAttribute("visibility", "hidden");
    });

    plot.prepend(svg("svg", { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: "sc-svg" },
      grid, lines, labels, cross, hit));
  };

  draw();
  let lastW = plot.clientWidth;
  box._scObserver = new ResizeObserver(() => {
    if (Math.abs(plot.clientWidth - lastW) > 4) { lastW = plot.clientWidth; draw(); }
  });
  box._scObserver.observe(plot);
}
