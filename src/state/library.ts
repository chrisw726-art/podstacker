import { useCallback, useEffect, useRef, useState } from "react";
import { KEYS, readJson, writeJson } from "../lib/storage";
import { fetchEpisodesFromFeed } from "../lib/rss";
import { Episode, Podcast } from "../types/podcast";
export { getAllPins, getPins, addPin, removePin, updatePin, subscribePins } from "./pinStore";
import { enqueueDownload, retainDownloadMetadata } from "./downloads";

/* -----------------------------
   Helpers
-------------------------------- */

function pickArtwork(p: any): string | undefined {
  return (
    p.artwork ||
    p.image ||
    p.imageUrl ||
    p.artworkUrl ||
    p?.itunes?.image ||
    p?.itunesImage ||
    p?.image?.url ||
    undefined
  );
}

/* ✅ exported (used by detail screen) */
export async function getLibrary(): Promise<Record<string, Podcast>> {
  return readJson<Record<string, Podcast>>(KEYS.LIBRARY, {});
}

let libraryRevision = 0;
let libraryWrites: Promise<unknown> = Promise.resolve();
const libraryListeners = new Set<() => void>();
export function subscribeLibrary(listener: () => void) { libraryListeners.add(listener); return () => { libraryListeners.delete(listener); }; }
function libraryWrite(task: () => Promise<void>): Promise<void> { const next = libraryWrites.catch(() => {}).then(task); libraryWrites = next; return next; }
function notifyLibrary() { libraryListeners.forEach(fn => fn()); }
async function setLibrary(map: Record<string, Podcast>, revision = libraryRevision) {
  await libraryWrite(async () => { if (revision !== libraryRevision) return; await writeJson(KEYS.LIBRARY, map); notifyLibrary(); });
}
async function setEpisodes(map: Record<string, Episode[]>, revision = libraryRevision) {
  await libraryWrite(async () => { if (revision === libraryRevision) await writeJson(KEYS.EPISODES, map); });
}
export async function clearLibrary() {
  ++libraryRevision;
  await libraryWrite(async () => {
    await retainDownloadMetadata(await getLibrary());
    await writeJson(KEYS.LIBRARY, {}); await writeJson(KEYS.EPISODES, {}); notifyLibrary();
  });
}

async function getEpisodeMap(): Promise<Record<string, Episode[]>> {
  return readJson<Record<string, Episode[]>>(KEYS.EPISODES, {});
}

/* ✅ MUST be exported (used by podcast detail screen) */
export async function getEpisodesForPodcast(podcastId: string): Promise<Episode[]> {
  const map = await getEpisodeMap();
  return map[podcastId] ?? [];
}

export function mergeEpisodes(local: Episode[], remote: Episode[]) {
  const byId = new Map<string, Episode>();
  for (const e of local) byId.set(e.id, e);
  for (const e of remote) {
    byId.set(e.id, e);
  }
  const all = Array.from(byId.values())
    .sort((a, b) => {
      const ad = Date.parse(a.pubDate ?? "") || 0;
      const bd = Date.parse(b.pubDate ?? "") || 0;
      return bd - ad;
    })
    .slice(0, 100);
  return all;
}

function countNewEpisodes(episodes: Episode[], lastRefreshed?: number): number {
  if (!lastRefreshed) return episodes.length; // Show all episodes as "new" for first refresh
  return episodes.filter((ep) => {
    const pubTime = Date.parse(ep.pubDate ?? "") || 0;
    return pubTime > lastRefreshed;
  }).length;
}

function getNewEpisodes(local: Episode[], remote: Episode[]) {
  const localIds = new Set(local.map((e) => e.id));
  return remote.filter((e) => !localIds.has(e.id));
}

/* -----------------------------
   Library actions
-------------------------------- */

function feedIdentity(value: string | undefined): string {
  if (!value) return "";
  try {
    const url = new URL(value);
    if (url.protocol === "http:" || url.protocol === "https:") {
      // Treat HTTPS upgrades of the same feed as the same subscription.
      return url.host + url.pathname + url.search;
    }
  } catch {}
  return value.trim();
}

export function findLibraryPodcast(library: Record<string, Podcast>, candidate: Podcast): Podcast | undefined {
  const existing = library[candidate.id];
  if (existing) return existing;
  const feed = feedIdentity(candidate.feedUrl);
  return feed ? Object.values(library).find(podcast => feedIdentity(podcast.feedUrl) === feed) : undefined;
}

type AddToLibraryOptions = {
  matchFeed?: boolean;
  episodes?: readonly Episode[];
};

export async function addToLibrary(podcast: Podcast, options?: AddToLibraryOptions): Promise<Podcast | undefined> {
  const revision = libraryRevision;
  let result: Podcast | undefined;

  await libraryWrite(async () => {
    if (revision !== libraryRevision) return;
    const library = await getLibrary();
    if (revision !== libraryRevision) return;

    const existing = options?.matchFeed ? findLibraryPodcast(library, podcast) : undefined;
    if (existing) {
      result = existing;
      return;
    }

    const saved: Podcast = {
      ...podcast,
      artworkUrl: podcast.artworkUrl ?? pickArtwork(podcast),
      addedAt: podcast.addedAt ?? Date.now(),
      autoDownload: podcast.autoDownload ?? false,
      lastRefreshed: undefined,
    };
    const previewEpisodes = options?.episodes?.filter(episode => episode.podcastId === saved.id);
    if (previewEpisodes?.length) {
      const episodeMap = await getEpisodeMap();
      if (revision !== libraryRevision) return;
      episodeMap[saved.id] = mergeEpisodes(episodeMap[saved.id] ?? [], previewEpisodes);
      await writeJson(KEYS.EPISODES, episodeMap);
    }
    if (revision !== libraryRevision) return;
    await writeJson(KEYS.LIBRARY, { ...library, [saved.id]: saved });
    result = saved;
    notifyLibrary();
  });

  return result;
}

