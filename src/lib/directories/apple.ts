import type { Podcast } from "../../types/podcast";

type AppleSearchOptions = { country?: string; limit?: number; signal?: AbortSignal };

export function appleString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

export function normalizeApplePodcast(record: unknown): Podcast | undefined {
  if (!record || typeof record !== "object") return undefined;
  const item = record as Record<string, unknown>;
  const feedUrl = appleString(item.feedUrl);
  if (!feedUrl) return undefined;
  return {
    id: "apple:" + (item.collectionId ?? item.trackId ?? feedUrl),
    title: appleString(item.collectionName) ?? appleString(item.trackName) ?? "Unknown",
    publisher: appleString(item.artistName) ?? appleString(item.collectionArtistName),
    artworkUrl: appleString(item.artworkUrl600) ?? appleString(item.artworkUrl100),
    description: appleString(item.description),
    language: appleString(item.language),
    feedUrl,
    source: "apple",
    addedAt: Date.now(),
  };
}

export async function searchApplePodcasts(term: string, options: AppleSearchOptions = {}): Promise<Podcast[]> {
  const query = encodeURIComponent(term.trim());
  const country = options.country ? "&country=" + encodeURIComponent(options.country) + "&entity=podcast" : "";
  const url = "https://itunes.apple.com/search?media=podcast&term=" + query + "&limit=" + (options.limit ?? 25) + country;
  const response = await fetch(url, options.signal ? { signal: options.signal } : undefined);
  if (!response.ok) throw new Error("Apple search failed");

  const data = await response.json();
  const records: unknown[] = Array.isArray(data?.results) ? data.results : [];
  return records.map(normalizeApplePodcast).filter((podcast): podcast is Podcast => Boolean(podcast));
}
