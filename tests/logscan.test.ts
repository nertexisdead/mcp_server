import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { resolveLaravelLog, scanStackLogs, tailLines } from "../src/lib/logscan.js";

let dir: string;

beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), "wing-logscan-"));
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("tailLines", () => {
  it("returns the requested number of trailing lines", async () => {
    const file = path.join(dir, "app.log");
    const content = Array.from({ length: 500 }, (_, i) => `line ${i}`).join("\n");
    writeFileSync(file, content);
    const lines = await tailLines(file, 50);
    expect(lines).toHaveLength(50);
    expect(lines.at(-1)).toBe("line 499");
  });

  it("drops a truncated first line when capped by maxBytes", async () => {
    const file = path.join(dir, "big.log");
    writeFileSync(file, "x".repeat(2000) + "\nlast line\n");
    const lines = await tailLines(file, 50, 1000);
    expect(lines.at(-1)).toBe("last line");
    expect(lines.every((l) => !l.includes("xxxxx"))).toBe(true);
  });
});

describe("resolveLaravelLog", () => {
  it("picks the newest dated laravel log in a directory", () => {
    const logs = path.join(dir, "dated");
    mkdirSync(logs);
    const oldFile = path.join(logs, "laravel-2026-01-01.log");
    const newFile = path.join(logs, "laravel-2026-02-02.log");
    writeFileSync(oldFile, "old");
    writeFileSync(newFile, "new");
    utimesSync(oldFile, new Date(1000), new Date(1000));
    utimesSync(newFile, new Date(2000), new Date(2000));
    expect(resolveLaravelLog(logs)).toBe(newFile);
  });

  it("passes plain files through", () => {
    const file = path.join(dir, "laravel.log");
    writeFileSync(file, "x");
    expect(resolveLaravelLog(file)).toBe(file);
  });

  it("returns null for a missing path", () => {
    expect(resolveLaravelLog(path.join(dir, "missing"))).toBeNull();
  });
});

describe("scanStackLogs", () => {
  it("filters laravel hits by level and always reports the compose source", async () => {
    const logsDir = path.join(dir, "storage", "logs");
    mkdirSync(logsDir, { recursive: true });
    writeFileSync(
      path.join(logsDir, "laravel-2026-03-03.log"),
      ["INFO: fine", "ERROR: database gone", "WARNING: meh", "ERROR: explosion in module"].join("\n"),
    );
    const result = await scanStackLogs({ name: "t", path: dir, laravelLog: logsDir }, { lines: 100 });
    expect(result.sources).toHaveLength(2);
    const laravel = result.sources.find((s) => s.source === "laravel.log");
    expect(laravel?.exists).toBe(true);
    expect(laravel?.matchedLines).toBe(2);
    expect(laravel?.hits.join("\n")).toContain("database gone");
    expect(result.sources.some((s) => s.source === "docker compose logs")).toBe(true);
  });

  it("applies substring filter when level=any", async () => {
    const logsDir = path.join(dir, "storage2", "logs");
    mkdirSync(logsDir, { recursive: true });
    writeFileSync(
      path.join(logsDir, "laravel-2026-04-04.log"),
      ["ERROR: explosion in module", "ERROR: unrelated"].join("\n"),
    );
    const result = await scanStackLogs({ name: "t", path: dir, laravelLog: logsDir }, {
      lines: 100,
      level: "any",
      filter: "explosion",
    });
    const laravel = result.sources.find((s) => s.source === "laravel.log");
    expect(laravel?.matchedLines).toBe(1);
  });

  it("tolerates a missing laravel log", async () => {
    const result = await scanStackLogs(
      { name: "t", path: dir, laravelLog: path.join(dir, "nope") },
      { lines: 10 },
    );
    const laravel = result.sources.find((s) => s.source === "laravel.log");
    expect(laravel?.exists).toBe(false);
    expect(result.sources).toHaveLength(2);
  });
});
