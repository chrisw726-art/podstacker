import type { Audiobook, AudiobookChapter } from "../types/audiobook";
import type { Episode, Pin, Podcast } from "../types/podcast";
import type { AudiobookProgress } from "../state/audiobookDownloads";
import { getAudiobookPlaybackUri } from "../state/audiobookDownloads";

export function audiobookPodcast(book: Audiobook): Podcast {
  return { id: "librivox:book:" + book.id, title: book.title, publisher: book.authors.join(", "), artworkUrl: book.coverUrl,
    feedUrl: book.rssUrl || book.url, source: "apple", mediaKind: "audiobook", addedAt: 0 };
}
export function audiobookEpisode(book: Audiobook, chapter: AudiobookChapter): Episode {
  return { id: chapter.id, podcastId: "librivox:book:" + book.id, title: chapter.title, audioUrl: chapter.audioUrl,
    description: book.description, durationSeconds: chapter.durationSeconds, mediaKind: "audiobook", bookId: book.id, chapterIndex: chapter.index };
}
type BookPlayer = {
  episode: Episode | null; pin: Pin | null; playing: boolean;
  pause(): Promise<void>; resume(): Promise<void>;
  playAudiobook(podcast: Podcast, episode: Episode, uri: string, chapters: Array<{podcast: Podcast; episode: Episode; uri: string; resolveUri?: () => Promise<string>}>): Promise<void>;
};
export async function playAudiobookChapter(player: BookPlayer, book: Audiobook, chapter: AudiobookChapter) {
  if (chapter.bookId !== book.id || !book.chapters.some(item => item.id === chapter.id)) throw new Error("This chapter does not belong to the selected book.");
  if (!player.pin && player.episode?.mediaKind === "audiobook" && player.episode.id === chapter.id) {
    if (player.playing) await player.pause(); else await player.resume();
    return;
  }
  const podcast = audiobookPodcast(book);
  const queue = book.chapters.map(item => ({ podcast, episode: audiobookEpisode(book, item), uri: item.audioUrl, resolveUri: () => getAudiobookPlaybackUri(item) }));
  await player.playAudiobook(podcast, audiobookEpisode(book, chapter), chapter.audioUrl, queue);
}
export function chooseResumeChapter(book: Audiobook, progress: AudiobookProgress, downloadedOnly?: ReadonlySet<string>): AudiobookChapter | undefined {
  const allowed = book.chapters.filter(chapter => !downloadedOnly || downloadedOnly.has(chapter.id));
  const latest = allowed.filter(chapter => progress[chapter.id]).sort((a,b) => (progress[b.id].updatedAt || 0) - (progress[a.id].updatedAt || 0))[0];
  if (!latest) return allowed[0];
  const saved = progress[latest.id], total = saved.durationSeconds || latest.durationSeconds || 0;
  if (total > 0 && saved.positionSeconds >= total - 1) return allowed.find(chapter => chapter.index > latest.index) ?? allowed[0];
  return latest;
}
export function formatBookDuration(seconds?: number): string | undefined {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return undefined;
  const hours = Math.floor(seconds / 3600), minutes = Math.floor(seconds % 3600 / 60);
  return hours ? hours + " hr" + (minutes ? " " + minutes + " min" : "") : minutes ? minutes + " min" : "<1 min";
}
export function chapterProgress(chapter: AudiobookChapter, progress: AudiobookProgress, live?: {episode: Episode | null; pin: Pin | null;positionSeconds:number;durationSeconds:number}) {
  const current = !live?.pin && live?.episode?.id === chapter.id && live.episode.mediaKind === "audiobook";
  const saved = progress[chapter.id];
  const duration = current ? live.durationSeconds : saved?.durationSeconds || chapter.durationSeconds || 0;
  const position = current ? live.positionSeconds : saved?.positionSeconds || 0;
  return { position, duration, ratio: duration > 0 ? Math.max(0, Math.min(1, position / duration)) : 0 };
}
