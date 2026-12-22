const db = require("../src/db");

const username = process.argv[2];
const remove = process.argv.includes("--remove");

if (!username) {
  console.error("사용법: npm run make-admin -- <아이디> [--remove]");
  process.exit(1);
}

const r = db.prepare("UPDATE users SET is_admin = ? WHERE username = ?").run(remove ? 0 : 1, username);
if (!r.changes) {
  console.error(`'${username}' 계정이 없어요. 먼저 사이트에서 회원가입하세요.`);
  process.exit(1);
}
console.log(remove ? `${username} 의 관리자 권한을 해제했어요.` : `${username} 을(를) 관리자로 만들었어요.`);
