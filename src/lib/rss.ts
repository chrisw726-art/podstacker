import { XMLParser } from "fast-xml-parser";
import { Episode } from "../types/podcast";

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_"
});

function asArray<T>(v: T | T[] | undefined): T[] {
  if (!v) return [];
  return Array.isArray(v) ? v : [v];
}

/** Keep a publisher webpage when supplied; never invent one from an enclosure/GUID. */
function episodePageUrl(links: unknown, audioUrl: string): string | undefined {
  for (const link of asArray<any>(links)) {
    if (link && typeof link === "object") {
      if (link["@_rel"] && link["@_rel"] !== "alternate") continue;
      if (link["@_type"] && !/^(?:text\/html|application\/xhtml\+xml)(?:;|$)/i.test(link["@_type"])) continue;
    }
    const value = typeof link === "string" ? link : link?.["@_href"] ?? link?.["#text"];
    if (typeof value === "string" && /^https?:\/\//i.test(value) && value !== audioUrl) return value;
  }
  return undefined;
}

function stableId(podcastId: string, guidOrUrl: string) {
  return `${podcastId}:${guidOrUrl}`.slice(0, 300);
}

function parseFeedDuration(value: unknown): number | undefined {
  if (typeof value !== "string" && typeof value !== "number") return undefined;
  const raw = String(value).trim();
  if (!/^\d+(?:\.\d+)?(?::\d+(?:\.\d+)?){0,2}$/.test(raw)) return undefined;
  const parts = raw.split(":").map(Number);
  if (parts.slice(1).some(part => part >= 60)) return undefined;
  const seconds = parts.reduce((total, part) => total * 60 + part, 0);
  return Number.isFinite(seconds) && seconds > 0 ? seconds : undefined;
}

export async function fetchEpisodesFromFeed(
  podcastId: string,
  feedUrl: string,
  signal?: AbortSignal,
): Promise<Episode[]> {
  const res = await fetch(feedUrl, signal ? { signal } : undefined);
  if (!res.ok) throw new Error("Failed to fetch feed");

  const xml = await res.text();
  const data = parser.parse(xml);

  const channel = data?.rss?.channel ?? data?.feed;
  const items = asArray<any>(channel?.item ?? channel?.entry);

  const episodes: Episode[] = [];

  for (const item of items) {
    const title =
      item?.title?.["#text"] ?? item?.title ?? "Untitled episode";

    const pubDate =
      item?.pubDate ?? item?.published ?? item?.updated;

    const description =
      item?.description?.["#text"] ??
      item?.description ??
      item?.summary?.["#text"] ??
      item?.summary;

    const enclosureUrl =
      item?.enclosure?.["@_url"] ?? item?.enclosure?.url;

    const linkUrl =
      item?.link?.["@_href"] ?? item?.link;

    const audioUrl = enclosureUrl || linkUrl;
    if (!audioUrl) continue;

    const guid =
      item?.guid?.["#text"] ?? item?.guid ?? audioUrl;

    const id = stableId(podcastId, String(guid));
    const rawDuration = item?.["itunes:duration"]?.["#text"] ?? item?.["itunes:duration"] ?? item?.duration;
    const durationSeconds = parseFeedDuration(rawDuration);

    episodes.push({
      id,
      podcastId,
      title: String(title),
      pubDate: pubDate ? String(pubDate) : undefined,
      description: description ? String(description) : undefined,
      audioUrl: String(audioUrl),
      episodeUrl: episodePageUrl(item?.link, String(audioUrl)),
      durationSeconds,
      duration: durationSeconds !== undefined ? String(rawDuration) : undefined
    });
  }

  return episodes;
}
