<script setup lang="ts">
import type { StackState } from "../api";

defineProps<{ state: StackState }>();
</script>

<template>
  <span class="status" :data-state="state">
    <span class="dot" aria-hidden="true"></span>
    <span class="word">
      <svg
        v-if="state === 'down'"
        class="tri"
        viewBox="0 0 10 10"
        width="10"
        height="10"
        aria-hidden="true"
        focusable="false"
      >
        <path d="M5 1 L9.4 9 L0.6 9 Z" fill="var(--crit)" />
      </svg>
      <span>{{ state }}</span>
    </span>
  </span>
</template>

<style scoped>
.status {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  white-space: nowrap;
}

.dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex: none;
}

.status[data-state="up"] .dot {
  background: var(--good);
}

.status[data-state="down"] .dot {
  background: var(--crit);
}

.status[data-state="degraded"] .dot {
  background: var(--warn);
}

.status[data-state="unknown"] .dot {
  background: var(--ink-3);
}

.word {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  color: var(--ink-2);
}
</style>

