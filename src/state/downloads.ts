import * as FileSystem from "expo-file-system/legacy";
import { KEYS, readJson, readJsonStrict, writeJson } from "../lib/storage";
import { getAllPins, mutatePins } from "./pinStore";
import type { Pin } from "../types/podcast";
import { Episode, Podcast } from "../types/podcast";
import { getDownloadRequestUrl, validateDownloadResponse, getDownloadErrorMessage } from "../lib/downloadTransport";


/* --------------------------------
   Types
-------------------------------- */

export type DownloadStatus =
  | "idle"
  | "queued"
  | "downloading"
  | "paused"
  | "done"
  | "error";

export type DownloadRecord = {
  episodeId: string;
  podcastId: string;
  episodeTitle: string;
  audioUrl: string;
  episodeUrl?: string;
  status: DownloadStatus;
  progress: number;
  podcastArtwork?: string;
  podcastTitle?: string;
  podcastPublisher?: string;
  podcastFeedUrl?: string;
  podcastSource?: Podcast["source"];
  podcastLanguage?: string;
  durationSeconds?: number;
  pubDate?: string;
  duration?: string;
  requestedAt?: number;
  downloadedAt?: number;
  errorMessage?: string;
  archivedAt?: number;
  localUri?: string;
};

type DownloadMap = Record<string, DownloadRecord>;

/* --------------------------------
   Constants
-------------------------------- */

const DOWNLOAD_DIR = `${FileSystem.documentDirectory}podstacker/`;
const MAX_ACTIVE = 2;

/* --------------------------------
   Storage
-------------------------------- */

async function getDownloadMap(): Promise<DownloadMap> {
  const map = await readJsonStrict<DownloadMap>(KEYS.DOWNLOADS, {});
  if (!map || typeof map !== "object" || Array.isArray(map) || Object.values(map).some(record => !record || typeof record !== "object" || typeof record.episodeId !== "string" || typeof record.podcastId !== "string")) throw new Error("Saved Downloads could not be read safely. Nothing was reset.");
  return map;
}

let downloadWrites: Promise<void> = Promise.resolve();
async function saveDownloadMap(map: DownloadMap) {
  const snapshot = JSON.parse(JSON.stringify(map)) as DownloadMap;
  const task = downloadWrites.catch(() => {}).then(() => writeJson(KEYS.DOWNLOADS, snapshot));
  downloadWrites = task; await task;
}
async function clearPlaybackMemory(episodeId: string) {
  const map = await readJson<Record<string, any>>(KEYS.PLAYBACK, {});
  if (map[episodeId]) {
    delete map[episodeId];
    await writeJson(KEYS.PLAYBACK, map);
  }
}


/* --------------------------------
   Manager state
-------------------------------- */

let records: DownloadMap = {};
let downloadRevision = 0;
let clearGeneration = 0;
let clearing = false;
let pendingClear: Promise<void> | null = null;
const deleting = new Set<string>();
export function getDownloadRevision() { return downloadRevision; }
let active: Set<string> = new Set();
let queue: string[] = [];
let resumables: Record<string, FileSystem.DownloadResumable> = {};
let listeners: Set<() => void> = new Set();

/* --------------------------------
   Init
-------------------------------- */

async function ensureDirectory() {
  const info = await FileSystem.getInfoAsync(DOWNLOAD_DIR);
  if (!info.exists) {
    await FileSystem.makeDirectoryAsync(DOWNLOAD_DIR, { intermediates: true });
  }
}

export async function initDownloadManager() {
  await ensureDirectory();
  records = await getDownloadMap();
  for (const id in records) {
    if (records[id].status === "downloading") {
      records[id].status = "paused";
    }
  }
  await saveDownloadMap(records);
  notify();
}

// auto init
let _initPromise: Promise<void> | null = null;
export function ensureDownloadsReady() {
  if (!_initPromise) {
    _initPromise = initDownloadManager().catch(error => { _initPromise = null; throw error; });
  }
  return _initPromise;
}

/* --------------------------------
   Notify
-------------------------------- */

function notify() {
  for (const fn of listeners) {
    try {
      fn();
    } catch {}
  }
}

/* --------------------------------
   Public subscriptions
-------------------------------- */

