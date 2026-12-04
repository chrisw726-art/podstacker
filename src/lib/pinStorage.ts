import * as FS from "expo-file-system/legacy";
import { requireOptionalNativeModule } from "expo-modules-core";
import type { Pin } from "../types/podcast";
import { getAllPins, mutatePins } from "../state/pinStore";
import { getStoredDownloads, getPlaybackUri, getDownloadFileUri, ensureDownloadsReady } from "../state/downloads";
import { readJsonStrict, writeJson } from "./storage";

type Inspection = { durationMs: number; sizeBytes: number; decodable: boolean };
type ClipProcessor = {
  extract(options: { sourceUri: string; outputUri: string; startMs: number; endMs: number; operationId: string }): Promise<Inspection & { uri: string }>;
  inspect(options: { uri: string }): Promise<Inspection>;
  cancel(operationId: string): Promise<void>;
};
const processor = requireOptionalNativeModule<ClipProcessor>("PodStackerClips");
export const PIN_CLIP_DIRECTORY = `${FS.documentDirectory}podstacker-pin-clips/`;
export const CONVERSION_KEY = "podstacker.pinConversions.v1";
export const CLIP_TOLERANCE_SECONDS = 0.15;
type Entry = { previousIndependent?: string; pinId: string; podcastId: string; start: number; end: number; temporaryUri: string; finalUri: string; durationSeconds?: number; sizeBytes?: number };
type Journal = { id: string; entries: Entry[]; createdAt: number };
type SourceStatus = "reference" | "archived" | "independent" | "missing";
export type PinSource = { uri: string | null; status: SourceStatus; sizeBytes?: number };
export type PinConversionState = { pinIds: string[]; message: string } | null;
let conversionState: PinConversionState = null;
const conversionListeners = new Set<() => void>();
export const getPinConversionState = () => conversionState;
export function subscribePinConversion(listener: () => void) { conversionListeners.add(listener); return () => { conversionListeners.delete(listener); }; }
function publishConversion(state: PinConversionState) { conversionState = state; for (const listener of conversionListeners) { try { listener(); } catch {} } }
let active: { id: string; cancelled: boolean } | null = null;
let recovery: Promise<void> | null = null;
export function isIndependentClipExtractionSupported() { return !!processor && !!FS.documentDirectory; }
function owned(uri: string) {
  return !!FS.documentDirectory && uri.startsWith(PIN_CLIP_DIRECTORY) && !!uri.slice(PIN_CLIP_DIRECTORY.length) && !/[\\/?#%]/.test(uri.slice(PIN_CLIP_DIRECTORY.length)) && !uri.includes("..");
}
async function info(uri: string | undefined): Promise<{ exists: boolean; size: number }> {
  if (!uri?.startsWith("file:")) return { exists: false, size: 0 };
  const result = await FS.getInfoAsync(uri);
  return { exists: result.exists && !result.isDirectory, size: result.exists && "size" in result ? result.size : 0 };
}
export async function resolvePinSource(pin: Pin): Promise<PinSource> {
  const clip = pin.independentAudio;
  if (clip && owned(clip.uri)) {
    const file = await info(clip.uri);
    if (file.exists && file.size > 0) return { uri: clip.uri, status: "independent", sizeBytes: file.size };
  }
  await ensureDownloadsReady();
  const record = getStoredDownloads()[pin.episodeId];
  if (record?.podcastId === pin.podcastId && record.status === "done") {
    const uri = getPlaybackUri(pin.episodeId, "");
    const file = await info(uri);
    if (file.exists && file.size > 0) return { uri, status: record.archivedAt ? "archived" : "reference", sizeBytes: file.size };
  }
  return { uri: null, status: "missing" };
}
export async function hasIndependentPinAudio(pin: Pin) {
  return (await resolvePinSource(pin)).status === "independent";
}
async function safeRemove(uri: string) {
  if (owned(uri)) await FS.deleteAsync(uri, { idempotent: true });
}
async function recover() {
  const journals = await readJsonStrict<Record<string, Journal>>(CONVERSION_KEY, {});
  if (!journals || typeof journals !== "object" || Array.isArray(journals) || Object.values(journals).some(journal => !journal || !Array.isArray(journal.entries) || journal.entries.some(entry => !entry || typeof entry.temporaryUri !== "string" || typeof entry.finalUri !== "string"))) throw new Error("Clip recovery records could not be read safely. No audio was deleted.");
  const pins = Object.values(await getAllPins()).flat();
  const referenced = new Set(pins.map(pin => pin.independentAudio?.uri).filter(Boolean));
  for (const journal of Object.values(journals)) {
    // Recovery never deletes a source episode, pin, or referenced clip.
    for (const entry of journal.entries ?? []) {
      if (!referenced.has(entry.temporaryUri)) await safeRemove(entry.temporaryUri);
      if (!referenced.has(entry.finalUri)) await safeRemove(entry.finalUri);
    }
  }
  await writeJson(CONVERSION_KEY, {});
}
export function recoverPinStorage() {
  return recovery ??= recover().catch(error => { recovery = null; throw error; });
}
export function cancelPinConversion() {
  if (!active) return;
  active.cancelled = true;
  void processor?.cancel(active.id).catch(() => {});
}
function verify(result: Inspection, expected: number) {
  if (!result.decodable || !Number.isFinite(result.sizeBytes) || result.sizeBytes <= 0 || !Number.isFinite(result.durationMs) || Math.abs(result.durationMs / 1000 - expected) > CLIP_TOLERANCE_SECONDS) {
    throw new Error("The saved clip could not be verified. The original episode has been kept.");
  }
}
export async function convertPinsToIndependent(pinIds: string[], onProgress?: (message: string) => void): Promise<void> {
  if (!processor || !FS.documentDirectory) throw new Error("Independent clips require the updated Android or iOS app. You can archive the episode safely instead.");
  if (active) throw new Error("A clip conversion is already running. Please wait for it to finish.");
  const operation = { id: `${Date.now()}-${Math.random().toString(36).slice(2)}`, cancelled: false };
  active = operation;
  publishConversion({ pinIds: [...pinIds], message: "Preparing clips…" });
  const report = (message: string) => { publishConversion({ pinIds: [...pinIds], message }); onProgress?.(message); };
  const journal: Journal = { id: operation.id, entries: [], createdAt: Date.now() };
  const check = () => { if (operation.cancelled) throw new Error("Clip saving cancelled. The original episode has been kept."); };
  let recovered = false;
  const persistJournal = () => writeJson(CONVERSION_KEY, { [journal.id]: journal });
  try {
    await recoverPinStorage(); recovered = true;
    const requested = new Set(pinIds);
    const allPins = Object.values(await getAllPins()).flat();
    const selected = allPins.filter(pin => requested.has(pin.id));
    if (selected.length !== requested.size) throw new Error("A selected Pin is no longer available. Nothing was deleted.");
    const targets: { pin: Pin; uri: string; duration: number }[] = [];
    for (const pin of selected) {
      check();
      const source = await resolvePinSource(pin);
      if (source.status === "independent") continue;
      if (!source.uri) throw new Error("Download the original episode before saving this clip.");
      const duration = (pin.endSeconds ?? pin.positionSeconds) - pin.positionSeconds;
      if (!Number.isFinite(duration) || !Number.isFinite(pin.positionSeconds) || pin.positionSeconds < 0 || duration <= 0) throw new Error("This Pin has no valid end timestamp. The original episode has been kept.");
      targets.push({ pin, uri: source.uri, duration });
    }
    if (!targets.length) return;
    // Conservative 256kbps estimate (transmuxed sources may be larger), container allowance and a 16MiB safety reserve.
    const required = targets.reduce((bytes, item) => bytes + item.duration * 32000 + 65536, 16 * 1024 * 1024);
    const free = await FS.getFreeDiskStorageAsync();
    if (!Number.isFinite(free) || free < required) throw new Error("Not enough free storage to save and verify these clips. The original episode has been kept.");
    await FS.makeDirectoryAsync(PIN_CLIP_DIRECTORY, { intermediates: true });
    for (let i = 0; i < targets.length; i++) {
      check();
      const { pin, uri, duration } = targets[i];
      const entry: Entry = {
        previousIndependent: JSON.stringify(pin.independentAudio), pinId: pin.id, podcastId: pin.podcastId, start: pin.positionSeconds, end: pin.endSeconds!,
        temporaryUri: `${PIN_CLIP_DIRECTORY}${operation.id}-${i}.pending.m4a`, finalUri: `${PIN_CLIP_DIRECTORY}${operation.id}-${i}.m4a`,
      };
      journal.entries.push(entry);
      await persistJournal(); // Durable intent precedes native file creation.
      check();
      report(`Saving clip ${i + 1} of ${targets.length}…`);
      await processor.extract({ sourceUri: uri, outputUri: entry.temporaryUri, startMs: Math.round(entry.start * 1000), endMs: Math.round(entry.end * 1000), operationId: operation.id });
      check();
      const inspected = await processor.inspect({ uri: entry.temporaryUri });
      verify(inspected, duration);
      const file = await info(entry.temporaryUri);
      if (!file.exists || file.size <= 0) throw new Error("The saved clip is missing. The original episode has been kept.");
      entry.durationSeconds = inspected.durationMs / 1000;
      entry.sizeBytes = file.size;
      await FS.moveAsync({ from: entry.temporaryUri, to: entry.finalUri });
      await persistJournal();
    }
    check();
    report("Verifying saved clips…");
    for (const entry of journal.entries) {
      verify(await processor.inspect({ uri: entry.finalUri }), entry.end - entry.start);
      check();
    }
    await mutatePins(map => {
      check();
      // Validate ALL records before changing any. One durable write keeps conversion atomic.
      for (const entry of journal.entries) {
        const pin = map[entry.podcastId]?.find(item => item.id === entry.pinId);
        if (!pin || pin.positionSeconds !== entry.start || pin.endSeconds !== entry.end || JSON.stringify(pin.independentAudio) !== entry.previousIndependent) throw new Error("A Pin changed during conversion. The original episode has been kept.");
      }
      for (const entry of journal.entries) {
        const list = map[entry.podcastId];
        const index = list.findIndex(item => item.id === entry.pinId);
        const { extractionError: _error, ...pin } = list[index];
        list[index] = { ...pin, independentAudio: { uri: entry.finalUri, durationSeconds: entry.durationSeconds!, sizeBytes: entry.sizeBytes!, createdAt: Date.now() } };
      }
    });
    const persisted = Object.values(await getAllPins()).flat();
    for (const entry of journal.entries) {
      const pin = persisted.find(item => item.id === entry.pinId && item.podcastId === entry.podcastId);
      if (pin?.independentAudio?.uri !== entry.finalUri || !(await info(entry.finalUri)).exists) throw new Error("Could not confirm saved Pin records. The original episode has been kept.");
    }
    await writeJson(CONVERSION_KEY, {});
  } finally {
    // A failed commit may actually have reached durable storage. Preserve every referenced file.
    try {
      const referenced = new Set(Object.values(await getAllPins()).flat().map(pin => pin.independentAudio?.uri));
      for (const entry of journal.entries) {
        if (!referenced.has(entry.temporaryUri)) await safeRemove(entry.temporaryUri);
        if (!referenced.has(entry.finalUri)) await safeRemove(entry.finalUri);
      }
      if (recovered) await writeJson(CONVERSION_KEY, {});
    } catch { recovery = null; } // Journal is retained for safe cleanup on next launch/retry.
    active = null; publishConversion(null);
  }
}
export type AudioStorageSummary = { downloadsBytes: number; audiobooksBytes: number; archiveBytes: number; clipsBytes: number; totalBytes: number; independentClips: number; archivedEpisodes: number };
export async function getAudioStorageSummary(): Promise<AudioStorageSummary> {
  await ensureDownloadsReady();
  const summary: AudioStorageSummary = { downloadsBytes: 0, audiobooksBytes: 0, archiveBytes: 0, clipsBytes: 0, totalBytes: 0, independentClips: 0, archivedEpisodes: 0 };
  const counted = new Set<string>();
  for (const record of Object.values(getStoredDownloads())) {
    const uri = getDownloadFileUri(record.episodeId);
    if (!uri || counted.has(uri)) continue;
    const file = await info(uri);
    if (!file.exists) continue;
    counted.add(uri);
    if (record.archivedAt) { summary.archiveBytes += file.size; summary.archivedEpisodes++; }
    else summary.downloadsBytes += file.size;
  }
  for (const pin of Object.values(await getAllPins()).flat()) {
    const uri = pin.independentAudio?.uri;
    if (!uri || !owned(uri) || counted.has(uri)) continue;
    const file = await info(uri);
    if (!file.exists) continue;
    counted.add(uri); summary.clipsBytes += file.size; summary.independentClips++;
  }
  // Read existing audiobook records without initializing or mutating their manager.
  const chapters = await readJsonStrict<Record<string, { chapter?: { id?: string } }>>("podstacker.audiobooks.downloads.v1", {});
  for (const record of Object.values(chapters)) {
    if (typeof record?.chapter?.id !== "string") continue;
    const uri = FS.documentDirectory + "podstacker-audiobooks/" + encodeURIComponent(record.chapter.id) + ".mp3";
    if (counted.has(uri)) continue;
    const file = await info(uri);
    if (file.exists) { counted.add(uri); summary.audiobooksBytes += file.size; }
  }
  summary.totalBytes = summary.downloadsBytes + summary.audiobooksBytes + summary.archiveBytes + summary.clipsBytes;
  return summary;
}
