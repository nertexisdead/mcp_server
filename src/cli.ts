import { DEFAULT_PORTS, dockerStatus, diskUsage, tcpCheck } from "./lib/machine.js";
import { quickRunningCount } from "./lib/monitor.js";
import { loadStacks } from "./lib/registry.js";

const USAGE = `wing cli

Usage:
  node dist/cli.js doctor            compact per-stack status for hooks / CLAUDE.md
  node dist/cli.js doctor --brief    one-line summary (session-start hooks)
  node dist/index.js                 start the wing MCP server (stdio)
  npm run serve                      start the HTTP API + monitor`;

async function doctor(): Promise<void> {
  const { stacks } = loadStacks();
  if (stacks.length === 0) {
    console.log("no stacks in stacks.json");
    return;
  }
  const counts = await Promise.all(stacks.map((s) => quickRunningCount(s)));
  const up = counts.filter((n) => n > 0).length;

  const brief = process.argv[3] === "--brief";
  if (brief) {
    const [docker, disk] = await Promise.all([dockerStatus(), diskUsage("/")]);
    const down = stacks.filter((_, i) => counts[i] === 0).map((s) => s.name);
    const parts = [
      `wing: ${up}/${stacks.length} stacks up`,
      `docker ${docker.running ? "running" : "not running"}`,
      `disk ${disk.usePct}`,
    ];
    if (up > 0 && up < stacks.length && down.length <= 4) parts.push(`down: ${down.join(", ")}`);
    console.log(parts.join("; "));
    return;
  }

  const lines: string[] = [];
  for (const [i, stack] of stacks.entries()) {
    const n = counts[i];
    lines.push(
      n > 0
        ? `${stack.name}: ${n} services running`
        : `${stack.name}: 0 services running (stopped or compose error)`,
    );
  }
  const [docker, disk] = await Promise.all([dockerStatus(), diskUsage("/")]);
  const portChecks = await Promise.all(DEFAULT_PORTS.map((p) => tcpCheck("127.0.0.1", p, 1000)));
  const busyPorts = portChecks.filter((c) => c.reachable).map((c) => c.port);
  lines.push(
    `machine: docker ${docker.running ? `running (${docker.containersRunning ?? "?"} containers)` : "not running"}; ` +
      `disk ${disk.usePct}; busy ports: ${busyPorts.length > 0 ? busyPorts.join(", ") : "none"}`,
  );
  console.log(lines.join("\n"));
}

async function main(): Promise<void> {
  const command = process.argv[2];
  if (command === "doctor") {
    await doctor();
    return;
  }
  console.log(USAGE);
  process.exit(1);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
});
