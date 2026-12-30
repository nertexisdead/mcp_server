import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import type { History } from "./history.js";

export const stackSchema = z.object({
  name: z.string().min(1),
  /** Directory the compose file lives in (WSL-native path). */
  path: z.string().min(1),
  composeFile: z.string().optional(),
  healthUrl: z.string().url().optional(),
  /**
   * Health semantics: "ok" (default) = any 2xx counts as alive;
   * "any" = any HTTP response counts as alive (gateways answering 404 to bare IPs), only fetch failure fails.
   */
  healthExpect: z.enum(["ok", "any"]).optional(),
  /** Optional Host header sent with the health check (gateway host-routing). */
  healthHost: z.string().optional(),
  /** Host ports this stack publishes — used for status checks and conflict detection. */
  ports: z.array(z.number().int().min(1).max(65535)).optional(),
  laravelLog: z.string().optional(),
  notes: z.string().optional(),
});

export const registrySchema = z.object({
  stacks: z.array(stackSchema),
});

export type Stack = z.infer<typeof stackSchema>;
export type Registry = z.infer<typeof registrySchema>;

/** Project root; works from both src (tsx/vitest) and dist (built server). */
export function projectRoot(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
}

export function stacksFilePath(): string {
  return process.env.WING_STACKS_FILE ?? resolve(projectRoot(), "stacks.json");
}

export function loadStacks(): Registry {
  const file = stacksFilePath();
  if (!existsSync(file)) return { stacks: [] };
  const raw: unknown = JSON.parse(readFileSync(file, "utf8"));
  return registrySchema.parse(raw);
}

export function getStack(name: string): Stack {
  const stacks = loadStacks().stacks;
  const found = stacks.find((s) => s.name === name);
  if (!found) {
    const known = stacks.map((s) => s.name).join(", ") || "none";
    throw new Error(`stack "${name}" not found (known stacks: ${known})`);
  }
  return found;
}

/**
 * Generated stacks.json merged with user-defined custom stacks from history.
 * A custom name colliding with a generated name is skipped — generated wins.
 */
export function loadAllStacks(history?: History): { stacks: Stack[]; customNames: Set<string> } {
  const generated = loadStacks().stacks;
  const customNames = new Set<string>();
  if (!history) return { stacks: generated, customNames };
  const generatedNames = new Set(generated.map((s) => s.name));
  const merged = [...generated];
  for (const custom of history.listCustom()) {
    if (generatedNames.has(custom.name)) continue;
    customNames.add(custom.name);
    merged.push(custom);
  }
  return { stacks: merged, customNames };
}

/** Host ports claimed by more than one stack — those stacks cannot run simultaneously. */
export function portConflicts(stacks: Stack[]): Record<string, string[]> {
  const byPort = new Map<number, string[]>();
  for (const s of stacks) {
    for (const p of s.ports ?? []) {
      const list = byPort.get(p) ?? [];
      list.push(s.name);
      byPort.set(p, list);
    }
  }
  const conflicts: Record<string, string[]> = {};
  for (const [port, names] of [...byPort].sort((a, b) => a[0] - b[0])) {
    if (names.length > 1) conflicts[String(port)] = names.sort();
  }
  return conflicts;
}
