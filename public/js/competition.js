(async () => {
  const compId = Number(param("id"));
  const user = await requireUser();
  const tabsNav = h("nav", { class: "topbar-links", id: "tabs" },
    h("button", { type: "button", "data-tab": "challenges" }, "문제"),
    h("button", { type: "button", "data-tab": "scoreboard" }, "점수판"),
    h("button", { type: "button", "data-tab": "announcements" }, "공지사항"),
    h("button", {
      type: "button", class: "link-button", id: "logout",
      onclick: async () => {
        await api("/api/auth/logout", { method: "POST" }).catch(() => {});
        location.href = "/login";
      },
    }, "로그아웃"));
  renderNav(user, [h("a", { href: "/" }, "← 대회 변경"), h("span", { class: "topbar-user" }, user.username)], tabsNav);

  let comp;
  try {
    comp = await api(`/api/competitions/${compId}`);
  } catch (err) {
    if (err.status === 403 || err.status === 404) {
      location.replace("/");
      return;
    }
    $("main").replaceChildren(h("p", {}, err.message), h("a", { href: "/" }, "대회 선택으로 돌아가기"));
    return;
  }

  document.title = `${comp.name} · HACKLIPSE Web Team Practice CTF`;
  $("#comp-name").textContent = comp.name;
  $("#comp-time").textContent = `${fmtDate(comp.startsAt)} ~ ${fmtDate(comp.endsAt)}`;
  const stateBadge = $("#state");
  stateBadge.textContent = STATE_LABEL[comp.state];
  stateBadge.classList.add(comp.state);

  if (comp.description) {
    $("#comp-time").before(h("p", { class: "lead muted" }, comp.description));
  }

  if (comp.state === "upcoming" && !user.isAdmin) {
    document.querySelectorAll("#tabs [data-tab]").forEach((b) => b.remove());
    $("#tab-challenges").replaceChildren(block("Coming Up", h("p", { class: "lead" }, "아직 대회가 시작하지 않았어요."),
      { note: "시작 시각이 되면 자동으로 열려요." }));
    startTimer();
    return;
  }

  const canPlay = comp.state === "running" || user.isAdmin;

  const tabs = ["challenges", "scoreboard", "announcements"];
  if (!canPlay) {
    $('#tabs [data-tab="challenges"]').remove();
  }
  function showTab(name) {
    for (const t of tabs) {
      $(`#tab-${t}`).classList.toggle("hidden", t !== name);
      const btn = $(`#tabs [data-tab="${t}"]`);
      if (btn) btn.classList.toggle("active", t === name);
    }
    $("#countdown").classList.toggle("hidden", name !== "challenges");
    $("#score-chart").classList.toggle("hidden", name !== "scoreboard");
    if (name === "challenges") loadChallenges();
    if (name === "scoreboard") loadScoreboard();
    if (name === "announcements") loadAnnouncements();
    history.replaceState(null, "", `?id=${compId}#${name}`);
  }
  for (const btn of document.querySelectorAll("#tabs [data-tab]")) {
    btn.addEventListener("click", () => showTab(btn.dataset.tab));
  }

  function startTimer() {
    const box = $("#countdown");
    const units = [["days", "Days"], ["hours", "Hours"], ["minutes", "Minutes"], ["seconds", "Seconds"]];
    const caption = h("div", { class: "cd-caption" });
    const nums = {};
    const row = h("div", { class: "cd-row" });
    units.forEach(([key, name], i) => {
      if (i > 0) row.append(h("span", { class: "cd-colon", "aria-hidden": "true" }, ":"));
      nums[key] = h("span", { class: "cd-num" });
      row.append(h("div", { class: `cd-unit u${i}` }, nums[key], h("span", { class: "cd-name" }, name)));
    });
    const fill = h("i");
    const progress = h("div", { class: "cd-progress" },
      h("span", { class: "cd-edge mono" }, fmtDay(comp.startsAt)),
      h("div", { class: "cd-bar" }, fill),
      h("span", { class: "cd-edge mono" }, fmtDay(comp.endsAt)));
    box.replaceChildren(caption, row, progress);

    function setNum(el, text) {
      const old = [...el.children];
      if (old.length !== text.length) {
        el.replaceChildren(...[...text].map((ch) => h("span", { class: "cd-digit" }, h("span", { class: "cd-d" }, ch))));
        return;
      }
      [...text].forEach((ch, i) => {
        const slot = old[i];
        const current = slot.lastElementChild;
        if (current && current.textContent === ch) return;
        if (current) {
          current.classList.add("out");
          setTimeout(() => current.remove(), 550);
        }
        slot.append(h("span", { class: "cd-d in" }, ch));
      });
    }

    function tick() {
      const now = Date.now();
      let left = 0;
      if (comp.state === "upcoming") { left = comp.startsAt - now; caption.textContent = "Starts in · 시작까지"; }
      else if (comp.state === "running") { left = comp.endsAt - now; caption.textContent = "Ends in · 종료까지"; }
      else caption.textContent = "Finished · 대회 종료";
      const s = Math.max(0, Math.floor(left / 1000));
      const pad = (n) => String(n).padStart(2, "0");
      setNum(nums.days, pad(Math.floor(s / 86400)));
      setNum(nums.hours, pad(Math.floor((s % 86400) / 3600)));
      setNum(nums.minutes, pad(Math.floor((s % 3600) / 60)));
      setNum(nums.seconds, pad(s % 60));
      const total = comp.endsAt - comp.startsAt;
      const done = comp.state === "upcoming" ? 0 : comp.state === "ended" ? 1 : (now - comp.startsAt) / total;
      fill.style.width = `${Math.min(100, Math.max(0, done * 100)).toFixed(3)}%`;
      box.classList.toggle("is-ended", comp.state === "ended");
      if ((comp.state === "upcoming" && now >= comp.startsAt) || (comp.state === "running" && now >= comp.endsAt)) {
        location.reload();
      }
    }
    tick();
    setInterval(tick, 1000);
  }
  startTimer();

  let myInstance = null;
  let instanceListeners = [];

  async function refreshInstance() {
    myInstance = await api("/api/instance");
    renderInstanceBar();
    instanceListeners.forEach((fn) => fn());
  }

  function instanceControls(inst) {
    const left = h("span", { class: "mono" });
    const update = () => {
      const ms = inst.expiresAt - Date.now();
      left.textContent = fmtLeft(ms);
      if (ms <= 0) refreshInstance();
    };
    update();
    const iv = setInterval(() => { if (!left.isConnected) clearInterval(iv); else update(); }, 1000);

    return h("div", { class: "stack" },
      h("div", {}, h("a", { class: "instance-url", href: inst.url, target: "_blank", rel: "noopener noreferrer" }, inst.url)),
      h("div", { class: "row" },
        h("span", { class: "muted" }, "남은 시간"), left,
        h("button", {
          class: "small", disabled: inst.extensionsLeft <= 0,
          onclick: async () => {
            try { await api("/api/instance/extend", { method: "POST" }); toast("30분 연장했어요.", "ok"); }
            catch (err) { toast(err.message, "error"); }
            refreshInstance();
          },
        }, `연장 (${inst.extensionsLeft}회 남음)`),
        h("button", {
          class: "small danger",
          onclick: async () => {
            if (!confirm("인스턴스를 종료할까요? 다시 시작하면 처음 상태로 돌아가요.")) return;
            await api("/api/instance/stop", { method: "POST" }).catch((err) => toast(err.message, "error"));
            refreshInstance();
          },
        }, "종료"),
      ),
    );
  }

  function renderInstanceBar() {
    const bar = clear($("#instance-bar"));
    if (!myInstance) return;
    const other = myInstance.competitionId !== compId;
    bar.append(block("Instance",
      h("div", { class: "stack" },
        h("h2", {}, myInstance.challengeName),
        instanceControls(myInstance)),
      { sub: "실행 중", note: other ? "다른 대회의 인스턴스예요." : null }));
  }


  function difficulty(points) {
    if (points <= 100) return "Easy";
    if (points <= 250) return "Medium";
    return "Hard";
  }

  async function loadChallenges() {
    const box = $("#tab-challenges");
    let list;
    try {
      list = await api(`/api/competitions/${compId}/challenges`);
    } catch (err) {
      box.replaceChildren(block("Challenges", h("p", { class: "lead" }, err.message)));
      return;
    }
    clear(box);
    if (!list.length) {
      box.append(block("Challenges", h("p", { class: "lead muted" }, "아직 공개된 문제가 없어요.")));
      return;
    }

    const solvedTotal = list.filter((c) => c.solved).length;
    for (const [gi, cat] of ["web", "osint"].entries()) {
      const items = list.filter((c) => c.category === cat);
      if (!items.length) continue;
      box.append(block(CATEGORY_LABEL[cat],
        h("div", { class: "items chal-items" }, items.map((c) => {
          const diff = difficulty(c.points);
          const status = c.solved ? "Solved" : c.hasInstance ? "Instance" : "—";
          return h("button", {
            type: "button",
            class: `item chal-item${c.solved ? " is-solved" : ""}${c.hidden ? " is-hidden" : ""}`,
            onclick: () => openChallenge(c.id),
          },
            h("span", { class: "item-title" },
              c.solved ? h("span", { class: "chal-check", role: "img", "aria-label": "해결함" }) : null, c.name),
            h("span", { class: "item-meta" }, `${c.points} pts · `,
              h("span", { class: `chal-diff ${diff.toLowerCase()}` }, diff)),
            c.hidden ? h("span", { class: "item-meta" }, "숨김 (관리자만 보임)") : null,
            h("span", { class: "item-date" }, `${status} · ${c.solveCount} ${c.solveCount === 1 ? "solve" : "solves"}`),
          );
        })),
        {
          sub: count(items.length, items.length === 1 ? "Challenge" : "Challenges"),
          note: gi === 0 ? `${list.length}문제 중 ${solvedTotal}문제 해결` : null,
        }));
    }
  }

  async function openChallenge(id) {
    let ch;
    try {
      ch = await api(`/api/challenges/${id}`);
    } catch (err) {
      toast(err.message, "error");
      return;
    }

    const instanceBox = h("div");
    const result = h("div", { class: "form-error" });
    const flagInput = h("input", { name: "flag", placeholder: "hacklipse{...}", maxlength: 256, autocomplete: "off" });

    const content = h("div", { class: "stack" },
      h("div", { class: "row" },
        h("span", { class: `badge ${ch.category}` }, CATEGORY_LABEL[ch.category]),
        h("span", { class: "muted" }, `${ch.points}점`),
        ch.solved ? h("span", { class: "result-ok" }, "✓ 해결함") : null),
      h("h2", {}, ch.name),
      multiline(ch.description),
      ch.attachment
        ? h("div", {}, "첨부파일: ", h("a", { href: ch.attachment.url }, ch.attachment.name))
        : null,
      ch.hints.length ? renderHints(ch.hints) : null,
      ch.hasInstance ? instanceBox : null,
      canPlay ? h("form", {
        onsubmit: async (e) => {
          e.preventDefault();
          result.className = "form-error";
          result.textContent = "";
          try {
            const r = await api(`/api/challenges/${id}/submit`, { method: "POST", body: { flag: flagInput.value } });
            if (r.alreadySolved) {
              result.className = "result-ok";
              result.textContent = "이미 해결한 문제예요.";
            } else if (r.correct) {
              result.className = "result-ok";
              result.textContent = "정답이에요! 🎉";
              loadChallenges();
            } else {
              result.textContent = "틀렸어요.";
            }
          } catch (err) {
            result.textContent = err.message;
          }
        },
      },
        h("div", { class: "row" }, flagInput, h("button", { class: "primary", type: "submit" }, "제출")),
        result,
      ) : null,
    );

    function renderInstance() {
      clear(instanceBox);
      instanceBox.append(h("h3", {}, "인스턴스"));
      if (myInstance && myInstance.challengeId === id) {
        instanceBox.append(h("div", { class: "box" }, instanceControls(myInstance)));
      } else {
        const btn = h("button", {
          class: "primary",
          onclick: async () => {
            btn.disabled = true;
            btn.textContent = "생성 중...";
            try {
              await api(`/api/challenges/${id}/instance`, { method: "POST" });
              toast("인스턴스를 만들었어요. 접속까지 몇 초 걸릴 수 있어요.", "ok");
            } catch (err) {
              toast(err.message, "error");
            }
            refreshInstance();
          },
        }, "인스턴스 시작");
        instanceBox.append(h("div", { class: "box stack" },
          h("div", { class: "muted" },
            myInstance
              ? `지금 다른 문제(${myInstance.challengeName})의 인스턴스가 실행 중이에요. 한 번에 하나만 실행할 수 있어요.`
              : "나만 쓰는 문제 서버를 만들어요. 30분 뒤 자동으로 삭제돼요."),
          myInstance ? null : btn,
        ));
      }
    }

    if (ch.hasInstance) {
      renderInstance();
      instanceListeners.push(renderInstance);
    }
    openModal(content, {
      onClose: () => { instanceListeners = instanceListeners.filter((fn) => fn !== renderInstance); },
    });
    flagInput.focus();
  }

  function renderHints(hints) {
    return h("div", { class: "stack" },
      h("h3", {}, "힌트"),
      hints.map((hint, i) => {
        const box = h("div", { class: "box" });
        const draw = (data) => {
          clear(box);
          if (data.unlocked) {
            box.append(h("div", { class: "muted" }, `힌트 ${i + 1}${data.cost ? ` (-${data.cost}점)` : ""}`), multiline(data.content));
          } else {
            box.append(h("div", { class: "row" },
              h("span", {}, `힌트 ${i + 1}`),
              h("button", {
                class: "small",
                disabled: !canPlay,
                onclick: async () => {
                  if (!confirm(`이 힌트를 열면 ${data.cost}점이 차감돼요. 열까요?`)) return;
                  try { draw(await api(`/api/hints/${data.id}/unlock`, { method: "POST" })); }
                  catch (err) { toast(err.message, "error"); }
                },
              }, `열기 (-${data.cost}점)`),
            ));
          }
        };
        draw(hint);
        return box;
      }),
    );
  }

  let scoreTimer = null;
  async function loadScoreboard() {
    const box = $("#tab-scoreboard");
    let rows;
    try {
      rows = await api(`/api/competitions/${compId}/scoreboard`);
    } catch (err) {
      box.replaceChildren(block("Scoreboard", h("p", { class: "lead" }, err.message)));
      return;
    }
    const me = rows.find((r) => r.isMe);
    box.replaceChildren(block("Scoreboard",
      rows.length
        ? h("table", {},
            h("thead", {}, h("tr", {},
              h("th", {}, "순위"), h("th", {}, "아이디"), h("th", { class: "num" }, "점수"),
              h("th", { class: "num" }, "해결"), h("th", { class: "num" }, "마지막 정답"))),
            h("tbody", {}, rows.map((r) => h("tr", { class: r.isMe ? "me" : "" },
              h("td", { class: "rank" }, String(r.rank).padStart(2, "0")), h("td", {}, r.username),
              h("td", { class: "num" }, r.score), h("td", { class: "num" }, r.solveCount),
              h("td", { class: "num muted" }, r.lastSolvedAt ? fmtDate(r.lastSolvedAt) : "—")))))
        : h("p", { class: "lead muted" }, "아직 참가자가 없어요."),
      {
        sub: count(rows.length, rows.length === 1 ? "Player" : "Players"),
        note: comp.state === "running" ? "30초마다 새로고침돼요." : "최종 결과예요.",
        aside: me ? h("div", {}, h("div", { class: "muted" }, "My Rank"), h("div", { class: "timer" }, `${me.rank} / ${rows.length}`)) : null,
      }));
    loadScoreChart();
    clearTimeout(scoreTimer);
    if (comp.state === "running") {
      scoreTimer = setTimeout(() => { if (!$("#tab-scoreboard").classList.contains("hidden")) loadScoreboard(); }, 30000);
    }
  }

  async function loadScoreChart() {
    const box = $("#score-chart");
    try {
      renderScoreChart(box, await api(`/api/competitions/${compId}/scoreboard/history`));
    } catch (err) {
      box.replaceChildren(h("p", { class: "sc-empty" }, err.message));
    }
  }

  async function loadAnnouncements() {
    const box = $("#tab-announcements");
    let rows;
    try {
      rows = await api(`/api/competitions/${compId}/announcements`);
    } catch (err) {
      box.replaceChildren(block("Notice", h("p", { class: "lead" }, err.message)));
      return;
    }
    box.replaceChildren(block("Notice",
      rows.length
        ? h("div", { class: "stack" }, rows.map((a) => h("article", {
            class: `announcement${a.pinned ? " is-pinned" : ""}${a.important ? " is-important" : ""}`,
          },
            h("div", { class: "when" },
              a.pinned ? h("span", { class: "notice-pin" }, "상단 고정") : null,
              fmtDate(a.createdAt)),
            h("h3", {}, a.important ? h("span", { class: "badge notice-important" }, "중요") : null, a.title),
            multiline(a.body))))
        : h("p", { class: "lead muted" }, "공지사항이 없어요."),
      { sub: count(rows.length, rows.length === 1 ? "Post" : "Posts") }));
  }

  await refreshInstance();
  const initial = location.hash.slice(1);
  showTab(tabs.includes(initial) && (initial !== "challenges" || canPlay) ? initial : canPlay ? "challenges" : "scoreboard");
})();
