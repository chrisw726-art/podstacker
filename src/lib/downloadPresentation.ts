import type { DownloadRecord } from "../state/downloads";
import type { Podcast, Episode } from "../types/podcast";

export type DownloadSort = "oldest" | "newest" | "manual";
export type DownloadGrouping = "off" | "podcast" | "publisher";
export type DownloadRow =
  | { kind: "heading"; key: string; title: string; detail?: string; level: "status" | "group" }
  | { kind: "download"; key: string; record: DownloadRecord };

const statusOrder: Record<string, number> = {
  downloading: 0, queued: 1, paused: 2, error: 3, idle: 4, done: 5,
};

function validTimestamp(value?: number): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0 &&
    Number.isFinite(new Date(value).getTime()) ? value : undefined;
}

/** Only completion metadata is a download date; requestedAt is never a substitute. */
export function getDownloadDate(record: DownloadRecord): number | undefined {
  return validTimestamp(record.downloadedAt);
}

export function formatDownloadDate(value: number): string {
  return new Date(value).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

export function getPodcastMetadata(record: DownloadRecord, library: Record<string, Podcast>) {
  const podcast = library[record.podcastId];
  return {
    title: podcast?.title?.trim() || record.podcastTitle?.trim() || "Podcast unavailable",
    publisher: podcast?.publisher?.trim() || record.podcastPublisher?.trim() || undefined,
  };
}

/** Presentation only: the manager's map, insertion order, and transfer queue are never mutated. */
export function sortDownloads(records: readonly DownloadRecord[], sort: DownloadSort): DownloadRecord[] {
  if (sort === "manual") return [...records];
  return records.map((record, index) => ({ record, index })).sort((a, b) => {
    const status = (statusOrder[a.record.status] ?? 4) - (statusOrder[b.record.status] ?? 4);
    if (status) return status;
    const aDate = a.record.status === "done" ? getDownloadDate(a.record) : validTimestamp(a.record.requestedAt);
    const bDate = b.record.status === "done" ? getDownloadDate(b.record) : validTimestamp(b.record.requestedAt);
    if (aDate !== undefined && bDate !== undefined && aDate !== bDate) {
      return sort === "oldest" ? aDate - bDate : bDate - aDate;
    }
    if (aDate !== undefined && bDate === undefined) return -1;
    if (aDate === undefined && bDate !== undefined) return 1;
    return a.index - b.index;
  }).map(item => item.record);
}

export function getDownloadStatus(record: DownloadRecord): string {
  switch (record.status) {
    case "downloading": return "Downloading " + Math.round(Math.min(1, Math.max(0, record.progress || 0)) * 100) + "%";
    case "queued": return "Queued";
    case "paused": return "Paused";
    case "error": return "Download failed";
    case "idle": return "Not started";
    default: return "Ready to play";
  }
}

export function buildDownloadRows(
  records: readonly DownloadRecord[],
  sort: DownloadSort,
  grouping: DownloadGrouping,
  library: Record<string, Podcast>,
) {
  if (sort === "manual" && grouping === "off") return { rows: records.map(record => ({ kind: "download" as const, key: "download:" + record.episodeId, record })), undatedCount: 0, hasMissingPublisher: false };
  const sorted = sortDownloads(records, sort);
  const rows: DownloadRow[] = [];
  const transfers = sorted.filter(record => record.status !== "done");
  const completed = sorted.filter(record => record.status === "done");
  const append = (bucket: string, list: DownloadRecord[]) => {
    if (grouping === "off") {
      rows.push(...list.map(record => ({ kind: "download" as const, key: "download:" + record.episodeId, record })));
      return;
    }
    const groups = new Map<string, { title: string; publisher?: string; records: DownloadRecord[] }>();
    for (const record of list) {
      const metadata = getPodcastMetadata(record, library);
      const publisherIdentity = metadata.publisher?.replace(/\s+/g, " ").toLocaleLowerCase();
      const key = grouping === "publisher" && publisherIdentity
        ? "publisher:" + publisherIdentity
        : "podcast:" + (record.podcastId || record.episodeId);
      let group = groups.get(key);
      if (!group) {
        group = {
          title: grouping === "publisher" && metadata.publisher ? metadata.publisher : metadata.title,
          publisher: grouping === "podcast" ? metadata.publisher : undefined,
          records: [],
        };
        groups.set(key, group);
      }
      group.records.push(record);
    }
    for (const [key, group] of groups) {
      const podcastCount = new Set(group.records.map(record => record.podcastId)).size;
      const count = group.records.length + (group.records.length === 1 ? " episode" : " episodes");
      const detail = grouping === "publisher" && key.startsWith("publisher:")
        ? podcastCount + (podcastCount === 1 ? " podcast · " : " podcasts · ") + count
        : group.publisher ? group.publisher + " · " + count : count;
      rows.push({ kind: "heading", key: bucket + ":" + key, title: group.title, detail, level: "group" });
      rows.push(...group.records.map(record => ({ kind: "download" as const, key: "download:" + record.episodeId, record })));
    }
  };
  if (transfers.length) {
    rows.push({ kind: "heading", key: "transfers", title: "Transfers", detail: "Active, queued, paused and failed downloads", level: "status" });
    append("transfers", transfers);
  }
  if (completed.length) {
    if (transfers.length) rows.push({ kind: "heading", key: "completed", title: "Ready to play", level: "status" });
    append("completed", completed);
  }
  return {
    rows,
    undatedCount: completed.filter(record => getDownloadDate(record) === undefined).length,
    hasMissingPublisher: grouping === "publisher" && sorted.some(record => !getPodcastMetadata(record, library).publisher),
  };
}

/** Parse real RSS/player duration metadata without deriving it from listening position. */
export function parseEpisodeDuration(value: unknown): number | undefined {
  if (typeof value === "number") return Number.isFinite(value) && value > 0 ? value : undefined;
  if (typeof value !== "string" || !value.trim()) return undefined;
  const raw = value.trim();
  if (/^\d+(?:\.\d+)?$/.test(raw)) { const seconds = Number(raw); return seconds > 0 && Number.isFinite(seconds) ? seconds : undefined; }
  const parts = raw.split(":");
  if ((parts.length !== 2 && parts.length !== 3) || parts.some(part => !/^\d+(?:\.\d+)?$/.test(part))) return undefined;
  const values = parts.map(Number);
  if (values.slice(1).some(part => part >= 60)) return undefined;
  const seconds = values.reduce((total, part) => total * 60 + part, 0);
  return Number.isFinite(seconds) && seconds > 0 ? seconds : undefined;
}
function publicationDate(value?: string): string | undefined {
  return typeof value === "string" && value.trim() && Number.isFinite(Date.parse(value)) ? value : undefined;
}
export function getDownloadedEpisodeMetadata(
  record: DownloadRecord, cachedEpisodes: readonly Episode[] = [],
  live?: { episodeId: string; podcastId: string; durationSeconds?: number; pubDate?: string },
  savedFullEpisodeDuration?: number,
) {
  const cached = cachedEpisodes.find(ep => ep.id === record.episodeId && ep.podcastId === record.podcastId);
  const matchingLive = live?.episodeId === record.episodeId && live.podcastId === record.podcastId ? live : undefined;
  return {
    pubDate: publicationDate(record.pubDate) ?? publicationDate(cached?.pubDate) ?? publicationDate(matchingLive?.pubDate),
    durationSeconds: parseEpisodeDuration(record.durationSeconds) ?? parseEpisodeDuration(record.duration) ??
      parseEpisodeDuration(cached?.durationSeconds) ?? parseEpisodeDuration(cached?.duration) ??
      parseEpisodeDuration(matchingLive?.durationSeconds) ?? parseEpisodeDuration(savedFullEpisodeDuration),
  };
}
export function formatEpisodeDateAndDuration(pubDate?: string, seconds?: number): string {
  const date = publicationDate(pubDate);
  const validDuration = parseEpisodeDuration(seconds);
  let duration = "";
  if (validDuration !== undefined) {
    const minutes = Math.floor(validDuration / 60), hours = Math.floor(minutes / 60), remainder = minutes % 60;
    duration = hours ? hours + " hr" + (remainder ? " " + remainder + " min" : "") : minutes ? minutes + " min" : "<1 min";
  }
  return [
    date ? new Date(date).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "",
    duration,
  ].filter(Boolean).join(" · ");
}
