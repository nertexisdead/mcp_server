<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import {
  fetchDiagnostics,
  fetchStackDetail,
  openEvents,
  stackAction,
  type ActionResult,
  type DiagnosticsResult,
  type StackDetail,
} from "../api";
import StatusDot from "../components/StatusDot.vue";
import StatTile from "../components/StatTile.vue";
import UptimeStrip from "../components/UptimeStrip.vue";
import LatencyChart from "../components/LatencyChart.vue";
import IncidentList from "../components/IncidentList.vue";
import LogViewer from "../components/LogViewer.vue";
import { fmtDuration } from "../format";
import { notify } from "../toast";

const props = defineProps<{ name: string }>();

const detail = ref<StackDetail | null>(null);
const loadError = ref<string | null>(null);

const confirmDown = ref(false);
const acting = ref(false);
const pendingAction = ref<"up" | "down" | null>(null);
const actionResult = ref<ActionResult | null>(null);

const days = ref<1 | 7>(1);
const diagnostics = ref<DiagnosticsResult | null>(null);
const diagLoading = ref(false);
const diagError = ref<string | null>(null);

let closeEvents: (() => void) | null = null;
let confirmTimer: ReturnType<typeof setTimeout> | null = null;
let refreshTimer: ReturnType<typeof setTimeout> | null = null;
let diagTimer: ReturnType<typeof setTimeout> | null = null;
let seq = 0;
let diagSeq = 0;

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

async function load() {
  const id = ++seq;
  loadError.value = null;
  try {
    const d = await fetchStackDetail(props.name, days.value);
    if (id !== seq) return;
    detail.value = d;
  } catch (e) {
    if (id !== seq) return;
    loadError.value = errText(e);
  }
}

function setDays(d: 1 | 7) {
  if (days.value === d) return;
  days.value = d;
  void load();
}

function scheduleRefresh() {
  if (refreshTimer) clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    void load();
  }, 2000);
}

const sinceText = computed(() => {
  const d = detail.value;
  if (!d) return "";
  if (d.since == null) return d.state;
  return `${d.state} for ${fmtDuration(Date.now() - d.since)}`;
});

const uptimeText = computed(() => {
  const pct = detail.value?.uptime24h?.uptimePct;
  return pct != null ? `${pct.toFixed(1)}%` : "—";
});

const openIncidents = computed(
  () => detail.value?.incidents.filter((i) => i.closed_at == null).length ?? 0,
);

const rangeTitle = computed(() => (days.value === 7 ? "last 7 days" : "last 24 hours"));

const showDiagnostics = computed(
  () => detail.value?.state === "degraded" || detail.value?.state === "down",
);

const diagGroups = computed(() => {
  const out: { source: string; text: string }[] = [];
  const index = new Map<string, number>();
  for (const line of diagnostics.value?.lines ?? []) {
    const i = index.get(line.source);
    if (i == null) {
      index.set(line.source, out.length);
      out.push({ source: line.source, text: line.text });
    } else {
      out[i].text += `\n${line.text}`;
    }
  }
  return out;
});

function scheduleDiagnostics() {
  if (diagTimer) clearTimeout(diagTimer);
  diagTimer = setTimeout(() => {
    diagTimer = null;
    void loadDiagnostics();
  }, 2000);
}

async function loadDiagnostics() {
  const id = ++diagSeq;
  diagLoading.value = true;
  try {
    const d = await fetchDiagnostics(props.name);
    if (id !== diagSeq) return;
    diagnostics.value = d;
    diagError.value = null;
  } catch (e) {
    if (id !== diagSeq) return;
    diagnostics.value = null;
    diagError.value = errText(e);
    notify("crit", `diagnostics failed for ${props.name}: ${diagError.value}`);
  } finally {
    if (id === diagSeq) diagLoading.value = false;
  }
}

watch(
  () => `${props.name}|${detail.value?.state ?? ""}`,
  (key, prev) => {
    const state = key.split("|")[1];
    const prevState = (prev ?? "").split("|")[1];
    if (prev != null && key.split("|")[0] !== prev.split("|")[0]) {
      diagnostics.value = null;
      diagError.value = null;
    }
    if (state === "degraded" || state === "down") {
      if (state !== prevState) scheduleDiagnostics();
    } else if (diagTimer) {
      clearTimeout(diagTimer);
      diagTimer = null;
    }
  },
);

function firstLine(s: string): string {
  return s.split("\n")[0].slice(0, 160);
}

async function doAction(action: "up" | "down") {
  if (action === "down" && !confirmDown.value) {
    confirmDown.value = true;
    if (confirmTimer) clearTimeout(confirmTimer);
    confirmTimer = setTimeout(() => {
      confirmDown.value = false;
    }, 3000);
    return;
  }
  if (confirmTimer) clearTimeout(confirmTimer);
  confirmDown.value = false;
  acting.value = true;
  pendingAction.value = action;
  try {
    const r = await stackAction(props.name, action);
    actionResult.value = r;
    if (r.ok) {
      notify("good", `${r.action} started on ${r.stack}`);
    } else {
      notify("crit", `${r.action} failed on ${r.stack}: ${firstLine(r.output || "no output")}`);
    }
  } catch (e) {
    actionResult.value = {
      stack: props.name,
      action,
      ok: false,
      output: errText(e),
    };
    notify("crit", `${action} failed on ${props.name}: ${errText(e)}`);
  } finally {
    acting.value = false;
    pendingAction.value = null;
  }
}

