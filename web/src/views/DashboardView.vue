<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { useRouter } from "vue-router";
import {
  fetchMonitorState,
  fetchStack,
  fetchSummary,
  openEvents,
  type StackCheck,
  type Summary,
  type WingEvent,
} from "../api";
import StatTile from "../components/StatTile.vue";
import MachinePanel from "../components/MachinePanel.vue";
import DockerCard from "../components/DockerCard.vue";
import StackRow from "../components/StackRow.vue";
import IncidentList from "../components/IncidentList.vue";

const router = useRouter();

const summary = ref<Summary | null>(null);
const loadError = ref<string | null>(null);
const checksByName = ref<Record<string, StackCheck[]>>({});
const changedAt = ref<Record<string, number>>({});
const stackFilter = ref("");

let closeEvents: (() => void) | null = null;
let refreshTimer: ReturnType<typeof setTimeout> | null = null;
let seq = 0;

const nUp = computed(() => summary.value?.stacks.filter((t) => t.state === "up").length ?? 0);
const nDegraded = computed(() => summary.value?.stacks.filter((t) => t.state === "degraded").length ?? 0);
const nDown = computed(() => summary.value?.stacks.filter((t) => t.state === "down").length ?? 0);
const nOpenIncidents = computed(
  () => summary.value?.incidents.filter((i) => i.closed_at == null).length ?? 0,
);

const intervalMs = ref<number | null | undefined>(undefined);

const monitorRunning = computed(() => {
  if (intervalMs.value === null) return false;
  const s = summary.value;
  if (!s || s.stacks.length === 0) return true;
  return !s.stacks.every((t) => t.state === "unknown");
});

const conflictLines = computed(() => {
  const c = summary.value?.portConflicts;
  if (!c) return [];
  return Object.entries(c).map(([port, names]) => {
    return `port ${port} is claimed by ${names.length} stack${names.length === 1 ? "" : "s"} — only one can run at a time: ${names.join(", ")}`;
  });
});

const filteredStacks = computed(() => {
  const all = summary.value?.stacks ?? [];
  const q = stackFilter.value.trim().toLowerCase();
  if (!q) return all;
  return all.filter((st) =>
    `${st.name}\n${st.notes ?? st.error ?? ""}\n${st.state}`.toLowerCase().includes(q),
  );
});

function onEvent(ev: WingEvent) {
  if (ev.kind === "state" && ev.stack) {
    changedAt.value = { ...changedAt.value, [ev.stack]: ev.ts };
  }
  if (ev.kind === "cycle" || ev.kind === "state" || ev.kind === "incident_opened" || ev.kind === "incident_closed") {
    scheduleRefresh();
  }
}

function scheduleRefresh() {
  if (refreshTimer) clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    void silentRefresh();
  }, 2000);
}

async function silentRefresh() {
  const id = ++seq;
  try {
    const [s, ms] = await Promise.all([
      fetchSummary(),
      fetchMonitorState().catch(() => null),
    ]);
    if (id !== seq) return;
    summary.value = s;
    if (ms) intervalMs.value = ms.intervalMs;
    loadError.value = null;
    void refreshChecks(s.stacks.map((t) => t.name));
  } catch {
    // keep the last good summary on the wall
  }
}

async function refreshChecks(names: string[]) {
  const results = await Promise.allSettled(names.map((n) => fetchStack(n)));
  const id = seq;
  const map: Record<string, StackCheck[]> = {};
  for (let i = 0; i < names.length; i++) {
    const r = results[i];
    if (r.status === "fulfilled") map[names[i]] = r.value.checks;
  }
  if (id !== seq) return;
  checksByName.value = map;
}

onMounted(async () => {
  closeEvents = openEvents(onEvent);
  try {
    const [s, ms] = await Promise.all([
      fetchSummary(),
      fetchMonitorState().catch(() => null),
    ]);
    summary.value = s;
    if (ms) intervalMs.value = ms.intervalMs;
    void refreshChecks(s.stacks.map((t) => t.name));
  } catch (e) {
    loadError.value = e instanceof Error ? e.message : String(e);
  }
});

