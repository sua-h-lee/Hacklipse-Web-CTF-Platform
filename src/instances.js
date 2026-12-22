const crypto = require("crypto");
const { execFile } = require("child_process");
const { promisify } = require("util");
const config = require("./config");
const { HttpError } = require("./util");

const run = promisify(execFile);

function docker(...args) {
  return run("docker", args, { timeout: 60 * 1000 });
}

const instances = new Map();
const starting = new Set();
const startingBots = new Set();

const SLOT_COUNT = 4096;
const usedSlots = new Set();

if (!/^(\d{1,3})\.(\d{1,3})$/.test(config.instanceSubnetPrefix) ||
    config.instanceSubnetPrefix.split(".").some((n) => Number(n) > 255)) {
  throw new Error(`INSTANCE_SUBNET_PREFIX 값이 올바르지 않아요: ${config.instanceSubnetPrefix} (예: 10.213)`);
}

function allocateSlot() {
  for (let i = 0; i < SLOT_COUNT; i++) {
    if (!usedSlots.has(i)) {
      usedSlots.add(i);
      return i;
    }
  }
  return null;
}

function slotSubnet(slot) {
  return `${config.instanceSubnetPrefix}.${Math.floor(slot / 16)}.${(slot % 16) * 16}/28`;
}

function publicInfo(inst) {
  return {
    challengeId: inst.challengeId,
    challengeName: inst.challengeName,
    competitionId: inst.competitionId,
    url: inst.url,
    expiresAt: inst.expiresAt,
    extensionsLeft: config.instanceMaxExtensions - inst.extensions,
  };
}

function getForUser(userId) {
  const inst = instances.get(userId);
  return inst ? publicInfo(inst) : null;
}

function buildUrl(host) {
  const port = config.challPort ? `:${config.challPort}` : "";
  return `${config.challScheme}://${host}${port}`;
}

async function removeNetwork(network) {
  await docker("network", "disconnect", "-f", network, config.traefikContainer).catch(() => {});
  await docker("network", "rm", network);
}

async function teardown(name, network, slot, botName) {
  const containers = botName ? [name, botName] : [name];
  await docker("rm", "-f", ...containers).catch((err) => console.error("[인스턴스 삭제 실패]", err.stderr || err.message));
  try {
    await removeNetwork(network);
    usedSlots.delete(slot);
  } catch (err) {
    const msg = String(err.stderr || err.message);
    if (/not found|No such network/i.test(msg)) usedSlots.delete(slot);
    else console.error("[네트워크 삭제 실패]", msg);
  }
}

