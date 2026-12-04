export type DirectorySource = "apple" | "podcastindex";

export type Podcast = {
  id: string;
  title: string;
  publisher?: string;
  description?: string;
  language?: string;
  artworkUrl?: string;
  feedUrl: string;
  source: DirectorySource;
  artwork?: string;
  addedAt: number;
  autoDownload?: boolean;
  mediaKind?: "audiobook";
  lastRefreshed?: number;
  refreshCount?: number;
  lastEpisodeIds?: string[];
};

export type Episode = {
  mediaKind?: "audiobook";
  bookId?: string;
  chapterIndex?: number;
  id: string;
  podcastId: string;
  title: string;
  pubDate?: string;
  description?: string;
  audioUrl: string;
  episodeUrl?: string;
  durationSeconds?: number;
  duration?: string;
};

export type DownloadedEpisode = {
  episodeId: string;
  podcastId: string;
  localUri: string;
  downloadedAt: number;
};

/**
 * Pin = a timestamped moment that must be able to
 * survive missing downloads and recover its source.
 */
export type Pin = {
  /* -----------------
     Core identity
  ----------------- */

  id: string;
  createdAt: number;

  podcastId: string;
  episodeId: string;

  positionSeconds: number;
  endSeconds?: number;

  title: string;
  note: string;

  /** Optional additive storage metadata. Original episode timestamps stay above. */
  independentAudio?: {
    uri: string;
    durationSeconds: number;
    sizeBytes: number;
    createdAt: number;
  };
  extractionError?: string;

  /* -----------------
     Episode snapshot
     (self-describing)
  ----------------- */

  episodeTitle?: string;
  audioUrl?: string;
  episodeUrl?: string;
  pubDate?: string;
  durationSeconds?: number;
  duration?: string;
  episodeNumber?: number;
  episodeImage?: string;

  /* -----------------
     Podcast snapshot
  ----------------- */

  podcastTitle?: string;
  podcastArtwork?: string;
  feedUrl?: string;
  source?: "apple" | "podcastindex";
};
