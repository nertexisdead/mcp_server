import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { History } from "../src/lib/history.js";

const DAY = 24 * 3600 * 1000;

let dir: string;
let history: History;

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "wing-history-"));
  history = new History(path.join(dir, "wing.db"));
});

afterAll(async () => {
  history?.close();
  await rm(dir, { recursive: true, force: true });
});

describe("recordCheck + uptime", () => {
  it("summarises ok vs down checks over the window", () => {
    const now = Date.now();
    history.recordCheck({ stack: "app", ts: now - 2000, ok: true, state: "up", running: 3, latencyMs: 50, httpStatus: 200 });
    history.recordCheck({ stack: "app", ts: now - 1000, ok: true, state: "up", running: 3, latencyMs: 60, httpStatus: 200 });
    history.recordCheck({ stack: "app", ts: now, ok: false, state: "down", running: 0, latencyMs: null, httpStatus: null, error: "no containers" });

    const up = history.uptime("app", DAY);
    expect(up.total).toBe(3);
    expect(up.ok).toBe(2);
    expect(up.down).toBe(1);
    expect(up.uptimePct).toBeCloseTo(66.7, 5);
    expect(up.lastTs).toBe(now);
  });

  it("reports null uptimePct when there are no checks", () => {
    const up = history.uptime("no-such-stack", DAY);
    expect(up.total).toBe(0);
    expect(up.uptimePct).toBeNull();
  });
});

describe("recentChecks downsample", () => {
  it("downsamples 20 rows to the limit with increasing ts", () => {
    const now = Date.now();
    for (let i = 0; i < 20; i++) {
      history.recordCheck({
        stack: "chart",
        ts: now - (19 - i) * 1000,
        ok: true,
        state: "up",
        running: 1,
        latencyMs: 10,
        httpStatus: 200,
      });
    }
    const rows = history.recentChecks("chart", 60_000, 5, now);
    expect(rows).toHaveLength(5);
    for (let i = 1; i < rows.length; i++) {
      expect(rows[i]!.ts).toBeGreaterThan(rows[i - 1]!.ts);
    }
  });
});

describe("incidents", () => {
  it("opens one incident per stack, closes once", () => {
    const id = history.openIncident("svc", "containers gone");
    expect(id).not.toBeNull();

    // already open -> null
    expect(history.openIncident("svc", "still broken")).toBeNull();

    expect(history.closeOpenIncident("svc", "recovered")).toBe(true);

    const rows = history.recentIncidents(50).filter((r) => r.id === id);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.closed_at).not.toBeNull();
    expect(rows[0]!.resolved_note).toBe("recovered");

    // nothing open anymore -> false
    expect(history.closeOpenIncident("svc", "again")).toBe(false);
  });
});

describe("outbox", () => {
  it("enqueues, lists unsent, marks sent", () => {
    history.enqueue("incident_opened", "ob", "first");
    history.enqueue("incident_closed", "ob", "second");

    const unsent = history.unsentOutbox();
    expect(unsent).toHaveLength(2);

    history.markSent(unsent[0]!.id);
    const remaining = history.unsentOutbox();
    expect(remaining).toHaveLength(1);
    expect(remaining[0]!.id).toBe(unsent[1]!.id);
  });
});

describe("prune", () => {
  it("deletes checks older than the cutoff", () => {
    const now = Date.now();
    history.recordCheck({ stack: "old", ts: now - 10 * DAY, ok: true, state: "up", running: 1, latencyMs: 1, httpStatus: 200 });
    history.recordCheck({ stack: "fresh", ts: now, ok: true, state: "up", running: 1, latencyMs: 1, httpStatus: 200 });

    const changes = history.prune(7 * DAY);
    expect(changes).toBeGreaterThanOrEqual(1);
    expect(history.uptime("old", 30 * DAY).total).toBe(0);
    expect(history.uptime("fresh", 30 * DAY).total).toBe(1);
  });
});
