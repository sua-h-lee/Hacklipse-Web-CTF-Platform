const { DatabaseSync } = require("node:sqlite");
const config = require("./config");

const db = new DatabaseSync(config.dbPath);

db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;

CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  username      TEXT    NOT NULL UNIQUE COLLATE NOCASE,
  email         TEXT    NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT    NOT NULL,
  is_admin      INTEGER NOT NULL DEFAULT 0,
  is_banned     INTEGER NOT NULL DEFAULT 0,
  created_at    INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT    PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS competitions (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT    NOT NULL,
  description TEXT   NOT NULL DEFAULT '',
  starts_at  INTEGER NOT NULL,
  ends_at    INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS challenges (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  competition_id   INTEGER NOT NULL REFERENCES competitions(id) ON DELETE CASCADE,
  name             TEXT    NOT NULL,
  category         TEXT    NOT NULL CHECK (category IN ('web', 'osint')),
  description      TEXT    NOT NULL DEFAULT '',
  points           INTEGER NOT NULL,
  flag             TEXT    NOT NULL,
  case_insensitive INTEGER NOT NULL DEFAULT 0,
  docker_image     TEXT,
  attachment       TEXT,
  is_visible       INTEGER NOT NULL DEFAULT 0,
  created_at       INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS solves (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  challenge_id INTEGER NOT NULL REFERENCES challenges(id) ON DELETE CASCADE,
  solved_at    INTEGER NOT NULL,
  UNIQUE (user_id, challenge_id)
);

CREATE TABLE IF NOT EXISTS submissions (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  challenge_id INTEGER NOT NULL REFERENCES challenges(id) ON DELETE CASCADE,
  content      TEXT    NOT NULL,
  is_correct   INTEGER NOT NULL,
  submitted_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS hints (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  challenge_id INTEGER NOT NULL REFERENCES challenges(id) ON DELETE CASCADE,
  content      TEXT    NOT NULL,
  cost         INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS hint_unlocks (
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  hint_id     INTEGER NOT NULL REFERENCES hints(id) ON DELETE CASCADE,
  unlocked_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, hint_id)
);

CREATE TABLE IF NOT EXISTS announcements (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  competition_id INTEGER NOT NULL REFERENCES competitions(id) ON DELETE CASCADE,
  title          TEXT    NOT NULL,
  body           TEXT    NOT NULL,
  created_at     INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS user_flags (
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  challenge_id INTEGER NOT NULL REFERENCES challenges(id) ON DELETE CASCADE,
  suffix       TEXT    NOT NULL,
  created_at   INTEGER NOT NULL,
  PRIMARY KEY (user_id, challenge_id)
);

CREATE INDEX IF NOT EXISTS idx_challenges_comp ON challenges(competition_id);
CREATE INDEX IF NOT EXISTS idx_user_flags_chal ON user_flags(challenge_id);
CREATE INDEX IF NOT EXISTS idx_solves_user ON solves(user_id);
CREATE INDEX IF NOT EXISTS idx_solves_chal ON solves(challenge_id);
CREATE INDEX IF NOT EXISTS idx_submissions_chal ON submissions(challenge_id);
CREATE INDEX IF NOT EXISTS idx_announcements_comp ON announcements(competition_id);
`);

const competitionColumns = db.prepare("PRAGMA table_info(competitions)").all().map((c) => c.name);
if (!competitionColumns.includes("image")) {
  db.exec("ALTER TABLE competitions ADD COLUMN image TEXT");
}

const challengeColumns = db.prepare("PRAGMA table_info(challenges)").all().map((c) => c.name);
if (!challengeColumns.includes("preview")) {
  db.exec("ALTER TABLE challenges ADD COLUMN preview TEXT");
}

for (const [col, def] of [
  ["instance_memory_mb", "INTEGER"],
  ["instance_cpus", "REAL"],
  ["allow_setuid", "INTEGER NOT NULL DEFAULT 0"],
  ["use_bot", "INTEGER NOT NULL DEFAULT 0"],
]) {
  if (!challengeColumns.includes(col)) db.exec(`ALTER TABLE challenges ADD COLUMN ${col} ${def}`);
}

const announcementColumns = db.prepare("PRAGMA table_info(announcements)").all().map((c) => c.name);
if (!announcementColumns.includes("is_pinned")) {
  db.exec("ALTER TABLE announcements ADD COLUMN is_pinned INTEGER NOT NULL DEFAULT 0");
}
if (!announcementColumns.includes("is_important")) {
  db.exec("ALTER TABLE announcements ADD COLUMN is_important INTEGER NOT NULL DEFAULT 0");
}

const submissionColumns = db.prepare("PRAGMA table_info(submissions)").all().map((c) => c.name);
if (!submissionColumns.includes("shared_from_user_id")) {
  db.exec("ALTER TABLE submissions ADD COLUMN shared_from_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL");
}

db.transaction = (fn) => {
  db.exec("BEGIN");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
};

module.exports = db;
