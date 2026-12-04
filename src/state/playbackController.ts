import type { Episode, Pin, Podcast } from "../types/podcast";

export type MediaCommand = "play" | "pause" | "next" | "previous";
export type PodcastQueueItem = { podcast: Podcast; episode: Episode; uri: string; resolveUri?: () => Promise<string> };
export type PodcastQueuePolicy = { list(): Promise<PodcastQueueItem[]>; shouldContinue?(): Promise<boolean> };
export type Clip = { start: number; end: number; pin: Pin; independent?: boolean };
export type QueueItem = { podcast: Podcast; episode: Episode; uri: string; pin: Pin; resolveSource?: () => Promise<{ pin: Pin; uri: string }> };
export type ChapterQueueItem = { podcast: Podcast; episode: Episode; uri: string; resolveUri?: () => Promise<string> };
export type PlaybackStatus = {
  loaded: boolean;
  playing: boolean;
  position: number;
  duration: number;
  finished: boolean;
};
export interface AudioPort {
  load(): void;
  reuseSource?(uri: string): void;
  prepareHandoff?(): void;
  subscribe(listener: (status: PlaybackStatus) => void): () => void;
  subscribeCommands?(listener: (command: MediaCommand) => void): () => void;
  status(): PlaybackStatus;
  play(): void;
  pause(): void;
  seek(seconds: number): Promise<void>;
  controls(podcast: Podcast, episode: Episode, pin: Pin | null): void;
  dispose(): void;
}
export interface AudioFactory {
  configure(): Promise<void>;
  create(uri: string, clip: Clip | null): AudioPort;
}
export interface PlaybackStorage {
  readJson<T>(key: string, fallback: T): Promise<T>;
  writeJson<T>(key: string, value: T): Promise<void>;
}
export type PlayerState = {
  podcast: Podcast | null;
  episode: Episode | null;
  pin: Pin | null;
  playing: boolean;
  positionSeconds: number;
  durationSeconds: number;
};
export type CompletionPolicy = {
  shouldDelete: (episodeId: string) => Promise<boolean>;
  deleteDownload: (episodeId: string) => Promise<void>;
};
type Session = {
  id: number;
  audio: AudioPort;
  podcast: Podcast;
  episode: Episode;
  clip: Clip | null;
  ready: boolean;
  finishNotified: boolean;
  cleanupEligible: boolean;
  completed: boolean;
  seeking: boolean;
  resumeAfterSeek: boolean;
  operation: number;
  position: number;
  duration: number;
  unsubscribe: () => void;
  cancelLoad: () => void;
  unsubscribeCommands: () => void;
  navigationOperation?: number;
};
const EPISODE_KEY = "podstacker.playback.v1";
export const AUDIOBOOK_PROGRESS_KEY = "podstacker.audiobooks.playback.v1";
const progressKey = (episode: Episode) => episode.mediaKind === "audiobook" ? AUDIOBOOK_PROGRESS_KEY : EPISODE_KEY;
const PIN_KEY = "PIN_PLAYBACK";
type EpisodeProgress = { positionSeconds: number; durationSeconds: number; updatedAt: number };
const emptyState = (): PlayerState => ({
  podcast: null, episode: null, pin: null, playing: false,
  positionSeconds: 0, durationSeconds: 0,
});
const finite = (value: number) => Number.isFinite(value) ? Math.max(0, value) : 0;

/** Application-runtime audio authority; UI providers only subscribe. One active native player at a time. */
export class PlaybackController {
  private state = emptyState();
  private listeners = new Set<() => void>();
  private generation = 0;
  private requestedEpisodeId: string | null = null;
  private session: Session | null = null;
  private queue: QueueItem[] = [];
  private pendingPinSource: { episodeId: string; cancelled: boolean } | null = null;
  private chapterQueue: ChapterQueueItem[] = [];
  private podcastQueueActive = false;
  private podcastRun = 0;
  private consumedPodcasts = new Set<string>();
  private autoplay = false;
  private intentVersion = 0;
  private configured: Promise<void> | null = null;
  private writes: Promise<void> = Promise.resolve();

