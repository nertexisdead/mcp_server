<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { fetchDocker, type DockerSummary } from "../api";

const info = ref<DockerSummary | null>(null);
const loadError = ref<string | null>(null);

let timer: ReturnType<typeof setInterval> | null = null;
let seq = 0;

async function load() {
  const id = ++seq;
  try {
    const d = await fetchDocker();
    if (id !== seq) return;
    info.value = d;
    loadError.value = null;
  } catch (e) {
    if (id !== seq) return;
    if (!info.value) {
      loadError.value = e instanceof Error ? e.message : String(e);
    }
  }
}

onMounted(() => {
  void load();
  timer = setInterval(() => {
    void load();
  }, 30000);
});

onBeforeUnmount(() => {
  if (timer) clearInterval(timer);
});

const containersText = computed(() => {
  const d = info.value;
  if (!d || !d.daemonRunning) return "—";
  if (d.containers == null) return "—";
  return `${d.containersRunning ?? 0} of ${d.containers}`;
});
</script>

<template>
  <section class="docker" aria-label="docker daemon">
    <template v-if="info">
      <div class="cell">
        <div class="label">daemon</div>
        <div class="value status-line">
          <span class="dot" :class="info.daemonRunning ? 'good' : 'crit'" aria-hidden="true"></span>
          {{ info.daemonRunning ? "running" : "not running" }}
        </div>
        <div v-if="info.error" class="sub">{{ info.error }}</div>
      </div>
      <div class="cell">
        <div class="label">version</div>
        <div class="value small">{{ info.version ?? "—" }}</div>
      </div>
      <div class="cell">
        <div class="label">containers</div>
        <div class="value tnum">{{ containersText }}</div>
      </div>
      <div class="cell">
        <div class="label">images</div>
        <div class="value tnum">{{ info.images ?? "—" }}</div>
      </div>
      <div class="cell">
        <div class="label">volumes</div>
        <div class="value tnum">{{ info.volumes ?? "—" }}</div>
      </div>
      <div class="cell">
        <div class="label">contexts</div>
        <div class="value ctx">{{ info.contexts?.length ? info.contexts.join(", ") : "—" }}</div>
      </div>
    </template>
    <div v-else-if="loadError" class="empty">
      docker info unavailable ({{ loadError }}) — is the API running on port 8899?
    </div>
    <div v-else class="empty">loading docker info</div>
  </section>
</template>

<style scoped>
.docker {
  display: flex;
  flex-wrap: wrap;
  border: 1px solid var(--ring);
  background: var(--surface);
}

.cell {
  flex: 1 1 170px;
  min-width: 160px;
  padding: 12px 16px;
  border-left: 1px solid var(--ring);
}

.cell:first-child {
  border-left: none;
}

.label {
  font-size: 12px;
  color: var(--ink-3);
}

.value {
  font-size: 15px;
  margin-top: 2px;
}

.value.small {
  font-size: 13px;
}

.ctx {
  font-size: 13px;
  color: var(--ink-3);
  margin-top: 5px;
}

.sub {
  font-size: 11px;
  color: var(--ink-3);
  margin-top: 2px;
  word-break: break-word;
}

.status-line {
  display: flex;
  align-items: center;
  gap: 7px;
}

.dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex: none;
}

.dot.good {
  background: var(--good);
}

.dot.crit {
  background: var(--crit);
}

.empty {
  width: 100%;
  padding: 10px 16px;
  font-size: 13px;
  color: var(--ink-3);
}

@media (max-width: 640px) {
  .cell {
    flex-basis: 100%;
    border-left: none;
    border-top: 1px solid var(--ring);
  }

  .cell:first-child {
    border-top: none;
  }
}
</style>