async function start(user, challenge, flag) {
  const existing = instances.get(user.id);
  if (existing) {
    if (existing.challengeId === challenge.id) return publicInfo(existing);
    throw new HttpError(409, `이미 실행 중인 인스턴스가 있어요 (${existing.challengeName}). 먼저 종료해 주세요.`);
  }
  if (starting.has(user.id)) throw new HttpError(409, "인스턴스를 만드는 중이에요. 잠시만 기다려 주세요.");
  if (instances.size + starting.size >= config.maxInstances) {
    throw new HttpError(503, "지금은 서버가 꽉 찼어요. 잠시 후 다시 시도해 주세요.");
  }
  const useBot = challenge.use_bot === 1;
  if (useBot) {
    const bots = [...instances.values()].filter((i) => i.botName).length + startingBots.size;
    if (bots >= config.maxBotInstances) {
      throw new HttpError(503, "지금은 봇을 쓰는 문제의 서버가 꽉 찼어요. 잠시 후 다시 시도해 주세요.");
    }
    startingBots.add(user.id);
  }
  starting.add(user.id);
  const name = `c${challenge.id}-${crypto.randomBytes(6).toString("hex")}`;
  const network = `${name}-net`;
  const host = `${name}.${config.challDomain}`;
  const botName = useBot ? `${name}-bot` : null;
  const memory = challenge.instance_memory_mb ? `${challenge.instance_memory_mb}m` : config.instanceMemory;
  const cpus = challenge.instance_cpus ? String(challenge.instance_cpus) : config.instanceCpus;
  let slot = null;

  try {
    for (let attempt = 0; ; attempt++) {
      slot = allocateSlot();
      if (slot === null) throw new HttpError(503, "지금은 서버가 꽉 찼어요. 잠시 후 다시 시도해 주세요.");
      try {
        await docker(
          "network", "create",
          "--internal",
          "--subnet", slotSubnet(slot),
          "--label", "ctf=1",
          network
        );
        break;
      } catch (err) {
        const overlap = /overlap/i.test(String(err.stderr || err.message));
        if (!overlap || attempt >= 20) {
          usedSlots.delete(slot);
          slot = null;
          throw err;
        }
      }
    }
    await docker("network", "connect", network, config.traefikContainer);

    const args = [
      "run", "-d",
      "--name", name,
      "--network", network,
      "--label", "ctf=1",
      "--label", `ctf.user=${user.id}`,
      "--label", `ctf.challenge=${challenge.id}`,
      "--label", "traefik.enable=true",
      "--label", `traefik.docker.network=${network}`,
      "--label", `traefik.http.routers.${name}.rule=Host(\`${host}\`)`,
      "--label", `traefik.http.routers.${name}.entrypoints=${config.traefikEntrypoint}`,
      "--label", `traefik.http.services.${name}.loadbalancer.server.port=3000`,
    ];
    if (config.challScheme === "https") {
      args.push("--label", `traefik.http.routers.${name}.tls=true`);
    }
    args.push(
      "-e", `FLAG=${flag}`,
      "-e", `PUBLIC_URL=${buildUrl(host)}`,
      "--memory", memory,
      "--memory-swap", memory,
      "--cpus", cpus,
      "--pids-limit", "100",
      "--cap-drop", "ALL",
      "--cap-add", "CHOWN",
      "--cap-add", "DAC_OVERRIDE",
      "--cap-add", "FOWNER",
      "--cap-add", "SETUID",
      "--cap-add", "SETGID",
    );
    if (challenge.allow_setuid !== 1) args.push("--security-opt", "no-new-privileges");
    args.push(challenge.docker_image);
    await docker(...args);

    if (useBot) {
      await docker(
        "run", "-d",
        "--name", botName,
        "--network", network,
        "--network-alias", "bot",
        "--label", "ctf=1",
        "--label", `ctf.user=${user.id}`,
        "--label", `ctf.challenge=${challenge.id}`,
        "-e", `FLAG=${flag}`,
        "-e", `TARGET=http://${name}:3000`,
        "-e", `PUBLIC_HOST=${host}`,
        "--memory", config.botMemory,
        "--memory-swap", config.botMemory,
        "--cpus", config.botCpus,
        "--pids-limit", "300",
        "--shm-size", "256m",
        "--cap-drop", "ALL",
        "--security-opt", "no-new-privileges",
        config.botImage
      );
    }

    const now = Date.now();
    const inst = {
      name,
      network,
      slot,
      botName,
      url: buildUrl(host),
      userId: user.id,
      username: user.username,
      challengeId: challenge.id,
      challengeName: challenge.name,
      competitionId: challenge.competition_id,
      startedAt: now,
      expiresAt: now + config.instanceTtlMs,
      extensions: 0,
    };
    instances.set(user.id, inst);
    return publicInfo(inst);
  } catch (err) {
    if (err instanceof HttpError) throw err;
    console.error("[인스턴스 생성 실패]", err.stderr || err.message);
    if (slot === null) await docker("rm", "-f", name).catch(() => {});
    else await teardown(name, network, slot, botName);
    throw new HttpError(500, "인스턴스를 만들지 못했어요. 운영진에게 알려주세요.");
  } finally {
    starting.delete(user.id);
    startingBots.delete(user.id);
  }
}

function extend(userId) {
  const inst = instances.get(userId);
  if (!inst) throw new HttpError(404, "실행 중인 인스턴스가 없어요.");
  if (inst.extensions >= config.instanceMaxExtensions) throw new HttpError(400, "더 이상 연장할 수 없어요.");
  inst.extensions++;
  inst.expiresAt = Date.now() + config.instanceTtlMs;
  return publicInfo(inst);
}

async function stop(userId) {
  const inst = instances.get(userId);
  if (!inst) return;
  instances.delete(userId);
  await teardown(inst.name, inst.network, inst.slot, inst.botName);
}

function listAll() {
  return [...instances.values()].map((inst) => ({
    ...publicInfo(inst),
    name: inst.name,
    userId: inst.userId,
    username: inst.username,
    startedAt: inst.startedAt,
  }));
}

async function stopWhere(predicate) {
  const targets = [...instances.values()].filter(predicate);
  await Promise.all(targets.map((inst) => stop(inst.userId)));
  return targets.length;
}

async function removeAllContainers() {
  instances.clear();
  const { stdout } = await docker("ps", "-aq", "--filter", "label=ctf=1");
  const ids = stdout.split("\n").filter(Boolean);
  if (ids.length) await docker("rm", "-f", ...ids);

  const nets = (await docker("network", "ls", "-q", "--filter", "label=ctf=1")).stdout.split("\n").filter(Boolean);
  for (const net of nets) {
    await removeNetwork(net).catch((err) => console.error("[네트워크 삭제 실패]", err.stderr || err.message));
  }
  usedSlots.clear();
  return ids.length;
}

async function reap(isStillAllowed) {
  const now = Date.now();
  await stopWhere((inst) => inst.expiresAt <= now || !isStillAllowed(inst));
}

module.exports = { getForUser, start, extend, stop, listAll, stopWhere, removeAllContainers, reap };
