const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const config = require("./config");

const MAX_BYTES = 10 * 1024 * 1024;
const TYPES = {
  png: "image/png",
  jpg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
};

function detectType(buf) {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpg";
  if (buf.length >= 12 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") return "webp";
  if (buf.length >= 6 && /^GIF8[79]a$/.test(buf.toString("ascii", 0, 6))) return "gif";
  return null;
}

function contentType(name) {
  return TYPES[path.extname(name).slice(1)] || "application/octet-stream";
}

function createStore(subdir) {
  const dir = () => path.resolve(config.uploadDir, subdir);
  const isValidName = (name) => typeof name === "string" && /^\d+-[0-9a-f]{12}\.(png|jpg|webp|gif)$/.test(name);
  const filePath = (name) => (isValidName(name) ? path.join(dir(), name) : null);

  return {
    filePath,
    save(ownerId, buf) {
      const ext = detectType(buf);
      if (!ext) return null;
      fs.mkdirSync(dir(), { recursive: true });
      const name = `${ownerId}-${crypto.randomBytes(6).toString("hex")}.${ext}`;
      fs.writeFileSync(path.join(dir(), name), buf);
      return name;
    },
    remove(name) {
      const p = filePath(name);
      if (p) fs.rmSync(p, { force: true });
    },
    copy(name, toOwnerId) {
      const src = filePath(name);
      if (!src || !fs.existsSync(src)) return null;
      const ext = path.extname(name).slice(1);
      const dest = `${toOwnerId}-${crypto.randomBytes(6).toString("hex")}.${ext}`;
      fs.copyFileSync(src, path.join(dir(), dest));
      return dest;
    },
  };
}

const competitionStore = createStore("covers");
const challengeStore = createStore("previews");

function url(competition) {
  return competition.image
    ? `/api/competitions/${competition.id}/image?v=${encodeURIComponent(competition.image)}`
    : null;
}

function previewUrl(challenge) {
  return challenge.preview
    ? `/api/challenges/${challenge.id}/preview?v=${encodeURIComponent(challenge.preview)}`
    : null;
}

module.exports = {
  MAX_BYTES, contentType, url, previewUrl,
  save: competitionStore.save, remove: competitionStore.remove, copy: competitionStore.copy, filePath: competitionStore.filePath,
  previews: challengeStore,
};
