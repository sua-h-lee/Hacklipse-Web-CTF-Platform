const express = require("express");
const fs = require("fs");
const path = require("path");
const db = require("../db");
const config = require("../config");
const auth = require("../auth");
const instances = require("../instances");
const flags = require("../flags");
const covers = require("../covers");
const { competitionState, rateLimiter, toId, HttpError, wrap } = require("../util");

const router = express.Router();

const loginLimiter = rateLimiter(60 * 1000, 10);
const registerLimiter = rateLimiter(60 * 60 * 1000, 10);
const submitLimiter = rateLimiter(10 * 1000, 10);
const instanceLimiter = rateLimiter(10 * 1000, 3);
const passwordLimiter = rateLimiter(10 * 60 * 1000, 10);

const USERNAME_RE = /^[A-Za-z0-9_]{3,20}$/;
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;

function str(value, max) {
  return typeof value === "string" && value.length <= max ? value : null;
}

function getCompetition(id) {
  const comp = db.prepare("SELECT * FROM competitions WHERE id = ?").get(id);
  if (!comp) throw new HttpError(404, "대회를 찾을 수 없어요.");
  return comp;
}

function compInfo(comp) {
  return {
    id: comp.id,
    name: comp.name,
    description: comp.description,
    startsAt: comp.starts_at,
    endsAt: comp.ends_at,
    state: competitionState(comp),
    imageUrl: covers.url(comp),
  };
}

function assertCompAccess(req, comp, need) {
  if (req.user.isAdmin) return;
  const state = competitionState(comp);
  if (need === "play" && state !== "running") {
    throw new HttpError(403, state === "upcoming" ? "아직 대회가 시작하지 않았어요." : "대회가 종료됐어요.");
  }
  if (need === "view" && state === "upcoming") throw new HttpError(403, "아직 대회가 시작하지 않았어요.");
}

function getChallenge(req, id, need) {
  const ch = db.prepare("SELECT * FROM challenges WHERE id = ?").get(id);
  if (!ch || (!ch.is_visible && !req.user.isAdmin)) throw new HttpError(404, "문제를 찾을 수 없어요.");
  const comp = getCompetition(ch.competition_id);
  assertCompAccess(req, comp, need);
  return { ch, comp };
}

function assertNotBanned(req) {
  if (req.user.isBanned) throw new HttpError(403, "이용이 제한된 계정이에요.");
}

function assertNoDuplicateUser(username, email) {
  const dup = db.prepare("SELECT username, email FROM users WHERE username = ? OR email = ?").get(username, email);
  if (dup) {
    throw new HttpError(409, dup.username.toLowerCase() === username.toLowerCase()
      ? "이미 사용 중인 아이디예요." : "이미 가입된 이메일이에요.");
  }
}

router.post("/auth/register", wrap(async (req, res) => {
  if (registerLimiter(req.ip)) throw new HttpError(429, "잠시 후 다시 시도해 주세요.");
  const username = str(req.body.username, 20);
  const email = str(req.body.email, 254);
  const password = str(req.body.password, 128);

  if (!username || !USERNAME_RE.test(username)) throw new HttpError(400, "아이디는 영문, 숫자, _ 로 3~20자예요.");
  if (!email || !EMAIL_RE.test(email)) throw new HttpError(400, "이메일 형식이 올바르지 않아요.");
  if (!password || password.length < 8) throw new HttpError(400, "비밀번호는 8자 이상이어야 해요.");

  assertNoDuplicateUser(username, email);
  const passwordHash = await auth.hashPassword(password);

  let result;
  try {
    result = db.prepare(
      "INSERT INTO users (username, email, password_hash, created_at) VALUES (?, ?, ?, ?)"
    ).run(username, email, passwordHash, Date.now());
  } catch (err) {
    if (String(err.message).includes("UNIQUE")) assertNoDuplicateUser(username, email);
    throw err;
  }

  auth.createSession(res, Number(result.lastInsertRowid));
  res.json({ ok: true });
}));

