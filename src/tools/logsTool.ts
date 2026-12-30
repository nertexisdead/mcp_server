import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { getStack } from "../lib/registry.js";
import { scanStackLogs } from "../lib/logscan.js";
import { errorMessage, errorResult, jsonResult } from "./helpers.js";

export function registerLogs(server: McpServer): void {
  server.registerTool(
    "logs",
    {
      title: "Stack logs",
      description:
        "Recent error lines of a stack: its laravel.log (if any) plus docker compose logs, " +
        "level-filtered and substring-filtered, hits capped so output stays small.",
      inputSchema: {
        stack: z.string().describe("stack name from stacks.json"),
        lines: z
          .number()
          .int()
          .min(1)
          .max(2000)
          .optional()
          .describe("tail size per source (default 200)"),
        filter: z.string().optional().describe("substring a line must contain"),
        level: z
          .enum(["error", "any"])
          .optional()
          .describe("error (default) = only error-ish lines; any = no level filter"),
        service: z.string().optional().describe("limit docker compose logs to this service"),
      },
    },
    async ({ stack, lines, filter, level, service }) => {
      try {
        const entry = getStack(stack);
        return jsonResult(
          await scanStackLogs(entry, {
            lines,
            filter,
            level,
            service,
          }),
        );
      } catch (e) {
        return errorResult(errorMessage(e));
      }
    },
  );
}
