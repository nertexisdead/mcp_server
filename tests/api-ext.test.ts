import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { run, type ExecResult } from "../src/lib/exec.js";
import { History } from "../src/lib/history.js";
import { Monitor } from "../src/lib/monitor.js";

vi.mock("../src/lib/exec.js", () => ({ run: vi.fn() }));
const runMock = vi.mocked(run);

const ok = (stdout = ""): ExecResult => ({ code: 0, stdout, stderr: "", timedOut: false });
const psRow = (name: string, state: string): string =>
  JSON.stringify({ Name: name, Service: name, State: state, Status: "Up" }) + "\n";

// Deterministic docker: info/images/volumes/context for /api/docker,
// compose ps/logs for stack routes. No live docker is touched.
beforeAll(() => {
  runMock.mockImplementation(async (_cmd, args): Promise<ExecResult> => {
    if (args[0] === "info") return ok("27.3.1 12 5");
    if (args[0] === "images") return ok("id1\nid2\n");
    if (args[0] === "volume") return ok("vol1\n");
    if (args[0] === "context") return ok("default\nother\n");
    if (args.includes("ps")) return ok(psRow("app-1", "running") + psRow("db-1", "exited"));
    if (args.includes("logs")) return ok("app-1  | normal line\napp-1  | ERROR: boom\n".repeat(20));
    return ok();
  });
});

let dir: string;
let workRoot: string;
let history: History;
let monitor: Monitor;
let app: FastifyInstance;

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "wing-api-ext-"));
  workRoot = mkdtempSync(path.join(tmpdir(), "wing-api-ext-work-"));
  history = new History(path.join(dir, "wing.db"));

  // registry with one generated stack; its path exists so POST validation passes
  const stacksFile = path.join(dir, "stacks.json");
  writeFileSync(
    stacksFile,
    JSON.stringify({ stacks: [{ name: "gen1", path: dir, ports: [80] }] }),
  );
  process.env.WING_STACKS_FILE = stacksFile;

  // a discoverable raan_* project (caddy gateway on 8080) plus one colliding with gen1
  mkdirSync(path.join(workRoot, "raan_newone"), { recursive: true });
  writeFileSync(
    path.join(workRoot, "raan_newone", "docker-compose.local.yml"),
    "services:\n  caddy:\n    image: caddy\n    ports:\n      - \"8080:80\"\n",
  );
  mkdirSync(path.join(workRoot, "raan_gen1"), { recursive: true });
  writeFileSync(
    path.join(workRoot, "raan_gen1", "docker-compose.local.yml"),
    "services:\n  app:\n    ports:\n      - \"80:80\"\n",
  );
  process.env.WING_WORK_ROOT = workRoot;

  monitor = new Monitor(history, [], { intervalMs: 3600_000 });
  const { buildApp } = await import("../src/web/api.js");
  app = await buildApp({ history, monitor });
});

afterAll(async () => {
  delete process.env.WING_STACKS_FILE;
  delete process.env.WING_WORK_ROOT;
  await app?.close();
  history?.close();
  await rm(dir, { recursive: true, force: true });
  await rm(workRoot, { recursive: true, force: true });
});

describe("GET /api/stacks/meta", () => {
  it("lists generated stacks with source markers", async () => {
    const res = await app.inject({ method: "GET", url: "/api/stacks/meta" });
    expect(res.statusCode).toBe(200);
    const entry = res.json().stacks.find((s: { name: string }) => s.name === "gen1");
    expect(entry).toMatchObject({ name: "gen1", source: "generated", path: dir, healthExpect: "ok" });
  });
});

describe("custom stack CRUD", () => {
  it("creates a custom stack and lists it as custom", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/stacks",
      payload: {
        name: "mine",
        path: dir,
        composeFile: "docker-compose.local.yml",
        healthUrl: "http://127.0.0.1:59999/",
        healthExpect: "any",
        healthHost: "mine.localhost",
        ports: [59999],
        notes: "test stack",
      },
    });
    expect(created.statusCode).toBe(200);
    const body = created.json();
    expect(body.ok).toBe(true);
    expect(body.stack).toMatchObject({ name: "mine", healthExpect: "any" });

    const meta = await app.inject({ method: "GET", url: "/api/stacks/meta" });
    const entry = meta.json().stacks.find((s: { name: string }) => s.name === "mine");
    expect(entry).toMatchObject({ source: "custom", healthHost: "mine.localhost", notes: "test stack" });
  });

  it("rejects duplicates (409), bad paths (400) and invalid bodies (400)", async () => {
    const dup = await app.inject({
      method: "POST",
      url: "/api/stacks",
      payload: { name: "mine", path: dir },
    });
    expect(dup.statusCode).toBe(409);
    expect(dup.json().error).toBeTruthy();

    const dupGenerated = await app.inject({
      method: "POST",
      url: "/api/stacks",
      payload: { name: "gen1", path: dir },
    });
    expect(dupGenerated.statusCode).toBe(409);

    const badPath = await app.inject({
      method: "POST",
      url: "/api/stacks",
      payload: { name: "ghost", path: "/definitely/not/here" },
    });
    expect(badPath.statusCode).toBe(400);

    const badBody = await app.inject({
      method: "POST",
      url: "/api/stacks",
      payload: { name: "x", path: dir, healthExpect: "sometimes" },
    });
    expect(badBody.statusCode).toBe(400);
  });

  it("updates custom stacks and refuses generated ones", async () => {
    const updated = await app.inject({
      method: "PUT",
      url: "/api/stacks/mine",
      payload: { notes: "changed", ports: [60000] },
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json().stack).toMatchObject({ notes: "changed", ports: [60000] });

    const forbidden = await app.inject({
      method: "PUT",
      url: "/api/stacks/gen1",
      payload: { notes: "nope" },
    });
    expect(forbidden.statusCode).toBe(403);
    expect(forbidden.json().error).toBe("generated stacks are read-only");

    const unknown = await app.inject({
      method: "PUT",
      url: "/api/stacks/ghost",
      payload: { notes: "x" },
    });
    expect(unknown.statusCode).toBe(404);
  });

  it("removes custom stacks and stops monitoring them", async () => {
    monitor.addStack({ name: "mine", path: dir });
    expect(monitor.snapshot().find((s) => s.stack === "mine")).toBeTruthy();

    const forbidden = await app.inject({ method: "DELETE", url: "/api/stacks/gen1" });
    expect(forbidden.statusCode).toBe(403);

    const removed = await app.inject({ method: "DELETE", url: "/api/stacks/mine" });
    expect(removed.statusCode).toBe(200);
    expect(removed.json()).toMatchObject({ ok: true, removed: "mine" });
    expect(monitor.snapshot().find((s) => s.stack === "mine")).toBeUndefined();

    const meta = await app.inject({ method: "GET", url: "/api/stacks/meta" });
    expect(meta.json().stacks.find((s: { name: string }) => s.name === "mine")).toBeUndefined();
  });
});