router.post("/auth/login", wrap(async (req, res) => {
  if (loginLimiter(req.ip)) throw new HttpError(429, "로그인 시도가 너무 많아요. 1분 뒤에 다시 시도해 주세요.");
  const username = str(req.body.username, 254) || "";
  const password = str(req.body.password, 128) || "";

  const user = db.prepare("SELECT id, password_hash FROM users WHERE username = ? OR email = ?").get(username, username);
  const ok = await auth.verifyPassword(password, user ? user.password_hash : auth.DUMMY_HASH);
  if (!user || !ok) throw new HttpError(401, "아이디 또는 비밀번호가 올바르지 않아요.");

  auth.createSession(res, user.id);
  res.json({ ok: true });
}));

router.post("/auth/logout", (req, res) => {
  auth.destroySession(req, res);
  res.json({ ok: true });
});

router.use(auth.requireLogin);

router.get("/me", (req, res) => {
  res.json({
    id: req.user.id,
    username: req.user.username,
    email: req.user.email,
    isAdmin: req.user.isAdmin,
    isBanned: req.user.isBanned,
  });
});

router.post("/me/password", wrap(async (req, res) => {
  if (passwordLimiter(req.user.id)) throw new HttpError(429, "시도가 너무 많아요. 잠시 후 다시 시도해 주세요.");
  const current = str(req.body.currentPassword, 128) || "";
  const next = str(req.body.newPassword, 128);
  const row = db.prepare("SELECT password_hash FROM users WHERE id = ?").get(req.user.id);
  if (!(await auth.verifyPassword(current, row.password_hash))) throw new HttpError(400, "현재 비밀번호가 올바르지 않아요.");
  if (!next || next.length < 8) throw new HttpError(400, "새 비밀번호는 8자 이상이어야 해요.");

  const passwordHash = await auth.hashPassword(next);
  db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(passwordHash, req.user.id);
  auth.destroyAllSessions(req.user.id);
  auth.createSession(res, req.user.id);
  res.json({ ok: true });
}));

router.get("/me/summary", (req, res) => {
  const comps = db.prepare("SELECT * FROM competitions ORDER BY starts_at DESC").all();
  const result = comps
    .filter((c) => req.user.isAdmin || competitionState(c) !== "upcoming")
    .map((c) => {
      const board = scoreboard(c.id);
      const me = board.find((r) => r.userId === req.user.id);
      const solves = db.prepare(`
        SELECT ch.name, ch.category, ch.points, s.solved_at
        FROM solves s JOIN challenges ch ON ch.id = s.challenge_id
        WHERE s.user_id = ? AND ch.competition_id = ?
        ORDER BY s.solved_at
      `).all(req.user.id, c.id);
      return {
        competition: compInfo(c),
        rank: me ? me.rank : null,
        score: me ? me.score : null,
        solves: solves.map((s) => ({ name: s.name, category: s.category, points: s.points, solvedAt: s.solved_at })),
      };
    });
  res.json(result);
});

router.get("/competitions", (req, res) => {
  const comps = db.prepare("SELECT * FROM competitions ORDER BY starts_at ASC").all();
  res.json(comps.map(compInfo));
});

router.get("/competitions/:id", (req, res) => {
  const id = toId(req.params.id);
  if (!id) throw new HttpError(404, "대회를 찾을 수 없어요.");
  const comp = getCompetition(id);
  assertCompAccess(req, comp, "view");
  res.json(compInfo(comp));
});

router.get("/competitions/:id/image", (req, res) => {
  const id = toId(req.params.id);
  if (!id) throw new HttpError(404, "이미지가 없어요.");
  const comp = getCompetition(id);
  const file = comp.image ? covers.filePath(comp.image) : null;
  if (!file || !fs.existsSync(file)) throw new HttpError(404, "이미지가 없어요.");
  res.set("Cache-Control", "private, max-age=86400");
  res.set("Content-Disposition", "inline");
  res.type(covers.contentType(comp.image));
  res.sendFile(file);
});

