(async () => {
  const user = await requireUser();
  renderNav(user);

  $("#me-name").textContent = user.username;
  $("#me-email").textContent = user.email;
  $("#me-pills").append(...[
    user.isAdmin ? h("span", { class: "badge" }, "관리자") : null,
    user.isBanned ? h("span", { class: "badge danger" }, "이용 제한") : null,
  ].filter(Boolean));

  const summary = await api("/api/me/summary");
  const box = $("#summary");
  if (!summary.length) {
    box.append(h("p", { class: "doc-note" }, "참가할 수 있었던 대회가 아직 없어요."));
  }
  for (const s of summary) {
    box.append(h("article", { class: "me-comp" },
      h("div", { class: "me-comp-head" },
        h("span", { class: `badge ${s.competition.state}` }, STATE_LABEL[s.competition.state]),
        h("a", { href: `/competition?id=${s.competition.id}`, class: "me-comp-name" }, s.competition.name),
        h("span", { class: "me-comp-rank" },
          s.rank
            ? [h("span", { class: "muted" }, "Rank "), h("span", { class: "mono" }, String(s.rank)),
               h("span", { class: "muted" }, "  ·  Score "), h("span", { class: "mono" }, String(s.score))]
            : h("span", { class: "muted" }, "점수판 제외 계정"))),
      s.solves.length
        ? h("table", {},
            h("thead", {}, h("tr", {}, h("th", {}, "문제"), h("th", {}, "분야"), h("th", { class: "num" }, "점수"), h("th", { class: "num" }, "해결 시각"))),
            h("tbody", {}, s.solves.map((v) => h("tr", {},
              h("td", {}, v.name), h("td", {}, CATEGORY_LABEL[v.category]),
              h("td", { class: "num" }, v.points), h("td", { class: "num muted" }, fmtDate(v.solvedAt))))))
        : h("p", { class: "doc-note" }, "해결한 문제가 없어요."),
    ));
  }

  $("#pw-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.target;
    $("#pw-error").textContent = "";
    if (f.next.value !== f.next2.value) {
      $("#pw-error").textContent = "새 비밀번호 확인이 일치하지 않아요.";
      return;
    }
    try {
      await api("/api/me/password", { method: "POST", body: { currentPassword: f.current.value, newPassword: f.next.value } });
      f.reset();
      toast("비밀번호를 바꿨어요. 다른 기기에서는 다시 로그인해야 해요.", "ok");
    } catch (err) {
      $("#pw-error").textContent = err.message;
    }
  });
})();
