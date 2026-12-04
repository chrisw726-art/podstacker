import type { Episode, Pin } from "../types/podcast";

function validDate(value: unknown): string | undefined {
  if (typeof value !== "string" || !value.trim()) return undefined;
  const date = value.trim();
  return Number.isFinite(Date.parse(date)) ? date : undefined;
}

/** Resolve display metadata only. Never mutate the saved pin or episode. */
export function getPinPublicationDate(pin: Pin, episodes: Episode[]): string | undefined {
  const episode = episodes.find(
    item => item.podcastId === pin.podcastId && item.id === pin.episodeId
  );
  return validDate(pin.pubDate) ?? validDate(episode?.pubDate);
}
