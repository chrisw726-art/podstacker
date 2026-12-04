import * as FS from "expo-file-system/legacy";
import type { Pin } from "../types/podcast";
import { getAllPins, mutatePins } from "../state/pinStore";
import { archiveDownload, deleteDownload, ensureDownloadsReady, getDownloadFileUri, getStoredDownloads, type DownloadRecord } from "../state/downloads";
import { getSettings } from "../state/settings";
import { getPlayerRuntime } from "../state/playerRuntime";
import { cancelPinConversion, convertPinsToIndependent, hasIndependentPinAudio, isIndependentClipExtractionSupported } from "./pinStorage";

export type DeletionPlan = {
  episodeIds: string[];
  episodes: { record: DownloadRecord; uri: string; sizeBytes: number }[];
  dependentPins: Pin[];
  independentPins: Pin[];
  totalBytes: number;
  availableBytes: number | null;
  estimatedClipBytes: number | null;
  extractionSupported: boolean;
};
export async function inspectEpisodeDeletion(episodeIds: string[]): Promise<DeletionPlan> {
  await ensureDownloadsReady();
  const records = getStoredDownloads();
  const episodeSet = new Set(episodeIds);
  const episodes: DeletionPlan["episodes"] = [];
  for (const id of episodeSet) {
    const record = records[id];
    if (!record) continue;
    const uri = getDownloadFileUri(id);
    const file = await FS.getInfoAsync(uri);
    episodes.push({ record, uri, sizeBytes: file.exists && "size" in file ? file.size : 0 });
  }
  const matching = Object.values(await getAllPins()).flat().filter(pin =>
    episodeSet.has(pin.episodeId) && records[pin.episodeId]?.podcastId === pin.podcastId);
  const dependentPins: Pin[] = [], independentPins: Pin[] = [];
  for (const pin of matching) (await hasIndependentPinAudio(pin) ? independentPins : dependentPins).push(pin);
  let availableBytes: number | null = null;
  try { const free = await FS.getFreeDiskStorageAsync(); if (Number.isFinite(free)) availableBytes = free; } catch {}
  let estimatedClipBytes: number | null = 0;
  for (const pin of dependentPins) {
    const length = (pin.endSeconds ?? pin.positionSeconds) - pin.positionSeconds;
    if (!(length > 0) || !Number.isFinite(length)) { estimatedClipBytes = null; break; }
    // AAC target bitrate (160kbps), excluding an approximate 64KiB container allowance.
    estimatedClipBytes += length * 20000 + 65536;
  }
  return { episodeIds: episodes.map(item => item.record.episodeId), episodes, dependentPins, independentPins,
    totalBytes: episodes.reduce((sum, item) => sum + item.sizeBytes, 0), availableBytes,
    estimatedClipBytes, extractionSupported: isIndependentClipExtractionSupported() };
}
let deletionOperation: { cancelled: boolean; destructive: boolean } | null = null;
export function cancelEpisodeDeletion() {
  if (!deletionOperation || deletionOperation.destructive) return;
  deletionOperation.cancelled = true; cancelPinConversion();
}
/** All interactive deletions funnel here; the manager also independently guards raw calls. */
export async function executeEpisodeDeletion(plan: DeletionPlan, action: "saveClips" | "archive" | "delete", onProgress?: (message: string) => void): Promise<void> {
  if (deletionOperation) throw new Error("Another deletion is already running. Please wait.");
  const operation = { cancelled: false, destructive: false };
  deletionOperation = operation;
  const checkCancelled = () => { if (operation.cancelled) throw new Error("Deletion cancelled. The original episode has been kept."); };
  try {
    const current = await inspectEpisodeDeletion(plan.episodeIds);
    checkCancelled();
    const confirmed = new Set(plan.dependentPins.map(pin => `${pin.podcastId}\u0000${pin.id}`));
    if (current.dependentPins.some(pin => !confirmed.has(`${pin.podcastId}\u0000${pin.id}`))) throw new Error("New Pins were added. Close this dialog and review the updated deletion choices.");
    if (action === "saveClips" && current.dependentPins.length) {
      await convertPinsToIndependent(current.dependentPins.map(pin => pin.id), onProgress);
      checkCancelled();
      const verified = await inspectEpisodeDeletion(plan.episodeIds);
      checkCancelled();
      if (verified.dependentPins.length) throw new Error("Some Pins still need the original episode. It has been kept.");
    }
    if (action === "archive") {
      // Validate every source first, before changing any classification.
      for (const item of current.episodes.filter(item => current.dependentPins.some(pin => pin.episodeId === item.record.episodeId))) {
        const file = await FS.getInfoAsync(item.uri);
        if (!file.exists || !("size" in file) || file.size <= 0 || item.record.status !== "done") throw new Error("An original episode is missing or incomplete. Download it again before archiving.");
      }
    }
    checkCancelled();
    operation.destructive = true;
    // No release occurs on Cancel, failed extraction, or failed preflight.
    onProgress?.("Updating audio storage…");
    await getPlayerRuntime().controller.releaseDownloadedSources(current.episodeIds);
    if (action === "delete") {
      await mutatePins(async map => {
        for (const confirmedPin of current.dependentPins) {
          const list = map[confirmedPin.podcastId] ?? [];
          const pin = list.find(item => item.id === confirmedPin.id);
          if (!pin || await hasIndependentPinAudio(pin)) continue;
          const remaining = list.filter(item => item.id !== pin.id);
          if (remaining.length) map[pin.podcastId] = remaining; else delete map[pin.podcastId];
        }
      });
    }
    for (const item of current.episodes) {
      const requiresArchive = action === "archive" && current.dependentPins.some(pin => pin.episodeId === item.record.episodeId && pin.podcastId === item.record.podcastId);
      if (requiresArchive) await archiveDownload(item.record.episodeId);
      else await deleteDownload(item.record.episodeId, { includeArchived: true });
    }
    onProgress?.(action === "archive" ? "Pinned episodes moved to Pin Archive." : action === "saveClips" ? "Pins saved. Original episode audio deleted." : "Selected audio deleted. Independent clips retained.");
  } finally { deletionOperation = null; }
}
/** A completed Pin never reaches this policy; only full podcast completion does. */
export async function shouldAutoDeleteEpisode(episodeId: string): Promise<boolean> {
  const settings = await getSettings();
  if (!settings.autoDeleteListenedDownloads) return false;
  const record = getStoredDownloads()[episodeId];
  if (!record || record.archivedAt || record.status !== "done") return false;
  const plan = await inspectEpisodeDeletion([episodeId]);
  if (!plan.dependentPins.length) return true;
  if (settings.pinStorageMode !== "independent") return false;
  try {
    await convertPinsToIndependent(plan.dependentPins.map(pin => pin.id));
    return !(await inspectEpisodeDeletion([episodeId])).dependentPins.length;
  } catch (error) {
    console.warn("Episode retained: its Pins could not be saved independently", error);
    return false;
  }
}
