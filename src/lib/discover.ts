import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Stack } from "./registry.js";

/** Default scan root for raan_* projects (overridable via WING_WORK_ROOT, mainly for tests). */
const DEFAULT_WORK_ROOT = "/home/username/work";

/** Top-level compose service keys containing traefik/caddy/nginx (incl. prefixed names like app_traefik). */
const GATEWAY_RE = /^ {2}[\w.-]*(traefik|caddy|nginx)[\w.-]*:\s*$/m;

/** True when the compose text defines a traefik/caddy/nginx service (a gateway in front of the app). */
export function hasGatewayService(composeText: string): boolean {
  return GATEWAY_RE.test(composeText);
}

function publishedPorts(composePath: string): number[] {
  const ports = new Set<number>();
  let text = "";
  try {
    text = readFileSync(composePath, "utf8");
  } catch {
    return [];
  }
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
  return [...ports].sort((a, b) => a - b);
}

function laravelVersion(base: string): string | null {
  try {
    const text = readFileSync(join(base, "application", "composer.json"), "utf8");
    const m = /"laravel\/framework":\s*"\^?(\d+)/.exec(text);
    if (m?.[1]) return "Laravel " + m[1];
  } catch {
    return null;
  }
  return null;
}

function detectType(base: string, composeText: string): string {
  const has = (p: string): boolean => existsSync(join(base, p));
  if (has("application/artisan")) {
    const v = laravelVersion(base);
    return v ?? "Laravel";
  }
  if (has("application/manage.py")) {
    let t = "Django";
    if (composeText.includes("celery")) t += " + celery";
    if (has("application/frontend/package.json") || has("frontend/package.json")) t += " + frontend";
    if (composeText.includes("traefik")) t += " (gen2 template)";
    return t;
  }
  if (has("application/frontend/package.json")) return "App + Angular frontend";
  if (has("frontend/package.json")) return "App + Vite frontend";
  if (composeText.includes("percona")) return "PHP + Percona";
  return "unknown";
}

/**
 * Scan raan_* project dirs and derive Stack entries from disk — the TS twin of
 * scripts/gen-registry.mjs (same detection rules; output need not be byte-identical).
 */
export async function discoverStacks(
  workRoot = process.env.WING_WORK_ROOT ?? DEFAULT_WORK_ROOT,
): Promise<Stack[]> {
  const stacks: Stack[] = [];
  let names: string[] = [];
  try {
    names = readdirSync(workRoot)
      .filter((n) => n.startsWith("raan_"))
      .filter((n) => statSync(join(workRoot, n)).isDirectory())
      .sort();
  } catch {
    return [];
  }

  for (const dirName of names) {
    const base = join(workRoot, dirName);
    const hasLocal = existsSync(join(base, "docker-compose.local.yml"));
    const composeFile = hasLocal ? "docker-compose.local.yml" : "docker-compose.yml";
    const composePath = join(base, composeFile);
    if (!existsSync(composePath)) continue;

    const composeText = readFileSync(composePath, "utf8");
    const ports = publishedPorts(composePath);
    const entry: Stack = {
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
        // A gateway in front of the app answers with its own status (often 404 for a
        // bare IP) — any HTTP response proves the stack is alive.
        if (hasGatewayService(composeText) && ports.includes(httpPort)) {
          entry.healthExpect = "any";
        }
      }
    }
    if (existsSync(join(base, "application", "storage", "logs"))) {
      entry.laravelLog = join(base, "application", "storage", "logs");
    }
    entry.notes = detectType(base, composeText);
    stacks.push(entry);
  }
  return stacks;
}
