# 서버 배포 (AWS Lightsail · Ubuntu 24.04)

구성:

```
참가자 ──HTTPS──▶ webctf.hacklipse.kr ──▶ Traefik(443) ──▶ 사이트(node, 172.17.0.1:3000)
참가자 ──HTTP───▶ c1-xxxx.chall.hacklipse.kr ──▶ Traefik(80) ──▶ 인스턴스 컨테이너(전용 네트워크)
```

- 사이트는 HTTPS(Let's Encrypt 인증서 자동 발급·갱신), 인스턴스는 HTTP예요.
- 사이트는 Docker 내부 주소(172.17.0.1)에서만 열려요. 밖에서는 Traefik을 거쳐야만 들어와요.
- 아래 명령은 전부 서버에 SSH로 접속해서 실행해요.

## 0. 준비

- Lightsail: Ubuntu 24.04, Dual-stack, 고정 IP 연결, 방화벽 22/80/443만 열기 (3000은 열지 않음)
- 가비아 DNS (둘 다 A 레코드, 값은 고정 IP)
  - `webctf` → 고정 IP
  - `*.chall` → 고정 IP
- 확인: 내 Mac에서 `dig +short webctf.hacklipse.kr`, `dig +short abc.chall.hacklipse.kr` 가 고정 IP를 보여주면 OK

## 1. Docker, Node 설치

```bash
sudo apt update && sudo apt upgrade -y
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker ubuntu

curl -fsSL https://deb.nodesource.com/setup_lts.x | sudo -E bash -
sudo apt install -y nodejs git

exit
```

`exit` 후 다시 SSH로 접속해요 (docker 그룹 적용). `docker ps` 가 에러 없이 되고 `node -v` 가 22.13 이상이면 OK.

메모리가 4GB 이하라면 스왑을 2GB 만들어 두면 이미지 빌드 중에 멈추지 않아요:

```bash
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile
sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

## 2. 코드 받기

```bash
cd ~
git clone https://github.com/sua-h-lee/Hacklipse-Web-CTF-Platform.git ctf-site
cd ctf-site
npm ci --omit=dev
docker build -t ctf-xss-bot bot/
```

비공개 레포라면 clone 할 때 비밀번호 대신 GitHub Personal Access Token을 넣어요.

## 3. 사이트 설정 (.env)

```bash
cp .env.example .env
nano .env
```

바꿀 값:

```
HOST=172.17.0.1
COOKIE_SECURE=true
TRUST_PROXY=true
CHALL_DOMAIN=chall.hacklipse.kr
CHALL_SCHEME=http
CHALL_PORT=
```

나머지는 그대로 둬도 돼요. `SEED_FLAG_*` 줄은 지워도 돼요.

## 4. Traefik 실행

```bash
echo "ACME_EMAIL=<인증서 만료 알림 받을 이메일>" > deploy/.env
docker compose -f deploy/docker-compose.yml up -d
docker logs traefik
```

사이트 주소가 `webctf.hacklipse.kr` 가 아니라면 `deploy/traefik-dynamic.yml` 의 `Host(...)` 두 군데를 고쳐요.

## 5. 사이트 자동 실행 (systemd)

```bash
sudo cp deploy/ctf.service /etc/systemd/system/ctf.service
sudo systemctl daemon-reload
sudo systemctl enable --now ctf
systemctl status ctf
```

이제 서버를 재부팅해도 Traefik과 사이트가 자동으로 켜져요.

로그 보기: `journalctl -u ctf -f`

## 6. 확인 · 관리자 만들기

1. 브라우저에서 `https://webctf.hacklipse.kr` 접속 (처음엔 인증서 발급에 몇십 초 걸릴 수 있어요)
2. 회원가입
3. 서버에서 관리자로 지정:

```bash
cd ~/ctf-site
npm run make-admin -- <아이디>
```

## 7. 문제 이미지 올리기

Lightsail은 x86 서버라서 문제 이미지는 서버에서 빌드하는 게 편해요.

```bash
cd ~
git clone <문제 저장소 주소> challenges
cd challenges/web/web1
docker build -t web1 .
```

그다음 관리자 화면에서 문제의 Docker 이미지 칸에 `web1` 을 적어요.

## 업데이트

```bash
cd ~/ctf-site
git pull
npm ci --omit=dev
docker build -t ctf-xss-bot bot/      # bot/ 이 바뀌었을 때만
sudo systemctl restart ctf
```

재시작하면 실행 중인 인스턴스는 모두 정리돼요. 대회 중에는 피해 주세요.

## 백업

`ctf.db` 에 회원·문제·플래그·점수가 다 들어 있어요. 실행 중에도 안전하게 복사하려면:

```bash
cd ~/ctf-site
node -e 'new (require("node:sqlite").DatabaseSync)("ctf.db").prepare("VACUUM INTO ?").run("backup-" + Date.now() + ".db")'
```

Lightsail 스냅샷(인스턴스 → Snapshots)으로 서버 전체를 백업해 둘 수도 있어요.
