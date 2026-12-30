<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";
import {
  createStack,
  deleteStack,
  discoverStacks,
  fetchMeta,
  updateStack,
  type StackMeta,
  type StackPayload,
} from "../api";
import { midTruncate } from "../format";
import { useToasts } from "../toast";

const { notify: toast } = useToasts();

const metas = ref<StackMeta[]>([]);
const loaded = ref(false);
const loadError = ref<string | null>(null);
const scanning = ref(false);

const formOpen = ref(false);
const editing = ref<StackMeta | null>(null);
const saving = ref(false);
const formError = ref<string | null>(null);
const fieldErrors = ref<Record<string, string>>({});

const form = ref({
  name: "",
  path: "",
  composeFile: "",
  healthUrl: "",
  healthExpect: "ok" as "ok" | "any",
  healthHost: "",
  ports: "",
  notes: "",
});

const deleteArm = ref<string | null>(null);
let deleteTimer: ReturnType<typeof setTimeout> | null = null;
let seq = 0;

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

async function loadMeta() {
  const id = ++seq;
  try {
    const res = await fetchMeta();
    if (id !== seq) return;
    metas.value = res.stacks;
    loadError.value = null;
  } catch (e) {
    if (id !== seq) return;
    loadError.value = errText(e);
  } finally {
    if (id === seq) loaded.value = true;
  }
}

async function rescan() {
  scanning.value = true;
  try {
    const res = await discoverStacks();
    if (res.added.length > 0) {
      toast(
        "good",
        `${res.added.length} stack${res.added.length === 1 ? "" : "s"} added, ${res.skipped.length} skipped`,
      );
    } else {
      toast("warn", `nothing new — ${res.skipped.length} already registered`);
    }
    void loadMeta();
  } catch (e) {
    toast("crit", `rescan failed: ${errText(e)}`);
  } finally {
    scanning.value = false;
  }
}

function openAdd() {
  editing.value = null;
  form.value = {
    name: "",
    path: "",
    composeFile: "",
    healthUrl: "",
    healthExpect: "ok",
    healthHost: "",
    ports: "",
    notes: "",
  };
  formError.value = null;
  fieldErrors.value = {};
  formOpen.value = true;
}

function openEdit(st: StackMeta) {
  editing.value = st;
  form.value = {
    name: st.name,
    path: st.path,
    composeFile: st.composeFile ?? "",
    healthUrl: st.healthUrl ?? "",
    healthExpect: st.healthExpect ?? "ok",
    healthHost: st.healthHost ?? "",
    ports: (st.ports ?? []).join(", "),
    notes: st.notes ?? "",
  };
  formError.value = null;
  fieldErrors.value = {};
  formOpen.value = true;
}

function closeForm() {
  formOpen.value = false;
  editing.value = null;
  formError.value = null;
  fieldErrors.value = {};
}

function validate(): boolean {
  const fe: Record<string, string> = {};
  if (!form.value.name.trim()) fe.name = "name is required";
  if (!form.value.path.trim()) fe.path = "path is required";
  const portsRaw = form.value.ports.trim();
  if (portsRaw) {
    for (const part of portsRaw.split(",")) {
      const p = part.trim();
      if (!/^\d+$/.test(p)) {
        fe.ports = `ports must be numbers separated by commas, got "${p}"`;
        break;
      }
    }
  }
  fieldErrors.value = fe;
  return Object.keys(fe).length === 0;
}

async function submit() {
  if (!validate()) return;
  saving.value = true;
  formError.value = null;
  const payload: StackPayload = {
    name: form.value.name.trim(),
    path: form.value.path.trim(),
    healthExpect: form.value.healthExpect,
  };
  if (form.value.composeFile.trim()) payload.composeFile = form.value.composeFile.trim();
  if (form.value.healthUrl.trim()) payload.healthUrl = form.value.healthUrl.trim();
  if (form.value.healthHost.trim()) payload.healthHost = form.value.healthHost.trim();
  const portsRaw = form.value.ports.trim();
  if (portsRaw) {
    payload.ports = portsRaw
      .split(",")
      .map((p) => Number(p.trim()))
      .filter((p) => Number.isInteger(p));
  }
  if (form.value.notes.trim()) payload.notes = form.value.notes.trim();
  try {
    if (editing.value) {
      await updateStack(editing.value.name, payload);
      toast("good", `stack ${payload.name} updated`);
    } else {
      await createStack(payload);
      toast("good", `stack ${payload.name} added`);
    }
    closeForm();
    void loadMeta();
  } catch (e) {
    formError.value = errText(e);
  } finally {
    saving.value = false;
  }
}

