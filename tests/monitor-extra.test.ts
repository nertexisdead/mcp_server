import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { run } from "../src/lib/exec.js";
import { History } from "../src/lib/history.js";
import { Monitor } from "../src/lib/monitor.js";
import type { Stack } from "../src/lib/registry.js";
import type { ExecResult } from "../src/lib/exec.js";

vi.mock("../src/lib/exec.js", () => ({ run: vi.fn() }));
const runMock = vi.mocked(run);

const ok = (stdout = "", stderr = ""): ExecResult => ({ code: 0, stdout, stderr, timedOut: false });
const fail = (stderr = "boom"): ExecResult => ({ code: 1, stdout: "", stderr, timedOut: false });

const psRow = (name: string, state: string): string =>
  JSON.stringify({ Name: name, Service: name, State: state, Status: "Up" }) + "\n";

const stackA: Stack = { name: "alpha", path: "/tmp/alpha" };
const stackB: Stack = { name: "beta", path: "/tmp/beta" };

let dir: string;
let history: History;
let monitor: Monitor;

beforeEach(async () => {
  runMock.mockReset();
  runMock.mockResolvedValue(ok()); // default: compose commands succeed with no output
  if (!dir) dir = await mkdtemp(path.join(tmpdir(), "wing-monitor-extra-"));
  if (!history) history = new History(path.join(dir, "wing.db"));
  monitor = new Monitor(history, [stackA], { intervalMs: 3600_000 });
});

afterAll(async () => {
  history?.close();
  await rm(dir, { recursive: true, force: true });
});

describe("addStack / removeStack", () => {
  it("addStack registers as unknown and joins the next cycle", async () => {
    monitor.addStack(stackB);
    const snap = monitor.snapshot();
    expect(snap.find((s) => s.stack === "beta")).toEqual({ stack: "beta", state: "unknown", since: null });
    // next cycle includes it (compose ps succeeds -> running 0 -> down; alpha same)
    await monitor.cycle();
    const after = monitor.snapshot();
    expect(after.find((s) => s.stack === "beta")).toBeTruthy();
    expect(after.find((s) => s.stack === "beta")!.state).toBe("down");
  });

  it("addStack replaces the registered stack definition", () => {
    monitor.addStack(stackB);
    monitor.addStack({ ...stackB, healthUrl: "http://127.0.0.1:1/" });
    // no dup entry
    expect(monitor.snapshot().filter((s) => s.stack === "beta")).toHaveLength(1);
  });

  it("removeStack drops state, since and registration", async () => {
    runMock.mockResolvedValue(ok(psRow("alpha-1", "running")));
    await monitor.checkOne("alpha");
    expect(monitor.snapshot().find((s) => s.stack === "alpha")!.state).toBe("up");

    monitor.removeStack("alpha");
    expect(monitor.snapshot().find((s) => s.stack === "alpha")).toBeUndefined();
    expect(await monitor.checkOne("alpha")).toEqual([]);
  });
});

describe("checkOne", () => {
  it("checks a single stack and updates its state", async () => {
    const stackC: Stack = { name: "checkone", path: "/tmp/checkone" };
    monitor.addStack(stackC);
    runMock.mockImplementation(async (_cmd, args) => {
      if (args.includes("ps")) return ok(psRow("c-1", "running") + psRow("c-2", "running"));
      return ok();
    });
    const events = await monitor.checkOne("checkone");
    // first observation: unknown -> up happens silently (no events)
    expect(events).toEqual([]);
    expect(monitor.snapshot().find((s) => s.stack === "checkone")!.state).toBe("up");
    // recorded to history
    const up = history.uptime("checkone", 60_000);
    expect(up.total).toBe(1);
    expect(up.ok).toBe(1);
  });

  it("fires broke events once a good stack turns bad", async () => {
    runMock.mockResolvedValue(ok(psRow("alpha-1", "running")));
    await monitor.checkOne("alpha"); // -> up
    runMock.mockResolvedValue(fail("no such service"));
    const events = await monitor.checkOne("alpha"); // -> down
    const kinds = events.map((e) => e.kind);
    expect(kinds).toContain("state");
    expect(kinds).toContain("incident_opened");
    const state = events.find((e) => e.kind === "state");
    expect(state).toMatchObject({ stack: "alpha", from: "up", to: "down" });
  });

  it("returns [] for an unknown stack", async () => {
    expect(await monitor.checkOne("nope")).toEqual([]);
  });

  it("is safe to call concurrently with a cycle", async () => {
    runMock.mockResolvedValue(ok(psRow("alpha-1", "running")));
    monitor.addStack(stackB);
    const [cycleEvents, oneEvents] = await Promise.all([monitor.cycle(), monitor.checkOne("alpha")]);
    expect(Array.isArray(cycleEvents)).toBe(true);
    expect(Array.isArray(oneEvents)).toBe(true);
  });
});