describe("POST /api/stacks/discover", () => {
  it("adds unseen stacks, skips known ones, registers with monitor", async () => {
    const first = await app.inject({ method: "POST", url: "/api/stacks/discover" });
    expect(first.statusCode).toBe(200);
    const body = first.json();
    expect(body.total).toBe(2);
    expect(body.added).toEqual(["newone"]);
    expect(body.skipped).toEqual(["gen1"]); // collides with the generated stack
    expect(monitor.snapshot().find((s) => s.stack === "newone")?.state).toBe("unknown");

    const meta = await app.inject({ method: "GET", url: "/api/stacks/meta" });
    const entry = meta.json().stacks.find((s: { name: string }) => s.name === "newone");
    expect(entry).toMatchObject({ source: "custom", healthExpect: "any" });

    const second = await app.inject({ method: "POST", url: "/api/stacks/discover" });
    expect(second.json()).toEqual({ total: 2, added: [], skipped: ["gen1", "newone"] });
  });
});

describe("GET /api/docker", () => {
  it("returns the panel shape from cached docker commands", async () => {
    const res = await app.inject({ method: "GET", url: "/api/docker" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      version: "27.3.1",
      daemonRunning: true,
      containers: 12,
      containersRunning: 5,
      images: 2,
      volumes: 1,
      contexts: ["default", "other"],
    });
  });

  it("reports an unreachable daemon honestly", async () => {
    runMock.mockImplementationOnce(async (_cmd, args): Promise<ExecResult> => {
      if (args[0] === "info") return { code: 1, stdout: "", stderr: "Cannot connect to the Docker daemon", timedOut: false };
      return ok();
    });
    // bust the 10s cache with a fresh app
    const { buildApp } = await import("../src/web/api.js");
    const app2 = await buildApp({ history });
    const res = await app2.inject({ method: "GET", url: "/api/docker" });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.daemonRunning).toBe(false);
    expect(body.error).toContain("Cannot connect");
    expect(body.images).toBeNull();
    expect(body.contexts).toEqual([]);
    await app2.close();
  });
});

describe("GET /api/stacks/:name/diagnostics", () => {
  it("returns nothing-to-diagnose for unknown state", async () => {
    const res = await app.inject({ method: "GET", url: "/api/stacks/gen1/diagnostics" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ state: "unknown", summary: "nothing to diagnose", lines: [] });
  });

  it("diagnoses a degraded stack in one call", async () => {
    // "newone" was registered by the discover route with healthUrl + healthExpect "any"
    // health check fails to connect at all (fetch rejection) -> degraded even with expect "any"
    vi.stubGlobal("fetch", async () => {
      throw new Error("ECONNREFUSED");
    });
    try {
      await monitor.checkOne("newone");
      expect(monitor.snapshot().find((s) => s.stack === "newone")?.state).toBe("degraded");
      // the stub stays in place for the request itself: diagnostics re-runs the live check
      const res = await app.inject({ method: "GET", url: "/api/stacks/newone/diagnostics" });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.state).toBe("degraded");
      expect(body.summary).toContain("1/2 services running");
      expect(body.summary).toContain("health check failing (ECONNREFUSED)");
      expect(Array.isArray(body.lines)).toBe(true);
      expect(body.lines.length).toBeGreaterThan(0);
      for (const line of body.lines) {
        expect(typeof line.source).toBe("string");
        expect(typeof line.text).toBe("string");
      }
      expect(body.lines.some((l: { source: string }) => l.source === "compose logs")).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("answers 404 for an unknown stack", async () => {
    const res = await app.inject({ method: "GET", url: "/api/stacks/ghost/diagnostics" });
    expect(res.statusCode).toBe(404);
  });
});

describe("custom CRUD without history", () => {
  it("returns 503 {error} when history is absent", async () => {
    const { buildApp } = await import("../src/web/api.js");
    const app3 = await buildApp({});
    const post = await app3.inject({ method: "POST", url: "/api/stacks", payload: { name: "x", path: dir } });
    expect(post.statusCode).toBe(503);
    expect(post.json().error).toBe("history not available");
    const put = await app3.inject({ method: "PUT", url: "/api/stacks/x", payload: { notes: "n" } });
    expect(put.statusCode).toBe(503);
    const del = await app3.inject({ method: "DELETE", url: "/api/stacks/x" });
    expect(del.statusCode).toBe(503);
    await app3.close();
  });
});
