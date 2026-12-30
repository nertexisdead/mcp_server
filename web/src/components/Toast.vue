<script setup lang="ts">
import { useToasts } from "../toast";

const { toasts, dismiss } = useToasts();
</script>

<template>
  <div class="toasts" aria-live="polite">
    <button
      v-for="t in toasts"
      :key="t.id"
      type="button"
      class="toast"
      :class="t.kind"
      :title="'click to dismiss'"
      @click="dismiss(t.id)"
    >
      {{ t.text }}
    </button>
  </div>
</template>

<style scoped>
.toasts {
  position: fixed;
  right: 20px;
  bottom: 20px;
  z-index: 50;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 8px;
  max-width: min(420px, calc(100vw - 40px));
}

.toast {
  background: var(--surface);
  border: 1px solid var(--ring);
  border-left: 2px solid var(--ink-3);
  color: var(--ink);
  font-size: 13px;
  line-height: 1.45;
  padding: 10px 14px;
  text-align: left;
  cursor: pointer;
  word-break: break-word;
  animation: toast-in 180ms ease-out;
}

.toast.good {
  border-left-color: var(--good);
}

.toast.warn {
  border-left-color: var(--warn);
}

.toast.crit {
  border-left-color: var(--crit);
}

@keyframes toast-in {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}
</style>