router.get("/competitions/:id/challenges", (req, res) => {
  const id = toId(req.params.id);
  if (!id) throw new HttpError(404, "대회를 찾을 수 없어요.");
  const comp = getCompetition(id);
  assertCompAccess(req, comp, "play");

  const rows = db.prepare(`
    SELECT ch.id, ch.name, ch.category, ch.points, ch.docker_image, ch.is_visible, ch.preview,
      (SELECT COUNT(*) FROM solves s JOIN users u ON u.id = s.user_id
        WHERE s.challenge_id = ch.id AND u.is_admin = 0 AND u.is_banned = 0) AS solve_count,
      EXISTS (SELECT 1 FROM solves s WHERE s.challenge_id = ch.id AND s.user_id = ?) AS solved
    FROM challenges ch
    WHERE ch.competition_id = ? AND (ch.is_visible = 1 OR ?)
    ORDER BY ch.category, ch.points, ch.id
  `).all(req.user.id, id, req.user.isAdmin ? 1 : 0);

  res.json(rows.map((r) => ({
    id: r.id,
    name: r.name,
    category: r.category,
    points: r.points,
    solveCount: r.solve_count,
    solved: r.solved === 1,
    hasInstance: !!r.docker_image,
    hidden: r.is_visible === 0,
    previewUrl: covers.previewUrl(r),
  })));
});

function scoreboard(competitionId) {
  const rows = db.prepare(`
    SELECT u.id, u.username,
      COALESCE((SELECT SUM(ch.points) FROM solves s JOIN challenges ch ON ch.id = s.challenge_id
                WHERE s.user_id = u.id AND ch.competition_id = :cid), 0)
      - COALESCE((SELECT SUM(h.cost) FROM hint_unlocks hu
                  JOIN hints h ON h.id = hu.hint_id
                  JOIN challenges ch ON ch.id = h.challenge_id
                  WHERE hu.user_id = u.id AND ch.competition_id = :cid), 0) AS score,
      (SELECT COUNT(*) FROM solves s JOIN challenges ch ON ch.id = s.challenge_id
        WHERE s.user_id = u.id AND ch.competition_id = :cid) AS solve_count,
      (SELECT MAX(s.solved_at) FROM solves s JOIN challenges ch ON ch.id = s.challenge_id
        WHERE s.user_id = u.id AND ch.competition_id = :cid) AS last_solved
    FROM users u
    WHERE u.is_admin = 0 AND u.is_banned = 0
    ORDER BY score DESC, last_solved IS NULL, last_solved ASC, u.id ASC
  `).all({ cid: competitionId });

  return rows.map((r, i) => ({
    rank: i + 1,
    userId: r.id,
    username: r.username,
    score: r.score,
    solveCount: r.solve_count,
    lastSolvedAt: r.last_solved,
  }));
}

router.get("/competitions/:id/scoreboard", (req, res) => {
  const id = toId(req.params.id);
  if (!id) throw new HttpError(404, "대회를 찾을 수 없어요.");
  const comp = getCompetition(id);
  assertCompAccess(req, comp, "view");
  res.json(scoreboard(id).map(({ userId, ...rest }) => ({ ...rest, isMe: userId === req.user.id })));
});