function onDelete(st: StackMeta) {
  if (deleteArm.value !== st.name) {
    deleteArm.value = st.name;
    if (deleteTimer) clearTimeout(deleteTimer);
    deleteTimer = setTimeout(() => {
      deleteArm.value = null;
    }, 3000);
    return;
  }
  if (deleteTimer) clearTimeout(deleteTimer);
  deleteArm.value = null;
  void (async () => {
    try {
      await deleteStack(st.name);
      toast("good", `stack ${st.name} deleted`);
      if (editing.value?.name === st.name) closeForm();
      void loadMeta();
    } catch (e) {
      toast("crit", `delete failed: ${errText(e)}`);
    }
  })();
}

onMounted(() => {
  void loadMeta();
});

onBeforeUnmount(() => {
  if (deleteTimer) clearTimeout(deleteTimer);
});
</script>

<template>
  <div>
    <div class="toolbar">
      <button type="button" class="btn" :disabled="scanning" @click="rescan">Rescan work folder</button>
      <button v-if="!formOpen || editing" type="button" class="btn" @click="openAdd">+ Add stack</button>
      <button v-else type="button" class="btn" @click="closeForm">Close form</button>
    </div>

    <div v-if="loadError && !metas.length" class="note">
      stacks meta unavailable ({{ loadError }}) — is the API running on port 8899?
    </div>
    <div v-else-if="loaded && metas.length === 0" class="note">
      no stacks registered — rescan the work folder or add one manually
    </div>

    <section v-if="metas.length" class="list" aria-label="registered stacks">
      <div class="mrow mhead">
        <span>name</span>
        <span>source</span>
        <span>path</span>
        <span>ports</span>
        <span>notes</span>
        <span></span>
      </div>
      <div v-for="st in metas" :key="st.name" class="mrow">
        <span class="mname">{{ st.name }}</span>
        <span class="msrc">{{ st.source }}</span>
        <span class="mpath" :title="st.path">{{ midTruncate(st.path, 56) }}</span>
        <span class="mports tnum">{{ st.ports?.length ? st.ports.join(", ") : "—" }}</span>
        <span class="mnotes">{{ st.notes || "—" }}</span>
        <span class="mactions">
          <template v-if="st.source === 'custom'">
            <button type="button" class="ghost" @click="openEdit(st)">Edit</button>
            <button
              type="button"
              class="ghost"
              :class="{ armed: deleteArm === st.name }"
              @click="onDelete(st)"
            >
              {{ deleteArm === st.name ? "Confirm delete" : "Delete" }}
            </button>
          </template>
        </span>
      </div>
    </section>

    <section v-if="formOpen" class="form" aria-label="stack form">
      <div class="form-title">{{ editing ? `edit ${editing.name}` : "add stack" }}</div>
      <div class="grid">
        <label class="f">
          <span class="fl">name</span>
          <input v-model="form.name" type="text" :disabled="!!editing" />
          <span v-if="fieldErrors.name" class="ferr">{{ fieldErrors.name }}</span>
        </label>
        <label class="f">
          <span class="fl">path</span>
          <input v-model="form.path" type="text" placeholder="/home/username/work/" />
          <span v-if="fieldErrors.path" class="ferr">{{ fieldErrors.path }}</span>
        </label>
        <label class="f">
          <span class="fl">compose file</span>
          <input v-model="form.composeFile" type="text" placeholder="docker-compose.local.yml" />
        </label>
        <label class="f">
          <span class="fl">health url</span>
          <input v-model="form.healthUrl" type="text" placeholder="http://localhost:8080/health" />
        </label>
        <label class="f">
          <span class="fl">health expect</span>
          <select v-model="form.healthExpect" class="fsel">
            <option value="ok">2xx required</option>
            <option value="any">any response</option>
          </select>
        </label>
        <label class="f">
          <span class="fl">health host</span>
          <input v-model="form.healthHost" type="text" placeholder="optional Host header" />
        </label>
        <label class="f">
          <span class="fl">ports</span>
          <input v-model="form.ports" type="text" placeholder="8080, 5432" />
          <span v-if="fieldErrors.ports" class="ferr">{{ fieldErrors.ports }}</span>
        </label>
        <label class="f f-wide">
          <span class="fl">notes</span>
          <input v-model="form.notes" type="text" />
        </label>
      </div>
      <div v-if="formError" class="ferr form-err">{{ formError }}</div>
      <div class="form-actions">
        <button type="button" class="btn" :disabled="saving" @click="submit">
          {{ editing ? "Save" : "Add stack" }}
        </button>
        <button type="button" class="ghost" @click="closeForm">Cancel</button>
      </div>
    </section>
  </div>
