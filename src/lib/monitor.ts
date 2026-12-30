import { EventEmitter } from "node:events";
import { run } from "./exec.js";
import type { History } from "./history.js";
import { loadStacks, type Stack } from "./registry.js";
import { stackStatus } from "./stacks.js";

export type StackState = "unknown" | "up" | "degraded" | "down";

export interface CycleObservation {
  composeOk: boolean;
  running: number;
  healthOk: boolean | null;
  latencyMs: number | null;
  httpStatus: number | null;
  error?: string;
}

export type TransitionKind = "none" | "broke" | "healed" | "changed";

/** Pure: observation -> state. down beats degraded; unknown health with containers running is up. */
export function classify(obs: CycleObservation): StackState {
  if (!obs.composeOk || obs.running <= 0) return "down";
  if (obs.healthOk === false) return "degraded";
  return "up";
}

/** Pure: state transition semantics. First observation never fires. */
export function transition(prev: StackState, next: StackState): TransitionKind {
  if (prev === "unknown" || prev === next) return "none";
  if (next === "up") return "healed";
  if (prev === "up") return "broke";
  return "changed";
}

export interface MonitorEvent {
  kind: "cycle" | "incident_opened" | "incident_closed" | "state";
  ts: number;
  stack?: string;
  from?: StackState;
  to?: StackState;
  reason?: string;
  summary?: {
    up: number;
    degraded: number;
    down: number;
    durationMs: number;
  };
}

export interface StackMonitorState {
  stack: string;
  state: StackState;
  since: number | null;
}

export interface MonitorOptions {
  intervalMs?: number;
  pruneAfterMs?: number;
}

/**
 * Polls every stack, records checks to history, drives incidents and the SSE bus.
 * Incident semantics: a check "breaks" when a previously up stack turns degraded/down;
 * it heals when the stack returns to up.
 */
export class Monitor {
  readonly events = new EventEmitter();
  private timer: NodeJS.Timeout | undefined;
  private states = new Map<string, StackState>();
  private since = new Map<string, number>();
  private stacksByName = new Map<string, Stack>();
  private cycling = false;
  private cycles = 0;
  readonly intervalMs: number;
  readonly pruneAfterMs: number;

  constructor(
    private readonly history: History,
    stacks: Stack[],
    opts: MonitorOptions = {},
  ) {
    this.intervalMs = opts.intervalMs ?? 60_000;
    this.pruneAfterMs = opts.pruneAfterMs ?? 7 * 24 * 3600 * 1000;
    for (const s of stacks) {
      this.stacksByName.set(s.name, s);
      this.states.set(s.name, "unknown");
    }
  }

  static fromRegistry(history: History, opts: MonitorOptions = {}): Monitor {
    return new Monitor(history, loadStacks().stacks, opts);
  }

