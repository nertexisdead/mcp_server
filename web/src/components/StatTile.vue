<script setup lang="ts">
defineProps<{
  value: string | number;
  label: string;
  tone?: "crit" | "warn";
}>();
</script>

<template>
  <div class="tile">
    <div class="value">{{ value }}</div>
    <div class="label" :class="tone ?? ''">
      <svg
        v-if="tone === 'crit'"
        viewBox="0 0 10 10"
        width="10"
        height="10"
        aria-hidden="true"
        focusable="false"
      >
        <path d="M5 1 L9.4 9 L0.6 9 Z" fill="var(--crit)" />
      </svg>
      <span>{{ label }}</span>
    </div>
  </div>
</template>

<style scoped>
.tile {
  min-width: 96px;
}

.value {
  font-size: 28px;
  line-height: 1.2;
  color: var(--ink);
}

.label {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  color: var(--ink-3);
}

.label.crit {
  color: var(--crit);
}

.label.warn {
  color: var(--warn);
}
</style>


