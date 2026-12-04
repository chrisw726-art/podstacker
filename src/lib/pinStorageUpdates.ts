import { getStoredDownloads, subscribeDownloads } from "../state/downloads";
import { subscribeLibrary } from "../state/library";
import { subscribePins } from "../state/pinStore";

function recordSignature(): string {
  return JSON.stringify(Object.values(getStoredDownloads()).map(record => [
    record.episodeId, record.podcastId, record.status, record.archivedAt, record.downloadedAt,
    record.podcastTitle, record.podcastArtwork, record.episodeTitle, record.pubDate, record.durationSeconds,
  ]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))));
}
/** File metadata changes matter here; per-byte transfer progress does not. */
export function subscribePinStorageUpdates(listener: () => void): () => void {
  let signature = recordSignature();
  const downloads = subscribeDownloads(() => {
    const next = recordSignature();
    if (next === signature) return;
    signature = next; listener();
  });
  const pins = subscribePins(listener), library = subscribeLibrary(listener);
  return () => { downloads(); pins(); library(); };
}
