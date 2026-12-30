<script setup lang="ts">
import { computed } from "vue";
import type { StackCheck, StackSummary } from "../api";
import StatusDot from "./StatusDot.vue";
import UptimeStrip from "./UptimeStrip.vue";

const props = defineProps<{
  stack: StackSummary;
  checks?: StackCheck[];
  changedAt?: number;
}>();

const emit = defineEmits<{ click: [] }>();

const servicesText = computed(() => {
  const all = props.stack.services.length;
  if (all === 0) return "—";
  const up = props.stack.services.filter((s) => (s.state ?? "").toLowerCase() === "running").length;
  return `${up}/${all}`;
});

const latencyText = computed(() => {
  const ms = props.stack.health?.latencyMs;
  return ms != null ? `${Math.round(ms)} ms` : "—";
});

const uptimeText = computed(() => {
  const pct = props.stack.uptime24h?.uptimePct;
  return pct != null ? `${pct.toFixed(1)}%` : "—";
});

const noteText = computed(() => props.stack.notes ?? props.stack.error ?? "");

function onKey(e: KeyboardEvent) {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    emit("click");
  }
}
</script>

<template>
  <div
    class="row"
    :class="{ flash: changedAt != null }"
    role="button"
    tabindex="0"
    :key="`${stack.name}:${changedAt ?? 0}`"
    @click="emit('click')"
    @keydown="onKey"
  >
    <div class="cell status"><StatusDot :state="stack.state" /></div>
    <div class="cell name">
      <div class="n">{{ stack.name }}</div>
      <div v-if="noteText" class="notes">{{ noteText }}</div>
    </div>
    <div class="cell tnum services">{{ servicesText }}</div>
    <div class="cell tnum latency">{{ latencyText }}</div>
    <div class="cell tnum uptime">{{ uptimeText }}</div>
    <div class="cell strip">
      <UptimeStrip :checks="checks ?? []" compact />
    </div>
    <div class="cell chev">
      <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" focusable="false">
        <path d="M4 2 L8 6 L4 10" fill="none" stroke="var(--ink-3)" stroke-width="1.5" />
      </svg>
    </div>
  </div>
</template>

<style scoped>
.row {
  display: grid;
  grid-template-columns: 110px minmax(160px, 1fr) 70px 80px 70px minmax(150px, 240px) 16px;
  gap: 14px;
  align-items: center;
  padding: 10px 12px;
  border-bottom: 1px solid var(--ring);
  cursor: pointer;
}

.row:hover {
  background: rgba(255, 255, 255, 0.04);
}

.row:focus-visible {
  outline: 2px solid var(--blue);
  outline-offset: -2px;
}

.n {
  font-size: 13px;
  color: var(--ink);
}

.notes {
  font-size: 12px;
  color: var(--ink-3);
  margin-top: 1px;
}

@keyframes row-flash {
  0%,
  92% {
    background: rgba(255, 255, 255, 0.09);
  }
  100% {
    background: transparent;
  }
}

.row.flash {
  animation: row-flash 600ms ease-out;
}

@media (max-width: 719px) {
  .row {
    grid-template-columns: auto 1fr auto;
    grid-template-areas:
      "status name chev"
      "meta1 meta2 meta3"
      "strip strip strip";
    row-gap: 8px;
  }

  .status {
    grid-area: status;
  }

  .name {
    grid-area: name;
  }

  .chev {
    grid-area: chev;
  }

  .services {
    grid-area: meta1;
  }

  .latency {
    grid-area: meta2;
  }

  .uptime {
    grid-area: meta3;
  }

  .strip {
    grid-area: strip;
  }
}
</style>