export function subscribeDownloads(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/* --------------------------------
   Public getters
-------------------------------- */

export function getStoredDownloads() { return records; }
export function getAllDownloads(): DownloadMap { return Object.fromEntries(Object.entries(records).filter(([, record]) => !record.archivedAt)); }
export function getArchivedDownloads(): DownloadRecord[] { return Object.values(records).filter(record => !!record.archivedAt); }
export function getDownloadFileUri(episodeId: string) {
  const legacy = records[episodeId]?.localUri;
  if (legacy?.startsWith("file:")) return legacy;
  return DOWNLOAD_DIR + episodeId.replace(/[:/\\?%*|"<>]/g, "_") + ".mp3";
}
async function assertNoDependentPins(ids: string[], map: Record<string, Pin[]>) {
  const selected = new Set(ids);
  for (const pin of Object.values(map).flat()) {
    const record = records[pin.episodeId];
    if (!selected.has(pin.episodeId) || !record || record.podcastId !== pin.podcastId) continue;
    const clip = pin.independentAudio;
    if (clip?.uri.startsWith(FS_CLIP_DIRECTORY) && !!clip.uri.slice(FS_CLIP_DIRECTORY.length) && !/[\\/?#%]/.test(clip.uri.slice(FS_CLIP_DIRECTORY.length)) && !clip.uri.includes("..")) {
      const file = await FileSystem.getInfoAsync(clip.uri);
      if (file.exists && !file.isDirectory && "size" in file && file.size > 0) continue;
    }
    throw new Error("This episode has saved Pins. Choose Save Clips, Pin Archive, or explicit deletion from the deletion dialog.");
  }
}
const FS_CLIP_DIRECTORY = `${FileSystem.documentDirectory}podstacker-pin-clips/`;
export async function archiveDownload(episodeId: string) {
  await ensureDownloadsReady();
  await mutatePins(async () => {
  const record = records[episodeId];
  if (!record || record.status !== "done" || deleting.has(episodeId) || clearing) throw new Error("This download is not available to archive.");
  const file = await FileSystem.getInfoAsync(getDownloadFileUri(episodeId));
  if (!file.exists || file.isDirectory || !("size" in file) || file.size <= 0) throw new Error("The original audio is missing. Download it again before archiving.");
  const next = { ...record, archivedAt: record.archivedAt ?? Date.now() };
  records[episodeId] = next; // Publish before another transfer can snapshot the whole map.
  try { await saveDownloadMap(records); }
  catch (error) { if (records[episodeId] === next) records[episodeId] = record; throw error; }
  ++downloadRevision; notify();
  });
}
export async function restoreArchivedDownload(episodeId: string) {
  await ensureDownloadsReady();
  await mutatePins(async () => {
  const record = records[episodeId];
  if (!record?.archivedAt || deleting.has(episodeId) || clearing) return;
  const { archivedAt: _date, ...next } = record;
  records[episodeId] = next; // Publish before another transfer can snapshot the whole map.
  try { await saveDownloadMap(records); }
  catch (error) { if (records[episodeId] === next) records[episodeId] = record; throw error; }
  ++downloadRevision; notify();
  });
}
export async function repairDownload(episodeId: string) {
  await ensureDownloadsReady();
  const record = records[episodeId];
  if (!record) return;
  const file = await FileSystem.getInfoAsync(getDownloadFileUri(episodeId));
  if (record.status === "downloading" || record.status === "queued") return;
  if (record.status === "paused") { await resumeDownload(episodeId); return; }
  if (record.status === "done" && file.exists && "size" in file && file.size > 0) return;
  record.status = "error"; record.errorMessage = "Original audio is missing. Tap Retry to download it again.";
  await saveDownloadMap(records); notify();
  await retryDownload(episodeId);
}

export function getDownload(episodeId: string) {
  return (clearing && !records[episodeId]?.archivedAt) || deleting.has(episodeId) ? undefined : records[episodeId];
}

export function isEpisodeDownloaded(episodeId: string) {
  return (!clearing || !!records[episodeId]?.archivedAt) && !deleting.has(episodeId) && records[episodeId]?.status === "done";
}

/* --------------------------------
   Queue helpers
-------------------------------- */

function tryStartNext() {
  if (clearing) return;
  if (active.size >= MAX_ACTIVE) return;
  const nextId = queue.shift();
  if (!nextId) return;
  const rec = records[nextId];
  if (!rec) return;
  startDownload(rec);
}

async function startDownload(rec: DownloadRecord) {
  if (clearing || deleting.has(rec.episodeId) || records[rec.episodeId] !== rec) return;
  const valid = () => records[rec.episodeId] === rec && !clearing && !deleting.has(rec.episodeId);
  try {
    rec.status = "downloading";
    rec.progress = 0;
    delete rec.errorMessage;
    notify();

    // Sanitize filename to remove special characters
    const sanitizedId = rec.episodeId.replace(/[:/\\?%*|"<>]/g, '_');
    
    const resumable =
      resumables[rec.episodeId] ??
      FileSystem.createDownloadResumable(
        getDownloadRequestUrl(rec.audioUrl),
        `${DOWNLOAD_DIR}${sanitizedId}.mp3`,
        {},
        (p) => {
          if (!valid()) return;
          const total = p.totalBytesExpectedToWrite;
          rec.progress = total > 0 ? Math.min(1, Math.max(0, p.totalBytesWritten / total)) : 0;
          notify();
        }
      );

    resumables[rec.episodeId] = resumable;
    active.add(rec.episodeId);

    const result = await resumable.downloadAsync();
    if (!valid()) return;
    validateDownloadResponse(result);

    rec.status = "done";
    rec.progress = 1;
    rec.downloadedAt ??= Date.now();
    active.delete(rec.episodeId);
    await saveDownloadMap(records);
    notify();
    tryStartNext();
  } catch (e) {
    if (!valid()) return;
    console.error("DOWNLOAD FAILED:", e);
    rec.status = "error";
    rec.errorMessage = getDownloadErrorMessage(e);
    active.delete(rec.episodeId);
    await saveDownloadMap(records);
    notify();
    tryStartNext();
  }
}

/* --------------------------------
   Public actions
-------------------------------- */

export async function enqueueDownload(
  podcastId: string,
  ep: Episode,
  podcastArtwork?: string,
  previewPodcast?: Podcast,
) {
  const generation = clearGeneration;
  if (pendingClear) await pendingClear;
  await ensureDownloadsReady();
  if (generation !== clearGeneration || records[ep.id]) return;
  if (!ep.audioUrl) {
    console.warn("Episode missing audioUrl:", ep.title);
    return;
  }

  const library = await readJson<Record<string, Podcast>>(KEYS.LIBRARY, {});
  if (generation !== clearGeneration || records[ep.id]) return;
  const podcast = library[podcastId] ?? (previewPodcast?.id === podcastId ? previewPodcast : undefined);
  const rec: DownloadRecord = {
    episodeId: ep.id,
    podcastId,
    episodeTitle: ep.title,
    audioUrl: ep.audioUrl,
    episodeUrl: ep.episodeUrl,
    status: "queued",
    progress: 0,
    requestedAt: Date.now(),
    podcastArtwork: podcastArtwork || podcast?.artworkUrl,
    podcastTitle: podcast?.title,
    podcastPublisher: podcast?.publisher,
    podcastFeedUrl: podcast?.feedUrl,
    podcastSource: podcast?.source,
    podcastLanguage: podcast?.language,
    pubDate: ep.pubDate,
    durationSeconds: ep.durationSeconds,
    duration: ep.duration,
  };

  records[ep.id] = rec;
  queue.push(ep.id);
  await saveDownloadMap(records);
  notify();
  tryStartNext();
}

// Failed native tasks must be replaced, never resumed or duplicated.
export async function retryDownload(episodeId: string) {
  const generation = clearGeneration;
  if (pendingClear) await pendingClear;
  await ensureDownloadsReady();
  const previous = records[episodeId];
  if (generation !== clearGeneration || clearing || deleting.has(episodeId) || previous?.status !== "error") return;

  const rec: DownloadRecord = { ...previous, status: "queued", progress: 0 };
  delete rec.errorMessage;
  records[episodeId] = rec; // Fence late callbacks from the failed attempt.
  delete resumables[episodeId];
  if (!queue.includes(episodeId)) queue.push(episodeId);
  await saveDownloadMap(records);
  notify();
  tryStartNext();
}

export async function pauseDownload(episodeId: string) {
  await ensureDownloadsReady();
  const rec = records[episodeId];
  if (!rec || rec.status !== "downloading") return;

  try {
    const r = resumables[episodeId];
    if (r) await r.pauseAsync();
    rec.status = "paused";
    active.delete(episodeId);
    await saveDownloadMap(records);
    notify();
    tryStartNext();
  } catch (e) {
    console.error("Pause failed:", e);
  }
}

export async function resumeDownload(episodeId: string) {
  await ensureDownloadsReady();
  const rec = records[episodeId];
  if (!rec) return;

  if (active.size >= MAX_ACTIVE) {
    rec.status = "queued";
    queue.push(episodeId);
    notify();
    return;
  }
  startDownload(rec);
}

export async function retainDownloadMetadata(library: Record<string, Podcast>) {
  await ensureDownloadsReady();
  for (const record of Object.values(records)) { const podcast = library[record.podcastId]; if (podcast) { record.podcastTitle ||= podcast.title; record.podcastPublisher ||= podcast.publisher; record.podcastArtwork ||= podcast.artworkUrl; } }
  await saveDownloadMap(records); notify();
}
/** Low-level deletion remains protected even when called outside a screen. */
export function clearAllDownloads(beforeDelete?: () => Promise<void>): Promise<void> {
  if (pendingClear) return pendingClear;
  clearing = true; ++downloadRevision; ++clearGeneration;
  const task = (async () => {
    await ensureDownloadsReady();
    await assertNoDependentPins(Object.keys(getAllDownloads()), await getAllPins());
    if (beforeDelete) await beforeDelete();
    await mutatePins(async map => {
      const ids = Object.keys(getAllDownloads());
      await assertNoDependentPins(ids, map);
      for (const id of ids) await removeAudioRecord(id);
    });
  })();
  pendingClear = task.finally(() => { clearing = false; pendingClear = null; notify(); tryStartNext(); });
  return pendingClear;
}
async function removeAudioRecord(episodeId: string) {
  if (active.has(episodeId)) { await resumables[episodeId]?.pauseAsync(); active.delete(episodeId); }
  queue = queue.filter(id => id !== episodeId);
  const uri = getDownloadFileUri(episodeId);
  const file = await FileSystem.getInfoAsync(uri);
  if (file.exists && !Object.keys(records).some(id => id !== episodeId && getDownloadFileUri(id) === uri)) await FileSystem.deleteAsync(uri); // Fail closed; never silently discard a surviving record.
  const previous = records[episodeId];
  delete records[episodeId];
  try { await saveDownloadMap(records); }
  catch (error) { if (!records[episodeId]) records[episodeId] = previous; throw error; }
  delete resumables[episodeId];
  await clearPlaybackMemory(episodeId);
}
export async function deleteDownload(episodeId: string, options?: { includeArchived?: boolean }) {
  if (deleting.has(episodeId)) return;
  deleting.add(episodeId); ++downloadRevision;
  try {
    await ensureDownloadsReady();
    if (!records[episodeId]) return;
    if (records[episodeId].archivedAt && !options?.includeArchived) throw new Error("Archived episodes must be managed from Pin Archive.");
    await mutatePins(async map => {
      if (records[episodeId]?.archivedAt && !options?.includeArchived) throw new Error("Archived episodes must be managed from Pin Archive.");
      await assertNoDependentPins([episodeId], map); await removeAudioRecord(episodeId);
    });
  } finally { deleting.delete(episodeId); notify(); tryStartNext(); }
}

/* --------------------------------
 Playback URI resolution
-------------------------------- */
export function getPlaybackUri(episodeId: string, fallbackRemoteUrl: string): string {
  const download = records[episodeId];
  
  // If downloaded and complete, use local file with sanitized name
  if ((!clearing || !!download?.archivedAt) && !deleting.has(episodeId) && download && download.status === "done") {
    return getDownloadFileUri(episodeId);
  }
  
  // Otherwise use the remote URL
  return fallbackRemoteUrl;
}

// kick init
void ensureDownloadsReady().catch(error => console.warn("Downloads could not be loaded", error));
