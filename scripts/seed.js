const db = require("../src/db");

const count = db.prepare("SELECT COUNT(*) AS n FROM competitions").get().n;
if (count > 0) {
  console.log("이미 대회가 있어요. 건너뜁니다.");
  process.exit(0);
}

const now = Date.now();
const DAY = 24 * 60 * 60 * 1000;

const addComp = db.prepare(
  "INSERT INTO competitions (name, description, starts_at, ends_at, created_at) VALUES (?, ?, ?, ?, ?)"
);
const basic = Number(addComp.run("Basic", "웹·OSINT 기초 대회", now - DAY, now + 7 * DAY, now).lastInsertRowid);
const deep = Number(addComp.run("Basic - Deep Dive", "Basic 심화 대회", now - DAY, now + 7 * DAY, now).lastInsertRowid);
addComp.run("Advanced", "고급 대회", now + 7 * DAY, now + 8 * DAY, now);

const addChal = db.prepare(`
  INSERT INTO challenges (competition_id, name, category, description, points, flag,
    case_insensitive, docker_image, is_visible, created_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
`);

const webFlag = process.env.SEED_FLAG_WEB1 || process.env.FLAG_WEB1 || "hacklipse{change_me_web1}";
const osintFlag = process.env.SEED_FLAG_OSINT1 || "hacklipse{change_me_osint1}";

addChal.run(basic, "Cookie Monster", "web",
  "관리자만 플래그를 볼 수 있어요.\n\n인스턴스를 시작해서 접속해 보세요.",
  100, webFlag, 0, "web1", now);

addChal.run(deep, "Where am I?", "osint",
  "첨부된 사진이 찍힌 건물의 이름은?\n\n플래그 형식: hacklipse{건물이름_영어_소문자}",
  200, osintFlag, 1, null, now);

console.log("대회 3개와 예시 문제 2개를 넣었어요.");
console.log("- Basic, Basic - Deep Dive: 진행 중 / Advanced: 일주일 뒤 시작");
