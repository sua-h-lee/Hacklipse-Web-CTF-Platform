async function api(path, { method = "GET", body, raw, filename } = {}) {
  const options = { method, headers: {} };
  if (raw) {
    options.headers["Content-Type"] = "application/octet-stream";
    options.headers["X-Filename"] = encodeURIComponent(filename || "file");
    options.body = raw;
  } else if (body !== undefined || method !== "GET") {
    options.headers["Content-Type"] = "application/json";
    options.body = JSON.stringify(body ?? {});
  }
  const res = await fetch(path, options);
  let data = null;
  try { data = await res.json(); } catch {}
  if (!res.ok) {
    if (res.status === 401 && !location.pathname.startsWith("/login") && !location.pathname.startsWith("/register")) {
      location.href = "/login";
    }
    const err = new Error((data && data.error) || `요청 실패 (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith("on") && typeof value === "function") el.addEventListener(key.slice(2), value);
    else if (key === "class") el.className = value;
    else if (value === true) el.setAttribute(key, "");
    else el.setAttribute(key, String(value));
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}

const $ = (sel, root = document) => root.querySelector(sel);

function clear(el) {
  while (el.firstChild) el.removeChild(el.firstChild);
  return el;
}

function param(name) {
  return new URLSearchParams(location.search).get(name);
}

function fmtDate(ms) {
  if (!ms) return "-";
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}.${p(d.getMonth() + 1)}.${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function fmtLeft(ms) {
  if (ms <= 0) return "00:00:00";
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400);
  const hh = String(Math.floor((s % 86400) / 3600)).padStart(2, "0");
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, "0");
  const ss = String(s % 60).padStart(2, "0");
  return (d ? `${d}일 ` : "") + `${hh}:${mm}:${ss}`;
}

const STATE_LABEL = { running: "진행 중", upcoming: "시작 전", ended: "종료" };
const CATEGORY_LABEL = { web: "WEB", osint: "OSINT" };

function toast(message, type = "info") {
  let box = $("#toast-box");
  if (!box) {
    box = h("div", { id: "toast-box" });
    document.body.append(box);
  }
  const t = h("div", { class: `toast toast-${type}` }, message);
  box.append(t);
  setTimeout(() => t.remove(), 3500);
}

async function requireUser() {
  return api("/api/me");
}

function renderNav(user, extra, links) {
  const here = location.pathname.replace(/\.html$/, "");
  const link = (href, text) => h("a", { href, class: here === href ? "current" : null }, text);
  const nav = h("header", { class: "topbar" },
    h("a", { href: "/", class: "brand" }, "HACKLIPSE Web Team Practice CTF"),
    links || h("nav", { class: "topbar-links" },
      link("/", "대회 선택"),
      link("/me", "내 정보"),
      user.isAdmin ? link("/admin", "관리자") : null,
      h("button", {
        class: "link-button",
        onclick: async () => {
          await api("/api/auth/logout", { method: "POST" }).catch(() => {});
          location.href = "/login";
        },
      }, "로그아웃"),
    ),
    h("div", { class: "topbar-extra" }, extra || h("span", {}, user.username)),
  );
  document.body.prepend(nav);
  return nav;
}

function block(label, body, { sub, note, aside, id, narrow } = {}) {
  return h("section", { class: "block", id },
    h("div", { class: "block-label" }, label, sub ? h("span", { class: "sub" }, sub) : null,
      note ? h("span", { class: "note" }, note) : null),
    h("div", { class: `block-body${narrow ? " narrow" : ""}` }, body),
    aside ? h("div", { class: "block-aside" }, aside) : null,
  );
}

function count(n, unit) {
  return h("span", {}, h("span", { class: "mono" }, String(n)), ` ${unit}`);
}

function fmtDay(ms) {
  const d = new Date(ms);
  const mon = d.toLocaleString("en-US", { month: "short" });
  return `${mon}.${String(d.getDate()).padStart(2, "0")}.${d.getFullYear()}`;
}

const INTRO_KEY = "hacklipse.intro";
function intro(ready = Promise.resolve()) {
  document.body.setAttribute("data-intro", "");
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (sessionStorage.getItem(INTRO_KEY) || reduce) {
    return ready.finally(() => document.body.classList.add("is-ready"));
  }
  const word = "HACKLIPSE";
  const lines = ["Learn by breaking.", "A practice CTF by HACKLIPSE Web Team."];
  const overlay = h("div", { class: "intro", "aria-hidden": "true" },
    h("div", { class: "intro-inner" },
      h("div", { class: "intro-mark" }, [...word].map((ch) => h("span", {}, ch))),
      h("div", { class: "intro-text" }, lines.map((l) => h("span", {}, l))),
      h("div", { class: "pills" },
        ["Web", "OSINT", "Individual"].map((t) => h("span", { class: "badge" }, t))),
      h("div", { class: "intro-progress" }, h("i")),
    ),
  );
  overlay.querySelectorAll(".intro-mark span").forEach((s, i) => { s.style.animationDelay = `${0.2 + i * 0.14}s`; });
  overlay.querySelectorAll(".intro-text span").forEach((s, i) => { s.style.animationDelay = `${1.5 + i * 0.24}s`; });
  overlay.querySelectorAll(".pills .badge").forEach((s, i) => { s.style.animationDelay = `${2.3 + i * 0.16}s`; });
  document.body.append(overlay);

  const minTime = new Promise((r) => setTimeout(r, 5000));
  return Promise.allSettled([ready, minTime]).then(() => {
    sessionStorage.setItem(INTRO_KEY, "1");
    document.body.classList.add("is-ready");
    overlay.classList.add("is-leaving");
    setTimeout(() => overlay.remove(), 1450);
  });
}

function openModal(content, { onClose } = {}) {
  const overlay = h("div", { class: "modal-overlay" });
  const box = h("div", { class: "modal" },
    h("button", { class: "modal-close", "aria-label": "닫기", onclick: () => close() }, "×"),
    content,
  );
  overlay.append(box);
  overlay.addEventListener("mousedown", (e) => { if (e.target === overlay) close(); });
  const onKey = (e) => { if (e.key === "Escape") close(); };
  document.addEventListener("keydown", onKey);
  document.body.append(overlay);
  function close() {
    overlay.remove();
    document.removeEventListener("keydown", onKey);
    if (onClose) onClose();
  }
  return { close, box };
}

function multiline(text) {
  return h("div", { class: "multiline" }, text || "");
}

function renderFooter() {
  if (document.querySelector(".site-footer")) return;
  const year = new Date().getFullYear();
  const item = (label, value) => h("div", { class: "footer-item" },
    h("span", { class: "footer-label" }, label),
    h("span", { class: "footer-value" }, value));
  document.body.append(h("footer", { class: "site-footer" },
    h("div", { class: "footer-mark" }, h("span", {}, `©${year}`), h("span", {}, "HACKLIPSE Web Team")),
    h("div", { class: "footer-items" },
      item("Project", "Practice CTF"),
      item("Built by", "h4nn4h")),
    h("button", {
      class: "footer-top", type: "button",
      onclick: () => window.scrollTo({ top: 0, behavior: "smooth" }),
    }, h("span", { class: "sweep" }, "Back to top")),
  ));
}
renderFooter();
