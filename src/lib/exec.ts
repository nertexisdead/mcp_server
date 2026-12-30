import { execFile } from "node:child_process";

export interface ExecResult {
  code: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

export interface RunOptions {
  timeoutMs?: number;
  cwd?: string;
  maxBuffer?: number;
}

/** Run a command, capture output, never throw — callers decide what failure means. */
export function run(cmd: string, args: string[] = [], opts: RunOptions = {}): Promise<ExecResult> {
  const { timeoutMs = 15_000, cwd, maxBuffer = 4 * 1024 * 1024 } = opts;
  return new Promise((resolve) => {
    execFile(
      cmd,
      args,
      { timeout: timeoutMs, cwd, maxBuffer, windowsHide: true, killSignal: "SIGKILL" },
      (err, stdout, stderr) => {
        const timedOut = Boolean(err && (err as Error & { killed?: boolean }).killed);
        const rawCode = (err as { code?: number | string } | undefined)?.code;
        resolve({
          code: err ? (typeof rawCode === "number" ? rawCode : 1) : 0,
          stdout: String(stdout ?? ""),
          stderr: String(stderr ?? ""),
          timedOut,
        });
      },
    );
  });
}
