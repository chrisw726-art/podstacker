export type AudiobookChapter = {
  /** Stable source-specific ID, isolated from podcast episode IDs. */
  id: string;
  bookId: string;
  index: number;
  title: string;
  audioUrl: string;
  durationSeconds?: number;
  narrator?: string;
};

export type Audiobook = {
  id: string;
  source: "librivox";
  title: string;
  authors: string[];
  narrators: string[];
  description?: string;
  language?: string;
  coverUrl?: string;
  durationSeconds?: number;
  chapterCount?: number;
  chapters: AudiobookChapter[];
  genres: Array<{ id: string; name: string }>;
  url: string;
  rssUrl?: string;
  archiveId?: string;
};