onBeforeUnmount(() => {
  closeEvents?.();
  if (refreshTimer) clearTimeout(refreshTimer);
});

function openStack(name: string) {
  void router.push(`/stack/${encodeURIComponent(name)}`);
}
</script>

<template>
  <div>
    <div v-if="loadError && !summary" class="note error-note">
      summary failed: {{ loadError }} — is the API running on port 8899?
    </div>

    <div v-if="!summary && !loadError" class="skeleton" aria-hidden="true">
      <div v-for="i in 4" :key="i" class="sk-row"></div>
    </div>

    <template v-if="summary">
      <div v-if="!monitorRunning" class="note monitor-note">
        monitor is not running — npm run serve starts checks every 60s
      </div>

      <div class="tiles">
        <StatTile :value="summary.stacks.length" label="monitored" />
        <StatTile :value="nUp" label="up" />
        <StatTile :value="nDegraded" label="degraded" :tone="nDegraded > 0 ? 'warn' : undefined" />
        <StatTile :value="nDown" label="down" :tone="nDown > 0 ? 'crit' : undefined" />
        <StatTile
          :value="nOpenIncidents"
          label="open incidents"
          :tone="nOpenIncidents > 0 ? 'crit' : undefined"
        />
      </div>

      <div v-if="conflictLines.length" class="conflicts">
        <div v-for="c in conflictLines" :key="c">{{ c }}</div>
      </div>

      <h2 class="sec-title">machine</h2>
      <MachinePanel :machine="summary.machine" />

      <h2 class="sec-title">docker</h2>
      <DockerCard />

      <div class="stacks-head">
        <h2 class="sec-title">stacks</h2>
        <input
          v-model="stackFilter"
          class="stack-filter"
          type="search"
          placeholder="filter"
          aria-label="filter stacks by name, notes or state"
        />
        <span v-if="stackFilter" class="filter-count tnum">
          {{ filteredStacks.length }} of {{ summary.stacks.length }}
        </span>
      </div>
      <section aria-label="stacks">
        <div v-if="summary.stacks.length === 0" class="note">
          no stacks configured — add them to stacks.json
        </div>
        <div v-else-if="filteredStacks.length === 0" class="note">
          no stacks match the filter
        </div>
        <StackRow
          v-for="st in filteredStacks"
          :key="st.name"
          :stack="st"
          :checks="checksByName[st.name] ?? []"
          :changed-at="changedAt[st.name]"
          @click="openStack(st.name)"
        />
      </section>

      <h2 class="sec-title">incidents</h2>
      <section aria-label="recent incidents">
        <IncidentList :incidents="summary.incidents.slice(0, 20)" />
      </section>
    </template>
  </div>
</template>

<style scoped>
.tiles {
  display: flex;
  flex-wrap: wrap;
  gap: 24px 40px;
}

.conflicts {
  margin-top: 16px;
  border: 1px solid var(--ring);
  background: var(--surface);
  padding: 10px 14px;
  font-size: 13px;
  color: var(--ink-2);
}

.skeleton {
  border-top: 1px solid var(--ring);
}

.sk-row {
  height: 48px;
  border-bottom: 1px solid var(--ring);
  position: relative;
}

.sk-row::after {
  content: "";
  position: absolute;
  left: 12px;
  top: 19px;
  width: 220px;
  height: 10px;
  background: var(--grid);
}

.monitor-note,
.error-note {
  margin-bottom: 16px;
}

.stacks-head {
  display: flex;
  align-items: baseline;
  gap: 14px;
}

.stack-filter {
  width: 180px;
  max-width: 60%;
  padding: 3px 2px;
  font: inherit;
  font-size: 12px;
  color: var(--ink);
  background: transparent;
  border: none;
  border-bottom: 1px solid var(--ring);
}

.stack-filter::placeholder {
  color: var(--ink-3);
}

.filter-count {
  font-size: 12px;
  color: var(--ink-3);
  white-space: nowrap;
}
</style>
