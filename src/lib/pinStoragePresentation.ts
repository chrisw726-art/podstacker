import type { Pin } from "../types/podcast";

export type PinAudioStatus = "reference" | "archived" | "independent" | "missing";
export const pinStorageLabels: Record<PinAudioStatus, string> = {
  reference: "Linked episode", archived: "Pin Archive", independent: "Saved audio clip", missing: "Audio missing",
};
export const pinStorageIcons = {
  reference: "link-outline", archived: "archive-outline", independent: "document-attach-outline", missing: "cloud-download-outline",
} as const;
export function formatAudioBytes(bytes?: number | null): string {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes < 0) return "Size unavailable";
  if (bytes < 1024) return Math.round(bytes) + " B";
  if (bytes < 1024 ** 2) return (bytes / 1024).toFixed(1) + " KB";
  if (bytes < 1024 ** 3) return (bytes / 1024 ** 2).toFixed(1) + " MB";
  return (bytes / 1024 ** 3).toFixed(2) + " GB";
}
export function formatPinTime(seconds: number): string {
  const n = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  const h = Math.floor(n / 3600), m = Math.floor((n % 3600) / 60), s = n % 60;
  return (h ? h + ":" + String(m).padStart(2, "0") : String(m)) + ":" + String(s).padStart(2, "0");
}
export function pinClipLength(pin: Pin): number {
  return Math.max(0, (pin.endSeconds ?? pin.positionSeconds) - pin.positionSeconds);
}
