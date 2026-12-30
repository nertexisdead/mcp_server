import { readdirSync, statSync } from "node:fs";
import { open, stat } from "node:fs/promises";
import { resolve } from "node:path";
import { run } from "./exec.js";
import { composeArgs } from "./stacks.js";
import type { Stack } from "./registry.js";

const ERROR_LEVEL_RE = /ERROR|CRITICAL|ALERT|EMERGENCY|FATAL|panic|Traceback/i;
const DEFAULT_LINES = 200;
const MAX_HITS = 40;

/** Read the last `maxLines` lines of a file, reading at most `maxBytes` from the end. */
export async function tailLines(file: string, maxLines: number, maxBytes = 512_000): Promise<string[]> {
  const size = (await stat(file)).size;
  const start = Math.max(0, size - maxBytes);
  const fh = await open(file, "r");
  try {
    const length = size - start;
    const buf = Buffer.alloc(length);
    await fh.read(buf, 0, length, start);
    const lines = buf.toString("utf8").split("\n");
    if (start > 0 && lines.length > 1) lines.shift(); // drop possibly truncated first line
    while (lines.length > 0 && lines.at(-1) === "") lines.pop();
    return lines.slice(-maxLines);
  } finally {
    await fh.close();
  }
}

export interface LogSource {
  source: string;
  path: string;
  exists: boolean;
  scannedLines: number;
  matchedLines: number;
  hits: string[];
  error?: string;
}

export interface LogScanResult {
  stack: string;
  sources: LogSource[];
}

export interface ScanOptions {
  /** Tail size per source (default 200). */
  lines?: number;
  /** Substring filter — a line must contain it. */
  filter?: string;
  /** "error" (default) keeps only error-ish lines; "any" disables level filtering. */
  level?: "error" | "any";
  /** Docker compose service name to read logs from. */
  service?: string;
}

function scanLines(
  source: string,
  path: string,
  lines: string[],
  filter: string | undefined,
  level: "error" | "any",
): LogSource {
  const matching = lines.filter((line) => {
    if (level === "error" && !ERROR_LEVEL_RE.test(line)) return false;
    if (filter && !line.includes(filter)) return false;
    return true;
  });
  const hits = matching.slice(-MAX_HITS);
  return {
    source,
    path,
    exists: true,
    scannedLines: lines.length,
    matchedLines: matching.length,
    hits,
  };
}

async function scanFileLog(
  source: string,
  file: string,
  lines: number,
  filter: string | undefined,
  level: "error" | "any",
): Promise<LogSource> {
  try {
    const tailed = await tailLines(file, lines);
    return scanLines(source, file, tailed, filter, level);
  } catch (e) {
    return {
      source,
      path: file,
      exists: false,
      scannedLines: 0,
      matchedLines: 0,
      hits: [],
      error: e instanceof Error ? e.message : String(e),
    };
  }
}

/**
 * Resolve the laravel log target: a directory (Laravel daily channel writes
 * dated files like laravel-2026-06-29.log) resolves to its newest laravel-*.log;
 * a plain file path passes through; nothing found returns null.
 */
export function resolveLaravelLog(base: string): string | null {
  let s;
  try {
    s = statSync(base);
  } catch {
    return null;
  }
  if (!s.isDirectory()) return base;
  const candidates = readdirSync(base)
    .filter((f) => /^laravel.*\.log$/.test(f))
    .map((f) => resolve(base, f));
  if (candidates.length === 0) return null;
  return candidates.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
}

export async function scanStackLogs(stack: Stack, opts: ScanOptions = {}): Promise<LogScanResult> {
  const { lines = DEFAULT_LINES, filter, level = "error", service } = opts;
  const sources: LogSource[] = [];

  const laravelBase = stack.laravelLog ?? resolve(stack.path, "application/storage/logs");
  const laravelFile = resolveLaravelLog(laravelBase);
  if (laravelFile) {
    sources.push(await scanFileLog("laravel.log", laravelFile, lines, filter, level));
  } else {
    sources.push({
      source: "laravel.log",
      path: laravelBase,
      exists: false,
      scannedLines: 0,
      matchedLines: 0,
      hits: [],
    });
  }

  const sub = ["logs", "--tail", String(lines)];
  if (service) sub.push(service);
  const res = await run("docker", [...composeArgs(stack, sub)], {
    cwd: stack.path,
    timeoutMs: 20_000,
  });
  const out = (res.stdout + "\n" + res.stderr).split("\n").filter((l) => l.trim() !== "");
  const composePath = `${stack.path} (compose)`;
  if (res.code !== 0 && out.length === 0) {
    sources.push({
      source: "docker compose logs",
      path: composePath,
      exists: false,
      scannedLines: 0,
      matchedLines: 0,
      hits: [],
      error: res.stderr.trim() || `exit ${res.code}`,
    });
  } else {
    sources.push(scanLines("docker compose logs", composePath, out, filter, level));
  }

  return { stack: stack.name, sources };
}
