const express = require("express");
const fs = require("fs");
const path = require("path");
const db = require("../db");
const config = require("../config");
const auth = require("../auth");
const instances = require("../instances");
const covers = require("../covers");
const { competitionState, toId, HttpError, wrap } = require("../util");

const router = express.Router();
router.use(auth.requireAdmin);

const IMAGE_RE = /^[a-z0-9][a-z0-9._\/:-]{0,127}$/;
const CATEGORIES = ["web", "osint"];

function text(value, field, { max = 200, required = true } = {}) {
  if (value === undefined || value === null || value === "") {
    if (required) throw new HttpError(400, `${field}을(를) 입력해 주세요.`);
    return "";
  }
  if (typeof value !== "string" || value.length > max) throw new HttpError(400, `${field}이(가) 올바르지 않아요.`);
  return value;
}
function int(value, field, { min = 0 } = {}) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < min) throw new HttpError(400, `${field}이(가) 올바르지 않아요.`);
  return n;
}
function bool(value) {
  return value === true || value === 1 || value === "1" ? 1 : 0;
}
function idParam(req) {
  const id = toId(req.params.id);
  if (!id) throw new HttpError(404, "찾을 수 없어요.");
  return id;
}

function competitionFields(body) {
  const name = text(body.name, "대회 이름", { max: 100 });
  const description = text(body.description, "대회 설명", { max: 2000, required: false });
  const startsAt = int(body.startsAt, "시작 시각", { min: 1 });
  const endsAt = int(body.endsAt, "종료 시각", { min: 1 });
  if (endsAt <= startsAt) throw new HttpError(400, "종료 시각은 시작 시각보다 뒤여야 해요.");
  return { name, description, startsAt, endsAt };
}

router.get("/competitions", (req, res) => {
  const rows = db.prepare(`
    SELECT c.*, (SELECT COUNT(*) FROM challenges ch WHERE ch.competition_id = c.id) AS challenge_count
    FROM competitions c ORDER BY c.starts_at DESC
  `).all();
  res.json(rows.map((c) => ({
    id: c.id, name: c.name, description: c.description,
    startsAt: c.starts_at, endsAt: c.ends_at,
    state: competitionState(c), challengeCount: c.challenge_count,
    imageUrl: covers.url(c),
  })));
});

router.put(
  "/competitions/:id/image",
  express.raw({ type: "application/octet-stream", limit: covers.MAX_BYTES }),
  (req, res) => {
    const id = idParam(req);
    const comp = db.prepare("SELECT id, image FROM competitions WHERE id = ?").get(id);
    if (!comp) throw new HttpError(404, "대회를 찾을 수 없어요.");
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) throw new HttpError(400, "파일이 비어 있어요.");
    const name = covers.save(id, req.body);
    if (!name) throw new HttpError(400, "PNG, JPG, WebP, GIF 이미지만 올릴 수 있어요.");
    db.prepare("UPDATE competitions SET image = ? WHERE id = ?").run(name, id);
    if (comp.image) covers.remove(comp.image);
    res.json({ imageUrl: covers.url({ id, image: name }) });
  }
);

router.delete("/competitions/:id/image", (req, res) => {
  const id = idParam(req);
  const comp = db.prepare("SELECT image FROM competitions WHERE id = ?").get(id);
  if (!comp) throw new HttpError(404, "대회를 찾을 수 없어요.");
  db.prepare("UPDATE competitions SET image = NULL WHERE id = ?").run(id);
  if (comp.image) covers.remove(comp.image);
  res.json({ ok: true });
});

router.post("/competitions", (req, res) => {
  const f = competitionFields(req.body);
  const r = db.prepare(
    "INSERT INTO competitions (name, description, starts_at, ends_at, created_at) VALUES (?, ?, ?, ?, ?)"
  ).run(f.name, f.description, f.startsAt, f.endsAt, Date.now());
  res.json({ id: Number(r.lastInsertRowid) });
});

router.put("/competitions/:id", (req, res) => {
  const id = idParam(req);
  const f = competitionFields(req.body);
  const r = db.prepare("UPDATE competitions SET name = ?, description = ?, starts_at = ?, ends_at = ? WHERE id = ?")
    .run(f.name, f.description, f.startsAt, f.endsAt, id);
  if (!r.changes) throw new HttpError(404, "대회를 찾을 수 없어요.");
  res.json({ ok: true });
});

