const express = require("express");
const path = require("path");
const config = require("./src/config");
const db = require("./src/db");
const auth = require("./src/auth");
const instances = require("./src/instances");
const { competitionState, toId, HttpError } = require("./src/util");
const { router: publicRouter } = require("./src/routes/public");
const adminRouter = require("./src/routes/admin");

const app = express();
app.disable("x-powered-by");
if (config.trustProxy) app.set("trust proxy", 1);

app.use((req, res, next) => {
  res.set("X-Content-Type-Options", "nosniff");
  res.set("X-Frame-Options", "DENY");
  res.set("Referrer-Policy", "same-origin");
  res.set("Cross-Origin-Opener-Policy", "same-origin");
  if (config.cookieSecure) res.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  res.set(
    "Content-Security-Policy",
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
  );
  next();
});

app.get(["/competition", "/competition.html"], auth.loadUser, (req, res, next) => {
  if (!req.user) return res.redirect(302, "/login");
  if (req.user.isAdmin) return next();
  const id = toId(req.query.id);
  const comp = id ? db.prepare("SELECT starts_at, ends_at FROM competitions WHERE id = ?").get(id) : null;
  if (!comp || competitionState(comp) === "upcoming") return res.redirect(302, "/");
  next();
});

app.use(express.static(path.join(__dirname, "public"), { extensions: ["html"] }));

app.use("/api", (req, res, next) => {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  if (req.is("application/json") || req.is("application/octet-stream")) return next();
  next(new HttpError(415, "Content-Type: application/json 으로 보내 주세요."));
});

app.use("/api", (req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});
app.use("/api", express.json({ limit: "100kb" }));
app.use("/api", (req, res, next) => {
  if (req.body === undefined || req.body === null) req.body = {};
  next();
});
app.use("/api", auth.loadUser);
app.use("/api/admin", adminRouter);
app.use("/api", publicRouter);

app.use("/api", (req, res) => res.status(404).json({ error: "없는 API예요." }));

app.use((err, req, res, next) => {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
  if (err.type === "entity.parse.failed") return res.status(400).json({ error: "요청 형식이 올바르지 않아요." });
  if (err.type === "entity.too.large") return res.status(413).json({ error: "요청이 너무 커요." });
  if (err.expose && err.status >= 400 && err.status < 500) return res.status(err.status).json({ error: "요청 형식이 올바르지 않아요." });
  console.error("[서버 에러]", err);
  res.status(500).json({ error: "서버에서 문제가 생겼어요." });
});

function isStillAllowed(inst) {
  const row = db.prepare(`
    SELECT ch.is_visible, c.starts_at, c.ends_at, u.is_banned, u.is_admin
    FROM challenges ch
    JOIN competitions c ON c.id = ch.competition_id
    JOIN users u ON u.id = ?
    WHERE ch.id = ?
  `).get(inst.userId, inst.challengeId);
  if (!row || row.is_banned) return false;
  if (row.is_admin) return true;
  return row.is_visible === 1 && competitionState(row) === "running";
}

setInterval(() => {
  instances.reap(isStillAllowed).catch((err) => console.error("[정리 실패]", err.message));
}, 30 * 1000);

async function shutdown() {
  console.log("\n인스턴스를 정리하고 종료합니다...");
  await instances.removeAllContainers().catch(() => {});
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

instances.removeAllContainers()
  .then((n) => n && console.log(`지난번에 남은 인스턴스 ${n}개를 정리했어요.`))
  .catch((err) => console.warn("[경고] Docker에 연결하지 못했어요. 웹 인스턴스 기능은 동작하지 않아요:", err.message))
  .finally(() => {
    app.listen(config.port, config.host, () => {
      console.log(`서버 실행 중: http://localhost:${config.port}`);
    });
  });
