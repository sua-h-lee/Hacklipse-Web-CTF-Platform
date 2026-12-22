# HACKLIPSE Web Team Practice CTF 사이트

웹·OSINT 문제를 내는 CTF 대회 사이트예요. 계정 하나로 여러 대회(Basic, Basic - Deep Dive, Advanced 등)에 참가할 수 있고, 웹 문제는 참가자마다 전용 문제 서버(Docker 컨테이너)를 띄워 줘요.

- 왜 이렇게 만들었는지: [docs/DESIGN.md](docs/DESIGN.md)
- 어떤 기능이 있는지: [docs/SPEC.md](docs/SPEC.md)
- 서버에 배포하는 방법: [docs/DEPLOY.md](docs/DEPLOY.md)

> 문제 소스코드는 이 저장소에 없어요. 별도의 비공개 저장소(`challenges`)에 있어요.

## 필요한 것

- Node.js 22.13 이상 (26 권장)
- Docker Desktop (웹 문제 인스턴스용)

## 처음 실행하기

```bash
# 1. 라이브러리 설치
npm install

# 2. 설정 파일 만들기 (필요하면 값 수정)
cp .env.example .env

# 3. 대회 3개와 예시 문제 넣기 (처음 한 번만)
npm run seed

# 4. 서버 실행
npm start
```

브라우저에서 http://localhost:3000 에 접속해요.

### 관리자 계정 만들기

1. 사이트에서 회원가입을 해요.
2. 서버를 끈 상태든 켠 상태든 상관없이, 터미널에서:
   ```bash
   npm run make-admin -- <아이디>
   ```
3. 사이트 상단에 "관리자" 메뉴가 생겨요.

## 웹 문제 인스턴스를 쓰려면

인스턴스 기능은 Docker와 Traefik이 필요해요. 처음 한 번만 준비하면 돼요.

```bash
# Traefik이 쓰는 네트워크
docker network create ctf-net

# 주소(서브도메인)를 보고 각 컨테이너로 연결해 주는 Traefik
# 대시보드(--api.insecure)는 켜지 마세요. 인스턴스 주소가 노출될 수 있어요.
docker run -d --name traefik --restart unless-stopped \
  -p 127.0.0.1:80:80 \
  -v /var/run/docker.sock:/var/run/docker.sock:ro \
  --network ctf-net \
  traefik:v3 \
  --providers.docker=true \
  --providers.docker.exposedbydefault=false \
  --providers.docker.network=ctf-net \
  --entrypoints.web.address=:80
```

인스턴스는 `ctf-net`이 아니라 **인스턴스마다 새로 만든 전용 네트워크**(인터넷 차단)에서 실행되고, 사이트가 그때마다 `traefik` 컨테이너를 그 네트워크에 연결해요. 그래서 Traefik 컨테이너 이름은 `traefik`이어야 해요(다르면 `.env`의 `TRAEFIK_CONTAINER`). 전용 네트워크는 `10.213.0.0/16` 대역을 써요. 다른 네트워크와 겹치면 `.env`의 `INSTANCE_SUBNET_PREFIX`를 바꿔 주세요.

그리고 문제 이미지를 빌드해 둬요 (challenges 저장소에서):

```bash
cd ../challenges/web/web1   # 문제 폴더 위치에 맞게
docker build -t web1 .
```

관리자 화면에서 문제를 만들 때 "Docker 이미지" 칸에 `web1`처럼 이미지 이름을 적으면, 그 문제에 "인스턴스 시작" 버튼이 생겨요. 로컬에서는 `http://c1-xxxx.localhost` 같은 주소가 나오는데, **Chrome에서 열어야** 해요 (Safari는 `.localhost` 서브도메인을 못 열 수 있어요).

XSS 문제(관리자 봇)를 낼 거라면 봇 이미지도 한 번 빌드해 둬요 (이 저장소에서):

```bash
docker build -t ctf-xss-bot bot/
```

Docker가 꺼져 있어도 사이트는 실행되고, 인스턴스 기능만 동작하지 않아요.

## 폴더 구조

```
site/
├── server.js            서버 시작점 (보안 헤더, 라우터 연결, 인스턴스 자동 정리)
├── src/
│   ├── config.js        .env 설정 읽기
│   ├── db.js            DB(SQLite) 열기 + 표 만들기
│   ├── auth.js          비밀번호 해시, 로그인 세션
│   ├── instances.js     웹 문제 인스턴스(Docker) 관리
│   ├── util.js          공통 도우미
│   └── routes/
│       ├── public.js    참가자용 API
│       └── admin.js     관리자용 API
├── bot/                 XSS 문제용 관리자 봇 이미지 (headless Chromium)
├── public/              화면 (HTML, CSS, JS) — 디자인은 css/style.css 부터
├── scripts/
│   ├── seed.js          예시 데이터 넣기
│   └── make-admin.js    관리자 지정
└── docs/                설계 의도, 기능 명세
```

실행하면 생기는 것 (GitHub에 올라가지 않음):
- `ctf.db` — 회원, 대회, 문제, 플래그, 점수가 들어 있는 DB 파일
- `uploads/` — 문제 첨부파일
- `.env` — 설정

## 백업

DB는 `ctf.db` 파일 하나예요. 서버를 끄고 `ctf.db`와 `uploads/` 폴더를 복사해 두면 백업이 돼요.

## 실행하면 나오는 경고

`ExperimentalWarning: SQLite is an experimental feature` 는 Node.js에 들어 있는 SQLite 기능에 붙는 안내예요. 무시해도 돼요.