onMounted(() => {
  void load();
  closeEvents = openEvents((ev) => {
    if (ev.kind === "cycle" || ev.kind === "state" || ev.kind === "incident_opened" || ev.kind === "incident_closed") {
      scheduleRefresh();
    }
  });
});

onBeforeUnmount(() => {
  closeEvents?.();
  if (confirmTimer) clearTimeout(confirmTimer);
  if (refreshTimer) clearTimeout(refreshTimer);
  if (diagTimer) clearTimeout(diagTimer);
});

watch(
  () => props.name,
  () => {
    detail.value = null;
    actionResult.value = null;
    void load();
  },
);
</script>

<template>
  <article>
    <router-link to="/" class="back">Dashboard</router-link>

    <div v-if="loadError && !detail" class="note err">{{ loadError }} — stack not found? check stacks.json</div>

    <template v-if="detail">
      <div class="head">
        <div class="head-main">
          <h1 class="name">{{ detail.name }}</h1>
          <div v-if="detail.notes" class="notes">{{ detail.notes }}</div>
        </div>
        <div class="head-state">
          <StatusDot :state="detail.state" />
          <span class="since tnum">{{ sinceText }}</span>
        </div>
      </div>

      <div class="tiles">
        <StatTile :value="uptimeText" :label="`uptime ${days === 7 ? '7d' : '24h'}`" />
        <StatTile v-if="openIncidents > 0" :value="openIncidents" label="open incident" tone="crit" />
        <StatTile :value="detail.ports.length" label="ports" />
      </div>

      <div class="sec-row">
        <h2 class="sec-title">uptime, {{ rangeTitle }}</h2>
        <div class="range" role="group" aria-label="time range">
          <button type="button" class="range-btn" :class="{ on: days === 1 }" @click="setDays(1)">24h</button>
          <button type="button" class="range-btn" :class="{ on: days === 7 }" @click="setDays(7)">7d</button>
        </div>
      </div>
      <div class="block">
        <UptimeStrip :checks="detail.checks" :days="days" />
      </div>

      <h2 class="sec-title">response time, ms</h2>
      <div class="block">
        <LatencyChart :checks="detail.checks" :days="days" />
      </div>

      <h2 class="sec-title">services</h2>
      <div class="services">
        <div class="svc-row svc-head">
          <span>service</span>
          <span>state</span>
          <span>status</span>
          <span>health</span>
        </div>
        <div v-for="s in detail.services" :key="s.name" class="svc-row">
          <span class="svc-name">{{ s.name }}</span>
          <span>{{ s.state }}</span>
          <span class="svc-status">{{ s.status }}</span>
          <span class="svc-health">{{ s.health ?? "—" }}</span>
        </div>
        <div v-if="detail.services.length === 0" class="svc-empty">no services reported by compose</div>
      </div>

      <div v-if="detail.portChecks && detail.portChecks.length" class="portchecks">
        <span v-for="p in detail.portChecks" :key="p.port" class="pcheck">
          <span class="dot" :class="p.reachable ? 'good' : 'crit'" aria-hidden="true"></span>
          <span class="tnum">{{ p.port }}</span>
          <span v-if="p.reachable && p.latencyMs != null" class="pms tnum">{{ Math.round(p.latencyMs) }} ms</span>
        </span>
      </div>

      <template v-if="showDiagnostics">
        <h2 class="sec-title">diagnostics</h2>
        <div class="diag">
          <div v-if="diagLoading && !diagnostics" class="diag-empty">collecting diagnostics…</div>
          <div v-else-if="diagError" class="diag-empty">
            diagnostics unavailable ({{ diagError }}) — the API must be able to run compose commands
          </div>
          <template v-else-if="diagnostics">
            <div class="diag-summary">{{ diagnostics.summary }}</div>
            <div v-for="g in diagGroups" :key="g.source" class="diag-group">
              <div class="diag-src">{{ g.source }}</div>
              <pre class="diag-lines">{{ g.text }}</pre>
            </div>
            <div v-if="diagGroups.length === 0" class="diag-empty">no diagnostic output collected</div>
          </template>
        </div>
      </template>

      <h2 class="sec-title">incidents</h2>
      <IncidentList :incidents="detail.incidents" />

      <h2 class="sec-title">actions</h2>
      <div class="actions">
        <button
          type="button"
          class="btn"
          :class="{ pending: acting && pendingAction === 'up' }"
          :disabled="acting"
          @click="doAction('up')"
        >
          {{ acting && pendingAction === "up" ? "starting…" : "Up" }}
        </button>
        <button
          type="button"
          class="btn"
          :class="{ confirm: confirmDown, pending: acting && pendingAction === 'down' }"
          :disabled="acting"
          @click="doAction('down')"
        >
          {{ acting && pendingAction === "down" ? "stopping…" : confirmDown ? "Confirm down" : "Down" }}
        </button>
      </div>

      <div v-if="actionResult" class="notice" role="status">
        <div class="notice-head">
          <span :class="{ bad: !actionResult.ok }">
            {{ actionResult.action }} {{ actionResult.ok ? "succeeded" : "failed" }}
          </span>
          <button type="button" class="dismiss" @click="actionResult = null">dismiss</button>
        </div>
        <pre v-if="actionResult.output" class="notice-out">{{ actionResult.output }}</pre>
      </div>

      <h2 class="sec-title">logs</h2>
      <LogViewer :stack-name="detail.name" />
    </template>
  </article>
