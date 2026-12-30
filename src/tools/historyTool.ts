import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { dbPath, History } from "../lib/history.js";
import { loadStacks } from "../lib/registry.js";
import { errorMessage, errorResult, jsonResult } from "./helpers.js";

const DAY = 24 * 3600 * 1000;

export function registerHistory(server: McpServer): void {
  server.registerTool(
    "history",
    {
      title: "Uptime history",
      description:
        "Uptime history recorded by the wing monitor: per-stack uptime over the last 24h, " +
        "open incidents and recent checks. Omit `stack` for an overview of every stack; " +
        "pass `stack` for one stack's uptime, recent checks and incidents.",
      inputSchema: {
        stack: z.string().optional().describe("stack name from stacks.json; omit for all stacks"),
      },
    },
    async ({ stack }) => {
      try {
        const history = new History(dbPath());
        try {
          const window24h = DAY;
          if (!stack) {
            const { stacks } = loadStacks();
            return jsonResult({
              uptime24h: Object.fromEntries(
                stacks.map((s) => [s.name, history.uptime(s.name, DAY)]),
              ),
              openIncidents: history.openIncidents(),
              hint: "history is written by the monitor; run `npm run serve` to start collecting data",
            });
          }
          const checks = history.recentChecks(stack, window24h, 200).slice(-20);
          const incidents = history.recentIncidents(200).filter((i) => i.stack === stack);
          return jsonResult({
            stack,
            uptime24h: history.uptime(stack, window24h),
            recentChecks: checks,
            incidents,
            hint: "history is written by the monitor; run `npm run serve` to start collecting data",
          });
        } finally {
          history.close();
        }
      } catch (e) {
        return errorResult(errorMessage(e));
      }
    },
  );
}
