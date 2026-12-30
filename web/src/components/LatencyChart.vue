<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import type { StackCheck } from "../api";
import { fmtTime } from "../format";

const props = defineProps<{ checks: StackCheck[]; days?: 1 | 7 }>();

const HEIGHT = 200;
const M = { top: 10, right: 12, bottom: 24, left: 44 };
const WINDOW_MS = computed(() => (props.days ?? 1) * 24 * 60 * 60 * 1000);
const GAP_MS = 30 * 60 * 1000;

const wrap = ref<HTMLElement | null>(null);
const width = ref(640);
let ro: ResizeObserver | null = null;

onMounted(() => {
  if (!wrap.value) return;
  width.value = Math.max(wrap.value.clientWidth, 280);
  ro = new ResizeObserver((entries) => {
    const w = entries[0]?.contentRect.width ?? 0;
    if (w > 0) width.value = w;
  });
  ro.observe(wrap.value);
});

onBeforeUnmount(() => ro?.disconnect());

const plotW = computed(() => Math.max(width.value - M.left - M.right, 10));
const plotH = HEIGHT - M.top - M.bottom;
const baseY = M.top + plotH;

function niceMax(v: number): number {
  if (!Number.isFinite(v) || v <= 0) return 100;
  const exp = Math.floor(Math.log10(v));
  const base = 10 ** exp;
  const f = v / base;
  const nf = f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10;
  return nf * base;
}

const yMax = computed(() => niceMax(Math.max(...props.checks.map((c) => c.latencyMs ?? 0), 0)));

const yTicks = computed(() => {
  const n = yMax.value;
  return [n * 0.75, n * 0.5, n * 0.25];
});

function yOf(ms: number): number {
  return M.top + plotH - (ms / yMax.value) * plotH;
}

function fmtTick(ms: number): string {
  return String(Math.round(ms));
}

const points = computed(() => {
  const windowMs = WINDOW_MS.value;
  const end = Date.now();
  const start = end - windowMs;
  return props.checks
    .filter((c) => c.latencyMs != null && c.ts >= start && c.ts <= end)
    .sort((a, b) => a.ts - b.ts)
    .map((c) => ({
      ts: c.ts,
      ms: c.latencyMs as number,
      x: M.left + ((c.ts - start) / windowMs) * plotW.value,
      y: yOf(c.latencyMs as number),
    }));
});

const linePath = computed(() => {
  const pts = points.value;
  if (pts.length === 0) return "";
  let d = "";
  let prev: { ts: number } | null = null;
  for (const p of pts) {
    if (prev && p.ts - prev.ts > GAP_MS) d += " M";
    else if (prev) d += " L";
    else d += "M";
    d += `${p.x.toFixed(1)} ${p.y.toFixed(1)}`;
    prev = p;
  }
  return d;
});

const xLabels = computed(() => {
  const windowMs = WINDOW_MS.value;
  const end = Date.now();
  const start = end - windowMs;
  return [0, 1 / 3, 2 / 3, 1].map((f, i) => ({
    label: fmtTime(start + f * windowMs),
    x: M.left + f * plotW.value,
    anchor: i === 0 ? "start" : i === 3 ? "end" : "middle",
  }));
});

const cross = ref<{ x: number; y: number; mx: number; pt: { ts: number; ms: number } } | null>(null);

function onMove(ev: PointerEvent) {
  const rect = wrap.value?.getBoundingClientRect();
  if (!rect) return;
  const px = ev.clientX - rect.left;
  const pts = points.value;
  if (pts.length === 0) return;
  let best = pts[0];
  let bd = Infinity;
  for (const p of pts) {
    const d = Math.abs(p.x - px);
    if (d < bd) {
      bd = d;
      best = p;
    }
  }
  cross.value = { x: best.x, y: best.y, mx: px, pt: { ts: best.ts, ms: best.ms } };
}

function onLeave() {
  cross.value = null;
}

const tipStyle = computed(() => {
  if (!cross.value) return {};
  const tw = 130;
  let left = cross.value.mx + 12;
  if (left + tw > width.value) left = Math.max(cross.value.mx - tw - 12, 4);
  let top = cross.value.y - 44;
  if (top < 2) top = cross.value.y + 14;
  return { left: `${left}px`, top: `${top}px` };
});
</script>

<template>
  <div ref="wrap" class="chart-wrap" @pointermove="onMove" @pointerleave="onLeave">
    <svg :width="width" :height="HEIGHT" :viewBox="`0 0 ${width} ${HEIGHT}`" role="img" :aria-label="`response time, ${days === 7 ? 'last 7 days' : 'last 24 hours'}`">
      <g v-for="t in yTicks" :key="t">
        <line
          :x1="M.left"
          :x2="M.left + plotW"
          :y1="yOf(t)"
          :y2="yOf(t)"
          stroke="var(--grid)"
          stroke-width="1"
        />
        <text class="tick tnum" :x="M.left - 6" :y="yOf(t) + 3.5" text-anchor="end">{{ fmtTick(t) }}</text>
      </g>
      <line
        :x1="M.left"
        :x2="M.left + plotW"
        :y1="baseY"
        :y2="baseY"
        stroke="var(--baseline)"
        stroke-width="1"
      />
      <text class="tick tnum" :x="M.left - 6" :y="baseY + 3.5" text-anchor="end">0</text>
      <text
        v-for="(l, i) in xLabels"
        :key="i"
        class="tick tnum"
        :x="l.x"
        :y="HEIGHT - 6"
        :text-anchor="l.anchor"
      >
        {{ l.label }}
      </text>
      <path v-if="linePath" :d="linePath" fill="none" stroke="var(--blue)" stroke-width="2" />
      <line
        v-if="cross"
        :x1="cross.x"
        :x2="cross.x"
        :y1="M.top"
        :y2="baseY"
        stroke="var(--baseline)"
        stroke-width="1"
      />
    </svg>
    <div v-if="cross" class="tip" :style="tipStyle" role="status">
      <div>{{ fmtTime(cross.pt.ts) }}</div>
      <div class="tip-ms">{{ Math.round(cross.pt.ms) }} ms</div>
    </div>
    <div v-if="!linePath" class="empty">no latency samples in the {{ days === 7 ? "last 7 days" : "last 24 hours" }}</div>
  </div>
</template>

<style scoped>
.chart-wrap {
  position: relative;
  width: 100%;
}

.chart-wrap svg {
  display: block;
}

.tick {
  font-size: 11px;
  fill: var(--ink-3);
  font-variant-numeric: tabular-nums;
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

.empty {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
  color: var(--ink-3);
  pointer-events: none;
}
</style>
