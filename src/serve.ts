#!/usr/bin/env node
import process from "node:process";
import { dbPath, History } from "./lib/history.js";
import { Monitor } from "./lib/monitor.js";
import { loadAllStacks } from "./lib/registry.js";
import { buildApp } from "./web/api.js";

async function main(): Promise<void> {
  const history = new History();
  // Monitor generated + custom stacks (the HTTP layer serves the same merged list).
  const monitor = new Monitor(history, loadAllStacks(history).stacks, {
    intervalMs: Number(process.env.WING_CHECK_INTERVAL_MS ?? 60_000),
  });
  monitor.start();

  const app = await buildApp({ history, monitor });
  const port = Number(process.env.WING_PORT ?? 8899);
  await app.listen({ port, host: "127.0.0.1" });

  process.stderr.write(
    `wing serve on http://127.0.0.1:${port} — ${monitor.snapshot().length} stacks monitored ` +
      `every ${Math.round(monitor.intervalMs / 1000)}s, history in ${dbPath()}\n`,
  );

  let shuttingDown = false;
  const shutdown = (): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    monitor.stop();
    // Open SSE streams are active connections; don't let them stall shutdown forever.
    const force = setTimeout(() => app.server.closeAllConnections(), 3000);
    force.unref();
    void app
      .close()
      .catch(() => {})
      .finally(() => {
        clearTimeout(force);
        history.close();
        process.exit(0);
      });
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

process.on("uncaughtException", (err: Error) => {
  process.stderr.write(`[wing] uncaught: ${err.stack ?? String(err)}\n`);
});

main().catch((err: unknown) => {
  process.stderr.write(`[wing] fatal: ${err instanceof Error ? err.stack : String(err)}\n`);
  process.exitCode = 1;
});
