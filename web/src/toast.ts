import { reactive } from "vue";

export type ToastKind = "good" | "warn" | "crit";

export interface Toast {
  id: number;
  kind: ToastKind;
  text: string;
}

const TTL_MS = 4000;
const MAX_TOASTS = 5;

const toasts = reactive<Toast[]>([]);
const timers = new Map<number, ReturnType<typeof setTimeout>>();
let nextId = 1;

export function dismissToast(id: number): void {
  const i = toasts.findIndex((t) => t.id === id);
  if (i >= 0) toasts.splice(i, 1);
  const timer = timers.get(id);
  if (timer) {
    clearTimeout(timer);
    timers.delete(id);
  }
}

export function notify(kind: ToastKind, text: string): void {
  const id = nextId++;
  toasts.push({ id, kind, text });
  timers.set(id, setTimeout(() => dismissToast(id), TTL_MS));
  while (toasts.length > MAX_TOASTS) {
    dismissToast(toasts[0].id);
  }
}

export function useToasts() {
  return { toasts, notify, dismiss: dismissToast };
}
