import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { projectRoot, type Stack } from "./registry.js";

export interface CheckRow {
  stack: string;
  ts: number;
  ok: boolean;
  state: string;
  running: number | null;
  latencyMs: number | null;
  httpStatus: number | null;
  error?: string;
}

export interface IncidentRow {
  id: number;
  stack: string;
  opened_at: number;
  closed_at: number | null;
  reason: string | null;
  resolved_note: string | null;
}

export interface OutboxRow {
  id: number;
  ts: number;
  kind: string;
  stack: string;
  message: string;
  sent_at: number | null;
}

export interface CustomStackRow {
  name: string;
  path: string;
  compose_file: string | null;
  health_url: string | null;
  health_expect: string | null;
  health_host: string | null;
  /** JSON array of host ports, or null. */
  ports: string | null;
  notes: string | null;
  created_at: number;
}

export interface UptimeSummary {
  total: number;
  ok: number;
  down: number;
  uptimePct: number | null;
  lastTs: number | null;
}

export function dbPath(): string {
  return process.env.WING_DB ?? resolve(projectRoot(), "data", "wing.db");
}

/** SQLite history: checks, incidents, alert outbox. */
export class History {
  private db: Database.Database;
  private stmtInsertCheck!: Database.Statement;
  private stmtOpenIncident!: Database.Statement;
  private stmtCloseIncident!: Database.Statement;
  private stmtInsertOutbox!: Database.Statement;

  constructor(file = dbPath()) {
    mkdirSync(dirname(file), { recursive: true });
    this.db = new Database(file);
    this.db.pragma("journal_mode = WAL");
    this.migrate();
    this.prepare();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS checks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        stack TEXT NOT NULL,
        ts INTEGER NOT NULL,
        ok INTEGER NOT NULL,
        state TEXT NOT NULL,
        running INTEGER,
        latency_ms INTEGER,
        http_status INTEGER,
        error TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_checks_stack_ts ON checks(stack, ts);
      CREATE TABLE IF NOT EXISTS incidents (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        stack TEXT NOT NULL,
        opened_at INTEGER NOT NULL,
        closed_at INTEGER,
        reason TEXT,
        resolved_note TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_incidents_stack ON incidents(stack, opened_at);
      CREATE TABLE IF NOT EXISTS outbox (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ts INTEGER NOT NULL,
        kind TEXT NOT NULL,
        stack TEXT NOT NULL,
        message TEXT NOT NULL,
        sent_at INTEGER
      );
      CREATE TABLE IF NOT EXISTS custom_stacks (
        name TEXT PRIMARY KEY,
        path TEXT NOT NULL,
        compose_file TEXT,
        health_url TEXT,
        health_expect TEXT,
        health_host TEXT,
        ports TEXT,
        notes TEXT,
        created_at INTEGER
      );
    `);
  }

  private prepare(): void {
    this.stmtInsertCheck = this.db.prepare(
      `INSERT INTO checks (stack, ts, ok, state, running, latency_ms, http_status, error)
       VALUES (@stack, @ts, @ok, @state, @running, @latencyMs, @httpStatus, @error)`,
    );
    this.stmtOpenIncident = this.db.prepare(
      `INSERT INTO incidents (stack, opened_at, reason) VALUES (?, ?, ?)`,
    );
    this.stmtCloseIncident = this.db.prepare(
      `UPDATE incidents SET closed_at = ?, resolved_note = ? WHERE id = ? AND closed_at IS NULL`,
    );
    this.stmtInsertOutbox = this.db.prepare(
      `INSERT INTO outbox (ts, kind, stack, message) VALUES (?, ?, ?, ?)`,
    );
  }

  recordCheck(c: CheckRow): void {
    this.stmtInsertCheck.run({
      stack: c.stack,
      ts: c.ts,
      ok: c.ok ? 1 : 0,
      state: c.state,
      running: c.running,
      latencyMs: c.latencyMs,
      httpStatus: c.httpStatus,
      error: c.error ?? null,
    });
  }

  uptime(stack: string, sinceMs: number, now = Date.now()): UptimeSummary {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS total, SUM(ok) AS ok, SUM(state = 'down') AS down, MAX(ts) AS lastTs
         FROM checks WHERE stack = ? AND ts >= ?`,
      )
      .get(stack, now - sinceMs) as { total: number; ok: number | null; down: number | null; lastTs: number | null };
    const total = row.total ?? 0;
    return {
      total,
      ok: row.ok ?? 0,
      down: row.down ?? 0,
      uptimePct: total > 0 ? Math.round(((row.ok ?? 0) / total) * 1000) / 10 : null,
      lastTs: row.lastTs,
    };
  }

  /** Checks of one stack for charts, downsampled to max `limit` rows. */
  recentChecks(stack: string, sinceMs: number, limit = 600, now = Date.now()): Array<{
    ts: number;
    ok: boolean;
    state: string;
    latencyMs: number | null;
    httpStatus: number | null;
    error: string | null;
  }> {
    const rows = this.db
      .prepare(
        `SELECT ts, ok, state, latency_ms, http_status, error FROM checks
         WHERE stack = ? AND ts >= ? ORDER BY ts ASC`,
      )
      .all(stack, now - sinceMs) as Array<{
      ts: number;
      ok: number;
      state: string;
      latency_ms: number | null;
      http_status: number | null;
      error: string | null;
    }>;
    if (rows.length <= limit) {
      return rows.map((r) => ({
        ts: r.ts,
        ok: r.ok === 1,
        state: r.state,
        latencyMs: r.latency_ms,
        httpStatus: r.http_status,
        error: r.error,
      }));
    }
    const step = rows.length / limit;
    const out = [];
    for (let i = 0; i < limit; i++) {
      const r = rows[Math.floor(i * step)]!;
      out.push({
        ts: r.ts,
        ok: r.ok === 1,
        state: r.state,
        latencyMs: r.latency_ms,
        httpStatus: r.http_status,
        error: r.error,
      });
    }
    return out;
  }

