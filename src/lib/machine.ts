import net from "node:net";
import os from "node:os";
import { run } from "./exec.js";

/** Union of host ports published across the raan_* stacks. */
export const DEFAULT_PORTS = [80, 8080, 8081, 8090, 5432, 6379, 8025];

export interface TcpCheck {
  host: string;
  port: number;
  reachable: boolean;
  latencyMs: number | null;
  error?: string;
}

export function tcpCheck(host: string, port: number, timeoutMs = 3000): Promise<TcpCheck> {
  return new Promise((resolve) => {
    const started = performance.now();
    const socket = net.createConnection({ host, port });
    const finish = (reachable: boolean, error?: string): void => {
      const latencyMs = Math.round(performance.now() - started);
      socket.destroy();
      resolve({
        host,
        port,
        reachable,
        latencyMs: reachable ? latencyMs : null,
        ...(error ? { error } : {}),
      });
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => finish(true));
    socket.once("timeout", () => finish(false, `timeout after ${timeoutMs}ms`));
    socket.once("error", (e: Error) => finish(false, e.message));
  });
}

export interface ProxyStatus {
  url: string;
  reachable: boolean;
  latencyMs: number | null;
  note?: string;
  error?: string;
}

export async function proxyStatus(): Promise<ProxyStatus> {
  const url = process.env.WING_PROXY ?? "http://127.0.0.1:10809";
  const parsed = new URL(url);
  const port = Number(parsed.port || (parsed.protocol === "https:" ? 443 : 80));
  const check = await tcpCheck(parsed.hostname, port, 2000);
  const result: ProxyStatus = {
    url,
    reachable: check.reachable,
    latencyMs: check.latencyMs,
  };
  if (check.reachable) return result;
  // From inside WSL (NAT mode) a proxy listening on the Windows host's
  // 127.0.0.1 is not reachable — that is expected, not an outage.
  if (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost") {
    result.note =
      "unreachable from this side; if this server runs inside WSL (NAT mode), " +
      "a Windows localhost proxy is expected to be unreachable — not an outage";
  }
  if (check.error) result.error = check.error;
  return result;
}

export interface DockerStatus {
  running: boolean;
  version?: string;
  containers?: number;
  containersRunning?: number;
  error?: string;
}

export async function dockerStatus(): Promise<DockerStatus> {
  const res = await run(
    "docker",
    ["info", "--format", "{{.ServerVersion}} {{.Containers}} {{.ContainersRunning}}"],
    { timeoutMs: 10_000 },
  );
  if (res.code !== 0) {
    return { running: false, error: res.stderr.trim() || res.stdout.trim() || `exit ${res.code}` };
  }
  const [version, containers, running] = res.stdout.trim().split(/\s+/);
  return {
    running: true,
    version,
    containers: Number(containers),
    containersRunning: Number(running),
  };
}

export interface DiskStatus {
  target: string;
  filesystem: string;
  size: string;
  used: string;
  avail: string;
  usePct: string;
}

export async function diskUsage(target = "/"): Promise<DiskStatus> {
  const res = await run("df", ["-h", "-P", target]);
  if (res.code !== 0) throw new Error(`df failed: ${res.stderr.trim() || `exit ${res.code}`}`);
  const line = res.stdout.trim().split("\n").at(-1) ?? "";
  const [filesystem, size, used, avail, usePct] = line.split(/\s+/);
  return { target, filesystem, size, used, avail, usePct };
}

export interface MachineStatus {
  host: string;
  timestamp: string;
  proxy: ProxyStatus;
  docker: DockerStatus;
  disk: DiskStatus;
  ports: TcpCheck[];
}

export async function machineStatus(portList: number[] = DEFAULT_PORTS): Promise<MachineStatus> {
  const [proxy, docker, disk, ports] = await Promise.all([
    proxyStatus(),
    dockerStatus(),
    diskUsage("/"),
    Promise.all(portList.map((p) => tcpCheck("127.0.0.1", p, 1500))),
  ]);
  return { host: os.hostname(), timestamp: new Date().toISOString(), proxy, docker, disk, ports };
}
