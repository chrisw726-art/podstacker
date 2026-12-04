import { readJson, writeJson } from "../lib/storage";
import { getUSState } from "../lib/usPlaces";

export const LOCAL_PREFERENCES_KEY = "podstacker.discovery.local.preferences.v1";
export type LocalPreferences = { stateCode: string; city: string; query: string };
let writes: Promise<unknown> = Promise.resolve();

function normalize(value: unknown): LocalPreferences {
  const record = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const state = typeof record.stateCode === "string" ? getUSState(record.stateCode) : undefined;
  return {
    stateCode: state?.code ?? "",
    city: state && typeof record.city === "string" ? record.city.trim().slice(0, 100) : "",
    query: typeof record.query === "string" ? record.query.trim().slice(0, 120) : "",
  };
}

export async function getLocalPreferences(): Promise<LocalPreferences> {
  return normalize(await readJson<unknown>(LOCAL_PREFERENCES_KEY, {}));
}

export function saveLocalPreferences(value: LocalPreferences): Promise<void> {
  const next = normalize(value);
  const task = writes.then(() => writeJson(LOCAL_PREFERENCES_KEY, next));
  writes = task.catch(() => {});
  return task;
}
