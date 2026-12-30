import { existsSync } from "node:fs";
import { resolve } from "node:path";
import Fastify, { type FastifyError, type FastifyInstance } from "fastify";
import fastifyCors from "@fastify/cors";
import fastifyStatic from "@fastify/static";
import type { History } from "../lib/history.js";
import { machineStatus } from "../lib/machine.js";
import type { Monitor, MonitorEvent, StackState } from "../lib/monitor.js";
import { loadStacks, portConflicts, projectRoot, type Stack } from "../lib/registry.js";
import { scanStackLogs } from "../lib/logscan.js";
import { stackDown, stackStatus, stackUp } from "../lib/stacks.js";

const DAY_MS = 24 * 3600 * 1000;
const MACHINE_TTL_MS = 10_000;
const SUMMARY_TTL_MS = 5_000;

type MachineData = Awaited<ReturnType<typeof machineStatus>>;
type StackStatusData = Awaited<ReturnType<typeof stackStatus>>;
type UptimeData = ReturnType<History["uptime"]>;

/** Live status merged with registry fields, monitor state and 24h uptime. */
interface StackSummaryEntry extends Omit<StackStatusData, "ports"> {
  path: string;
  composeFile?: string;
  healthUrl?: string;
  laravelLog?: string;
  notes?: string;
  /** Declared host ports from the registry (live TcpCheck results are in portChecks). */
  ports?: number[];
  portChecks: StackStatusData["ports"];
  state: StackState;
  since: number | null;
  uptime24h: UptimeData | null;
}

interface SummaryPayload {
  ts: number;
  machine: MachineData;
  portConflicts: Record<string, string[]>;
  stacks: StackSummaryEntry[];
}

