<script setup lang="ts">
import { computed } from "vue";
import type { MachineInfo } from "../api";
import { fmtTime } from "../format";

const props = defineProps<{ machine: MachineInfo }>();

const dockerText = computed(() => {
  const d = props.machine.docker;
  if (!d.running) return "not running";
  if (d.containers != null) return `${d.containersRunning ?? 0} of ${d.containers} running`;
  return "running";
});

const dockerSub = computed(() => {
  const d = props.machine.docker;
  if (d.error) return d.error;
  return d.version ?? "";
});

const proxySub = computed(() => {
  const p = props.machine.proxy;
  if (p.note) return p.note;
  if (p.error) return p.error;
  return p.reachable && p.latencyMs != null ? `${Math.round(p.latencyMs)} ms` : "";
});
</script>

<template>
  <section class="panel" aria-label="machine readouts">
    <div class="cell">
      <div class="label">host</div>
      <div class="value">{{ machine.host }}</div>
      <div class="sub tnum">checked {{ fmtTime(machine.timestamp) }}</div>
    </div>
    <div class="cell">
      <div class="label">docker</div>
      <div class="value">{{ dockerText }}</div>
      <div class="sub">{{ dockerSub }}</div>
    </div>
    <div class="cell">
      <div class="label">disk</div>
      <div class="value tnum">{{ machine.disk.used }} / {{ machine.disk.size }}</div>
      <div class="bar" role="img" :aria-label="`disk ${Math.round(machine.disk.usePct)} percent used`">
        <i :style="{ width: Math.min(machine.disk.usePct, 100) + '%' }"></i>
      </div>
      <div class="sub tnum">{{ Math.round(machine.disk.usePct) }}% used</div>
    </div>
    <div class="cell">
      <div class="label">proxy</div>
      <div class="value status-line">
        <span
          class="dot"
          :class="machine.proxy.reachable ? 'good' : 'crit'"
          aria-hidden="true"
        ></span>
        {{ machine.proxy.reachable ? "reachable" : "unreachable" }}
      </div>
      <div v-if="proxySub" class="sub">{{ proxySub }}</div>
    </div>
    <div class="cell ports-cell">
      <div class="label">ports</div>
      <div class="ports">
        <span
          v-for="p in machine.ports"
          :key="p.port"
          class="port"
          :title="p.error ?? ''"
        >
          <span class="dot" :class="p.reachable ? 'good' : 'crit'" aria-hidden="true"></span>
          <span class="tnum">{{ p.port }}</span>
          <span v-if="p.reachable && p.latencyMs != null" class="sub tnum">{{ Math.round(p.latencyMs) }} ms</span>
        </span>
        <span v-if="machine.ports.length === 0" class="sub">no ports configured</span>
      </div>
    </div>
  </section>
</template>

<style scoped>
.panel {
  display: flex;
  flex-wrap: wrap;
  border: 1px solid var(--ring);
  background: var(--surface);
}

.cell {
  flex: 1 1 200px;
  min-width: 190px;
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

.sub {
  font-size: 11px;
  color: var(--ink-3);
  margin-top: 2px;
}

.bar {
  height: 4px;
  background: var(--grid);
  margin-top: 8px;
}

.bar i {
  display: block;
  height: 100%;
  background: var(--blue);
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

.ports {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 14px;
  margin-top: 4px;
}

.port {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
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
