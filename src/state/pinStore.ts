import * as FileSystem from "expo-file-system/legacy";
import { KEYS, readJsonStrict, writeJson } from "../lib/storage";
import type { Pin } from "../types/podcast";

export type PinMap = Record<string, Pin[]>;
const listeners = new Set<() => void>();
let mutations: Promise<unknown> = Promise.resolve();

async function readPins(): Promise<PinMap> {
  const value = await readJsonStrict<unknown>(KEYS.PINS, {});
  if (!value || typeof value !== "object" || Array.isArray(value) ||
    Object.values(value).some(list => !Array.isArray(list) || list.some(pin =>
      !pin || typeof pin !== "object" || Array.isArray(pin) || typeof pin.id !== "string"))) {
    throw new Error("Saved Pins could not be read safely. Nothing was reset.");
  }
  return value as PinMap;
}

export function subscribePins(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function notify() {
  for (const listener of listeners) {
    try { listener(); } catch (error) { console.warn("Pin subscriber could not refresh", error); }
  }
}

/** All Pin writes share this queue. Errors reject the caller; the next write can retry.
 * A mutation receives the latest map and must not recursively call this store.
 * Records remain under the existing key with the same identities and list order.
 */
function transaction<T>(change: (pins: PinMap) => T | Promise<T>, afterCommit?: (pins: PinMap, result: T) => Promise<void>): Promise<T> {
  const task = mutations.catch(() => {}).then(async () => {
    const pins = await readPins();
    const result = await change(pins);
    await writeJson(KEYS.PINS, pins);
    notify();
    if (afterCommit) await afterCommit(pins, result);
    return result;
  });
  mutations = task.catch(() => {});
  return task;
}

export function mutatePins<T>(change: (pins: PinMap) => T | Promise<T>): Promise<T> {
  return transaction(change);
}

export async function getAllPins(): Promise<PinMap> {
  await mutations;
  return readPins();
}

export async function getPins(podcastId: string): Promise<Pin[]> {
  return (await getAllPins())[podcastId] ?? [];
}

export async function addPin(podcastId: string, pin: Pin): Promise<void> {
  if (podcastId !== pin.podcastId) throw new Error("The Pin's podcast does not match its saved identity.");
  await mutatePins(map => {
    const list = map[podcastId] ?? [];
    const index = list.findIndex(item => item.id === pin.id);
    if (index >= 0) {
      // Repeated saves of the same capture never create duplicate IDs or reorder it.
      map[podcastId] = list.map((item, i) => i === index ? { ...item, ...pin } : item);
    } else map[podcastId] = [pin, ...list];
  });
}

export async function updatePin(podcastId: string, pinId: string, patch: Partial<Omit<Pin, "id" | "podcastId" | "episodeId">>): Promise<Pin> {
  return mutatePins(map => {
    const list = map[podcastId] ?? [];
    const index = list.findIndex(item => item.id === pinId);
    if (index < 0) throw new Error("This Pin is no longer saved.");
    const current = list[index];
    const updated = { ...current, ...patch, id: current.id, podcastId: current.podcastId, episodeId: current.episodeId };
    map[podcastId] = list.map((item, i) => i === index ? updated : item);
    return updated;
  });
}

function ownedClip(uri: string): boolean {
  const directory = FileSystem.documentDirectory && FileSystem.documentDirectory + "podstacker-pin-clips/";
  if (!directory || !uri.startsWith(directory)) return false;
  const name = uri.slice(directory.length);
  return !!name && !/[\\/]/.test(name) && !name.includes("..") && !/[?#%]/.test(name);
}

export async function removePin(podcastId: string, pinId: string): Promise<void> {
  await transaction(map => {
    const list = map[podcastId] ?? [];
    const removed = list.find(pin => pin.id === pinId);
    const next = list.filter(pin => pin.id !== pinId);
    if (next.length) map[podcastId] = next;
    else delete map[podcastId];
    return removed?.independentAudio?.uri;
  }, async (map, uri) => {
    // Delete only owned clip files, after the record is durably removed and while
    // other Pin writes remain serialized. Reference Pins never delete episodes.
    if (!uri || !ownedClip(uri) || Object.values(map).flat().some(pin => pin.independentAudio?.uri === uri)) return;
    try { await FileSystem.deleteAsync(uri, { idempotent: true }); }
    catch (error) { console.warn("Deleted Pin's unused audio could not be removed", error); }
  });
}
