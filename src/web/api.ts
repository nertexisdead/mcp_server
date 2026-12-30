import { existsSync } from "node:fs";
import { resolve } from "node:path";
import Fastify, { type FastifyError, type FastifyInstance } from "fastify";
import fastifyCors from "@fastify/cors";
import fastifyStatic from "@fastify/static";
import type { History } from "../lib/history.js";
import { machineStatus, dockerStatus } from "../lib/machine.js";
import type { Monitor, MonitorEvent, StackState } from "../lib/monitor.js";
import { loadAllStacks, portConflicts, projectRoot, stackSchema, type Stack } from "../lib/registry.js";
import { scanStackLogs, resolveLaravelLog, tailLines } from "../lib/logscan.js";
import { run } from "../lib/exec.js";
import { discoverStacks } from "../lib/discover.js";
import { composeArgs, stackDown, stackStatus, stackUp } from "../lib/stacks.js";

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
  healthExpect?: "ok" | "any";
  healthHost?: string;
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
    const { stacks } = loadAllStacks(history);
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
            healthExpect: stack.healthExpect,
            healthHost: stack.healthHost,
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
    return loadAllStacks(history).stacks.find((s) => s.name === name);
  }

  // ---- routes -------------------------------------------------------------

  app.get("/api/ping", async () => ({ ok: true, ts: Date.now() }));

  app.get("/api/machine", async () => cachedMachine());

  // ---- docker panel -------------------------------------------------------

  interface DockerPanel {
    version: string | null;
    daemonRunning: boolean;
    containers: number | null;
    containersRunning: number | null;
    images: number | null;
    volumes: number | null;
    contexts: string[];
    error?: string;
  }

  const DOCKER_TTL_MS = 10_000;
  let dockerCache: { at: number; data: DockerPanel } | null = null;
  let dockerInFlight: Promise<DockerPanel> | null = null;

  async function getDockerPanel(): Promise<DockerPanel> {
    if (dockerCache && Date.now() - dockerCache.at < DOCKER_TTL_MS) return dockerCache.data;
    if (!dockerInFlight) {
      dockerInFlight = buildDockerPanel()
        .then((data) => {
          dockerCache = { at: Date.now(), data };
          return data;
        })
        .finally(() => {
          dockerInFlight = null;
        });
    }
    return dockerInFlight;
  }

  async function buildDockerPanel(): Promise<DockerPanel> {
    const info = await dockerStatus();
    if (!info.running) {
      return {
        version: info.version ?? null,
        daemonRunning: false,
        containers: info.containers ?? null,
        containersRunning: info.containersRunning ?? null,
        images: null,
        volumes: null,
        contexts: [],
        error: info.error ?? "docker daemon not reachable",
      };
    }
    const [images, volumes, contexts] = await Promise.all([
      run("docker", ["images", "-q"], { timeoutMs: 5_000 }),
      run("docker", ["volume", "ls", "-q"], { timeoutMs: 5_000 }),
      run("docker", ["context", "ls", "--format", "{{.Name}}"], { timeoutMs: 5_000 }),
    ]);
    const countLines = (out: string): number =>
      out.split("\n").map((l) => l.trim()).filter(Boolean).length;
    const names = (out: string): string[] =>
      out.split("\n").map((l) => l.trim()).filter(Boolean);
    return {
      version: info.version ?? null,
      daemonRunning: true,
      containers: info.containers ?? null,
      containersRunning: info.containersRunning ?? null,
      images: images.code === 0 ? countLines(images.stdout) : null,
      volumes: volumes.code === 0 ? countLines(volumes.stdout) : null,
      contexts: contexts.code === 0 ? names(contexts.stdout) : [],
    };
  }

  app.get("/api/docker", async () => getDockerPanel());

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
      healthExpect: stack.healthExpect,
      healthHost: stack.healthHost,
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

  // ---- diagnostics --------------------------------------------------------

  const DIAG_ERROR_RE = /ERROR|CRITICAL|ALERT|EMERGENCY|FATAL|panic|Traceback/i;
  const DIAG_MAX_LINES = 25;

  function diagnoseSummary(status: StackStatusData): string {
    const running = status.services.filter((s) => s.state === "running").length;
    const total = status.services.length;
    if (!status.composeOk) {
      const base = `compose ps failed (${running}/${total} services listed)`;
      return status.error ? `${base}: ${status.error}` : base;
    }
    const parts = [`${running}/${total} services running`];
    if (running === 0) parts.push("all containers stopped");
    if (status.health && !status.health.ok) {
      parts.push(`health check failing (${status.health.httpStatus ?? status.health.error ?? "no response"})`);
    }
    return parts.join("; ");
  }

  app.get("/api/stacks/:name/diagnostics", async (req, reply) => {
    const { name } = req.params as { name: string };
    const stack = findStack(name);
    if (!stack) return reply.code(404).send({ error: `stack "${name}" not found` });

    const state = monitor?.snapshot().find((s) => s.stack === name)?.state ?? "unknown";
    if (state === "up" || state === "unknown") {
      return { state, summary: "nothing to diagnose", lines: [] };
    }

    // degraded | down: gather what's wrong in one call.
    const status = await stackStatus(stack);
    const lines: Array<{ source: string; text: string }> = [];

    const logs = await run("docker", composeArgs(stack, ["logs", "--tail", "40"]), {
      cwd: stack.path,
      timeoutMs: 20_000,
    });
    const out = (logs.stdout + "\n" + logs.stderr).split("\n").filter((l) => l.trim() !== "");
    let composeLines = out;
    if (composeLines.length > DIAG_MAX_LINES) {
      composeLines = composeLines.filter((l) => DIAG_ERROR_RE.test(l)).slice(-DIAG_MAX_LINES);
    }
    for (const text of composeLines) lines.push({ source: "compose logs", text });

    const laravelBase = stack.laravelLog ?? resolve(stack.path, "application/storage/logs");
    const laravelFile = resolveLaravelLog(laravelBase);
    if (laravelFile) {
      try {
        const tailed = await tailLines(laravelFile, 20);
        const errorLines = tailed.filter((l) => DIAG_ERROR_RE.test(l)).slice(-20);
        for (const text of errorLines) lines.push({ source: "laravel.log", text });
      } catch {
        // unreadable laravel log — skip it rather than fail the whole diagnosis
      }
    }

    return { state, summary: diagnoseSummary(status), lines };
  });

  app.post("/api/stacks/:name/action", async (req, reply) => {
    const { name } = req.params as { name: string };
    const stack = findStack(name);
    if (!stack) return reply.code(404).send({ error: `stack "${name}" not found` });

    const body = (req.body ?? {}) as { action?: unknown };
    if (body.action !== "up" && body.action !== "down") {
      return reply.code(400).send({ error: `action must be "up" or "down"` });
    }
    const result = body.action === "up" ? await stackUp(stack) : await stackDown(stack);
    // Refresh the monitor state right after the action so the reported state doesn't lag a cycle.
    if (monitor && result.ok) {
      try {
        await monitor.checkOne(name);
      } catch {
        // post-action re-check is best-effort; the action result still stands
      }
    }
    return result;
  });

  // ---- custom stacks ------------------------------------------------------

  app.get("/api/stacks/meta", async () => {
    const { stacks, customNames } = loadAllStacks(history);
    return {
      stacks: stacks.map((s) => ({
        name: s.name,
        source: customNames.has(s.name) ? "custom" : "generated",
        path: s.path,
        composeFile: s.composeFile,
        healthUrl: s.healthUrl,
        healthExpect: s.healthExpect ?? "ok",
        healthHost: s.healthHost,
        ports: s.ports,
        notes: s.notes,
      })),
    };
  });

  app.post("/api/stacks", async (req, reply) => {
    if (!history) return reply.code(503).send({ error: "history not available" });
    const parsed = stackSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      const msg = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
      return reply.code(400).send({ error: msg || "invalid stack" });
    }
    const stack = parsed.data;
    if (!existsSync(stack.path)) {
      return reply.code(400).send({ error: `path does not exist: ${stack.path}` });
    }
    if (findStack(stack.name)) {
      return reply.code(409).send({ error: `stack "${stack.name}" already exists` });
    }
    history.addCustom(stack);
    monitor?.addStack(stack);
    return { ok: true, stack };
  });

  app.put("/api/stacks/:name", async (req, reply) => {
    if (!history) return reply.code(503).send({ error: "history not available" });
    const { name } = req.params as { name: string };
    const merged = loadAllStacks(history);
    const existing = merged.stacks.find((s) => s.name === name);
    if (!existing) return reply.code(404).send({ error: `stack "${name}" not found` });
    if (!merged.customNames.has(name)) {
      return reply.code(403).send({ error: "generated stacks are read-only" });
    }
    const parsed = stackSchema.partial().safeParse(req.body ?? {});
    if (!parsed.success) {
      const msg = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
      return reply.code(400).send({ error: msg || "invalid patch" });
    }
    const patch: Partial<Stack> = { ...parsed.data };
    delete patch.name;
    if (patch.path !== undefined && !existsSync(patch.path)) {
      return reply.code(400).send({ error: `path does not exist: ${patch.path}` });
    }
    if (!history.updateCustom(name, patch)) {
      return reply.code(404).send({ error: `stack "${name}" not found` });
    }
    const updated = { ...existing, ...patch, name };
    monitor?.addStack(updated); // refresh registration so the next cycle uses the new fields
    return { ok: true, stack: updated };
  });

  app.delete("/api/stacks/:name", async (req, reply) => {
    if (!history) return reply.code(503).send({ error: "history not available" });
    const { name } = req.params as { name: string };
    const merged = loadAllStacks(history);
    const existing = merged.stacks.find((s) => s.name === name);
    if (!existing) return reply.code(404).send({ error: `stack "${name}" not found` });
    if (!merged.customNames.has(name)) {
      return reply.code(403).send({ error: "generated stacks are read-only" });
    }
    history.removeCustom(name);
    monitor?.removeStack(name); // stop monitoring the removed stack
    return { ok: true, removed: name };
  });

  app.post("/api/stacks/discover", async () => {
    const found = await discoverStacks();
    const { stacks } = loadAllStacks(history);
    const known = new Set(stacks.map((s) => s.name));
    const added: string[] = [];
    const skipped: string[] = [];
    for (const st of found) {
      if (known.has(st.name) || !history || history.addCustom(st) !== "added") {
        skipped.push(st.name);
        continue;
      }
      added.push(st.name);
      monitor?.addStack(st);
    }
    return { total: found.length, added, skipped };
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