export async function removeFromLibrary(id: string) {
  const revision = libraryRevision;
  const lib = await getLibrary();
  // Subscription removal never deletes saved audio or captured moments.
  await retainDownloadMetadata(lib);
  delete lib[id];
  await setLibrary(lib, revision);

  const epMap = await getEpisodeMap();
  delete epMap[id];
  await setEpisodes(epMap, revision);

}

export async function setAutoDownload(id: string, val: boolean) {
  const revision = libraryRevision;
  const lib = await getLibrary();
  const p = lib[id];
  if (!p) return;
  lib[id] = { ...p, autoDownload: val };
  await setLibrary(lib, revision);
}

export async function refreshLibraryFeeds(): Promise<Record<string, number>> {
  const revision = libraryRevision;
  const lib = await getLibrary();
  const podcasts = Object.values(lib || {});
  const epMap = await getEpisodeMap();
  const newByPodcast: Record<string, number> = {};
  const now = Date.now();

  for (const p of podcasts) {
    try {
      const remote = await fetchEpisodesFromFeed(p.id, p.feedUrl);
      if (revision !== libraryRevision) return {};
      const local = epMap[p.id] ?? [];
      const newlyFound = getNewEpisodes(local, remote);
      const merged = mergeEpisodes(local, remote);
      epMap[p.id] = merged;

      const newCount = countNewEpisodes(merged, p.lastRefreshed);
      if (newCount > 0) newByPodcast[p.id] = newCount;

      lib[p.id] = { ...p, lastRefreshed: now };

      if (p.autoDownload && newlyFound.length > 0) {
        for (const ep of newlyFound) {
          if (!ep.audioUrl) continue;
          try {
            await enqueueDownload(p.id, ep);
          } catch {}
        }
      }
    } catch {}
  }

  await setEpisodes(epMap, revision);
  await setLibrary(lib, revision);
  console.log("EPISODES SAVED FOR PODCASTS:", Object.keys(epMap));
  return newByPodcast;
}

export async function refreshSinglePodcast(podcastId: string): Promise<number> {
  const revision = libraryRevision;
  const lib = await getLibrary();
  const p = lib[podcastId];
  if (!p) return 0;

  const epMap = await getEpisodeMap();
  const now = Date.now();

  try {
    const remote = await fetchEpisodesFromFeed(p.id, p.feedUrl);
      if (revision !== libraryRevision) return 0;
    const local = epMap[p.id] ?? [];
    const newlyFound = getNewEpisodes(local, remote);
    const merged = mergeEpisodes(local, remote);
    epMap[p.id] = merged;

    const newCount = countNewEpisodes(merged, p.lastRefreshed);

    lib[p.id] = { ...p, lastRefreshed: now };

    if (p.autoDownload && newlyFound.length > 0) {
      for (const ep of newlyFound) {
        if (!ep.audioUrl) continue;
        try {
          await enqueueDownload(p.id, ep);
        } catch {}
      }
    }

    await setEpisodes(epMap, revision);
    await setLibrary(lib, revision);
    return newCount;
  } catch {
    return 0;
  }
}

/* -----------------------------
   Pins
-------------------------------- */

/* -----------------------------
   Hook
-------------------------------- */

export function useLibrary() {
  const [podcasts, setPodcasts] = useState<Podcast[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [newEpisodes, setNewEpisodes] = useState<Record<string, number>>({});

  const clearNewForPodcast = useCallback((id: string) => {
    setNewEpisodes((p) => {
      const c = { ...p };
      delete c[id];
      return c;
    });
  }, []);

  const libraryLoad = useRef(0);
  const reloadLibrary = useCallback(async () => {
    const request = ++libraryLoad.current;
    const map = await getLibrary();
    if (request !== libraryLoad.current) return;
    const list = Object.values(map || {}).sort(
      (a, b) => (b.addedAt ?? 0) - (a.addedAt ?? 0)
    );
    setPodcasts(list);
  }, []);

  useEffect(() => {
    void reloadLibrary();
    return subscribeLibrary(() => { void reloadLibrary(); });
  }, [reloadLibrary]);

  const refreshLibrary = useCallback(async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      const newMap = await refreshLibraryFeeds();
      setNewEpisodes(newMap);
      await reloadLibrary();
    } finally {
      setRefreshing(false);
    }
  }, [refreshing, reloadLibrary]);

  const updateAutoDownload = useCallback(
    async (id: string, val: boolean) => {
      await setAutoDownload(id, val);
      await reloadLibrary();
    },
    [reloadLibrary]
  );

  const removePodcast = useCallback(
    async (id: string) => {
      await removeFromLibrary(id);
      await reloadLibrary();
    },
    [reloadLibrary]
  );

  return {
    podcasts,
    refreshing,
    refreshLibrary,
    reloadLibrary,
    newEpisodes,
    clearNewForPodcast,
    updateAutoDownload,
    removePodcast,
  };
}
