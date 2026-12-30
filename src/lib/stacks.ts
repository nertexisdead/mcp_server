import { appendFile, mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { run } from "./exec.js";
import { tcpCheck, type TcpCheck } from "./machine.js";
import { loadStacks, portConflicts, projectRoot, type Stack } from "./registry.js";

export interface ComposeService {
  name: string;
  state: string;
  status: string;
  health?: string;
}

interface ComposePsRow {
  Name?: string;
  Service?: string;
  State?: string;
  Status?: string;
  Health?: string;
}

/** `docker compose [-f file] <sub>` — runs with cwd=stack.path. */
export function composeArgs(stack: Stack, sub: string[]): string[] {
  const args = ["compose"];
  if (stack.composeFile) args.push("-f", stack.composeFile);
  return [...args, ...sub];
}

export interface HealthCheck {
  url: string;
  ok: boolean;
  latencyMs: number | null;
  httpStatus?: number;
  error?: string;
}

export interface HealthCheckOptions {
  timeoutMs?: number;
  /** "ok" (default): 2xx = alive. "any": any HTTP response = alive, only fetch failure fails. */
  expect?: "ok" | "any";
  /** Optional Host header added to the fetch (gateway host-routing). */
  host?: string;
}

export async function checkHealth(url: string, opts: HealthCheckOptions = {}): Promise<HealthCheck> {
  const { timeoutMs = 5000, expect = "ok", host } = opts;
  const started = performance.now();
  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(timeoutMs),
      ...(host ? { headers: { host } } : {}),
    });
    return {
      url,
      ok: expect === "any" ? true : res.ok,
      latencyMs: Math.round(performance.now() - started),
      httpStatus: res.status,
    };
  } catch (e) {
    return {
      url,
      ok: false,
      latencyMs: null,
      error: e instanceof Error ? e.message : String(e),
    };
  }
}

export interface StackStatus {
  name: string;
  composeOk: boolean;
  services: ComposeService[];
  error?: string;
  health?: HealthCheck;
  ports: TcpCheck[];
}

export async function stackStatus(stack: Stack): Promise<StackStatus> {
  const ps = await run("docker", [...composeArgs(stack, ["ps", "--format", "json"])], {
    cwd: stack.path,
    timeoutMs: 20_000,
  });

  let services: ComposeService[] = [];
  if (ps.code === 0 && ps.stdout.trim()) {
    services = ps.stdout
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line): ComposeService => {
        try {
          const row = JSON.parse(line) as ComposePsRow;
          return {
            name: row.Name ?? row.Service ?? "?",
            state: row.State ?? row.Status ?? "unknown",
            status: row.Status ?? "",
            ...(row.Health ? { health: row.Health } : {}),
          };
        } catch {
          return { name: line.slice(0, 60), state: "unknown", status: line };
        }
      });
  }

  const health = stack.healthUrl
    ? await checkHealth(stack.healthUrl, {
        expect: stack.healthExpect ?? "ok",
        ...(stack.healthHost ? { host: stack.healthHost } : {}),
      })
    : undefined;
  const ports = await Promise.all((stack.ports ?? []).map((p) => tcpCheck("127.0.0.1", p, 1500)));

  return {
    name: stack.name,
    composeOk: ps.code === 0,
    services,
    ...(ps.code !== 0 ? { error: ps.stderr.trim() || `docker compose ps exited ${ps.code}` } : {}),
    ...(health ? { health } : {}),
    ports,
  };
}

export interface ListResult {
  count: number;
  stacks: StackStatus[];
  portConflicts: Record<string, string[]>;
}

export async function listStacks(): Promise<ListResult> {
  const stacks = loadStacks().stacks;
  const statuses = await Promise.all(stacks.map(stackStatus));
  return { count: statuses.length, stacks: statuses, portConflicts: portConflicts(stacks) };
}

export interface StackActionResult {
  stack: string;
  action: "up" | "down";
  ok: boolean;
  output: string;
}

async function auditLog(stack: string, action: string, ok: boolean): Promise<void> {
  const line = `${new Date().toISOString()}\t${stack}\t${action}\t${ok ? "ok" : "fail"}\n`;
  try {
    const dir = resolve(projectRoot(), "logs");
    await mkdir(dir, { recursive: true });
    await appendFile(resolve(dir, "actions.log"), line);
  } catch {
    // audit log is best-effort; never break the action itself
  }
}

export async function stackUp(stack: Stack): Promise<StackActionResult> {
  const res = await run("docker", [...composeArgs(stack, ["up", "-d"])], {
    cwd: stack.path,
    timeoutMs: 180_000,
  });
  const ok = res.code === 0;
  await auditLog(stack.name, "up", ok);
  return {
    stack: stack.name,
    action: "up",
    ok,
    output: (ok ? res.stdout : res.stderr).trim() || (ok ? "started" : `exit ${res.code}`),
  };
}

export async function stackDown(stack: Stack): Promise<StackActionResult> {
  // Deliberately no -v: this tool never drops volumes.
  const res = await run("docker", [...composeArgs(stack, ["down"])], {
    cwd: stack.path,
    timeoutMs: 120_000,
  });
  const ok = res.code === 0;
  await auditLog(stack.name, "down", ok);
  return {
    stack: stack.name,
    action: "down",
    ok,
    output: (ok ? res.stdout : res.stderr).trim() || (ok ? "stopped" : `exit ${res.code}`),
  };
}
