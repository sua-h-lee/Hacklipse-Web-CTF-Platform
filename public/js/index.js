(async () => {
  const loading = Promise.all([requireUser(), api("/api/competitions")]);
  intro(loading);
  const [user, comps] = await loading;
  renderNav(user);

  const order = { running: 0, upcoming: 1, ended: 2 };
  const list = [...comps].sort((a, b) =>
    order[a.state] - order[b.state] ||
    (a.state === "ended" ? b.endsAt - a.endsAt : a.startsAt - b.startsAt));

  const stage = $("#cover-stage");
  const layers = new Map();
  const tones = ["tone-green", "tone-blue", "tone-red"];
  list.forEach((c, i) => {
    const layer = h("div", { class: `cover-layer${c.imageUrl ? "" : ` is-empty ${tones[i % tones.length]}`}` },
      c.imageUrl ? h("img", { src: c.imageUrl, alt: "", decoding: "async" }) : null);
    stage.append(layer);
    layers.set(c.id, layer);
  });

  const timers = [];
  const box = $("#comp-list");
  if (!list.length) {
    box.append(h("p", { class: "comp-empty muted" }, "아직 등록된 대회가 없어요."));
  }

  for (const state of ["running", "upcoming", "ended"]) {
    const items = list.filter((c) => c.state === state);
    if (!items.length) continue;
    const group = h("section", { class: `comp-group is-${state}` },
      h("div", { class: "comp-group-head" },
        h("span", { class: "comp-group-label" }, STATE_LABEL[state]),
        h("span", { class: "comp-group-count mono" }, String(items.length).padStart(2, "0"))));

    items.forEach((c, i) => {
      const canEnter = c.state !== "upcoming" || user.isAdmin;
      const status = h("span", { class: "comp-status" });
      timers.push({ el: status, comp: c });
      const action = c.state === "running" ? "입장하기 →"
        : c.state === "ended" ? "결과 보기 →"
        : user.isAdmin ? "미리 보기 (관리자) →" : "아직 입장할 수 없어요";

      const row = h(canEnter ? "a" : "div", {
        class: `comp-row is-${c.state}${canEnter ? "" : " is-locked"}`,
        href: canEnter ? `/competition?id=${c.id}` : null,
      },
        h("span", { class: "comp-no mono" }, String(i + 1).padStart(3, "0")),
        h("span", { class: "comp-name" },
          c.name,
          c.description ? h("span", { class: "comp-desc" }, c.description) : null),
        h("span", { class: "comp-state" }, action, status),
        h("span", { class: "comp-date mono" }, `${fmtDay(c.startsAt)} — ${fmtDay(c.endsAt)}`),
      );

      row.addEventListener("mouseenter", () => showCover(c.id));
      row.addEventListener("focus", () => showCover(c.id));
      group.append(row);
    });
    box.append(group);
  }

  function showCover(id) {
    for (const [cid, layer] of layers) layer.classList.toggle("is-active", cid === id);
    stage.classList.add("is-visible");
    document.body.classList.add("has-cover");
  }
  function hideCover() {
    stage.classList.remove("is-visible");
    document.body.classList.remove("has-cover");
  }
  box.addEventListener("mouseleave", hideCover);
  box.addEventListener("focusout", (e) => { if (!box.contains(e.relatedTarget)) hideCover(); });

  function tick() {
    const now = Date.now();
    for (const { el, comp } of timers) {
      if (comp.state === "running") el.textContent = `종료까지 ${fmtLeft(comp.endsAt - now)}`;
      else if (comp.state === "upcoming") el.textContent = `시작까지 ${fmtLeft(comp.startsAt - now)}`;
      if ((comp.state === "running" && now >= comp.endsAt) || (comp.state === "upcoming" && now >= comp.startsAt)) {
        location.reload();
      }
    }
  }
  tick();
  setInterval(tick, 1000);
})();
