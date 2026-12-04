import { KEYS, readJson, writeJson } from "../lib/storage";
import { DirectorySource } from "../types/podcast";
export type PlayerLayout = "standard" | "rightThumb";
export type PinStorageMode = "ask" | "reference" | "independent";
export type Settings = { pinStorageMode: PinStorageMode; defaultDirectory: DirectorySource; skipForwardSeconds: number; skipBackwardSeconds: number; autoDeleteListenedDownloads: boolean; continuousPlay: boolean; playerLayout: PlayerLayout };
const defaults: Settings = { pinStorageMode: "ask", defaultDirectory: "apple", skipForwardSeconds: 30, skipBackwardSeconds: 15, autoDeleteListenedDownloads: false, continuousPlay: true, playerLayout: "standard" };
const listeners = new Set<(settings: Settings) => void>();
let writes: Promise<unknown> = Promise.resolve();
export async function getSettings(): Promise<Settings> {
  const value = await readJson<unknown>(KEYS.SETTINGS, {});
  const saved = value && typeof value === "object" && !Array.isArray(value) ? value as Partial<Settings> : {};
  return { ...defaults, ...saved, pinStorageMode: saved.pinStorageMode === "independent" || saved.pinStorageMode === "reference" ? saved.pinStorageMode : "ask", autoDeleteListenedDownloads: saved.autoDeleteListenedDownloads === true, continuousPlay: saved.continuousPlay !== false, playerLayout: saved.playerLayout === "rightThumb" ? "rightThumb" : "standard" };
}
export function subscribeSettings(listener: (settings: Settings) => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }
function update(patch: Partial<Settings>): Promise<void> {
  const task = writes.then(async () => { const next = { ...await getSettings(), ...patch }; await writeJson(KEYS.SETTINGS, next); listeners.forEach(fn => fn(next)); });
  writes = task.catch(() => {}); return task;
}
export const setDefaultDirectory = (defaultDirectory: DirectorySource) => update({ defaultDirectory });
export const setSkipIntervals = (skipForwardSeconds: number, skipBackwardSeconds: number) => update({ skipForwardSeconds, skipBackwardSeconds });
export const setAutoDeleteListenedDownloads = (enabled: boolean) => update({ autoDeleteListenedDownloads: enabled });

export const setPlayerLayout = (playerLayout: PlayerLayout) => update({ playerLayout });

export const setContinuousPlay = (enabled: boolean) => update({ continuousPlay: enabled });

export const setPinStorageMode = (pinStorageMode: PinStorageMode) => update({ pinStorageMode });
