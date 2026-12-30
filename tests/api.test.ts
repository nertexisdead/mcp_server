import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { History } from "../src/lib/history.js";
import { buildApp } from "../src/web/api.js";

// Written against the buildApp spec:
//   export async function buildApp(opts: { history?: History; monitor?: Monitor }): Promise<FastifyInstance>
// If src/web/api.ts deviates from the spec, the integration pass reconciles.

let dir: string;
let history: History;
let app: FastifyInstance;

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "wing-api-"));
  history = new History(path.join(dir, "wing.db"));
  app = await buildApp({ history }); // no monitor -> /api/events must 503
});

afterAll(async () => {
  await app?.close();
  history?.close();
  await rm(dir, { recursive: true, force: true });
});

describe("GET /api/ping", () => {
  it("answers 200 {ok: true, ts}", async () => {
    const res = await app.inject({ method: "GET", url: "/api/ping" });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.ok).toBe(true);
    expect(typeof body.ts).toBe("number");
  });
});

describe("GET /api/events", () => {
  it("returns 503 {error} without a monitor", async () => {
    const res = await app.inject({ method: "GET", url: "/api/events" });
    expect(res.statusCode).toBe(503);
    expect(res.json().error).toBeTruthy();
  });
});

describe("GET /api/stacks/:name", () => {
  it("returns 404 {error} for an unknown stack", async () => {
    const res = await app.inject({ method: "GET", url: "/api/stacks/definitely-not-a-stack" });
    expect(res.statusCode).toBe(404);
    expect(res.json().error).toBeTruthy();
  });
});

describe("GET /api/machine", () => {
  it("returns 200 with a host field", async () => {
    const res = await app.inject({ method: "GET", url: "/api/machine" });
    expect(res.statusCode).toBe(200);
    expect(typeof res.json().host).toBe("string");
  });
});

describe("GET /api/summary", () => {
  // Runs LIVE `docker compose ps` for every registered stack -> allow slow, assert shape only.
  it("returns 200 with a stacks array whose entries have names", async () => {
    const res = await app.inject({ method: "GET", url: "/api/summary" });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(Array.isArray(body.stacks)).toBe(true);
    for (const s of body.stacks) {
      expect(typeof s.name).toBe("string");
    }
  }, 120_000);
});

describe("GET /api/incidents", () => {
  it("shows an incident opened via history", async () => {
    const id = history.openIncident("x", "reason");
    expect(id).not.toBeNull();

    const res = await app.inject({ method: "GET", url: "/api/incidents" });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    const list: Array<{ id: number; stack: string; reason: string | null }> = Array.isArray(body)
      ? body
      : body.incidents;
    expect(Array.isArray(list)).toBe(true);
    const found = list.find((i) => i.id === id);
    expect(found).toBeTruthy();
    expect(found!.stack).toBe("x");
    expect(found!.reason).toBe("reason");
  });
});

describe("outbox flow", () => {
  it("enqueue -> GET /api/outbox -> POST /api/outbox/ack -> unsent empty", async () => {
    history.enqueue("incident_opened", "x", "msg");

    const list = await app.inject({ method: "GET", url: "/api/outbox" });
    expect(list.statusCode).toBe(200);
    const rows = list.json().rows;
    expect(Array.isArray(rows)).toBe(true);
    expect(rows.length).toBeGreaterThanOrEqual(1);
    const row = rows.find((r: { kind: string }) => r.kind === "incident_opened");
    expect(row).toBeTruthy();
    expect(row.stack).toBe("x");

    const ack = await app.inject({
      method: "POST",
      url: "/api/outbox/ack",
      payload: { ids: [row.id] },
    });
    expect(ack.statusCode).toBe(200);
    expect(ack.json()).toEqual({ ok: true, acked: 1 });

    const left = history.unsentOutbox().filter((r) => r.id === row.id);
    expect(left).toHaveLength(0);
  });
});