  openIncident(stack: string, reason: string, now = Date.now()): number | null {
    const existing = this.db
      .prepare(`SELECT id FROM incidents WHERE stack = ? AND closed_at IS NULL`)
      .get(stack) as { id: number } | undefined;
    if (existing) return null; // one open incident per stack
    const res = this.stmtOpenIncident.run(stack, now, reason);
    return Number(res.lastInsertRowid);
  }

  closeOpenIncident(stack: string, note: string, now = Date.now()): boolean {
    const open = this.db
      .prepare(`SELECT id FROM incidents WHERE stack = ? AND closed_at IS NULL`)
      .get(stack) as { id: number } | undefined;
    if (!open) return false;
    this.stmtCloseIncident.run(now, note, open.id);
    return true;
  }

  openIncidents(): IncidentRow[] {
    return this.db
      .prepare(`SELECT * FROM incidents WHERE closed_at IS NULL ORDER BY opened_at DESC`)
      .all() as IncidentRow[];
  }

  recentIncidents(limit = 50): IncidentRow[] {
    return this.db
      .prepare(`SELECT * FROM incidents ORDER BY opened_at DESC LIMIT ?`)
      .all(limit) as IncidentRow[];
  }

  enqueue(kind: string, stack: string, message: string, now = Date.now()): void {
    this.stmtInsertOutbox.run(now, kind, stack, message);
  }

  unsentOutbox(): OutboxRow[] {
    return this.db
      .prepare(`SELECT * FROM outbox WHERE sent_at IS NULL ORDER BY ts ASC`)
      .all() as OutboxRow[];
  }

  markSent(id: number, now = Date.now()): void {
    this.db.prepare(`UPDATE outbox SET sent_at = ? WHERE id = ?`).run(now, id);
  }

  prune(olderThanMs: number, now = Date.now()): number {
    const res = this.db.prepare(`DELETE FROM checks WHERE ts < ?`).run(now - olderThanMs);
    return res.changes;
  }

  // ---- custom stacks -------------------------------------------------------

  private rowToStack(row: CustomStackRow): Stack {
    let ports: number[] | undefined;
    if (row.ports) {
      try {
        const parsed: unknown = JSON.parse(row.ports);
        if (Array.isArray(parsed)) ports = parsed.filter((p): p is number => typeof p === "number");
      } catch {
        ports = undefined;
      }
    }
    return {
      name: row.name,
      path: row.path,
      ...(row.compose_file ? { composeFile: row.compose_file } : {}),
      ...(row.health_url ? { healthUrl: row.health_url } : {}),
      ...(row.health_expect ? { healthExpect: row.health_expect as Stack["healthExpect"] } : {}),
      ...(row.health_host ? { healthHost: row.health_host } : {}),
      ...(ports ? { ports } : {}),
      ...(row.notes ? { notes: row.notes } : {}),
    };
  }

  listCustom(): Stack[] {
    const rows = this.db
      .prepare(`SELECT * FROM custom_stacks ORDER BY created_at ASC, name ASC`)
      .all() as CustomStackRow[];
    return rows.map((row) => this.rowToStack(row));
  }

  addCustom(stack: Stack): "added" | "exists" {
    const res = this.db
      .prepare(
        `INSERT OR IGNORE INTO custom_stacks
           (name, path, compose_file, health_url, health_expect, health_host, ports, notes, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        stack.name,
        stack.path,
        stack.composeFile ?? null,
        stack.healthUrl ?? null,
        stack.healthExpect ?? null,
        stack.healthHost ?? null,
        stack.ports ? JSON.stringify(stack.ports) : null,
        stack.notes ?? null,
        Date.now(),
      );
    return res.changes > 0 ? "added" : "exists";
  }

  /** Patch only custom rows; false when the name is not a custom stack. */
  updateCustom(name: string, patch: Partial<Stack>): boolean {
    const exists = this.db.prepare(`SELECT name FROM custom_stacks WHERE name = ?`).get(name);
    if (!exists) return false;
    const sets: string[] = [];
    const values: Array<string | number | null> = [];
    const put = (col: string, v: string | number | null | undefined): void => {
      if (v === undefined) return;
      sets.push(`${col} = ?`);
      values.push(v);
    };
    put("path", patch.path);
    put("compose_file", patch.composeFile);
    put("health_url", patch.healthUrl);
    put("health_expect", patch.healthExpect);
    put("health_host", patch.healthHost);
    put("ports", patch.ports === undefined ? undefined : JSON.stringify(patch.ports));
    put("notes", patch.notes);
    if (sets.length > 0) {
      values.push(name);
      this.db.prepare(`UPDATE custom_stacks SET ${sets.join(", ")} WHERE name = ?`).run(...values);
    }
    return true;
  }

  removeCustom(name: string): boolean {
    const res = this.db.prepare(`DELETE FROM custom_stacks WHERE name = ?`).run(name);
    return res.changes > 0;
  }

  close(): void {
    this.db.close();
  }
}
