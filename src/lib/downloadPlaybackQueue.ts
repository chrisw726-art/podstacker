import * as FS from "expo-file-system/legacy";
import { getAllDownloads, getPlaybackUri, isEpisodeDownloaded } from "../state/downloads";
import { getListPreferences } from "../state/listPreferences";
import { readJson, KEYS } from "./storage";
import { applyListOrder } from "./listOrder";
import { buildDownloadRows, getDownloadedEpisodeMetadata } from "./downloadPresentation";
import type { Episode, Podcast } from "../types/podcast";
import type { PodcastQueueItem } from "../state/playbackController";

/** Read the CURRENT saved display order; never initiate a transfer or mutate records. */
export async function getPodcastDownloadQueue(): Promise<PodcastQueueItem[]> {
  const [preferences, library, episodes] = await Promise.all([
    getListPreferences("downloads"),
    readJson<Record<string, Podcast>>(KEYS.LIBRARY, {}),
    readJson<Record<string, Episode[]>>(KEYS.EPISODES, {}),
  ]);
  const records = Object.values(getAllDownloads()).filter(record => record.status === "done" && isEpisodeDownloaded(record.episodeId));
  const ordered = preferences.sort === "manual" ? applyListOrder(records, preferences.order, item => item.episodeId) : records;
  const rows = buildDownloadRows(ordered, preferences.sort, preferences.grouping, library).rows;
  const items = await Promise.all(rows.map(async row => {
    if (row.kind !== "download") return undefined;
    const record = row.record;
    const uri = getPlaybackUri(record.episodeId, record.audioUrl);
    if (!uri.startsWith("file:")) return undefined;
    try { if (!(await FS.getInfoAsync(uri)).exists) return undefined; } catch { return undefined; }
    if (!isEpisodeDownloaded(record.episodeId) || getAllDownloads()[record.episodeId] !== record) return undefined;
    const metadata = getDownloadedEpisodeMetadata(record, episodes[record.podcastId] ?? []);
    const podcast: Podcast = library[record.podcastId] ?? {
      id: record.podcastId, title: record.podcastTitle || "Podcast", publisher: record.podcastPublisher,
      artworkUrl: record.podcastArtwork, feedUrl: record.podcastFeedUrl ?? "",
      source: record.podcastSource ?? "apple", language: record.podcastLanguage, addedAt: 0,
    };
    const episode: Episode = {
      id: record.episodeId, podcastId: record.podcastId, title: record.episodeTitle, audioUrl: record.audioUrl,
      pubDate: metadata.pubDate, durationSeconds: metadata.durationSeconds, duration: record.duration, episodeUrl: record.episodeUrl,
    };
    const item: PodcastQueueItem = {
      podcast, episode, uri,
      resolveUri: async () => {
        const available = () => isEpisodeDownloaded(record.episodeId) && getAllDownloads()[record.episodeId] === record;
        if (!available()) throw new Error("Downloaded episode is no longer available.");
        const info = await FS.getInfoAsync(uri);
        if (!info.exists || !available()) throw new Error("Downloaded episode is no longer available.");
        return uri; // Never silently switch an automatic local queue to streaming.
      },
    };
    return item;
  }));
  return items.filter((item): item is PodcastQueueItem => !!item);
}