router.get("/competitions/:id/scoreboard/history", (req, res) => {
  const id = toId(req.params.id);
  if (!id) throw new HttpError(404, "대회를 찾을 수 없어요.");
  const comp = getCompetition(id);
  assertCompAccess(req, comp, "view");

  const top = scoreboard(id).filter((r) => r.solveCount > 0).slice(0, 5);
  const ids = top.map((r) => r.userId);
  const events = new Map(ids.map((uid) => [uid, []]));
  if (ids.length) {
    const marks = ids.map(() => "?").join(",");
    const solves = db.prepare(`
      SELECT s.user_id AS uid, s.solved_at AS t, ch.points AS delta
      FROM solves s JOIN challenges ch ON ch.id = s.challenge_id
      WHERE ch.competition_id = ? AND s.user_id IN (${marks})
    `).all(id, ...ids);
    const hints = db.prepare(`
      SELECT hu.user_id AS uid, hu.unlocked_at AS t, -h.cost AS delta
      FROM hint_unlocks hu JOIN hints h ON h.id = hu.hint_id JOIN challenges ch ON ch.id = h.challenge_id
      WHERE ch.competition_id = ? AND h.cost > 0 AND hu.user_id IN (${marks})
    `).all(id, ...ids);
    for (const e of [...solves, ...hints]) events.get(e.uid).push(e);
  }

  const slotOrder = [...ids].sort((a, b) => a - b);
  res.json({
    startsAt: comp.starts_at,
    endsAt: comp.ends_at,
    now: Date.now(),
    series: top.map((r) => {
      let score = 0;
      const points = events.get(r.userId)
        .sort((a, b) => a.t - b.t)
        .map((e) => ({ t: e.t, score: (score += e.delta) }));
      return { slot: slotOrder.indexOf(r.userId), username: r.username, rank: r.rank, isMe: r.userId === req.user.id, points };
    }),
  });
});

router.get("/competitions/:id/announcements", (req, res) => {
  const id = toId(req.params.id);
  if (!id) throw new HttpError(404, "대회를 찾을 수 없어요.");
  const comp = getCompetition(id);
  assertCompAccess(req, comp, "view");
  const rows = db.prepare(
    "SELECT id, title, body, created_at, is_pinned, is_important FROM announcements WHERE competition_id = ? ORDER BY is_pinned DESC, created_at DESC"
  ).all(id);
  res.json(rows.map((r) => ({
    id: r.id, title: r.title, body: r.body, createdAt: r.created_at,
    pinned: r.is_pinned === 1, important: r.is_important === 1,
  })));
});

router.get("/challenges/:id", (req, res) => {
  const id = toId(req.params.id);
  if (!id) throw new HttpError(404, "문제를 찾을 수 없어요.");
  const { ch } = getChallenge(req, id, "play");

  const solved = !!db.prepare("SELECT 1 FROM solves WHERE user_id = ? AND challenge_id = ?").get(req.user.id, id);
  const hints = db.prepare(`
    SELECT h.id, h.cost, h.content,
      EXISTS (SELECT 1 FROM hint_unlocks hu WHERE hu.hint_id = h.id AND hu.user_id = ?) AS unlocked
    FROM hints h WHERE h.challenge_id = ? ORDER BY h.id
  `).all(req.user.id, id);

  res.json({
    id: ch.id,
    competitionId: ch.competition_id,
    name: ch.name,
    category: ch.category,
    description: ch.description,
    points: ch.points,
    solved,
    hasInstance: !!ch.docker_image,
    attachment: ch.attachment ? { name: ch.attachment, url: `/api/challenges/${ch.id}/attachment` } : null,
    hints: hints.map((h) => {
      const open = h.cost === 0 || h.unlocked === 1;
      return { id: h.id, cost: h.cost, unlocked: open, content: open ? h.content : null };
    }),
  });
});

router.get("/challenges/:id/preview", (req, res) => {
  const id = toId(req.params.id);
  if (!id) throw new HttpError(404, "이미지가 없어요.");
  const { ch } = getChallenge(req, id, "play");
  const file = ch.preview ? covers.previews.filePath(ch.preview) : null;
  if (!file || !fs.existsSync(file)) throw new HttpError(404, "이미지가 없어요.");
  res.set("Cache-Control", "private, max-age=86400");
  res.set("Content-Disposition", "inline");
  res.type(covers.contentType(ch.preview));
  res.sendFile(file);
});