  constructor(private factory: AudioFactory, private storage: PlaybackStorage, private completion?: CompletionPolicy, private podcasts?: PodcastQueuePolicy) {}

  getSnapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  private update(patch: Partial<PlayerState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach(listener => listener());
  }
  private current(session: Session) {
    return this.session === session && this.generation === session.id;
  }
  private write(operation: () => Promise<void>) {
    const task = this.writes.then(operation);
    this.writes = task.catch(error => console.warn("Playback progress could not be saved", error));
    return task;
  }
  private persist(session: Session) {
    if (!session.ready || session.completed || session.duration <= 0) return;
    const position = session.position;
    const duration = session.duration;
    const clip = session.clip;
    const episodeId = session.episode.id;
    const key = progressKey(session.episode);
    void this.write(async () => {
      if (clip) {
        const map = await this.storage.readJson<Record<string, number>>(PIN_KEY, {});
        map[clip.pin.id] = position;
        await this.storage.writeJson(PIN_KEY, map);
      } else {
        const map = await this.storage.readJson<Record<string, EpisodeProgress>>(key, {});
        map[episodeId] = { positionSeconds: position, durationSeconds: duration, updatedAt: Date.now() };
        await this.storage.writeJson(key, map);
      }
    }).catch(() => {});
  }
  private detach() {
    const previous = this.session;
    this.session = null;
    if (!previous) return;
    const errors: unknown[] = [];
    for (const cleanup of [
      () => {
        // Retain the last delivered position if native status is already unavailable.
        if (previous.ready && !previous.completed) {
          const status = previous.audio.status();
          previous.position = Math.min(previous.duration, finite(status.position));
        }
      },
      () => this.persist(previous),
      () => previous.cancelLoad(),
      () => previous.unsubscribe(),
      () => previous.unsubscribeCommands(),
      () => previous.audio.dispose(),
    ]) {
      try { cleanup(); } catch (error) { errors.push(error); }
    }
    if (errors.length) throw errors[0];
  }