router.post("/competitions/:id/duplicate", (req, res) => {
  const id = idParam(req);
  const src = db.prepare("SELECT * FROM competitions WHERE id = ?").get(id);
  if (!src) throw new HttpError(404, "대회를 찾을 수 없어요.");
  const f = competitionFields(req.body);

  const newId = db.transaction(() => {
    const now = Date.now();
    const compId = Number(db.prepare(
      "INSERT INTO competitions (name, description, starts_at, ends_at, created_at) VALUES (?, ?, ?, ?, ?)"
    ).run(f.name, f.description, f.startsAt, f.endsAt, now).lastInsertRowid);

    const chals = db.prepare("SELECT * FROM challenges WHERE competition_id = ?").all(id);
    for (const ch of chals) {
      const newChId = Number(db.prepare(`
        INSERT INTO challenges (competition_id, name, category, description, points, flag,
          case_insensitive, docker_image, attachment, is_visible, created_at,
          instance_memory_mb, instance_cpus, allow_setuid, use_bot)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?)
      `).run(compId, ch.name, ch.category, ch.description, ch.points, ch.flag,
        ch.case_insensitive, ch.docker_image, ch.attachment, now,
        ch.instance_memory_mb, ch.instance_cpus, ch.allow_setuid, ch.use_bot).lastInsertRowid);

      for (const h of db.prepare("SELECT content, cost FROM hints WHERE challenge_id = ?").all(ch.id)) {
        db.prepare("INSERT INTO hints (challenge_id, content, cost) VALUES (?, ?, ?)").run(newChId, h.content, h.cost);
      }
      if (ch.attachment) copyAttachment(ch.id, newChId, ch.attachment);
      if (ch.preview) {
        const copied = covers.previews.copy(ch.preview, newChId);
        if (copied) db.prepare("UPDATE challenges SET preview = ? WHERE id = ?").run(copied, newChId);
      }
    }
    if (src.image) {
      const copied = covers.copy(src.image, compId);
      if (copied) db.prepare("UPDATE competitions SET image = ? WHERE id = ?").run(copied, compId);
    }
    return compId;
  });
  res.json({ id: newId });
});

router.delete("/competitions/:id", wrap(async (req, res) => {
  const id = idParam(req);
  const comp = db.prepare("SELECT * FROM competitions WHERE id = ?").get(id);
  if (!comp) throw new HttpError(404, "대회를 찾을 수 없어요.");
  if (req.body.confirmName !== comp.name) {
    throw new HttpError(400, "삭제하려면 대회 이름을 정확히 입력해 주세요.");
  }
  const chalRows = db.prepare("SELECT id, preview FROM challenges WHERE competition_id = ?").all(id);
  const chalIds = chalRows.map((r) => r.id);
  await instances.stopWhere((inst) => inst.competitionId === id);
  db.prepare("DELETE FROM competitions WHERE id = ?").run(id);
  for (const chId of chalIds) removeAttachmentDir(chId);
  for (const row of chalRows) if (row.preview) covers.previews.remove(row.preview);
  if (comp.image) covers.remove(comp.image);
  res.json({ ok: true });
}));

function challengeFields(body) {
  const category = text(body.category, "분야", { max: 10 });
  if (!CATEGORIES.includes(category)) throw new HttpError(400, "분야는 web 또는 osint 예요.");
  const dockerImage = text(body.dockerImage, "Docker 이미지", { max: 128, required: false }) || null;
  if (dockerImage && !IMAGE_RE.test(dockerImage)) throw new HttpError(400, "Docker 이미지 이름이 올바르지 않아요.");
  if (dockerImage && category !== "web") throw new HttpError(400, "인스턴스는 web 문제에만 쓸 수 있어요.");
  return {
    name: text(body.name, "문제 이름", { max: 100 }),
    category,
    description: text(body.description, "설명", { max: 10000, required: false }),
    points: int(body.points, "점수", { min: 0 }),
    flag: text(body.flag, "플래그", { max: 200 }).trim(),
    caseInsensitive: bool(body.caseInsensitive),
    dockerImage,
    isVisible: bool(body.isVisible),
    memoryMb: optionalNumber(body.memoryMb, "메모리(MB)", { min: 64, max: 1024, integer: true }),
    cpus: optionalNumber(body.cpus, "CPU", { min: 0.1, max: 2 }),
    allowSetuid: dockerImage ? bool(body.allowSetuid) : 0,
    useBot: dockerImage ? bool(body.useBot) : 0,
  };
}

