(async () => {
  const user = await requireUser();
  renderNav(user);
  if (!user.isAdmin) {
    $("main").replaceChildren(h("p", {}, "관리자만 접근할 수 있어요."));
    return;
  }

  const view = $("#view");
  let competitions = [];
  let selectedCompId = Number(sessionStorage.getItem("admin.comp")) || null;

  function toLocalInput(ms) {
    const d = new Date(ms);
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
  function fromLocalInput(value) {
    const ms = new Date(value).getTime();
    return Number.isNaN(ms) ? null : ms;
  }

  async function loadCompetitions() {
    competitions = await api("/api/admin/competitions");
    if (!competitions.some((c) => c.id === selectedCompId)) {
      const pick = competitions.find((c) => c.state === "running")
        || competitions.find((c) => c.state === "upcoming")
        || competitions[0];
      selectedCompId = pick ? pick.id : null;
    }
  }

  function compPicker(onChange) {
    const select = h("select", {
      onchange: () => {
        selectedCompId = Number(select.value);
        sessionStorage.setItem("admin.comp", selectedCompId);
        onChange();
      },
    }, competitions.map((c) => h("option", { value: c.id, selected: c.id === selectedCompId },
      `${c.name} (${STATE_LABEL[c.state]})`)));
    return select;
  }

  function errorBox() {
    return h("div", { class: "form-error" });
  }

  async function run(fn, errEl) {
    try {
      if (errEl) errEl.textContent = "";
      return await fn();
    } catch (err) {
      if (errEl) errEl.textContent = err.message;
      else toast(err.message, "error");
      throw err;
    }
  }

  const views = { competitions: viewCompetitions, challenges: viewChallenges, announcements: viewAnnouncements,
    users: viewUsers, submissions: viewSubmissions, instances: viewInstances };

  let currentView = null;
  async function show(name) {
    if (!views[name]) name = "competitions";
    currentView = name;
    for (const b of document.querySelectorAll("#side button")) b.classList.toggle("active", b.dataset.view === name);
    location.hash = name;
    clear(view).append(h("p", { class: "muted" }, "불러오는 중..."));
    await loadCompetitions();
    await views[name]();
  }
  for (const b of document.querySelectorAll("#side button")) b.addEventListener("click", () => show(b.dataset.view));

  async function viewCompetitions() {
    clear(view).append(
      h("div", { class: "admin-toolbar" },
        h("h2", {}, "대회"),
        h("button", { class: "primary", onclick: () => competitionForm() }, "+ 새 대회")),
      h("p", { class: "muted" },
        "회차마다 대회를 새로 만들어요. '복제'를 누르면 문제와 힌트가 새 대회로 복사돼요(점수·제출 기록은 복사되지 않음). " +
        "복사된 문제는 숨김 상태로 시작하고, 플래그는 그대로 복사되니 꼭 바꿔 주세요."),
      h("div", { class: "panel" }, h("table", {},
        h("thead", {}, h("tr", {}, h("th", {}, "이름"), h("th", {}, "상태"), h("th", {}, "기간"), h("th", { class: "num" }, "문제 수"), h("th", {}, "이미지"), h("th", {}, ""))),
        h("tbody", {}, competitions.map((c) => h("tr", {},
          h("td", {}, h("a", { href: `/competition?id=${c.id}` }, c.name)),
          h("td", {}, h("span", { class: `badge ${c.state}` }, STATE_LABEL[c.state])),
          h("td", { class: "mono" }, `${fmtDate(c.startsAt)} ~ ${fmtDate(c.endsAt)}`),
          h("td", { class: "num" }, c.challengeCount),
          h("td", { class: c.imageUrl ? "" : "muted" }, c.imageUrl ? "있음" : "없음"),
          h("td", {}, h("div", { class: "row" },
            h("button", { class: "small", onclick: () => competitionForm(c) }, "수정"),
            h("button", { class: "small", onclick: () => competitionForm(c, { duplicate: true }) }, "복제"),
            h("button", { class: "small danger", onclick: () => deleteCompetition(c) }, "삭제"),
          )),
        ))),
      )),
    );
  }

  function competitionForm(c, { duplicate = false } = {}) {
    const now = Date.now();
    const name = h("input", { value: c ? (duplicate ? `${c.name} (새 회차)` : c.name) : "", maxlength: 100 });
    const desc = h("textarea", { maxlength: 2000 }, c ? c.description : "");
    const starts = h("input", { type: "datetime-local", value: toLocalInput(c && !duplicate ? c.startsAt : now + 86400000) });
    const ends = h("input", { type: "datetime-local", value: toLocalInput(c && !duplicate ? c.endsAt : now + 2 * 86400000) });
    const err = errorBox();
    const title = duplicate ? `"${c.name}" 복제` : c ? "대회 수정" : "새 대회";

    const modal = openModal(h("form", {
      onsubmit: async (e) => {
        e.preventDefault();
        const body = {
          name: name.value.trim(), description: desc.value,
          startsAt: fromLocalInput(starts.value), endsAt: fromLocalInput(ends.value),
        };
        await run(async () => {
          if (duplicate) await api(`/api/admin/competitions/${c.id}/duplicate`, { method: "POST", body });
          else if (c) await api(`/api/admin/competitions/${c.id}`, { method: "PUT", body });
          else await api("/api/admin/competitions", { method: "POST", body });
        }, err);
        modal.close();
        toast("저장했어요.", "ok");
        show("competitions");
      },
    },
      h("h2", {}, title),
      h("label", {}, h("span", {}, "대회 이름"), name),
      h("label", {}, h("span", {}, "설명 (대회 선택 화면에 표시)"), desc),
      h("div", { class: "grid-2" },
        h("label", {}, h("span", {}, "시작"), starts),
        h("label", {}, h("span", {}, "종료"), ends)),
      err,
      h("button", { class: "primary", type: "submit" }, duplicate ? "복제하기" : "저장"),
      c && !duplicate ? imageEditor({
        title: "대표 이미지",
        help: "대회 선택 화면에서 이 대회에 마우스를 올리면 화면 전체에 깔려요. 가로로 긴 이미지(예: 1920×1080)를 추천해요. PNG·JPG·WebP·GIF, 10MB 이하.",
        imageUrl: c.imageUrl,
        endpoint: `/api/admin/competitions/${c.id}/image`,
        onChange: loadCompetitions,
      }) : null,
      duplicate && c.imageUrl ? h("p", { class: "muted" }, "대표 이미지도 함께 복사돼요.") : null,
    ));
  }

  function imageEditor({ title, help, imageUrl, endpoint, onChange }) {
    const box = h("div", { class: "cover-editor" });
    const draw = () => {
      const file = h("input", { type: "file", accept: "image/png,image/jpeg,image/webp,image/gif" });
      clear(box).append(
        h("h3", {}, title),
        h("p", { class: "muted" }, help),
        imageUrl ? h("img", { class: "cover-preview", src: imageUrl, alt: "" }) : h("div", { class: "cover-empty" }, "이미지 없음"),
        h("div", { class: "row" },
          file,
          h("button", {
            type: "button", class: "small",
            onclick: async () => {
              const f = file.files[0];
              if (!f) return toast("파일을 골라 주세요.", "error");
              const r = await run(() => api(endpoint, { method: "PUT", raw: f, filename: f.name }));
              imageUrl = r.imageUrl;
              toast("이미지를 올렸어요.", "ok");
              draw();
              if (onChange) onChange();
            },
          }, "올리기"),
          imageUrl ? h("button", {
            type: "button", class: "small danger",
            onclick: async () => {
              if (!confirm(`${title}를 지울까요?`)) return;
              await run(() => api(endpoint, { method: "DELETE" }));
              imageUrl = null;
              toast("이미지를 지웠어요.", "ok");
              draw();
              if (onChange) onChange();
            },
          }, "지우기") : null,
        ),
      );
    };
    draw();
    return box;
  }

  async function deleteCompetition(c) {
    const typed = prompt(`"${c.name}" 대회와 그 안의 문제, 점수, 제출 기록, 공지가 모두 삭제되고 되돌릴 수 없어요.\n삭제하려면 대회 이름을 정확히 입력하세요.`);
    if (typed === null) return;
    await run(() => api(`/api/admin/competitions/${c.id}`, { method: "DELETE", body: { confirmName: typed } }));
    toast("삭제했어요.", "ok");
    show("competitions");
  }

  async function viewChallenges() {
    if (!selectedCompId) {
      clear(view).append(h("p", {}, "먼저 대회를 만들어 주세요."));
      return;
    }
    const list = await api(`/api/admin/competitions/${selectedCompId}/challenges`);
    clear(view).append(
      h("div", { class: "admin-toolbar" },
        h("h2", {}, "문제"),
        compPicker(viewChallenges),
        h("button", { class: "primary", onclick: () => challengeForm(null) }, "+ 새 문제")),
      h("div", { class: "panel" }, list.length ? h("table", {},
        h("thead", {}, h("tr", {}, h("th", {}, "이름"), h("th", {}, "분야"), h("th", { class: "num" }, "점수"),
          h("th", {}, "공개"), h("th", {}, "인스턴스"), h("th", {}, "첨부"), h("th", { class: "num" }, "해결"), h("th", {}, ""))),
        h("tbody", {}, list.map((ch) => h("tr", {},
          h("td", {}, ch.name),
          h("td", {}, h("span", { class: `badge ${ch.category}` }, CATEGORY_LABEL[ch.category])),
          h("td", { class: "num" }, ch.points),
          h("td", {}, ch.isVisible ? "공개" : h("span", { class: "muted" }, "숨김")),
          h("td", { class: "mono" }, ch.dockerImage || "-"),
          h("td", {}, ch.attachment || "-"),
          h("td", { class: "num" }, ch.solveCount),
          h("td", {}, h("div", { class: "row" },
            h("button", { class: "small", onclick: () => challengeForm(ch.id) }, "수정"),
            h("button", {
              class: "small danger",
              onclick: async () => {
                if (!confirm(`"${ch.name}" 문제와 풀이 기록을 삭제할까요? 되돌릴 수 없어요.`)) return;
                await run(() => api(`/api/admin/challenges/${ch.id}`, { method: "DELETE" }));
                viewChallenges();
              },
            }, "삭제"))),
        ))),
      ) : h("p", { class: "muted" }, "이 대회에 문제가 없어요.")),
    );
  }

  async function challengeForm(id) {
    const ch = id ? await api(`/api/admin/challenges/${id}`) : null;
    const f = {
      name: h("input", { value: ch?.name ?? "", maxlength: 100 }),
      category: h("select", {},
        h("option", { value: "web", selected: ch?.category === "web" }, "WEB"),
        h("option", { value: "osint", selected: ch?.category === "osint" }, "OSINT")),
      points: h("input", { type: "number", min: 0, value: ch?.points ?? 100 }),
      description: h("textarea", {}, ch?.description ?? ""),
      flag: h("input", { value: ch?.flag ?? "", placeholder: "hacklipse{...}", maxlength: 200, class: "mono" }),
      caseInsensitive: h("input", { type: "checkbox", checked: !!ch?.caseInsensitive }),
      dockerImage: h("input", { value: ch?.dockerImage ?? "", placeholder: "예: web1 (비워두면 인스턴스 없음)", class: "mono" }),
      isVisible: h("input", { type: "checkbox", checked: !!ch?.isVisible }),
      memoryMb: h("input", { type: "number", min: 64, max: 1024, step: 1, value: ch?.memoryMb ?? "", placeholder: "128" }),
      cpus: h("input", { type: "number", min: 0.1, max: 2, step: 0.1, value: ch?.cpus ?? "", placeholder: "0.5" }),
      allowSetuid: h("input", { type: "checkbox", checked: !!ch?.allowSetuid }),
      useBot: h("input", { type: "checkbox", checked: !!ch?.useBot }),
    };
    const err = errorBox();
    const comp = competitions.find((c) => c.id === (ch?.competitionId ?? selectedCompId));

    const extras = h("div", { class: "stack" });
    const modal = openModal(h("div", { class: "stack" },
      h("h2", {}, ch ? "문제 수정" : "새 문제"),
      h("div", { class: "muted" }, `대회: ${comp ? comp.name : "-"}`),
      h("form", {
        onsubmit: async (e) => {
          e.preventDefault();
          const body = {
            name: f.name.value.trim(), category: f.category.value, points: Number(f.points.value),
            description: f.description.value, flag: f.flag.value.trim(),
            caseInsensitive: f.caseInsensitive.checked, dockerImage: f.dockerImage.value.trim(),
            isVisible: f.isVisible.checked,
            memoryMb: f.memoryMb.value === "" ? null : Number(f.memoryMb.value),
            cpus: f.cpus.value === "" ? null : Number(f.cpus.value),
            allowSetuid: f.allowSetuid.checked, useBot: f.useBot.checked,
          };
          if (body.flag && !body.flag.startsWith("hacklipse{") &&
              !confirm("플래그가 hacklipse{...} 형식이 아니에요. 그래도 저장할까요?")) return;
          const r = await run(() => ch
            ? api(`/api/admin/challenges/${ch.id}`, { method: "PUT", body })
            : api(`/api/admin/competitions/${selectedCompId}/challenges`, { method: "POST", body }), err);
          toast(r && r.stoppedInstances
            ? `저장했어요. 플래그·이미지·인스턴스 설정이 바뀌어서 실행 중인 인스턴스 ${r.stoppedInstances}개를 종료했어요.`
            : "저장했어요.", "ok");
          viewChallenges();
          if (!ch) { modal.close(); challengeForm(r.id); }
        },
      },
        h("div", { class: "grid-2" },
          h("label", {}, h("span", {}, "문제 이름"), f.name),
          h("label", {}, h("span", {}, "분야"), f.category)),
        h("div", { class: "grid-2" },
          h("label", {}, h("span", {}, "점수"), f.points),
          h("label", {}, h("span", {}, "Docker 이미지 (WEB 인스턴스용)"), f.dockerImage)),
        h("label", {}, h("span", {}, "설명 (플래그 형식 안내도 여기에)"), f.description),
        h("label", {}, h("span", {}, "플래그"), f.flag),
        h("p", { class: "muted" },
          "Docker 이미지가 있는 문제는 참가자마다 플래그 끝에 난수가 붙어요. " +
          "예: hacklipse{abc} → hacklipse{abc_3f9a1c0b7e2d4a65}. 다른 사람의 플래그를 내면 오답이 되고 제출 기록에 표시돼요."),
        h("label", { class: "check" }, f.caseInsensitive, h("span", {}, "대소문자 구분 안 함 (OSINT에 추천)")),
        h("label", { class: "check" }, f.isVisible, h("span", {}, "참가자에게 공개")),
        h("h3", {}, "인스턴스 설정 (Docker 이미지가 있을 때만)"),
        h("div", { class: "grid-2" },
          h("label", {}, h("span", {}, "메모리 MB (64~1024, 비우면 기본값)"), f.memoryMb),
          h("label", {}, h("span", {}, "CPU 코어 (0.1~2, 비우면 기본값)"), f.cpus)),
        h("label", { class: "check" }, f.allowSetuid, h("span", {}, "권한 상승 허용 (setuid 바이너리로 root 얻는 문제)")),
        h("label", { class: "check" }, f.useBot, h("span", {}, "XSS 봇 사용 (문제 서버에서 http://bot:3001/visit?url=... 호출)")),
        h("p", { class: "muted" },
          "봇은 참가자 플래그를 flag 쿠키로 들고 이 문제 사이트만 방문해요. 인터넷은 막혀 있어서 탈취한 값은 문제 서버 안에 남겨야 해요."),
        err,
        h("button", { class: "primary", type: "submit" }, "저장"),
      ),
      extras,
    ), { onClose: () => {} });
    modal.box.classList.add("wide");

    if (ch) renderExtras();

    function renderExtras() {
      clear(extras);
      const fileInput = h("input", { type: "file" });
      extras.append(h("h3", {}, "첨부파일"), h("div", { class: "box stack" },
        h("div", {}, ch.attachment ? `현재: ${ch.attachment}` : "없음"),
        h("div", { class: "row" },
          fileInput,
          h("button", {
            class: "small",
            onclick: async () => {
              const file = fileInput.files[0];
              if (!file) return toast("파일을 골라 주세요.", "error");
              const r = await run(() => api(`/api/admin/challenges/${ch.id}/attachment`, {
                method: "PUT", raw: file, filename: file.name,
              }));
              ch.attachment = r.attachment;
              toast("업로드했어요.", "ok");
              renderExtras();
              viewChallenges();
            },
          }, "업로드 (기존 파일 교체)"),
          ch.attachment ? h("button", {
            class: "small danger",
            onclick: async () => {
              await run(() => api(`/api/admin/challenges/${ch.id}/attachment`, { method: "DELETE" }));
              ch.attachment = null;
              renderExtras();
              viewChallenges();
            },
          }, "삭제") : null,
        ),
      ));

      const hintText = h("textarea", { placeholder: "힌트 내용" });
      const hintCost = h("input", { type: "number", min: 0, value: 0 });
      extras.append(h("h3", {}, "힌트"), h("div", { class: "box stack" },
        ch.hints.length ? h("table", {},
          h("tbody", {}, ch.hints.map((hint) => h("tr", {},
            h("td", {}, multiline(hint.content)),
            h("td", { class: "num" }, hint.cost ? `-${hint.cost}점` : "무료"),
            h("td", {}, h("button", {
              class: "small danger",
              onclick: async () => {
                await run(() => api(`/api/admin/hints/${hint.id}`, { method: "DELETE" }));
                ch.hints = ch.hints.filter((x) => x.id !== hint.id);
                renderExtras();
              },
            }, "삭제")))))) : h("div", { class: "muted" }, "힌트 없음"),
        hintText,
        h("div", { class: "row" },
          h("span", { class: "muted" }, "차감 점수 (0 = 무료)"), hintCost,
          h("button", {
            class: "small",
            onclick: async () => {
              const r = await run(() => api(`/api/admin/challenges/${ch.id}/hints`, {
                method: "POST", body: { content: hintText.value, cost: Number(hintCost.value) },
              }));
              ch.hints.push({ id: r.id, content: hintText.value, cost: Number(hintCost.value) });
              renderExtras();
            },
          }, "힌트 추가")),
      ));
    }
  }

  async function viewAnnouncements() {
    if (!selectedCompId) {
      clear(view).append(h("p", {}, "먼저 대회를 만들어 주세요."));
      return;
    }
    const list = await api(`/api/competitions/${selectedCompId}/announcements`);
    const title = h("input", { maxlength: 200, placeholder: "제목" });
    const body = h("textarea", { maxlength: 5000, placeholder: "내용" });
    const pinned = h("input", { type: "checkbox" });
    const important = h("input", { type: "checkbox" });
    const err = errorBox();
    const toggle = async (a, patch, msg) => {
      await run(() => api(`/api/admin/announcements/${a.id}`, { method: "PATCH", body: patch }));
      toast(msg, "ok");
      viewAnnouncements();
    };
    clear(view).append(
      h("div", { class: "admin-toolbar" }, h("h2", {}, "공지사항"), compPicker(viewAnnouncements)),
      h("form", {
        class: "panel",
        onsubmit: async (e) => {
          e.preventDefault();
          await run(() => api(`/api/admin/competitions/${selectedCompId}/announcements`, {
            method: "POST", body: { title: title.value.trim(), body: body.value, pinned: pinned.checked, important: important.checked },
          }), err);
          toast("공지를 올렸어요.", "ok");
          viewAnnouncements();
        },
      }, h("label", {}, h("span", {}, "제목"), title), h("label", {}, h("span", {}, "내용"), body),
        h("label", { class: "check" }, pinned, h("span", {}, "상단 고정 (목록 맨 위에 항상 표시)")),
        h("label", { class: "check" }, important, h("span", {}, "중요 표시 (제목 옆에 \"중요\" 배지)")),
        err,
        h("button", { class: "primary", type: "submit" }, "공지 올리기")),
      h("div", { class: "section-title" }),
      h("div", { class: "stack" }, list.map((a) => h("div", { class: `panel announcement${a.pinned ? " is-pinned" : ""}` },
        h("div", { class: "row" },
          h("div", { class: "when" }, a.pinned ? h("span", { class: "notice-pin" }, "상단 고정") : null, fmtDate(a.createdAt)),
          h("button", {
            class: "small",
            onclick: () => toggle(a, { pinned: !a.pinned }, a.pinned ? "고정을 해제했어요." : "상단에 고정했어요."),
          }, a.pinned ? "고정 해제" : "상단 고정"),
          h("button", {
            class: "small",
            onclick: () => toggle(a, { important: !a.important }, a.important ? "중요 표시를 뺐어요." : "중요로 표시했어요."),
          }, a.important ? "중요 해제" : "중요 표시"),
          h("button", {
            class: "small danger",
            onclick: async () => {
              if (!confirm("이 공지를 삭제할까요?")) return;
              await run(() => api(`/api/admin/announcements/${a.id}`, { method: "DELETE" }));
              viewAnnouncements();
            },
          }, "삭제")),
        h("h3", {}, a.important ? h("span", { class: "badge notice-important" }, "중요") : null, a.title), multiline(a.body)))),
    );
  }

  async function viewUsers() {
    const list = await api("/api/admin/users");
    clear(view).append(
      h("div", { class: "admin-toolbar" }, h("h2", {}, `참가자 (${list.length}명)`)),
      h("p", { class: "muted" }, "차단하면 점수판에서 사라지고 제출·인스턴스를 쓸 수 없어요. 관리자 지정은 서버에서 npm run make-admin -- <아이디> 로 해요."),
      h("div", { class: "panel" }, h("table", {},
        h("thead", {}, h("tr", {}, h("th", {}, "#"), h("th", {}, "아이디"), h("th", {}, "이메일"), h("th", {}, "가입"), h("th", {}, "상태"), h("th", {}, ""))),
        h("tbody", {}, list.map((u) => h("tr", {},
          h("td", {}, u.id), h("td", {}, u.username), h("td", {}, u.email), h("td", {}, fmtDate(u.createdAt)),
          h("td", {}, u.isAdmin ? "관리자" : u.isBanned ? h("span", { class: "result-bad" }, "차단됨") : "정상"),
          h("td", {}, u.isAdmin ? null : h("button", {
            class: `small ${u.isBanned ? "" : "danger"}`,
            onclick: async () => {
              if (!confirm(u.isBanned ? `${u.username} 차단을 해제할까요?` : `${u.username} 을(를) 차단할까요?`)) return;
              await run(() => api(`/api/admin/users/${u.id}/ban`, { method: "POST", body: { banned: !u.isBanned } }));
              viewUsers();
            },
          }, u.isBanned ? "차단 해제" : "차단")),
        ))),
      )),
    );
  }

  async function viewSubmissions() {
    if (!selectedCompId) {
      clear(view).append(h("p", {}, "먼저 대회를 만들어 주세요."));
      return;
    }
    const list = await api(`/api/admin/competitions/${selectedCompId}/submissions?limit=500`);
    clear(view).append(
      h("div", { class: "admin-toolbar" },
        h("h2", {}, "제출 기록"), compPicker(viewSubmissions),
        h("button", { class: "small", onclick: viewSubmissions }, "새로고침")),
      h("p", { class: "muted" }, "최근 500개. \"공유 의심\"은 다른 참가자에게 발급된 플래그를 낸 경우예요(인스턴스 문제). OSINT는 서로 다른 사람이 똑같은 오답을 연달아 냈다면 답을 공유했을 수 있어요."),
      h("div", { class: "panel" }, list.length ? h("table", {},
        h("thead", {}, h("tr", {}, h("th", {}, "시각"), h("th", {}, "아이디"), h("th", {}, "문제"), h("th", {}, "제출값"), h("th", {}, "결과"))),
        h("tbody", {}, list.map((s) => h("tr", {},
          h("td", {}, fmtDate(s.submittedAt)), h("td", {}, s.username), h("td", {}, s.challengeName),
          h("td", { class: "mono" }, s.content),
          h("td", {}, s.correct ? h("span", { class: "result-ok" }, "정답")
            : s.sharedFrom ? h("span", { class: "result-bad" }, `공유 의심 (${s.sharedFrom}의 플래그)`)
            : h("span", { class: "result-bad" }, "오답"))))),
      ) : h("p", { class: "muted" }, "제출 기록이 없어요.")),
    );
  }

  async function viewInstances() {
    const list = await api("/api/admin/instances");
    const compName = (id) => competitions.find((c) => c.id === id)?.name ?? "-";
    clear(view).append(
      h("div", { class: "admin-toolbar" },
        h("h2", {}, `실행 중인 인스턴스 (${list.length}개)`),
        h("button", { class: "small", onclick: viewInstances }, "새로고침"),
        list.length ? h("button", {
          class: "small danger",
          onclick: async () => {
            if (!confirm("모든 인스턴스를 종료할까요?")) return;
            await run(() => api("/api/admin/instances/stop-all", { method: "POST" }));
            viewInstances();
          },
        }, "전부 종료") : null),
      h("div", { class: "panel" }, list.length ? h("table", {},
        h("thead", {}, h("tr", {}, h("th", {}, "아이디"), h("th", {}, "대회"), h("th", {}, "문제"), h("th", {}, "주소"), h("th", {}, "시작"), h("th", {}, "남은 시간"), h("th", {}, ""))),
        h("tbody", {}, list.map((i) => h("tr", {},
          h("td", {}, i.username), h("td", {}, compName(i.competitionId)), h("td", {}, i.challengeName),
          h("td", { class: "mono" }, h("a", { href: i.url, target: "_blank", rel: "noopener noreferrer" }, i.name)),
          h("td", {}, fmtDate(i.startedAt)), h("td", { class: "mono" }, fmtLeft(i.expiresAt - Date.now())),
          h("td", {}, h("button", {
            class: "small danger",
            onclick: async () => {
              await run(() => api(`/api/admin/instances/${i.userId}/stop`, { method: "POST" }));
              viewInstances();
            },
          }, "종료"))))),
      ) : h("p", { class: "muted" }, "실행 중인 인스턴스가 없어요.")),
    );
  }

  window.addEventListener("hashchange", () => {
    const name = location.hash.slice(1);
    if (name !== currentView) show(name);
  });

  show(location.hash.slice(1));
})();