function intOr(raw: string | undefined, fallback: number): number {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

/**
 * Fastify app factory for the Wing dashboard API. No listen here — the caller
 * (serve.ts) owns History/Monitor lifecycle and the port.
 */
export async function buildApp(opts: { history?: History; monitor?: Monitor }): Promise<FastifyInstance> {
  const { history, monitor } = opts;
  const app = Fastify();

  await app.register(fastifyCors, { origin: true });

  // Serve the built SPA when present; in dev the vite dev server is used instead.
  const distWeb = resolve(projectRoot(), "dist-web");
  if (existsSync(distWeb)) {
    await app.register(fastifyStatic, { root: distWeb, prefix: "/", index: "index.html" });
  }

  // ---- caches -------------------------------------------------------------

  let machineCache: { at: number; data: MachineData } | null = null;
  async function cachedMachine(): Promise<MachineData> {
    if (machineCache && Date.now() - machineCache.at < MACHINE_TTL_MS) return machineCache.data;
    const data = await machineStatus();
    machineCache = { at: Date.now(), data };
    return data;
  }

  let summaryCache: { at: number; data: SummaryPayload } | null = null;
  let summaryInFlight: Promise<SummaryPayload> | null = null;

  async function getSummary(): Promise<SummaryPayload> {
    if (summaryCache && Date.now() - summaryCache.at < SUMMARY_TTL_MS) return summaryCache.data;
    if (!summaryInFlight) {
      summaryInFlight = buildSummary()
        .then((data) => {
          summaryCache = { at: Date.now(), data };
          return data;
        })
        .finally(() => {
          summaryInFlight = null;
        });
    }
    return summaryInFlight;
  }

  async function buildSummary(): Promise<SummaryPayload> {
    const { stacks } = loadStacks();
    const snapshots = new Map(monitor?.snapshot().map((s) => [s.stack, s]));
    const [machine, entries] = await Promise.all([
      cachedMachine(),
      Promise.all(
        stacks.map(async (stack): Promise<StackSummaryEntry> => {
          const [status, uptime] = await Promise.all([
            stackStatus(stack),
            Promise.resolve(history?.uptime(stack.name, DAY_MS) ?? null),
          ]);
          const snap = snapshots.get(stack.name);
          return {
            ...status,
            path: stack.path,
            composeFile: stack.composeFile,
            healthUrl: stack.healthUrl,
            laravelLog: stack.laravelLog,
            notes: stack.notes,
            ports: stack.ports,
            portChecks: status.ports,
            state: snap?.state ?? "unknown",
            since: snap?.since ?? null,
            uptime24h: uptime,
          };
        }),
      ),
    ]);
    return { ts: Date.now(), machine, portConflicts: portConflicts(stacks), stacks: entries };
  }

  function findStack(name: string): Stack | undefined {
    return loadStacks().stacks.find((s) => s.name === name);
  }

  // ---- routes -------------------------------------------------------------

  app.get("/api/ping", async () => ({ ok: true, ts: Date.now() }));

  app.get("/api/machine", async () => cachedMachine());

  app.get("/api/summary", async () => getSummary());

  app.get("/api/monitor-state", async () => ({
    intervalMs: monitor?.intervalMs ?? null,
    states: monitor?.snapshot() ?? [],
  }));

  app.get("/api/stacks/:name", async (req, reply) => {
    const { name } = req.params as { name: string };
    const stack = findStack(name);
    if (!stack) return reply.code(404).send({ error: `stack "${name}" not found` });

    const status = await stackStatus(stack);
    const snap = monitor?.snapshot().find((s) => s.stack === name);
    return {
      ...status,
      path: stack.path,
      composeFile: stack.composeFile,
      healthUrl: stack.healthUrl,
      laravelLog: stack.laravelLog,
      notes: stack.notes,
      ports: stack.ports,
      portChecks: status.ports,
      state: snap?.state ?? "unknown",
      since: snap?.since ?? null,
      uptime24h: history?.uptime(name, DAY_MS) ?? null,
      checks: history?.recentChecks(name, DAY_MS, 600) ?? [],
      incidents: history
        ? history.recentIncidents(500).filter((r) => r.stack === name).slice(0, 20)
        : [],
    };
  });

  app.get("/api/stacks/:name/logs", async (req, reply) => {
    const { name } = req.params as { name: string };
    const stack = findStack(name);
    if (!stack) return reply.code(404).send({ error: `stack "${name}" not found` });

    const q = req.query as Record<string, string | undefined>;
    return scanStackLogs(stack, {
      lines: intOr(q.lines, 200),
      filter: q.filter,
      level: q.level === "any" ? "any" : "error",
      service: q.service,
    });
  });

  app.post("/api/stacks/:name/action", async (req, reply) => {
    const { name } = req.params as { name: string };
    const stack = findStack(name);
    if (!stack) return reply.code(404).send({ error: `stack "${name}" not found` });

    const body = (req.body ?? {}) as { action?: unknown };
    if (body.action !== "up" && body.action !== "down") {
      return reply.code(400).send({ error: `action must be "up" or "down"` });
    }
    return body.action === "up" ? stackUp(stack) : stackDown(stack);
  });

  app.get("/api/incidents", async (req) => {
    const q = req.query as Record<string, string | undefined>;
    const limit = intOr(q.limit, 50);
    return history ? history.recentIncidents(limit) : [];
  });

  app.get("/api/outbox", async () => ({ rows: history?.unsentOutbox() ?? [] }));

  app.post("/api/outbox/ack", async (req, reply) => {
    const body = (req.body ?? {}) as { ids?: unknown };
    if (!Array.isArray(body.ids) || body.ids.some((id) => typeof id !== "number")) {
      return reply.code(400).send({ error: `body must be { ids: number[] }` });
    }
    let acked = 0;
    for (const id of body.ids as number[]) {
      if (!history) break;
      history.markSent(id);
      acked++;
    }
    return { ok: true, acked };
  });

  // SSE bus: one subscription per connected client, straight to the raw reply.
  app.get("/api/events", async (req, reply) => {
    if (!monitor) return reply.code(503).send({ error: "monitor not running" });

    reply.hijack();
    reply.raw.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
      connection: "keep-alive",
    });
    reply.raw.write("retry: 5000\n\n");

    let closed = false;
    const onEvent = (ev: MonitorEvent): void => {
      if (closed) return;
      reply.raw.write(`data: ${JSON.stringify(ev)}\n\n`);
    };
    monitor.events.on("event", onEvent);

    const heartbeat = setInterval(() => {
      if (!closed) reply.raw.write(": heartbeat\n\n");
    }, 15_000);

    const cleanup = (): void => {
      if (closed) return;
      closed = true;
      monitor.events.off("event", onEvent);
      clearInterval(heartbeat);
      if (!reply.raw.writableEnded) reply.raw.end();
    };
    req.raw.on("close", cleanup);
  });

  app.setNotFoundHandler((_req, reply) => {
    void reply.code(404).send({ error: "not found" });
  });

  app.setErrorHandler((err: FastifyError, _req, reply) => {
    app.log.error(err);
    // Respect the framework's 4xx (e.g. malformed JSON body); everything else is a 500.
    const code = typeof err.statusCode === "number" && err.statusCode >= 400 ? err.statusCode : 500;
    void reply.code(code).send({ error: err.message || String(err) });
  });

  return app;
}
