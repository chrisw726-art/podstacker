import { useEffect, useState } from "react";
import { readJson, writeJson } from "../lib/storage";
import { cleanOrder } from "../lib/listOrder";
export type ListScope = "library" | "downloads";
export type ListPreferences = { order: string[]; sort: "oldest" | "newest" | "manual"; grouping: "off" | "podcast" | "publisher" };
const cache = new Map<ListScope, ListPreferences>();
const loading = new Map<ListScope, Promise<ListPreferences>>();
const listeners = new Map<ListScope, Set<(value: ListPreferences) => void>>();
const writes = new Map<ListScope, Promise<unknown>>();
const defaults = (): ListPreferences => ({ order: [], sort: "oldest", grouping: "off" });
const key = (scope: ListScope) => "podstacker.list." + scope + ".v1";
function emit(scope: ListScope, value: ListPreferences) { cache.set(scope, value); listeners.get(scope)?.forEach(fn => fn(value)); }
export async function getListPreferences(scope: ListScope): Promise<ListPreferences> {
  if (cache.has(scope)) return cache.get(scope)!;
  if (!loading.has(scope)) loading.set(scope, readJson<Partial<ListPreferences>>(key(scope), {}).then(saved => {
    const value: ListPreferences = { order: cleanOrder(Array.isArray(saved.order) ? saved.order : []), sort: ["oldest", "newest", "manual"].includes(saved.sort ?? "") ? saved.sort! : "oldest", grouping: ["off", "podcast", "publisher"].includes(saved.grouping ?? "") ? saved.grouping! : "off" };
    emit(scope, value); return value;
  }).finally(() => loading.delete(scope)));
  return loading.get(scope)!;
}
export async function updateListPreferences(scope: ListScope, patch: Partial<ListPreferences>): Promise<void> {
  await getListPreferences(scope);
  const previous = cache.get(scope)!;
  const next = { ...previous, ...patch, order: patch.order ? cleanOrder(patch.order) : previous.order };
  emit(scope, next);
  const task = (writes.get(scope) ?? Promise.resolve()).catch(() => {}).then(() => writeJson(key(scope), next));
  writes.set(scope, task);
  try { await task; } catch (error) { if (cache.get(scope) === next) emit(scope, previous); throw error; }
}
export function useListPreferences(scope: ListScope) {
  const [value, setValue] = useState<ListPreferences>(() => cache.get(scope) ?? defaults());
  const [loaded, setLoaded] = useState(cache.has(scope));
  useEffect(() => {
    let alive = true;
    const listener = (next: ListPreferences) => { if (alive) { setValue(next); setLoaded(true); } };
    if (!listeners.has(scope)) listeners.set(scope, new Set());
    listeners.get(scope)!.add(listener);
    getListPreferences(scope).then(listener).catch(() => { if (alive) setLoaded(true); });
    return () => { alive = false; listeners.get(scope)?.delete(listener); };
  }, [scope]);
  return {
    ...value, loaded,
    saveOrder: (order: string[]) => updateListPreferences(scope, { order, sort: "manual", grouping: "off" }),
    setSort: (sort: ListPreferences["sort"]) => updateListPreferences(scope, { sort }),
    setGrouping: (grouping: ListPreferences["grouping"]) => updateListPreferences(scope, { grouping, ...(grouping !== "off" && value.sort === "manual" ? { sort: "oldest" as const } : {}) }),
  };
}