</template>

<style scoped>
.toolbar {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  margin-bottom: 18px;
}

.list {
  border-top: 1px solid var(--ring);
}

.mrow {
  display: grid;
  grid-template-columns: minmax(110px, 1fr) 90px minmax(180px, 2fr) 110px minmax(120px, 1.2fr) auto;
  gap: 14px;
  align-items: center;
  padding: 9px 12px;
  border-bottom: 1px solid var(--ring);
  font-size: 13px;
}

.mhead {
  font-size: 12px;
  color: var(--ink-3);
}

.mname {
  color: var(--ink);
}

.msrc {
  font-size: 12px;
  color: var(--ink-3);
}

.mpath {
  font-size: 12px;
  color: var(--ink-3);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mports {
  font-size: 12px;
  color: var(--ink-2);
}

.mnotes {
  font-size: 12px;
  color: var(--ink-3);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mactions {
  display: inline-flex;
  gap: 8px;
  justify-self: end;
}

.ghost {
  border: 1px solid var(--ring);
  color: var(--ink-2);
  padding: 4px 10px;
  font-size: 12px;
  background: transparent;
}

.ghost:hover {
  color: var(--ink);
  background: rgba(255, 255, 255, 0.04);
}

.ghost.armed {
  background: var(--crit);
  border-color: var(--crit);
  color: #ffffff;
}

.form {
  margin-top: 20px;
  border: 1px solid var(--ring);
  background: var(--surface);
  padding: 14px 16px;
}

.form-title {
  font-size: 13px;
  color: var(--ink-2);
  margin-bottom: 12px;
}

.grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px 20px;
}

.f {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.f-wide {
  grid-column: 1 / -1;
}

.fl {
  font-size: 12px;
  color: var(--ink-3);
}

.f input,
.fsel {
  padding: 6px 10px;
  font: inherit;
  font-size: 13px;
  color: var(--ink);
  background: transparent;
  border: 1px solid var(--ring);
  width: 100%;
}

.f input::placeholder {
  color: var(--ink-3);
}

.f input:disabled {
  color: var(--ink-3);
}

.ferr {
  font-size: 12px;
  color: var(--crit);
}

.form-err {
  margin-top: 12px;
}

.form-actions {
  display: flex;
  gap: 10px;
  margin-top: 14px;
}

@media (max-width: 719px) {
  .grid {
    grid-template-columns: 1fr;
  }

  .mrow {
    grid-template-columns: 1fr auto;
    grid-template-areas:
      "name actions"
      "src src"
      "path path"
      "ports ports"
      "notes notes";
    row-gap: 4px;
  }

  .mname {
    grid-area: name;
  }

  .msrc {
    grid-area: src;
  }

  .mpath {
    grid-area: path;
  }

  .mports {
    grid-area: ports;
  }

  .mnotes {
    grid-area: notes;
  }

  .mactions {
    grid-area: actions;
  }
}
</style>
