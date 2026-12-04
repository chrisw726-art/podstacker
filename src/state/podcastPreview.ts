import type { Podcast } from "../types/podcast";

// Navigation previews live in memory and never create a Library subscription.
const previews = new Map<string, Podcast>();
const MAX_PREVIEWS = 40;

export function rememberPodcastPreview(podcast: Podcast) {
  previews.delete(podcast.id);
  previews.set(podcast.id, podcast);
  if (previews.size > MAX_PREVIEWS) {
    const oldest = previews.keys().next().value;
    if (oldest !== undefined) previews.delete(oldest);
  }
}

export function getPodcastPreview(id: string): Podcast | undefined {
  return previews.get(id);
}