  private async begin(podcast: Podcast, episode: Episode, uri: string | (() => Promise<string>), clip: Clip | null, options?: { restartCompletedPodcast?: boolean; autoplay?: boolean; automaticPodcast?: boolean }): Promise<Session | undefined> {
    const previous = this.session;
    const reusable = previous && !previous.clip && !clip && previous.episode.mediaKind !== "audiobook" && episode.mediaKind !== "audiobook" && previous.audio.reuseSource ? previous : null;
    const id = ++this.generation;
    this.requestedEpisodeId = episode.id;
    this.autoplay = options?.autoplay ?? true;
    try {
      if (reusable) {
        // Keep ownership reachable while URI/progress lookups are pending. A newer
        // request or release can still reuse/dispose this exact native player.
        if (reusable.ready && !reusable.completed) {
          const status = reusable.audio.status();
          reusable.position = Math.min(reusable.duration || Infinity, finite(status.position));
        }
        this.persist(reusable);
        reusable.ready = false; // Resume may arm the pending request, never replay its outgoing source.
        reusable.cancelLoad();
        reusable.unsubscribe();
        reusable.unsubscribeCommands();
        if (reusable.audio.prepareHandoff) reusable.audio.prepareHandoff();
        else reusable.audio.pause();
        // Keep user Pause/Play intent live while source resolution is pending.
        // Native direct Play is gated until the replacement seek has completed.
        reusable.unsubscribeCommands = reusable.audio.subscribeCommands?.(command => {
          if (this.generation !== id || this.session !== reusable) return;
          if (command !== "play" && command !== "pause") return;
          void (command === "play" ? this.resume() : this.pause()).catch(error => console.warn("Pending media command could not be completed", error));
        }) ?? (() => {});
      } else {
        this.detach();
      }
      // Never expose an outgoing episode/pin as the owner of a pending source.
      this.update(emptyState());
      await this.writes;
      if (id !== this.generation) return;
      if (!this.configured) {
        this.configured = this.factory.configure().catch(error => {
          this.configured = null;
          throw error;
        });
      }
      await this.configured;
      if (id !== this.generation) return;
      let saved = 0;
      if (clip) {
        const map = await this.storage.readJson<Record<string, number>>(PIN_KEY, {});
        saved = finite(map[clip.pin.id] ?? 0);
        if (saved >= clip.end - clip.start) saved = 0;
      } else {
        const map = await this.storage.readJson<Record<string, EpisodeProgress>>(progressKey(episode), {});
        const previous = map[episode.id];
        saved = finite(previous?.positionSeconds ?? 0);
        if (options?.restartCompletedPodcast && this.fullyListened(previous)) saved = 0;
      }
      if (id !== this.generation) return;
      const resolvedUri = typeof uri === "function" ? await uri() : uri;
      if (id !== this.generation) return;
      const audio = reusable?.audio ?? this.factory.create(resolvedUri, clip);
      // The adapter arms the new source revision before subscriptions are installed.
      // Non-null replacement happens in load(), without clearing the media session.
      if (reusable) { reusable.unsubscribeCommands(); audio.reuseSource!(resolvedUri); }
      const session: Session = {
        id, audio, podcast, episode, clip, ready: false, finishNotified: false, cleanupEligible: true, completed: false, seeking: false, resumeAfterSeek: false, operation: 0,
        position: 0, duration: clip ? clip.end - clip.start : 0,
        unsubscribe: () => {}, cancelLoad: () => {}, unsubscribeCommands: () => {},
      };
      this.session = session;
      session.unsubscribeCommands = audio.subscribeCommands?.(command => {
        if (!this.current(session)) return;
        const action = command === "play" ? this.resume() : command === "pause" ? this.pause() : command === "next" ? this.nextMedia() : this.previousMedia();
        void action.catch(error => console.warn("Media command could not be completed", error));
      }) ?? (() => {});
      // Start the media foreground service before network loading can outlive the visible activity.
      audio.controls(podcast, episode, clip?.pin ?? null);
      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error("Audio did not load within 30 seconds")), 30000);
        const loaded = () => { clearTimeout(timeout); resolve(); };
        session.cancelLoad = loaded;
        session.unsubscribe = audio.subscribe(status => {
          if (!this.current(session)) return;
          if (status.loaded && !session.ready) loaded();
          if (session.ready) this.onStatus(session, status);
        });
        audio.load();
        if (audio.status().loaded) loaded();
      });
      if (!this.current(session)) return;
      const loadedStatus = audio.status();
      session.duration = clip ? clip.end - clip.start : finite(loadedStatus.duration);
      saved = session.duration > 0 ? Math.min(saved, session.duration) : saved;
      if (episode.mediaKind === "audiobook" && session.duration > 0 && saved >= session.duration - 0.05) saved = 0;
      // Ignore initial zero-position events until the saved seek has completed.
      await audio.seek(saved);
      if (!this.current(session)) return;
      session.position = saved;
      session.ready = true;
      this.update({
        podcast, episode, pin: clip?.pin ?? null, playing: false,
        positionSeconds: saved, durationSeconds: session.duration,
      });
      if (options?.automaticPodcast && this.autoplay) {
        const intentVersion = this.intentVersion;
        const continuePlaying = await this.shouldContinuePodcasts();
        if (!this.current(session)) return;
        if (!continuePlaying && intentVersion === this.intentVersion) this.autoplay = false;
      }
      // Always use current user intent; Pause during any preceding await wins.
      if (this.autoplay) {
        audio.play();
        this.update({ playing: true });
      }
      return session;
    } catch (error) {
      if (id !== this.generation) return;
      try {
        this.detach();
      } catch (cleanupError) {
        console.warn("Playback cleanup could not be completed", cleanupError);
      }
      this.update(emptyState());
      throw error;
    }
  }

  private onStatus(session: Session, status: PlaybackStatus) {
    if (!status.loaded || !this.current(session) || session.seeking) return;
    const duration = session.clip ? session.clip.end - session.clip.start : finite(status.duration);
    session.duration = duration;
    session.position = Math.min(duration || Infinity, finite(status.position));
    if (!session.clip && status.playing && session.position < duration - 0.5) { session.finishNotified = false; session.cleanupEligible = true; }
    // Native media controls may replay a finished bounded clip.
    if (session.completed && status.playing && session.position < duration - 0.05) {
      session.completed = false;
      ++session.operation;
    }
    if (session.completed) {
      if (status.playing) session.audio.pause();
      return;
    }
    this.update({
      positionSeconds: session.position, durationSeconds: duration, playing: status.playing,
    });
    if (session.clip && (status.finished || session.position >= duration)) {
      void this.completeClip(session).catch(error => console.warn("Pin playback failed", error));
      return;
    }
    this.persist(session);
    // Media3 STATE_ENDED is authoritative. Container duration estimates can exceed
    // the last decoded position, so a 50ms position test can suppress completion forever.
    // Explicit seeks are still fenced by seeking/cleanupEligible and session identity.
    if (!session.clip && !session.navigationOperation && status.finished && duration > 0 && session.cleanupEligible && !session.finishNotified) {
      session.finishNotified = true;
      if (session.episode.mediaKind === "audiobook") {
        void this.completeChapter(session).catch(error => console.warn("Next audiobook chapter could not be played", error));
      } else {
        void this.completeEpisode(session).catch(error => console.warn("Podcast continuation stopped", error));
      }
    }
  }

  private async completeChapter(session: Session) {
    if (!this.current(session) || session.clip || session.episode.mediaKind !== "audiobook" || session.completed) return;
    const operation = session.operation;
    session.position = session.duration;
    this.persist(session);
    session.completed = true;
    session.audio.pause();
    this.update({ playing: false, positionSeconds: session.duration });
    const valid = () => this.current(session) && session.operation === operation && session.completed && this.autoplay && session.cleanupEligible;
    await this.writes;
    if (!valid()) return;
    const index = this.chapterQueue.findIndex(item => item.episode.id === session.episode.id);
    const next = index >= 0 ? this.chapterQueue[index + 1] : undefined;
    if (next) await this.begin(next.podcast, next.episode, next.resolveUri ?? next.uri, null);
  }

  private async resolvePodcastQueueUri(item: PodcastQueueItem): Promise<string> {
    if (item.resolveUri) return item.resolveUri();
    // Keep older/custom policies safe too: revalidate membership at source-open
    // time, after begin() has claimed the pending episode and generation guard.
    const latest = (await this.podcasts?.list())?.find(candidate =>
      candidate.episode.id === item.episode.id && candidate.episode.podcastId === item.episode.podcastId);
    if (!latest || latest.uri !== item.uri || !latest.uri.startsWith("file:")) {
      throw new Error("Downloaded episode is no longer available.");
    }
    return latest.resolveUri ? latest.resolveUri() : latest.uri;
  }
  private fullyListened(saved?: EpisodeProgress) {
    return !!saved && finite(saved.durationSeconds) > 0 && finite(saved.positionSeconds) >= finite(saved.durationSeconds) - 0.05;
  }
  private stopPodcastQueue() {
    ++this.podcastRun;
    this.podcastQueueActive = false;
    this.consumedPodcasts.clear();
  }
  private async shouldContinuePodcasts(): Promise<boolean> {
    return this.podcasts?.shouldContinue ? this.podcasts.shouldContinue() : true;
  }

  private async completeEpisode(session: Session) {
    if (!this.current(session) || session.completed || session.clip || session.episode.mediaKind === "audiobook") return;
    const operation = session.operation, run = this.podcastRun;
    session.position = session.duration;
    this.persist(session);
    session.completed = true;
    this.consumedPodcasts.add(session.episode.id);
    session.audio.pause();
    this.update({ playing: false, positionSeconds: session.duration });
    const valid = () => this.current(session) && session.operation === operation && session.completed && this.autoplay && session.cleanupEligible && this.podcastRun === run;
    await this.writes;
    if (!valid()) return;

    const continuationAllowed = this.podcastQueueActive && !!this.podcasts && await this.shouldContinuePodcasts();
    if (!valid()) return;
    // Capture the remaining IDs BEFORE auto-delete removes the current order anchor.
    let remaining: Set<string> | undefined;
    if (continuationAllowed && this.podcasts) {
      const queue = await this.podcasts.list();
      if (!valid()) return;
      const index = queue.findIndex(item => item.episode.id === session.episode.id);
      if (index >= 0) remaining = new Set(queue.slice(index + 1).map(item => item.episode.id));
    }
    const shouldDelete = this.completion ? await this.completion.shouldDelete(session.episode.id) : false;
    if (!valid()) return;
    if (shouldDelete && this.completion) {
      if (continuationAllowed && remaining?.size && this.podcasts && session.audio.reuseSource) {
        const queue = await this.podcasts.list();
        if (!valid()) return;
        const saved = await this.storage.readJson<Record<string, EpisodeProgress>>(EPISODE_KEY, {});
        if (!valid()) return;
        const next = queue.find(item => remaining!.has(item.episode.id) && !this.consumedPodcasts.has(item.episode.id) && !this.fullyListened(saved[item.episode.id]));
        const continueNow = next && await this.shouldContinuePodcasts();
        if (!valid()) return;
        if (next && continueNow) {
          // Swap/load/seek on the SAME owner first. On failure or cancellation,
          // preserve the completed download so it remains available for retry.
          const replacement = await this.begin(next.podcast, next.episode, () => this.resolvePodcastQueueUri(next), null, {automaticPodcast: true});
          if (!replacement?.ready || !this.current(replacement) || replacement.episode.id === session.episode.id) return;
          const deleteStillEnabled = await this.completion.shouldDelete(session.episode.id);
          if (!this.current(replacement) || replacement.episode.id === session.episode.id || !deleteStillEnabled) return;
          // The replacement is loaded at its own resume position. Deleting only
          // the outgoing file cannot release the current replacement owner.
          await this.write(() => this.completion!.deleteDownload(session.episode.id));
          return;
        }
      }
      // Ports without safe reuse, disabled continuation, or an exhausted queue
      // still detach the sole audio owner before deleting its current file.
      const generation = ++this.generation;
      this.requestedEpisodeId = null;
      this.detach(); this.update(emptyState());
      await this.write(() => this.completion!.deleteDownload(session.episode.id));
      const eligible = () => this.generation === generation && this.podcastRun === run && this.podcastQueueActive && this.autoplay;
      if (!eligible() || !remaining?.size || !this.podcasts) return;
      const queue = await this.podcasts.list();
      if (!eligible()) return;
      const saved = await this.storage.readJson<Record<string, EpisodeProgress>>(EPISODE_KEY, {});
      if (!eligible()) return;
      const next = queue.find(item => remaining!.has(item.episode.id) && !this.consumedPodcasts.has(item.episode.id) && !this.fullyListened(saved[item.episode.id]));
      const continueNow = next && await this.shouldContinuePodcasts();
      if (!eligible()) return;
      if (next && continueNow) await this.begin(next.podcast, next.episode, () => this.resolvePodcastQueueUri(next), null, {automaticPodcast: true});
      return;
    }
    if (!continuationAllowed || !this.podcastQueueActive || !this.podcasts) return;
    const queue = await this.podcasts.list();
    if (!valid()) return;
    const saved = await this.storage.readJson<Record<string, EpisodeProgress>>(EPISODE_KEY, {});
    if (!valid()) return;
    // With auto-delete off, the current anchor still exists: honor the latest
    // order, including items moved from before the anchor during async lookup.
    const currentIndex = queue.findIndex(item => item.episode.id === session.episode.id);
    const next = currentIndex < 0 ? undefined : queue.slice(currentIndex + 1).find(item => !this.consumedPodcasts.has(item.episode.id) && !this.fullyListened(saved[item.episode.id]));
    const continueNow = next && await this.shouldContinuePodcasts();
    if (!valid()) return;
    if (next && continueNow) await this.begin(next.podcast, next.episode, () => this.resolvePodcastQueueUri(next), null, {automaticPodcast: true});
  }

  private async adjacentPodcast(direction: 1 | -1, autoplay?: boolean) {
    const session = this.session;
    if (!session || session.clip || session.episode.mediaKind === "audiobook" || !this.podcasts) return;
    const operation = ++session.operation, run = this.podcastRun, shouldPlay = autoplay ?? this.autoplay;
    session.navigationOperation = operation;
    try {
      const queue = await this.podcasts.list();
      if (!this.current(session) || session.operation !== operation || this.podcastRun !== run) return;
      const index = queue.findIndex(item => item.episode.id === session.episode.id);
      const next = index >= 0 ? queue[index + direction] : undefined;
      if (!next) return;
      this.podcastQueueActive = true;
      this.consumedPodcasts.delete(next.episode.id);
      await this.begin(next.podcast, next.episode, () => this.resolvePodcastQueueUri(next), null, { restartCompletedPodcast: true, autoplay: shouldPlay });
    } finally {
      if (session.navigationOperation === operation) delete session.navigationOperation;
      if (this.current(session) && session.operation === operation && !session.completed) this.onStatus(session, session.audio.status());
    }
  }
  /** Shared next-item command for on-screen and hardware/notification controls. */
  nextMedia = async (options?: { autoplay?: boolean }) => {
    const session = this.session;
    if (!session) return;
    if (session.clip) return this.nextPin();
    if (session.episode.mediaKind === "audiobook") return this.nextChapter();
    return this.adjacentPodcast(1, options?.autoplay);
  };
  /** Explicit on-screen Previous selects the previous Downloads item immediately. */
  previousEpisode = async () => {
    await this.adjacentPodcast(-1, true);
  };
  previousMedia = async () => {
    const session = this.session;
    if (!session?.ready) return;
    if (session.audio.status().position > 3) {
      if (session.completed) await this.resume();
      else await this.seekTo(0);
      return;
    }
    if (session.clip) {
      const index = this.queue.findIndex(item => item.pin.id === session.clip!.pin.id);
      const previous = index > 0 ? this.queue[index - 1] : undefined;
      if (previous) await this.navigatePin(previous);
      else await this.seekTo(0);
      return;
    }
    if (session.episode.mediaKind === "audiobook") {
      const index = this.chapterQueue.findIndex(item => item.episode.id === session.episode.id);
      const previous = index > 0 ? this.chapterQueue[index - 1] : undefined;
      if (previous) await this.begin(previous.podcast, previous.episode, previous.resolveUri ?? previous.uri, null);
      else await this.seekTo(0);
      return;
    }
    return this.adjacentPodcast(-1);
  };

  private async activateQueuedPin(item: QueueItem, valid: () => boolean) {
    const request = { episodeId: item.episode.id, cancelled: false };
    this.pendingPinSource = request;
    try {
      const source = item.resolveSource ? await item.resolveSource() : { pin: item.pin, uri: item.uri };
      if (request.cancelled || !valid()) return;
      if (!source.uri || source.pin.id !== item.pin.id || source.pin.podcastId !== item.pin.podcastId || source.pin.episodeId !== item.pin.episodeId) {
        throw new Error("This queued Pin is no longer available. Recover its audio from Pins.");
      }
      await this.playPin(item.podcast, item.episode, source.uri, source.pin);
    } finally {
      if (this.pendingPinSource === request) this.pendingPinSource = null;
    }
  }

  private async navigatePin(item: QueueItem) {
    const session = this.session;
    if (!session?.clip) return;
    const operation = ++session.operation, intent = this.intentVersion;
    session.navigationOperation = operation;
    try {
      await this.activateQueuedPin(item, () => this.current(session) && session.operation === operation && this.intentVersion === intent);
    } finally {
      if (session.navigationOperation === operation) delete session.navigationOperation;
    }
  }

  private async completeClip(session: Session) {
    if (!this.current(session) || session.completed || !session.clip) return;
    session.completed = true;
    const operation = session.operation, intent = this.intentVersion;
    const navigationPending = session.navigationOperation === operation;
    session.audio.pause();
    session.position = session.duration;
    this.update({ playing: false, positionSeconds: session.duration });
    // Ordered after all prior saves; the existing resume-storage policy is preserved.
    await this.write(async () => {
      const map = await this.storage.readJson<Record<string, number>>(PIN_KEY, {});
      delete map[session.clip!.pin.id];
      await this.storage.writeJson(PIN_KEY, map);
    });
    const valid = () => this.current(session) && session.operation === operation && this.intentVersion === intent && session.completed && this.autoplay;
    if (navigationPending || !valid()) return;
    const index = this.queue.findIndex(item => item.pin.id === session.clip!.pin.id);
    const next = index >= 0 ? this.queue[index + 1] : undefined;
    if (next) await this.activateQueuedPin(next, valid);
    // Keep the final clip identity: Resume can never escape into full-episode mode.
  }

  play = async (podcast: Podcast, episode: Episode, uri: string) => {
    this.queue = [];
    this.chapterQueue = [];
    this.stopPodcastQueue();
    this.podcastQueueActive = episode.mediaKind !== "audiobook" && uri.startsWith("file:");
    await this.begin(podcast, episode, uri, null, { restartCompletedPodcast: episode.mediaKind !== "audiobook" });
  };
  playAudiobook = async (podcast: Podcast, episode: Episode, uri: string, chapters: ChapterQueueItem[]) => {
    if (episode.mediaKind !== "audiobook" || !episode.bookId) throw new Error("Audiobook chapter metadata is required.");
    this.stopPodcastQueue();
    this.queue = [];
    const seen = new Set<string>();
    this.chapterQueue = chapters.filter(item => {
      if (item.episode.mediaKind !== "audiobook" || item.episode.bookId !== episode.bookId || seen.has(item.episode.id)) return false;
      seen.add(item.episode.id); return true;
    }).map(item => ({ ...item }));
    const selected = this.chapterQueue.find(item => item.episode.id === episode.id);
    await this.begin(podcast, episode, selected?.resolveUri ?? uri, null);
  };
  nextChapter = async () => {
    const episode = this.session?.episode;
    if (episode?.mediaKind !== "audiobook") return;
    const index = this.chapterQueue.findIndex(item => item.episode.id === episode.id);
    const next = index >= 0 ? this.chapterQueue[index + 1] : undefined;
    if (next) await this.begin(next.podcast, next.episode, next.resolveUri ?? next.uri, null);
  };
  playPin = async (podcast: Podcast, episode: Episode, uri: string, pin: Pin) => {
    if (episode.mediaKind === "audiobook") return;
    this.chapterQueue = [];
    const start = Number(pin.positionSeconds);
    const end = Number(pin.endSeconds ?? start);
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) return;
    this.stopPodcastQueue();
    // An extracted file starts at zero. Keep the original Pin unchanged for
    // reference metadata and use the same clip-relative progress key/authority.
    const independent = pin.independentAudio;
    if (independent && uri === independent.uri) {
      const duration = Math.min(end - start, independent.durationSeconds);
      if (!independent.uri.startsWith("file:") || !Number.isFinite(duration) || duration <= 0) {
        throw new Error("This Pin's independent audio is unavailable. Recover or save the clip again.");
      }
      await this.begin(podcast, episode, uri, { start: 0, end: duration, pin, independent: true });
    } else await this.begin(podcast, episode, uri, { start, end, pin });
  };
  setPinQueue = (items: QueueItem[]) => { this.queue = items; };
  nextPin = async () => {
    const pin = this.session?.clip?.pin;
    if (!pin) return;
    const index = this.queue.findIndex(item => item.pin.id === pin.id);
    const next = index >= 0 ? this.queue[index + 1] : undefined;
    if (next) await this.navigatePin(next);
  };
  pause = async () => {
    ++this.intentVersion;
    this.autoplay = false;
    const session = this.session;
    session?.audio.pause();
    if (session) {
      if (!session.clip) ++session.operation;
      session.resumeAfterSeek = false;
      this.persist(session);
    }
    this.update({ playing: false });
    await this.writes;
  };
  resume = async () => {
    ++this.intentVersion;
    this.autoplay = true;
    const session = this.session;
    if (!session?.ready) return;
    if (!session.clip) { ++session.operation; session.finishNotified = false; }
    if (session.completed) {
      if (!session.clip && session.episode.mediaKind !== "audiobook") this.consumedPodcasts.delete(session.episode.id);
      session.resumeAfterSeek = true;
      const operation = ++session.operation;
      session.seeking = true;
      try {
        await session.audio.seek(0);
        if (!this.current(session) || session.operation !== operation || !this.autoplay) return;
        session.completed = false;
        session.resumeAfterSeek = false;
        session.position = 0;
        this.update({ positionSeconds: 0 });
      } finally {
        if (session.operation === operation) session.seeking = false;
      }
    }
    session.audio.play();
    this.update({ playing: true });
  };
  seekTo = async (seconds: number) => {
    const session = this.session;
    if (!session?.ready || !Number.isFinite(seconds)) return;
    const position = Math.min(session.duration || Infinity, Math.max(0, seconds));
    const operation = ++session.operation;
    if (!session.clip) session.cleanupEligible = position < session.duration - 0.5;
    session.seeking = true;
    try {
      await session.audio.seek(position);
      if (!this.current(session) || session.operation !== operation) return;
      if (position < session.duration) session.completed = false;
      session.position = position;
      this.update({ positionSeconds: position });
    } finally {
      if (session.operation === operation) session.seeking = false;
    }
    if (!this.current(session)) return;
    if (session.clip && position >= session.duration) {
      await this.completeClip(session);
    } else {
      if (session.resumeAfterSeek && this.autoplay) {
        session.resumeAfterSeek = false;
        session.audio.play();
        this.update({ playing: true });
      }
      this.persist(session);
    }
  };
  skipForward = async (seconds: number) => {
    await this.seekTo((this.session?.audio.status().position ?? 0) + seconds);
  };
  skipBackward = async (seconds: number) => {
    await this.seekTo((this.session?.audio.status().position ?? 0) - seconds);
  };
  releaseDownloadedSources = async (episodeIds: string[]) => {
    if (this.pendingPinSource && episodeIds.includes(this.pendingPinSource.episodeId)) this.pendingPinSource.cancelled = true;
    this.queue = this.queue.filter(item => !!item.resolveSource || !episodeIds.includes(item.episode.id) ||
      !!item.pin.independentAudio && item.uri === item.pin.independentAudio.uri);
    this.chapterQueue = this.chapterQueue.map(item => !item.resolveUri && episodeIds.includes(item.episode.id) && item.uri.startsWith("file:")
      ? { ...item, uri: item.episode.audioUrl } : item);
    // During a handoff the pending episode and the native source owner can differ.
    // An independent Pin owns a separate file even though it retains its
    // original episode ID. Removing that episode must not release this clip.
    const independent = this.session?.clip?.independent === true;
    const activeId = this.session?.episode.id;
    const ids = [independent && this.requestedEpisodeId === activeId ? null : this.requestedEpisodeId,
      independent ? null : activeId];
    if (ids.some(id => id && episodeIds.includes(id))) await this.release();
  };
  release = async () => {
    if (this.pendingPinSource) this.pendingPinSource.cancelled = true;
    this.pendingPinSource = null;
    ++this.generation;
    this.requestedEpisodeId = null;
    this.autoplay = false;
    this.queue = [];
    this.chapterQueue = [];
    this.stopPodcastQueue();
    try {
      this.detach();
    } finally {
      this.update(emptyState());
      await this.writes;
    }
  };
  dispose = () => {
    this.listeners.clear();
    void this.release().catch(error => console.warn("Playback cleanup could not be completed", error));
  };
}