</template>

<style scoped>
.back {
  display: inline-block;
  font-size: 12px;
  color: var(--ink-2);
  margin-bottom: 14px;
}

.back:hover {
  color: var(--ink);
}

.head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
}

.name {
  font-size: 20px;
  font-weight: 600;
}

.notes {
  font-size: 13px;
  color: var(--ink-3);
  margin-top: 2px;
}

.head-state {
  display: inline-flex;
  align-items: center;
  gap: 10px;
}

.since {
  font-size: 12px;
  color: var(--ink-3);
}

.tiles {
  display: flex;
  flex-wrap: wrap;
  gap: 24px 40px;
  margin-top: 18px;
}

.block {
  border: 1px solid var(--ring);
  background: var(--surface);
  padding: 12px;
}

.services {
  border-top: 1px solid var(--ring);
}

.svc-row {
  display: grid;
  grid-template-columns: minmax(120px, 1fr) 110px minmax(160px, 2fr) 110px;
  gap: 14px;
  padding: 8px 4px;
  border-bottom: 1px solid var(--ring);
  font-size: 13px;
}

.svc-head {
  font-size: 12px;
  color: var(--ink-3);
}

.svc-name {
  color: var(--ink);
}

.svc-status {
  color: var(--ink-2);
}

.svc-health {
  color: var(--ink-3);
}

.svc-empty {
  padding: 10px 4px;
  font-size: 13px;
  color: var(--ink-3);
}

.portchecks {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 18px;
  margin-top: 12px;
}

.pcheck {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
}

.pms {
  color: var(--ink-3);
}

.dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
}

.dot.good {
  background: var(--good);
}

.dot.crit {
  background: var(--crit);
}

.actions {
  display: flex;
  gap: 10px;
}

.btn.confirm {
  background: var(--crit);
  border-color: var(--crit);
  color: #ffffff;
}

.btn.pending {
  color: var(--warn);
}

.sec-row {
  display: flex;
  align-items: baseline;
  gap: 14px;
}

.range {
  display: inline-flex;
}

.range-btn {
  border: 1px solid var(--ring);
  padding: 3px 10px;
  font-size: 12px;
  color: var(--ink-3);
  background: transparent;
}

.range-btn + .range-btn {
  border-left: none;
}

.range-btn.on {
  color: var(--ink);
  box-shadow: inset 0 -2px 0 var(--blue);
}

.diag {
  border: 1px solid var(--ring);
  background: var(--surface);
  padding: 12px 14px;
}

.diag-summary {
  font-size: 13px;
  color: var(--crit);
}

.diag-group {
  margin-top: 12px;
}

.diag-src {
  font-size: 12px;
  color: var(--ink-3);
  margin-bottom: 6px;
}

.diag-lines {
  font-family: ui-monospace, "Cascadia Mono", Consolas, monospace;
  font-size: 12px;
  line-height: 1.5;
  color: var(--ink-2);
  background: var(--page);
  border: 1px solid var(--ring);
  padding: 10px 12px;
  overflow: auto;
  max-height: 240px;
  white-space: pre-wrap;
  word-break: break-word;
}

.diag-empty {
  font-size: 13px;
  color: var(--ink-3);
}

.notice {
  margin-top: 14px;
  border: 1px solid var(--ring);
  background: var(--surface);
  padding: 10px 14px;
}

.notice-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  font-size: 13px;
  color: var(--ink-2);
}

.notice-head .bad {
  color: var(--crit);
}

.dismiss {
  font-size: 12px;
  color: var(--ink-3);
}

.dismiss:hover {
  color: var(--ink);
}

.notice-out {
  margin-top: 8px;
  font-family: ui-monospace, "Cascadia Mono", Consolas, monospace;
  font-size: 12px;
  line-height: 1.5;
  color: var(--ink-2);
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 240px;
  overflow: auto;
}

@media (max-width: 640px) {
  .svc-row {
    grid-template-columns: 1fr auto;
    gap: 2px 14px;
  }
}
</style>
