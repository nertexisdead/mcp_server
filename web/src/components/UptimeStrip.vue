<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import type { StackCheck, StackState } from "../api";
import { fmtTime } from "../format";

const props = defineProps<{ checks: StackCheck[]; compact?: boolean; days?: 1 | 7 }>();

const WINDOW_MS = computed(() => (props.days ?? 1) * 24 * 60 * 60 * 1000);
const GAP = 2;

const segCount = computed(() => (props.compact ? 48 : 96));

const wrap = ref<HTMLElement | null>(null);
const width = ref(320);
let ro: ResizeObserver | null = null;

onMounted(() => {
  if (!wrap.value) return;
  width.value = Math.max(wrap.value.clientWidth, 96);
  ro = new ResizeObserver((entries) => {
    const w = entries[0]?.contentRect.width ?? 0;
    if (w > 0) width.value = w;
  });
  ro.observe(wrap.value);
});

onBeforeUnmount(() => ro?.disconnect());

interface Bucket {
  state: StackState | "missing";
  count: number;
  latencyMs: number | null;
  ts: number;
}

const buckets = computed<Bucket[]>(() => {
  const n = segCount.value;
  const windowMs = WINDOW_MS.value;
  const end = Date.now();
  const start = end - windowMs;
  const span = windowMs / n;
  const out: Bucket[] = Array.from({ length: n }, (_, i) => ({
    state: "missing" as const,
    count: 0,
    latencyMs: null,
    ts: start + span * (i + 0.5),
  }));
  const rank: Record<string, number> = { missing: 0, up: 1, degraded: 2, down: 3 };
  const sorted = [...props.checks].sort((a, b) => a.ts - b.ts);
  for (const c of sorted) {
    if (c.ts < start || c.ts > end) continue;
    let idx = Math.floor((c.ts - start) / span);
    if (idx >= n) idx = n - 1;
    const b = out[idx];
    b.count += 1;
    if (rank[c.state] > rank[b.state]) b.state = c.state;
    if (c.latencyMs != null) b.latencyMs = c.latencyMs;
  }
  return out;
});

const segW = computed(() => Math.max((width.value - 4 - (segCount.value - 1) * GAP) / segCount.value, 1));

function segX(i: number): number {
  return i * (segW.value + GAP);
}

function color(state: string): string {
  switch (state) {
    case "up":
      return "var(--good)";
    case "degraded":
      return "var(--warn)";
    case "down":
      return "var(--crit)";
    default:
      return "var(--no-data)";
  }
}

function bucketLabel(b: Bucket): string {
  if (b.state === "missing") return `${fmtTime(b.ts)} — no data`;
  const n = b.count > 1 ? ` (${b.count} checks)` : "";
  return `${fmtTime(b.ts)} — ${b.state}${n}`;
}

const hover = ref<{ i: number; x: number; y: number } | null>(null);

function onMove(ev: PointerEvent, i: number) {
  if (props.compact) return;
  const rect = wrap.value?.getBoundingClientRect();
  if (!rect) return;
  hover.value = { i, x: ev.clientX - rect.left, y: ev.clientY - rect.top };
}

function onLeave() {
  hover.value = null;
}

function onFocus(ev: FocusEvent, i: number) {
  if (props.compact) return;
  const rect = wrap.value?.getBoundingClientRect();
  const target = ev.target as SVGElement | null;
  if (!rect || !target) return;
  const r = target.getBoundingClientRect();
  hover.value = { i, x: r.left - rect.left + r.width / 2, y: r.top - rect.top };
}

const tipStyle = computed(() => {
  if (!hover.value) return {};
  const tw = 150;
  let left = hover.value.x + 12;
  if (left + tw > width.value) left = Math.max(hover.value.x - tw - 12, 4);
  let top = hover.value.y - 44;
  if (top < 2) top = hover.value.y + 18;
  return { left: `${left}px`, top: `${top}px` };
});
</script>

<template>
  <div ref="wrap" class="strip-wrap" :class="{ compact: props.compact }">
    <svg
      :width="width"
      height="24"
      :viewBox="`0 0 ${width} 24`"
      role="img"
      :aria-label="`uptime for the ${days === 7 ? 'last 7 days' : 'last 24 hours'}`"
    >
      <rect
        v-for="(b, i) in buckets"
        :key="i"
        class="seg"
        :x="segX(i)"
        y="7"
        :width="segW"
        height="10"
        :rx="Math.min(2, segW / 2)"
        :fill="color(b.state)"
        :tabindex="compact ? -1 : 0"
        :role="compact ? undefined : 'img'"
        :aria-label="compact ? undefined : bucketLabel(b)"
        @pointermove="onMove($event, i)"
        @pointerleave="onLeave"
        @focus="onFocus($event, i)"
        @blur="onLeave"
      />
      <rect :x="width - 2" y="5" width="2" height="14" fill="var(--baseline)" />
    </svg>
    <div v-if="hover" class="tip" :style="tipStyle" role="status">
      <div>{{ bucketLabel(buckets[hover.i]) }}</div>
      <div v-if="buckets[hover.i].latencyMs != null" class="tip-ms">
        {{ Math.round(buckets[hover.i].latencyMs) }} ms
      </div>
    </div>
  </div>
</template>

<style scoped>
.strip-wrap {
  position: relative;
  width: 100%;
  min-width: 120px;
}

.strip-wrap svg {
  display: block;
}

.strip-wrap.compact svg {
  pointer-events: none;
}

.seg {
  outline-offset: 1px;
}

.seg:focus-visible {
  outline: 2px solid var(--blue);
}

.tip {
  position: absolute;
  z-index: 5;
  background: var(--surface);
  border: 1px solid var(--ring);
  color: var(--ink);
  font-size: 12px;
  padding: 5px 8px;
  pointer-events: none;
  white-space: nowrap;
}

.tip-ms {
  color: var(--ink-3);
}
</style>


