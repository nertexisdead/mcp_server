#!/usr/bin/env node
// Generates stacks.json by scanning the raan_* projects under /home/username/work.
// All data is derived from disk; no hand-written stack data.
// Usage: npm run registry:gen
import fs from "node:fs";
import path from "node:path";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const WORK = "/home/username/work";
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "stacks.json");

function publishedPorts(composePath) {
  const text = fs.readFileSync(composePath, "utf8");
  const ports = new Set();
  const long = /published:\s*(\d+)/g;
  const short = /-\s*["'](\d+)\s*:\s*(\d+)["']/g;
  let m = long.exec(text);
  while (m) {
    ports.add(Number(m[1]));
    m = long.exec(text);
  }
  let m2 = short.exec(text);
  while (m2) {
    ports.add(Number(m2[1]));
    m2 = short.exec(text);
  }
  return Array.from(ports).sort((a, b) => a - b);
}

function laravelVersion(base) {
  try {
    const composer = base + "/application/composer.json";
    const text = fs.readFileSync(composer, "utf8");
    const m = /"laravel\/framework":\s*"\^?(\d+)/.exec(text);
    if (m) return "Laravel " + m[1];
  } catch {
    return null;
  }
  return null;
}

function detectType(base, composeText) {
  const has = function (p) {
    return fs.existsSync(base + "/" + p);
  };
  if (has("application/artisan")) {
    const v = laravelVersion(base);
    return v || "Laravel";
  }
  if (has("application/manage.py")) {
    let t = "Django";
    if (composeText.indexOf("celery") !== -1) t += " + celery";
    if (has("application/frontend/package.json") || has("frontend/package.json")) t += " + frontend";
    if (composeText.indexOf("traefik") !== -1) t += " (gen2 template)";
    return t;
  }
  if (has("application/frontend/package.json")) return "App + Angular frontend";
  if (has("frontend/package.json")) return "App + Vite frontend";
  if (composeText.indexOf("percona") !== -1) return "PHP + Percona";
  return "unknown";
}

// A traefik/caddy/nginx service in the compose file means a gateway sits in front of
// the app: it answers with its own status (often 404 for a bare IP Host), so any HTTP
// response proves the stack is alive. Matches top-level service keys, including
// prefixed names like raan_esg_arm2_traefik.
const GATEWAY_RE = /^ {2}[\w.-]*(traefik|caddy|nginx)[\w.-]*:\s*$/m;

const stacks = [];
const names = fs
  .readdirSync(WORK)
  .filter((n) => n.startsWith("raan_"))
  .filter((n) => fs.statSync(WORK + "/" + n).isDirectory())
  .sort();

for (const dirName of names) {
  const base = WORK + "/" + dirName;
  const hasLocal = fs.existsSync(base + "/docker-compose.local.yml");
  const composeFile = hasLocal ? "docker-compose.local.yml" : "docker-compose.yml";
  const composePath = base + "/" + composeFile;
  if (!fs.existsSync(composePath)) continue;

  const text = fs.readFileSync(composePath, "utf8");
  const ports = publishedPorts(composePath);
  const entry = {
    name: dirName.replace(/^raan_/, ""),
    path: base,
    composeFile,
  };
  if (ports.length > 0) {
    entry.ports = ports;
    const httpPort = ports.find((p) => p === 80 || p === 8080 || p === 8081 || p === 8090);
    if (httpPort) {
      const suffix = httpPort === 80 ? "" : ":" + String(httpPort);
      entry.healthUrl = "http://127.0.0.1" + suffix + "/";
      if (GATEWAY_RE.test(text) && ports.includes(httpPort)) {
        entry.healthExpect = "any";
      }
    }
  }
  const logsDir = base + "/application/storage/logs";
  if (fs.existsSync(logsDir)) entry.laravelLog = logsDir;
  entry.notes = detectType(base, text);
  stacks.push(entry);
}

fs.writeFileSync(OUT, JSON.stringify({ stacks }, null, 2) + "\n");
console.log("wrote " + stacks.length + " stacks to " + OUT);
