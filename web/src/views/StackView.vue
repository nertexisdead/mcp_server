<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import {
  fetchStack,
  openEvents,
  stackAction,
  type ActionResult,
  type StackDetail,
} from "../api";
import StatusDot from "../components/StatusDot.vue";
import StatTile from "../components/StatTile.vue";
import UptimeStrip from "../components/UptimeStrip.vue";
import LatencyChart from "../components/LatencyChart.vue";
import IncidentList from "../components/IncidentList.vue";
import LogViewer from "../components/LogViewer.vue";
import { fmtDuration } from "../format";

const props = defineProps<{ name: string }>();

const detail = ref<StackDetail | null>(null);
const loadError = ref<string | null>(null);

const confirmDown = ref(false);
const acting = ref(false);
const actionResult = ref<ActionResult | null>(null);

let closeEvents: (() => void) | null = null;
let confirmTimer: ReturnType<typeof setTimeout> | null = null;
let refreshTimer: ReturnType<typeof setTimeout> | null = null;
let seq = 0;

async function load() {
  const id = ++seq;
  loadError.value = null;
  try {
    const d = await fetchStack(props.name);
    if (id !== seq) return;
    detail.value = d;
  } catch (e) {
    if (id !== seq) return;
    loadError.value = e instanceof Error ? e.message : String(e);
  }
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
  try {
    actionResult.value = await stackAction(props.name, action);
  } catch (e) {
    actionResult.value = {
      stack: props.name,
      action,
      ok: false,
      output: e instanceof Error ? e.message : String(e),
    };
  } finally {
    acting.value = false;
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
        <StatTile :value="uptimeText" label="uptime 24h" />
        <StatTile v-if="openIncidents > 0" :value="openIncidents" label="open incident" tone="crit" />
        <StatTile :value="detail.ports.length" label="ports" />
      </div>

      <h2 class="sec-title">uptime, last 24 hours</h2>
      <div class="block">
        <UptimeStrip :checks="detail.checks" />
      </div>

      <h2 class="sec-title">response time, ms</h2>
      <div class="block">
        <LatencyChart :checks="detail.checks" />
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

      <h2 class="sec-title">incidents</h2>
      <IncidentList :incidents="detail.incidents" />

      <h2 class="sec-title">actions</h2>
      <div class="actions">
        <button type="button" class="btn" :disabled="acting" @click="doAction('up')">Up</button>
        <button
          type="button"
          class="btn"
          :class="{ confirm: confirmDown }"
          :disabled="acting"
          @click="doAction('down')"
        >
          {{ confirmDown ? "Confirm down" : "Down" }}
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
