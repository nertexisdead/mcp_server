<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import { fetchLogs, type LogsResult } from "../api";

const props = defineProps<{ stackName: string }>();

const filterInput = ref("");
const filter = ref("");
const level = ref<"error" | "any">("error");
const lines = ref(200);
const data = ref<LogsResult | null>(null);
const loading = ref(false);
const error = ref<string | null>(null);

let debounce: ReturnType<typeof setTimeout> | null = null;
let seq = 0;

async function load() {
  const id = ++seq;
  loading.value = true;
  error.value = null;
  try {
    const res = await fetchLogs(props.stackName, {
      lines: lines.value,
      filter: filter.value,
      level: level.value,
    });
    if (id !== seq) return;
    data.value = res;
  } catch (e) {
    if (id !== seq) return;
    error.value = e instanceof Error ? e.message : String(e);
  } finally {
    if (id === seq) loading.value = false;
  }
}

watch(filterInput, (v) => {
  if (debounce) clearTimeout(debounce);
  debounce = setTimeout(() => {
    filter.value = v;
  }, 300);
});

watch([filter, level, lines], () => {
  void load();
});

onMounted(() => {
  void load();
});

onBeforeUnmount(() => {
  if (debounce) clearTimeout(debounce);
});
</script>

<template>
  <section class="logs" aria-label="log scan">
    <div class="controls">
      <input
        v-model="filterInput"
        class="filter"
        type="search"
        placeholder="filter lines"
        aria-label="filter log lines"
      />
      <div class="seg" role="group" aria-label="log level">
        <button type="button" :class="{ on: level === 'error' }" @click="level = 'error'">error</button>
        <button type="button" :class="{ on: level === 'any' }" @click="level = 'any'">any</button>
      </div>
      <select v-model.number="lines" class="lines" aria-label="lines to scan">
        <option :value="100">100</option>
        <option :value="200">200</option>
        <option :value="500">500</option>
      </select>
      <button type="button" class="btn" @click="load">Refresh</button>
    </div>

    <div v-if="error" class="src-err">log scan failed: {{ error }} — the API must be reachable to read files</div>
    <div v-else-if="loading && !data" class="placeholder" aria-hidden="true">
      <div class="ph-line"></div>
      <div class="ph-line short"></div>
    </div>
    <template v-else-if="data">
      <div v-for="src in data.sources" :key="src.source" class="source">
        <div class="src-head">
          {{ src.source }}
          <span v-if="src.exists" class="tnum">({{ src.matchedLines }} hits / {{ src.scannedLines }} scanned)</span>
        </div>
        <div v-if="src.error" class="src-err">{{ src.error }}</div>
        <div v-else-if="!src.exists" class="src-err">file not found — the stack has not written this log yet</div>
        <div v-else-if="src.hits.length === 0" class="src-err">no matching lines in the last {{ lines }}</div>
        <pre v-else class="hits">{{ src.hits.join("\n") }}</pre>
      </div>
    </template>
  </section>
</template>

<style scoped>
.controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-bottom: 12px;
}

.filter {
  width: 220px;
  max-width: 100%;
  padding: 6px 10px;
  font: inherit;
  color: var(--ink);
  background: transparent;
  border: 1px solid var(--ring);
}

.filter::placeholder {
  color: var(--ink-3);
}

.seg {
  display: inline-flex;
}

.seg button {
  border: 1px solid var(--ring);
  padding: 6px 12px;
  font-size: 12px;
  color: var(--ink-3);
  background: transparent;
}

.seg button + button {
  border-left: none;
}

.seg button.on {
  color: var(--ink);
  background: rgba(255, 255, 255, 0.06);
}

.lines {
  padding: 6px 8px;
  font: inherit;
  font-size: 12px;
  color: var(--ink);
  background: transparent;
  border: 1px solid var(--ring);
}

.source {
  margin-top: 14px;
}

.src-head {
  font-size: 13px;
  color: var(--ink-2);
  margin-bottom: 6px;
}

.src-err {
  font-size: 12px;
  color: var(--ink-3);
}

.hits {
  font-family: ui-monospace, "Cascadia Mono", Consolas, monospace;
  font-size: 12px;
  line-height: 1.5;
  color: var(--ink-2);
  background: var(--page);
  border: 1px solid var(--ring);
  padding: 10px 12px;
  overflow: auto;
  max-height: 320px;
  white-space: pre-wrap;
  word-break: break-word;
}

.placeholder {
  border: 1px solid var(--ring);
  padding: 10px 12px;
}

.ph-line {
  height: 10px;
  width: 70%;
  background: var(--grid);
  margin-bottom: 8px;
}

.ph-line.short {
  width: 40%;
  margin-bottom: 0;
}
</style>