function optionalNumber(value, field, { min, max, integer = false }) {
  if (value === undefined || value === null || value === "") return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < min || n > max || (integer && !Number.isInteger(n))) {
    throw new HttpError(400, `${field}은(는) ${min}~${max} 사이로 입력해 주세요.`);
  }
  return n;
}

function challengeJson(ch) {
  return {
    id: ch.id, competitionId: ch.competition_id, name: ch.name, category: ch.category,
    description: ch.description, points: ch.points, flag: ch.flag,
    caseInsensitive: ch.case_insensitive === 1, dockerImage: ch.docker_image,
    attachment: ch.attachment, isVisible: ch.is_visible === 1,
    memoryMb: ch.instance_memory_mb, cpus: ch.instance_cpus,
    allowSetuid: ch.allow_setuid === 1, useBot: ch.use_bot === 1,
    previewUrl: covers.previewUrl(ch),
    solveCount: ch.solve_count ?? undefined,
  };
}

router.get("/competitions/:id/challenges", (req, res) => {
  const id = idParam(req);
  const rows = db.prepare(`
    SELECT ch.*, (SELECT COUNT(*) FROM solves s JOIN users u ON u.id = s.user_id
      WHERE s.challenge_id = ch.id AND u.is_admin = 0 AND u.is_banned = 0) AS solve_count
    FROM challenges ch WHERE ch.competition_id = ? ORDER BY ch.category, ch.points, ch.id
  `).all(id);
  res.json(rows.map(challengeJson));
});

router.get("/challenges/:id", (req, res) => {
  const id = idParam(req);
  const ch = db.prepare("SELECT * FROM challenges WHERE id = ?").get(id);
  if (!ch) throw new HttpError(404, "문제를 찾을 수 없어요.");
  const hints = db.prepare("SELECT id, content, cost FROM hints WHERE challenge_id = ? ORDER BY id").all(id);
  res.json({ ...challengeJson(ch), hints });
});

