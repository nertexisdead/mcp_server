export type StackState = "unknown" | "up" | "degraded" | "down";

export interface Ping {
  ok: boolean;
  ts: number;
}

export interface ProxyInfo {
  url: string;
  reachable: boolean;
  latencyMs: number | null;
  note?: string;
  error?: string;
}

export interface DockerInfo {
  running: boolean;
  version?: string;
  containers?: number;
  containersRunning?: number;
  error?: string;
}

export interface DiskInfo {
  target: string;
  filesystem: string;
  size: string;
  used: string;
  avail: string;
  usePct: number;
}

export interface MachinePortCheck {
  host: string;
  port: number;
  reachable: boolean;
  latencyMs: number | null;
  error?: string;
}

export interface MachineInfo {
  host: string;
  timestamp: number;
  proxy: ProxyInfo;
  docker: DockerInfo;
  disk: DiskInfo;
  ports: MachinePortCheck[];
}

export interface ServiceInfo {
  name: string;
  state: string;
  status: string;
  health?: string;
}

export interface StackHealth {
  url: string;
  ok: boolean;
  latencyMs: number;
  httpStatus?: number;
  error?: string;
}

export interface StackPortCheck {
  port: number;
  reachable: boolean;
  latencyMs: number | null;
  error?: string;
}

export interface Uptime24h {
  total: number;
  ok: number;
  down: number;
  uptimePct: number | null;
  lastTs: number | null;
}

export interface StackSummary {
  name: string;
  path: string;
  notes?: string;
  ports: number[];
  healthUrl?: string;
  composeOk: boolean;
  services: ServiceInfo[];
  health?: StackHealth;
  portChecks?: StackPortCheck[];
  error?: string;
  state: StackState;
  since: number | null;
  uptime24h: Uptime24h;
}

export interface Incident {
  id: number | string;
  stack: string;
  opened_at: number;
  closed_at: number | null;
  reason: string;
  resolved_note?: string;
}

export interface Summary {
  ts: number;
  machine: MachineInfo;
  stacks: StackSummary[];
  incidents: Incident[];
  portConflicts: Record<string, string[]>;
}

export interface MonitorState {
  intervalMs: number | null;
  states: { stack: string; state: StackState; since: number }[];
}

export interface StackCheck {
  ts: number;
  ok: boolean;
  state: StackState;
  latencyMs: number | null;
  httpStatus: number | null;
  error?: string;
}

export interface StackDetail extends StackSummary {
  checks: StackCheck[];
  incidents: Incident[];
}

export interface LogSource {
  source: string;
  path: string;
  exists: boolean;
  scannedLines: number;
  matchedLines: number;
  hits: string[];
  error?: string;
}

export interface LogsResult {
  stack: string;
  sources: LogSource[];
}

export interface ActionResult {
  stack: string;
  action: string;
  ok: boolean;
  output: string;
}

export type EventKind = "cycle" | "incident_opened" | "incident_closed" | "state";

export interface WingEvent {
  kind: EventKind;
  ts: number;
  stack?: string;
  from?: string;
  to?: string;
  reason?: string;
  summary?: { up: number; degraded: number; down: number; durationMs: number };
}

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  return (await res.json()) as T;
}

export function fetchPing(): Promise<Ping> {
  return getJson<Ping>("/api/ping");
}

export function fetchMachine(): Promise<MachineInfo> {
  return getJson<MachineInfo>("/api/machine");
}

export function fetchSummary(): Promise<Summary> {
  return getJson<Summary>("/api/summary");
}

export function fetchStack(name: string): Promise<StackDetail> {
  return getJson<StackDetail>(`/api/stacks/${encodeURIComponent(name)}`);
}

export function fetchLogs(
  name: string,
  params: { lines?: number; filter?: string; level?: "error" | "any"; service?: string } = {},
): Promise<LogsResult> {
  const q = new URLSearchParams();
  if (params.lines != null) q.set("lines", String(params.lines));
  if (params.filter) q.set("filter", params.filter);
  if (params.level) q.set("level", params.level);
  if (params.service) q.set("service", params.service);
  const qs = q.toString();
  return getJson<LogsResult>(`/api/stacks/${encodeURIComponent(name)}/logs${qs ? `?${qs}` : ""}`);
}

export function fetchIncidents(limit = 50): Promise<Incident[]> {
  return getJson<Incident[]>(`/api/incidents?limit=${limit}`);
}

export function fetchMonitorState(): Promise<MonitorState> {
  return getJson<MonitorState>("/api/monitor-state");
}

export async function stackAction(name: string, action: "up" | "down"): Promise<ActionResult> {
  const res = await fetch(`/api/stacks/${encodeURIComponent(name)}/action`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action }),
  });
  if (!res.ok) throw new Error(`action ${action} failed: ${res.status} ${res.statusText}`);
  return (await res.json()) as ActionResult;
}

export function openEvents(onEvent: (ev: WingEvent) => void): () => void {
  const es = new EventSource("/api/events");
  es.onmessage = (msg: MessageEvent<string>) => {
    try {
      onEvent(JSON.parse(msg.data) as WingEvent);
    } catch {
      // ignore malformed frames
    }
  };
  return () => es.close();
}
