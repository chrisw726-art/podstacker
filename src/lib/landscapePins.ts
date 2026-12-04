import type { Pin } from "../types/podcast";

export function pinClipLength(pin: Pin): number {
  const start = Number(pin.positionSeconds), end = Number(pin.endSeconds);
  return Number.isFinite(start) && Number.isFinite(end) && start >= 0 && end > start ? end - start : 0;
}

export function pinsForPlayingEpisode(records: Record<string, Pin[]>, podcastId: string, episodeId: string): Pin[] {
  const seen = new Set<string>();
  return (records[podcastId] ?? []).filter(pin => {
    if (pin.podcastId !== podcastId || pin.episodeId !== episodeId || seen.has(pin.id)) return false;
    seen.add(pin.id);
    return true;
  }).sort((a, b) => a.positionSeconds - b.positionSeconds || a.createdAt - b.createdAt);
}

export function pinListenedPercent(pin: Pin, saved: Record<string, number>, activePinId?: string, activePosition = 0): number {
  const length = pinClipLength(pin);
  if (!length) return 0;
  const position = activePinId === pin.id ? activePosition : saved[pin.id] ?? 0;
  return Number.isFinite(position) ? Math.round(Math.min(1, Math.max(0, position / length)) * 100) : 0;
}

export type PinMarkerGroup = { bucket: number; pins: Pin[] };

// Close markers share an accessible target. Exact start/end times remain in the inspector.
export function groupPinMarkers(pins: readonly Pin[], duration: number, bucketCount = 8): PinMarkerGroup[] {
  if (!Number.isFinite(duration) || duration <= 0) return [];
  const count = Math.max(1, Math.min(16, Math.floor(bucketCount) || 1));
  const groups = new Map<number, Pin[]>();
  for (const pin of pins) {
    if (!Number.isFinite(pin.positionSeconds) || pin.positionSeconds < 0 || pin.positionSeconds > duration) continue;
    const bucket = Math.min(count - 1, Math.floor(pin.positionSeconds / duration * count));
    const group = groups.get(bucket) ?? [];
    group.push(pin); groups.set(bucket, group);
  }
  return [...groups].sort((a, b) => a[0] - b[0]).map(([bucket, group]) => ({bucket, pins: group}));
}

export function formatPlayerTime(seconds: number): string {
  const value = Number.isFinite(seconds) ? Math.floor(Math.max(0, seconds)) : 0;
  const hours = Math.floor(value / 3600), minutes = Math.floor(value % 3600 / 60), rest = String(value % 60).padStart(2, "0");
  return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${rest}` : `${minutes}:${rest}`;
}