router.post("/competitions/:id/challenges", (req, res) => {
  const compId = idParam(req);
  if (!db.prepare("SELECT 1 FROM competitions WHERE id = ?").get(compId)) throw new HttpError(404, "대회를 찾을 수 없어요.");
  const f = challengeFields(req.body);
  const r = db.prepare(`
    INSERT INTO challenges (competition_id, name, category, description, points, flag,
      case_insensitive, docker_image, is_visible, created_at,
      instance_memory_mb, instance_cpus, allow_setuid, use_bot)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(compId, f.name, f.category, f.description, f.points, f.flag,
    f.caseInsensitive, f.dockerImage, f.isVisible, Date.now(),
    f.memoryMb, f.cpus, f.allowSetuid, f.useBot);
  res.json({ id: Number(r.lastInsertRowid) });
});

router.put("/challenges/:id", wrap(async (req, res) => {
  const id = idParam(req);
  const f = challengeFields(req.body);
  const before = db.prepare("SELECT flag, docker_image, instance_memory_mb, instance_cpus, allow_setuid, use_bot FROM challenges WHERE id = ?").get(id);
  if (!before) throw new HttpError(404, "문제를 찾을 수 없어요.");
  db.prepare(`
    UPDATE challenges SET name = ?, category = ?, description = ?, points = ?, flag = ?,
      case_insensitive = ?, docker_image = ?, is_visible = ?,
      instance_memory_mb = ?, instance_cpus = ?, allow_setuid = ?, use_bot = ?
    WHERE id = ?
  `).run(f.name, f.category, f.description, f.points, f.flag, f.caseInsensitive, f.dockerImage, f.isVisible,
    f.memoryMb, f.cpus, f.allowSetuid, f.useBot, id);
  let restarted = 0;
  const runtimeChanged = before.flag !== f.flag || before.docker_image !== f.dockerImage
    || before.instance_memory_mb !== f.memoryMb || before.instance_cpus !== f.cpus
    || before.allow_setuid !== f.allowSetuid || before.use_bot !== f.useBot;
  if (runtimeChanged) {
    restarted = await instances.stopWhere((inst) => inst.challengeId === id);
  }
  res.json({ ok: true, stoppedInstances: restarted });
}));

router.delete("/challenges/:id", wrap(async (req, res) => {
  const id = idParam(req);
  await instances.stopWhere((inst) => inst.challengeId === id);
  const before = db.prepare("SELECT preview FROM challenges WHERE id = ?").get(id);
  const r = db.prepare("DELETE FROM challenges WHERE id = ?").run(id);
  if (!r.changes) throw new HttpError(404, "문제를 찾을 수 없어요.");
  removeAttachmentDir(id);
  if (before && before.preview) covers.previews.remove(before.preview);
  res.json({ ok: true });
}));

function safeFilename(name) {
  const base = path.basename(String(name || "")).replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 100);
  if (!base || base === "." || base === "..") throw new HttpError(400, "파일 이름이 올바르지 않아요.");
  return base;
}

function removeAttachmentDir(challengeId) {
  fs.rmSync(path.resolve(config.uploadDir, String(challengeId)), { recursive: true, force: true });
}

function copyAttachment(fromId, toId, filename) {
  const src = path.resolve(config.uploadDir, String(fromId), filename);
  if (!fs.existsSync(src)) return;
  const dir = path.resolve(config.uploadDir, String(toId));
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(src, path.join(dir, filename));
}

router.put(
  "/challenges/:id/attachment",
  express.raw({ type: "application/octet-stream", limit: "50mb" }),
  (req, res) => {
    const id = idParam(req);
    if (!db.prepare("SELECT 1 FROM challenges WHERE id = ?").get(id)) throw new HttpError(404, "문제를 찾을 수 없어요.");
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) throw new HttpError(400, "파일이 비어 있어요.");
    let rawName;
    try {
      rawName = decodeURIComponent(req.get("X-Filename") || "");
    } catch {
      throw new HttpError(400, "파일 이름이 올바르지 않아요.");
    }
    const filename = safeFilename(rawName);

    removeAttachmentDir(id);
    const dir = path.resolve(config.uploadDir, String(id));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, filename), req.body);
    db.prepare("UPDATE challenges SET attachment = ? WHERE id = ?").run(filename, id);
    res.json({ attachment: filename });
  }
);

router.put(
  "/challenges/:id/preview",
  express.raw({ type: "application/octet-stream", limit: covers.MAX_BYTES }),
  (req, res) => {
    const id = idParam(req);
    const ch = db.prepare("SELECT id, preview FROM challenges WHERE id = ?").get(id);
    if (!ch) throw new HttpError(404, "문제를 찾을 수 없어요.");
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) throw new HttpError(400, "파일이 비어 있어요.");
    const name = covers.previews.save(id, req.body);
    if (!name) throw new HttpError(400, "PNG, JPG, WebP, GIF 이미지만 올릴 수 있어요.");
    db.prepare("UPDATE challenges SET preview = ? WHERE id = ?").run(name, id);
    if (ch.preview) covers.previews.remove(ch.preview);
    res.json({ imageUrl: covers.previewUrl({ id, preview: name }) });
  }
);

router.delete("/challenges/:id/preview", (req, res) => {
  const id = idParam(req);
  const ch = db.prepare("SELECT preview FROM challenges WHERE id = ?").get(id);
  if (!ch) throw new HttpError(404, "문제를 찾을 수 없어요.");
  db.prepare("UPDATE challenges SET preview = NULL WHERE id = ?").run(id);
  if (ch.preview) covers.previews.remove(ch.preview);
  res.json({ ok: true });
});

router.delete("/challenges/:id/attachment", (req, res) => {
  const id = idParam(req);
  removeAttachmentDir(id);
  db.prepare("UPDATE challenges SET attachment = NULL WHERE id = ?").run(id);
  res.json({ ok: true });
});

router.post("/challenges/:id/hints", (req, res) => {
  const id = idParam(req);
  if (!db.prepare("SELECT 1 FROM challenges WHERE id = ?").get(id)) throw new HttpError(404, "문제를 찾을 수 없어요.");
  const content = text(req.body.content, "힌트 내용", { max: 5000 });
  const cost = int(req.body.cost ?? 0, "차감 점수", { min: 0 });
  const r = db.prepare("INSERT INTO hints (challenge_id, content, cost) VALUES (?, ?, ?)").run(id, content, cost);
  res.json({ id: Number(r.lastInsertRowid) });
});

router.delete("/hints/:id", (req, res) => {
  const id = idParam(req);
  db.prepare("DELETE FROM hints WHERE id = ?").run(id);
  res.json({ ok: true });
});

router.post("/competitions/:id/announcements", (req, res) => {
  const compId = idParam(req);
  if (!db.prepare("SELECT 1 FROM competitions WHERE id = ?").get(compId)) throw new HttpError(404, "대회를 찾을 수 없어요.");
  const title = text(req.body.title, "제목", { max: 200 });
  const body = text(req.body.body, "내용", { max: 5000 });
  const r = db.prepare("INSERT INTO announcements (competition_id, title, body, created_at, is_pinned, is_important) VALUES (?, ?, ?, ?, ?, ?)")
    .run(compId, title, body, Date.now(), bool(req.body.pinned), bool(req.body.important));
  res.json({ id: Number(r.lastInsertRowid) });
});

router.patch("/announcements/:id", (req, res) => {
  const id = idParam(req);
  const cur = db.prepare("SELECT is_pinned, is_important FROM announcements WHERE id = ?").get(id);
  if (!cur) throw new HttpError(404, "공지를 찾을 수 없어요.");
  const pinned = req.body.pinned === undefined ? cur.is_pinned : bool(req.body.pinned);
  const important = req.body.important === undefined ? cur.is_important : bool(req.body.important);
  db.prepare("UPDATE announcements SET is_pinned = ?, is_important = ? WHERE id = ?").run(pinned, important, id);
  res.json({ pinned: pinned === 1, important: important === 1 });
});

router.delete("/announcements/:id", (req, res) => {
  db.prepare("DELETE FROM announcements WHERE id = ?").run(idParam(req));
  res.json({ ok: true });
});

router.get("/users", (req, res) => {
  const rows = db.prepare(`
    SELECT id, username, email, is_admin, is_banned, created_at FROM users ORDER BY id
  `).all();
  res.json(rows.map((u) => ({
    id: u.id, username: u.username, email: u.email,
    isAdmin: u.is_admin === 1, isBanned: u.is_banned === 1, createdAt: u.created_at,
  })));
});

router.post("/users/:id/ban", wrap(async (req, res) => {
  const id = idParam(req);
  if (id === req.user.id) throw new HttpError(400, "자기 자신은 차단할 수 없어요.");
  const banned = bool(req.body.banned);
  const r = db.prepare("UPDATE users SET is_banned = ? WHERE id = ?").run(banned, id);
  if (!r.changes) throw new HttpError(404, "회원을 찾을 수 없어요.");
  if (banned) await instances.stop(id);
  res.json({ ok: true });
}));

router.get("/competitions/:id/submissions", (req, res) => {
  const compId = idParam(req);
  const requested = Number(req.query.limit);
  const limit = Number.isInteger(requested) && requested > 0 ? Math.min(requested, 1000) : 200;
  const rows = db.prepare(`
    SELECT sub.id, sub.content, sub.is_correct, sub.submitted_at,
      u.username, ch.name AS challenge_name, owner.username AS shared_from
    FROM submissions sub
    JOIN users u ON u.id = sub.user_id
    JOIN challenges ch ON ch.id = sub.challenge_id
    LEFT JOIN users owner ON owner.id = sub.shared_from_user_id
    WHERE ch.competition_id = ?
    ORDER BY sub.submitted_at DESC
    LIMIT ?
  `).all(compId, limit);
  res.json(rows.map((r) => ({
    id: r.id, username: r.username, challengeName: r.challenge_name,
    content: r.content, correct: r.is_correct === 1, submittedAt: r.submitted_at,
    sharedFrom: r.shared_from,
  })));
});

router.get("/instances", (req, res) => {
  res.json(instances.listAll());
});

router.post("/instances/:userId/stop", wrap(async (req, res) => {
  const userId = toId(req.params.userId);
  if (!userId) throw new HttpError(404, "찾을 수 없어요.");
  await instances.stop(userId);
  res.json({ ok: true });
}));

router.post("/instances/stop-all", wrap(async (req, res) => {
  const count = await instances.stopWhere(() => true);
  res.json({ stopped: count });
}));

module.exports = router;
