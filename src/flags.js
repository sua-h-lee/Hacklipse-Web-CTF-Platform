const crypto = require("crypto");
const db = require("./db");
const { safeEqual } = require("./util");

function isPersonal(challenge) {
  return !!challenge.docker_image;
}

function withSuffix(base, suffix) {
  const flag = base.trim();
  return flag.endsWith("}") ? `${flag.slice(0, -1)}_${suffix}}` : `${flag}_${suffix}`;
}

function getSuffix(userId, challengeId) {
  const row = db.prepare("SELECT suffix FROM user_flags WHERE user_id = ? AND challenge_id = ?").get(userId, challengeId);
  return row ? row.suffix : null;
}

function ensureSuffix(userId, challengeId) {
  db.prepare("INSERT OR IGNORE INTO user_flags (user_id, challenge_id, suffix, created_at) VALUES (?, ?, ?, ?)")
    .run(userId, challengeId, crypto.randomBytes(8).toString("hex"), Date.now());
  return getSuffix(userId, challengeId);
}

function flagForInstance(userId, challenge) {
  if (!isPersonal(challenge)) return challenge.flag.trim();
  return withSuffix(challenge.flag, ensureSuffix(userId, challenge.id));
}

function same(input, expected, caseInsensitive) {
  return caseInsensitive
    ? safeEqual(input.toLowerCase(), expected.toLowerCase())
    : safeEqual(input, expected);
}

function checkSubmission(userId, challenge, input) {
  const ci = !!challenge.case_insensitive;
  if (!isPersonal(challenge)) return { correct: same(input, challenge.flag.trim(), ci), sharedFromUserId: null };

  const own = getSuffix(userId, challenge.id);
  if (own && same(input, withSuffix(challenge.flag, own), ci)) return { correct: true, sharedFromUserId: null };

  const others = db.prepare("SELECT user_id, suffix FROM user_flags WHERE challenge_id = ? AND user_id != ?")
    .all(challenge.id, userId);
  for (const row of others) {
    if (same(input, withSuffix(challenge.flag, row.suffix), ci)) return { correct: false, sharedFromUserId: row.user_id };
  }
  return { correct: false, sharedFromUserId: null };
}

module.exports = { isPersonal, flagForInstance, checkSubmission };
