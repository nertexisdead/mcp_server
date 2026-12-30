<script setup lang="ts">
import { onMounted, onUnmounted, ref } from "vue";
import { fetchSummary, openEvents, type WingEvent } from "./api";
import Toast from "./components/Toast.vue";

const cycleKey = ref(0);
const counts = ref<{ up: number; degraded: number; down: number } | null>(null);
let closeEvents: (() => void) | null = null;

function applyEvent(ev: WingEvent) {
  if (ev.kind === "cycle") {
    cycleKey.value += 1;
    if (ev.summary) {
      counts.value = { up: ev.summary.up, degraded: ev.summary.degraded, down: ev.summary.down };
    }
  }
}

onMounted(async () => {
  closeEvents = openEvents(applyEvent);
  try {
    const s = await fetchSummary();
    counts.value = {
      up: s.stacks.filter((t) => t.state === "up").length,
      degraded: s.stacks.filter((t) => t.state === "degraded").length,
      down: s.stacks.filter((t) => t.state === "down").length,
    };
  } catch {
    // header counts stay blank until the first cycle event
  }
});

onUnmounted(() => {
  closeEvents?.();
});
</script>

<template>
  <header class="top">
    <div class="top-inner">
      <div class="brand">
        <svg class="mark" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
          <path d="M3 8 L21 14 L19 18 L3 16 Z" fill="none" stroke="var(--ink)" stroke-width="2" stroke-linejoin="round" />
        </svg>
        <span class="title">wing</span>
        <span :key="cycleKey" class="pulse" aria-hidden="true"></span>
      </div>
      <nav class="nav" aria-label="main">
        <router-link to="/" class="nav-link">Dashboard</router-link>
        <router-link to="/stacks" class="nav-link">Stacks</router-link>
      </nav>
      <div v-if="counts" class="counts tnum">
        {{ counts.up }} up, {{ counts.degraded }} degraded, {{ counts.down }} down
      </div>
    </div>
  </header>
  <main class="shell">
    <router-view />
  </main>
  <Toast />
</template>

<style scoped>
.top {
  border-bottom: 1px solid var(--ring);
}

.top-inner {
  max-width: 1200px;
  margin: 0 auto;
  padding: 14px 24px;
  display: flex;
  align-items: center;
  gap: 16px;
}

.brand {
  display: flex;
  align-items: center;
  gap: 10px;
}

.nav {
  display: flex;
  gap: 16px;
  margin-left: 16px;
}

.nav-link {
  font-size: 12px;
  color: var(--ink-3);
  padding: 3px 0 4px;
  border-bottom: 2px solid transparent;
}

.nav-link:hover {
  color: var(--ink);
}

.nav-link.router-link-exact-active {
  color: var(--ink);
  border-bottom-color: var(--blue);
}

.title {
  font-size: 15px;
}

.pulse {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--blue);
  animation: pulse-blink 2s ease-out;
}

@keyframes pulse-blink {
  0% { opacity: 1; }
  10% { opacity: 0.15; }
  35% { opacity: 1; }
  100% { opacity: 1; }
}

.counts {
  font-size: 12px;
  color: var(--ink-2);
  margin-left: auto;
}

.shell {
  max-width: 1200px;
  margin: 0 auto;
  padding: 24px;
}
</style>