router.get("/challenges/:id/attachment", (req, res) => {
  const id = toId(req.params.id);
  if (!id) throw new HttpError(404, "파일을 찾을 수 없어요.");
  const { ch } = getChallenge(req, id, "play");
  if (!ch.attachment) throw new HttpError(404, "파일을 찾을 수 없어요.");
  const filePath = path.resolve(config.uploadDir, String(ch.id), ch.attachment);
  if (!fs.existsSync(filePath)) throw new HttpError(404, "파일을 찾을 수 없어요.");
  res.download(filePath, ch.attachment);
});

router.post("/challenges/:id/submit", (req, res) => {
  const id = toId(req.params.id);
  if (!id) throw new HttpError(404, "문제를 찾을 수 없어요.");
  assertNotBanned(req);
  if (submitLimiter(req.user.id)) throw new HttpError(429, "너무 빨리 제출하고 있어요. 잠시 후 다시 시도해 주세요.");
  const { ch } = getChallenge(req, id, "play");

  const raw = str(req.body.flag, 256);
  if (raw === null) throw new HttpError(400, "플래그를 입력해 주세요.");
  const flag = raw.trim();
  if (!flag) throw new HttpError(400, "플래그를 입력해 주세요.");

  const already = db.prepare("SELECT 1 FROM solves WHERE user_id = ? AND challenge_id = ?").get(req.user.id, id);
  if (already) return res.json({ correct: true, alreadySolved: true });

  const { correct, sharedFromUserId } = flags.checkSubmission(req.user.id, ch, flag);

  const now = Date.now();
  db.transaction(() => {
    db.prepare(`
      INSERT INTO submissions (user_id, challenge_id, content, is_correct, submitted_at, shared_from_user_id)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(req.user.id, id, flag, correct ? 1 : 0, now, sharedFromUserId);
    if (correct) {
      db.prepare("INSERT OR IGNORE INTO solves (user_id, challenge_id, solved_at) VALUES (?, ?, ?)")
        .run(req.user.id, id, now);
    }
  });

  res.json({ correct });
});

router.post("/hints/:id/unlock", (req, res) => {
  const id = toId(req.params.id);
  if (!id) throw new HttpError(404, "힌트를 찾을 수 없어요.");
  assertNotBanned(req);
  const hint = db.prepare("SELECT * FROM hints WHERE id = ?").get(id);
  if (!hint) throw new HttpError(404, "힌트를 찾을 수 없어요.");
  getChallenge(req, hint.challenge_id, "play");

  db.prepare("INSERT OR IGNORE INTO hint_unlocks (user_id, hint_id, unlocked_at) VALUES (?, ?, ?)")
    .run(req.user.id, id, Date.now());
  res.json({ id: hint.id, cost: hint.cost, unlocked: true, content: hint.content });
});

router.get("/instance", (req, res) => {
  res.json(instances.getForUser(req.user.id));
});

router.post("/challenges/:id/instance", wrap(async (req, res) => {
  const id = toId(req.params.id);
  if (!id) throw new HttpError(404, "문제를 찾을 수 없어요.");
  assertNotBanned(req);
  if (instanceLimiter(req.user.id)) throw new HttpError(429, "너무 자주 요청했어요. 잠시 후 다시 시도해 주세요.");
  const { ch } = getChallenge(req, id, "play");
  if (!ch.docker_image) throw new HttpError(400, "인스턴스가 없는 문제예요.");
  res.json(await instances.start(req.user, ch, flags.flagForInstance(req.user.id, ch)));
}));

router.post("/instance/extend", (req, res) => {
  res.json(instances.extend(req.user.id));
});

router.post("/instance/stop", wrap(async (req, res) => {
  await instances.stop(req.user.id);
  res.json(null);
}));

module.exports = { router, scoreboard };
