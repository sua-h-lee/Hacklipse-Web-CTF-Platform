const crypto = require("crypto");
const { promisify } = require("util");
const db = require("./db");
const config = require("./config");
const { getCookie, HttpError } = require("./util");

const SESSION_MS = 7 * 24 * 60 * 60 * 1000;
const COOKIE = config.cookieSecure ? "__Host-sid" : "sid";
const scrypt = promisify(crypto.scrypt);

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(password, salt, 64);
  return `scrypt$${salt.toString("hex")}$${hash.toString("hex")}`;
}

async function verifyPassword(password, stored) {
  const [alg, saltHex, hashHex] = String(stored).split("$");
  if (alg !== "scrypt" || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, "hex");
  if (expected.length === 0) return false;
  const actual = await scrypt(password, Buffer.from(saltHex, "hex"), expected.length);
  return crypto.timingSafeEqual(actual, expected);
}

const DUMMY_HASH = (() => {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(crypto.randomBytes(16).toString("hex"), salt, 64);
  return `scrypt$${salt.toString("hex")}$${hash.toString("hex")}`;
})();

const sha256 = (s) => crypto.createHash("sha256").update(s).digest("hex");

function cookieOptions() {
  return { httpOnly: true, sameSite: "lax", secure: config.cookieSecure, path: "/" };
}

function createSession(res, userId) {
  const token = crypto.randomBytes(32).toString("hex");
  db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)")
    .run(sha256(token), userId, Date.now() + SESSION_MS);
  res.cookie(COOKIE, token, { ...cookieOptions(), maxAge: SESSION_MS });
}

function destroySession(req, res) {
  const token = getCookie(req, COOKIE);
  if (token) db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(sha256(token));
  res.clearCookie(COOKIE, cookieOptions());
}

function destroyAllSessions(userId) {
  db.prepare("DELETE FROM sessions WHERE user_id = ?").run(userId);
}

const findSession = db.prepare(`
  SELECT u.id, u.username, u.email, u.is_admin, u.is_banned, s.expires_at
  FROM sessions s JOIN users u ON u.id = s.user_id
  WHERE s.token_hash = ?
`);

function loadUser(req, res, next) {
  req.user = null;
  const token = getCookie(req, COOKIE);
  if (token && /^[a-f0-9]{64}$/.test(token)) {
    const row = findSession.get(sha256(token));
    if (row && row.expires_at > Date.now()) {
      req.user = {
        id: row.id,
        username: row.username,
        email: row.email,
        isAdmin: row.is_admin === 1,
        isBanned: row.is_banned === 1,
      };
    } else if (row) {
      db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(sha256(token));
    }
  }
  next();
}

function requireLogin(req, res, next) {
  if (!req.user) return next(new HttpError(401, "로그인이 필요해요."));
  next();
}

function requireAdmin(req, res, next) {
  if (!req.user) return next(new HttpError(401, "로그인이 필요해요."));
  if (!req.user.isAdmin) return next(new HttpError(403, "관리자만 접근할 수 있어요."));
  next();
}

setInterval(() => {
  db.prepare("DELETE FROM sessions WHERE expires_at < ?").run(Date.now());
}, 60 * 60 * 1000).unref();

module.exports = {
  hashPassword, verifyPassword, DUMMY_HASH,
  createSession, destroySession, destroyAllSessions,
  loadUser, requireLogin, requireAdmin,
};
