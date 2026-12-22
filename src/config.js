function num(value, fallback) {
  return value === undefined || value === "" ? fallback : Number(value);
}

module.exports = {
  port: num(process.env.PORT, 3000),
  host: process.env.HOST || "127.0.0.1",
  dbPath: process.env.DB_PATH || "ctf.db",
  uploadDir: process.env.UPLOAD_DIR || "uploads",
  cookieSecure: process.env.COOKIE_SECURE === "true",
  trustProxy: process.env.TRUST_PROXY === "true",

  challDomain: process.env.CHALL_DOMAIN || "localhost",
  challScheme: process.env.CHALL_SCHEME || "http",
  challPort: process.env.CHALL_PORT || "",

  traefikContainer: process.env.TRAEFIK_CONTAINER || "traefik",
  traefikEntrypoint: process.env.TRAEFIK_ENTRYPOINT || "web",
  instanceSubnetPrefix: process.env.INSTANCE_SUBNET_PREFIX || "10.213",

  instanceTtlMs: num(process.env.INSTANCE_TTL_MIN, 30) * 60 * 1000,
  instanceMaxExtensions: num(process.env.INSTANCE_MAX_EXTENSIONS, 2),
  maxInstances: num(process.env.MAX_INSTANCES, 30),
  instanceMemory: process.env.INSTANCE_MEMORY || "128m",
  instanceCpus: process.env.INSTANCE_CPUS || "0.5",

  botImage: process.env.BOT_IMAGE || "ctf-xss-bot",
  botMemory: process.env.BOT_MEMORY || "512m",
  botCpus: process.env.BOT_CPUS || "0.5",
  maxBotInstances: num(process.env.MAX_BOT_INSTANCES, 10),
};
