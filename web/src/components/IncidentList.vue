<script setup lang="ts">
import { computed } from "vue";
import type { Incident } from "../api";
import { fmtDuration } from "../format";

const props = defineProps<{ incidents: Incident[] }>();

const open = computed(() => props.incidents.filter((i) => i.closed_at == null));
const closed = computed(() => props.incidents.filter((i) => i.closed_at != null));
</script>

<template>
  <div class="incidents">
    <div v-if="incidents.length === 0" class="empty">no incidents recorded</div>
    <ul v-else class="list">
      <li v-for="i in open" :key="String(i.id)" class="row open">
        <span class="dot crit" aria-hidden="true"></span>
        <span class="stack">{{ i.stack }}</span>
        <span class="reason">{{ i.reason }}</span>
        <span class="dur tnum">open for {{ fmtDuration(Date.now() - i.opened_at) }}</span>
      </li>
      <li v-for="i in closed" :key="String(i.id)" class="row closed">
        <span class="dot" aria-hidden="true"></span>
        <span class="stack">{{ i.stack }}</span>
        <span class="reason">{{ i.reason }}</span>
        <span class="dur tnum">{{ fmtDuration((i.closed_at ?? 0) - i.opened_at) }}</span>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.incidents {
  border: 1px solid var(--ring);
  background: var(--surface);
  padding: 4px 14px;
}

.empty {
  font-size: 13px;
  color: var(--ink-3);
  padding: 8px 0;
}

.row {
  display: flex;
  align-items: baseline;
  gap: 10px;
  padding: 8px 0;
  border-top: 1px solid var(--ring);
}

.row:first-child {
  border-top: none;
}

.dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--ink-3);
  flex: none;
  align-self: center;
}

.dot.crit {
  background: var(--crit);
}

.stack {
  font-size: 13px;
  color: var(--ink);
  flex: none;
}

.reason {
  font-size: 13px;
  color: var(--ink-2);
  flex: 1;
  min-width: 0;
}

.dur {
  font-size: 12px;
  color: var(--ink-3);
  white-space: nowrap;
}

.row.closed .stack,
.row.closed .reason,
.row.closed .dur {
  color: var(--ink-3);
}
</style>
