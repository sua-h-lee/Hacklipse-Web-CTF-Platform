const http = require("http");
const puppeteer = require("puppeteer-core");

const FLAG = process.env.FLAG || "";
const TARGET = new URL(process.env.TARGET || "http://localhost:3000");
const PUBLIC_HOST = (process.env.PUBLIC_HOST || "").toLowerCase();
const VISIT_MS = Number(process.env.VISIT_MS || 8000);
const MAX_QUEUE = 3;

let browser = null;
let queue = Promise.resolve();
let pending = 0;

async function getBrowser() {
  if (browser && browser.connected) return browser;
  browser = await puppeteer.launch({
    executablePath: process.env.CHROME_PATH || "/usr/bin/chromium",
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu", "--no-first-run"],
  });
  return browser;
}

function resolveTarget(raw) {
  let url;
  try {
    url = new URL(raw, TARGET);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.origin === TARGET.origin) return url;
  if (PUBLIC_HOST && url.hostname.toLowerCase() === PUBLIC_HOST) {
    const fixed = new URL(url.pathname + url.search + url.hash, TARGET);
    return fixed;
  }
  return null;
}

async function visit(url) {
  const b = await getBrowser();
  const ctx = await b.createBrowserContext();
  try {
    const page = await ctx.newPage();
    page.setDefaultNavigationTimeout(VISIT_MS);
    await page.setCookie({ name: "flag", value: FLAG, url: TARGET.origin, path: "/", httpOnly: false });
    await page.goto(url.href, { waitUntil: "load" }).catch(() => {});
    await new Promise((r) => setTimeout(r, Math.min(3000, VISIT_MS)));
  } finally {
    await ctx.close().catch(() => {});
  }
}

function readBody(req) {
  return new Promise((resolve) => {
    let data = "";
    req.on("data", (chunk) => {
      data += chunk;
      if (data.length > 8192) req.destroy();
    });
    req.on("end", () => resolve(data));
    req.on("error", () => resolve(""));
  });
}

function send(res, status, body) {
  res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8" });
  res.end(body + "\n");
}

http.createServer(async (req, res) => {
  const reqUrl = new URL(req.url, "http://bot");
  if (reqUrl.pathname === "/health") return send(res, 200, "ok");
  if (reqUrl.pathname !== "/visit") return send(res, 404, "not found");

  let raw = reqUrl.searchParams.get("url");
  if (!raw && req.method === "POST") {
    const body = await readBody(req);
    try {
      raw = JSON.parse(body).url;
    } catch {
      raw = new URLSearchParams(body).get("url");
    }
  }
  if (!raw) return send(res, 400, "url is required");

  const target = resolveTarget(String(raw));
  if (!target) return send(res, 400, `only ${TARGET.origin} can be visited`);
  if (pending >= MAX_QUEUE) return send(res, 429, "bot is busy, try again later");

  pending++;
  const job = queue.then(() => visit(target));
  queue = job.catch(() => {});
  try {
    await job;
    send(res, 200, "visited");
  } catch (err) {
    console.error("[visit failed]", err.message);
    send(res, 500, "visit failed");
  } finally {
    pending--;
  }
}).listen(3001, () => console.log("xss bot listening on 3001, target", TARGET.origin));