  start(): void {
    if (this.timer) return;
    void this.cycle();
    this.timer = setInterval(() => void this.cycle(), this.intervalMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  snapshot(): StackMonitorState[] {
    return [...this.states.entries()].map(([stack, state]) => ({
      stack,
      state,
      since: this.since.get(stack) ?? null,
    }));
  }

  async cycle(): Promise<MonitorEvent[]> {
    if (this.cycling) return [];
    this.cycling = true;
    const started = Date.now();
    const events: MonitorEvent[] = [];
    try {
      await Promise.all([...this.stacksByName.values()].map(async (stack) => {
        const evts = await this.checkStack(stack, started);
        events.push(...evts);
      }));
      const counts = { up: 0, degraded: 0, down: 0 };
      for (const st of this.states.values()) {
        if (st === "up") counts.up++;
        else if (st === "degraded") counts.degraded++;
        else if (st === "down") counts.down++;
      }
      const cycleEvent: MonitorEvent = {
        kind: "cycle",
        ts: started,
        summary: { ...counts, durationMs: Date.now() - started },
      };
      events.push(cycleEvent);
      this.events.emit("event", cycleEvent);
      if (++this.cycles % 30 === 1) this.history.prune(this.pruneAfterMs, started); // periodic housekeeping
    } finally {
      this.cycling = false;
    }
    return events;
  }

  /** Register a stack (custom or discovered) as "unknown"; picked up from the next cycle. */
  addStack(stack: Stack): void {
    this.stacksByName.set(stack.name, stack);
    if (!this.states.has(stack.name)) this.states.set(stack.name, "unknown");
  }

  /** Drop a stack entirely: state, since and the registration itself. */
  removeStack(name: string): void {
    this.stacksByName.delete(name);
    this.states.delete(name);
    this.since.delete(name);
  }

  /**
   * Check a single stack outside the normal cycle (e.g. right after an up/down action).
   * Safe to call while cycling — it is independent and idempotent, and never trips the cycling flag.
   */
  async checkOne(name: string): Promise<MonitorEvent[]> {
    const stack = this.stacksByName.get(name);
    if (!stack) return [];
    return this.checkStack(stack, Date.now());
  }

  private async checkStack(stack: Stack, ts: number): Promise<MonitorEvent[]> {
    const status = await stackStatus(stack);
    const running = status.services.filter((sv) => sv.state === "running").length;
    const obs: CycleObservation = {
      composeOk: status.composeOk,
      running,
      healthOk: status.health ? status.health.ok : null,
      latencyMs: status.health?.latencyMs ?? null,
      httpStatus: status.health?.httpStatus ?? null,
      ...(status.error ? { error: status.error } : {}),
      ...(status.health?.error ? { error: status.error ?? status.health.error } : {}),
    };
    const next = classify(obs);
    const prev = this.states.get(stack.name) ?? "unknown";
    const kind = transition(prev, next);
    const ok = next !== "down";

    this.history.recordCheck({
      stack: stack.name,
      ts,
      ok,
      state: next,
      running,
      latencyMs: obs.latencyMs,
      httpStatus: obs.httpStatus,
      error: obs.error,
    });

    const events: MonitorEvent[] = [];
    if (kind !== "none") {
      this.states.set(stack.name, next);
      this.since.set(stack.name, ts);
      const stateEvent: MonitorEvent = { kind: "state", ts, stack: stack.name, from: prev, to: next };
      events.push(stateEvent);
      this.events.emit("event", stateEvent);
    } else if (prev === "unknown" && next !== "unknown") {
      this.states.set(stack.name, next);
      this.since.set(stack.name, ts);
    }

    if (kind === "broke") {
      const reason =
        next === "down"
          ? `stack went down (running=${running}${obs.error ? `, ${obs.error}` : ""})`
          : `health check failing (${obs.httpStatus ?? obs.error ?? "no response"})`;
      const id = this.history.openIncident(stack.name, reason, ts);
      if (id !== null) {
        const ev: MonitorEvent = { kind: "incident_opened", ts, stack: stack.name, to: next, reason };
        this.history.enqueue(ev.kind, stack.name, `${stack.name}: ${reason}`);
        events.push(ev);
        this.events.emit("event", ev);
      }
    } else if (kind === "healed") {
      const closed = this.history.closeOpenIncident(stack.name, `recovered to ${next}`, ts);
      if (closed) {
        const ev: MonitorEvent = { kind: "incident_closed", ts, stack: stack.name, from: prev, to: next };
        this.history.enqueue(ev.kind, stack.name, `${stack.name}: recovered`);
        events.push(ev);
        this.events.emit("event", ev);
      }
    }
    return events;
  }
}

/** Convenience for CLI doctor: quick compose service count without the monitor. */
export async function quickRunningCount(stack: Stack): Promise<number> {
  const res = await run("docker", [...["compose", ...(stack.composeFile ? ["-f", stack.composeFile] : []), "ps", "-q"]], {
    cwd: stack.path,
    timeoutMs: 15_000,
  });
  if (res.code !== 0) return 0;
  return res.stdout.split("\n").filter((l) => l.trim() !== "").length;
}
