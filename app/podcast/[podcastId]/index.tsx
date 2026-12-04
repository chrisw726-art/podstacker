import { MetalSurface, MetalPlayButton, MetalButton } from "../../../src/components/Metal";
import { View, Text, Image, Pressable, FlatList, Alert, PanResponder } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { fetchEpisodesFromFeed } from "../../../src/lib/rss";
import { getPodcastPreview } from "../../../src/state/podcastPreview";
import { shouldClaimPodcastBackSwipe, shouldCompletePodcastBackSwipe } from "../../../src/lib/podcastGestures";
import { startForegroundSubscription } from "../../../src/lib/foregroundPolling";
import { Episode, Podcast } from "../../../src/types/podcast";
import { useTheme } from "../../../src/theme/ThemeProvider";
import { KEYS, writeJson } from "../../../src/lib/storage";
import {
  addToLibrary,
  findLibraryPodcast,
  getLibrary,
  getEpisodesForPodcast,
  mergeEpisodes,
  refreshLibraryFeeds,
} from "../../../src/state/library";
import {
  subscribeDownloads,
  getAllDownloads,
  enqueueDownload,
  pauseDownload,
  resumeDownload,
  retryDownload,
  DownloadRecord,
} from "../../../src/state/downloads";
import { usePlayer } from "../../../src/state/player";
import { getPlaybackUri } from "../../../src/state/downloads";

function formatAge(dateStr?: string) {
  if (!dateStr) return "";
  const diff = Date.now() - new Date(dateStr).getTime();
  const day = 1000 * 60 * 60 * 24;
  const week = day * 7;
  const month = day * 30;
  const year = day * 365;

  if (diff < day) return "NEW";
  if (diff < week) return `${Math.floor(diff / day)}d`;
  if (diff < month) return `${Math.floor(diff / week)}w`;
  if (diff < year) return `${Math.floor(diff / month)}m`;
  return `${Math.floor(diff / year)}y`;
}

export default function PodcastDetailScreen() {
  const params = useLocalSearchParams<{ podcastId?: string | string[]; discovery?: string; origin?: string }>();
  const raw = Array.isArray(params.podcastId) ? params.podcastId[0] : params.podcastId;
  const podcastId = raw ? decodeURIComponent(raw) : undefined;
  const discoveryPreview = params.discovery === "country" || params.discovery === "local";
  const fromLibrary = params.origin === "library";
  const preview = discoveryPreview && podcastId ? getPodcastPreview(podcastId) : undefined;

  const router = useRouter();
  const theme = useTheme();
  const returnFromPodcast = useCallback(() => {
    if (fromLibrary) router.dismissTo("/library");
    else router.back();
  }, [fromLibrary, router]);
  const backSwipe = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => false,
    onMoveShouldSetPanResponderCapture: (_event, gesture) => fromLibrary && shouldClaimPodcastBackSwipe(gesture),
    onPanResponderRelease: (_event, gesture) => {
      if (fromLibrary && shouldCompletePodcastBackSwipe(gesture)) returnFromPodcast();
    },
    onPanResponderTerminationRequest: () => true,
  }), [fromLibrary, returnFromPodcast]);

  const [podcast, setPodcast] = useState<Podcast | null>(null);
  const [episodes, setEpisodes] = useState<Episode[]>([]);
  const player = usePlayer();
  const [downloads, setDownloads] = useState<Record<string, DownloadRecord>>({});
  const [refreshing, setRefreshing] = useState(false);
  const [subscribed, setSubscribed] = useState(false);
  const [subscribing, setSubscribing] = useState(false);
  const [loadingEpisodes, setLoadingEpisodes] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);

  useEffect(() => {
    if (!podcastId) {
      setLoadError("This podcast is unavailable.");
      setLoadingEpisodes(false);
      return;
    }

    let mounted = true;
    const controller = new AbortController();
    const id = podcastId;
    setLoadingEpisodes(true);
    setLoadError(null);
    setPodcast(null);
    setEpisodes([]);
    setSubscribed(false);

    async function load() {
      try {
        const library = await getLibrary();
        if (!mounted) return;

        const saved = preview ? findLibraryPodcast(library, preview) : library[id];
        const selected = saved ? { ...preview, ...saved } : preview;
        if (!selected) {
          setLoadError("This podcast is unavailable. Open it again from Search or Library.");
          return;
        }

        setPodcast(selected);
        setSubscribed(Boolean(saved));

        const cachedEpisodes = await getEpisodesForPodcast(selected.id);
        if (!mounted) return;
        setEpisodes(cachedEpisodes);

        if (discoveryPreview) {
          const timer = setTimeout(() => controller.abort(), 15000);
          try {
            const freshEpisodes = await fetchEpisodesFromFeed(selected.id, selected.feedUrl, controller.signal);
            if (mounted && !controller.signal.aborted) {
              setEpisodes(saved ? mergeEpisodes(cachedEpisodes, freshEpisodes) : freshEpisodes);
            }
          } finally {
            clearTimeout(timer);
          }
        }
      } catch {
        if (mounted) setLoadError("Could not load episodes. Check your connection and try Refresh.");
      } finally {
        if (mounted) {
          setLoadingEpisodes(false);
          setRefreshing(false);
        }
      }
    }

    void load();
    const unsubscribe = startForegroundSubscription({
      read: () => ({ ...getAllDownloads() }),
      apply: value => { if (mounted) setDownloads(value); },
      subscribe: subscribeDownloads,
    });
    return () => {
      mounted = false;
      controller.abort();
      unsubscribe();
    };
  }, [podcastId, preview, discoveryPreview, loadAttempt]);

  async function subscribeToPodcast() {
    if (!podcast || subscribing || loadingEpisodes) return;
    setSubscribing(true);
    try {
      const saved = await addToLibrary({ ...podcast, addedAt: Date.now() }, { matchFeed: true, episodes });
      if (!saved) throw new Error("Library changed while subscribing");
      if (saved.id !== podcast.id) {
        setEpisodes([]);
        setLoadAttempt(attempt => attempt + 1);
      }
      setPodcast(saved);
      setSubscribed(true);
    } catch {
      Alert.alert("Could not subscribe", "Please try again.");
    } finally {
      setSubscribing(false);
    }
  }

  async function changeDownload(item: Episode, rec?: DownloadRecord) {
    if (!podcast) return;
    try {
      if (!rec || rec.status === "idle") {
        await enqueueDownload(podcast.id, item, podcast.artworkUrl, discoveryPreview ? podcast : undefined);
      }
      else if (rec.status === "error") await retryDownload(item.id);
      else if (rec.status === "downloading") await pauseDownload(item.id);
      else if (rec.status === "paused") await resumeDownload(item.id);
    } catch {
      Alert.alert("Could not start download", "Please check your connection and phone storage, then try again.");
    }
  }

  async function refreshThisPodcast() {
    if (!podcast || refreshing || loadingEpisodes) return;
    setRefreshing(true);
    if (discoveryPreview) {
      setLoadAttempt(attempt => attempt + 1);
      return;
    }
    try {
      await refreshLibraryFeeds();
      const eps = await getEpisodesForPodcast(podcast.id);
      setEpisodes(eps);
    } finally {
      setRefreshing(false);
    }
  }

  async function setAutoDownload(val: boolean) {
    if (!podcast) return;
    const lib = await getLibrary();
    const current = lib[podcast.id];
    if (!current) return;

    lib[podcast.id] = { ...current, autoDownload: val };
    await writeJson(KEYS.LIBRARY, lib);
    setPodcast({ ...current, autoDownload: val });
  }

  if (!podcastId || !podcast) {
    return (
      <View style={{ flex: 1, backgroundColor: theme.appBackground, justifyContent: "center", alignItems: "center", padding: 20, gap: 12 }}>
        <Text style={{ color: theme.textSecondary, textAlign: "center" }}>{loadError ?? "Loading…"}</Text>
        {loadError && <View style={{ height: 44 }}><MetalButton onPress={returnFromPodcast} label="Back" icon="chevron-back" /></View>}
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: theme.appBackground }}>
      <View testID="podcast-header-tools" {...backSwipe.panHandlers}>
      <MetalSurface style={{ margin: 12, marginBottom: 0 }} contentStyle={{ padding: 16 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          {discoveryPreview && !!podcast.artworkUrl && <Image source={{ uri: podcast.artworkUrl }}
            style={{ width: 56, height: 56, borderRadius: 10, backgroundColor: theme.surface }} />}
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={{ color: theme.textPrimary, fontSize: 26, fontWeight: "800" }} numberOfLines={discoveryPreview ? 2 : undefined}>
              {podcast.title}
            </Text>
            <Text style={{ color: theme.textSecondary, marginTop: 2 }}>
              {podcast.publisher}
            </Text>
          </View>
        </View>
        {discoveryPreview && !!podcast.description &&
          <Text numberOfLines={3} style={{ color: theme.textSecondary, marginTop: 8 }}>{podcast.description}</Text>}

        <View style={{ marginTop: 16, flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
          <View style={{ flexDirection: "row", gap: 10, alignItems: "center" }}>
            <MetalButton onPress={returnFromPodcast}  label="Back" icon="chevron-back" />
            {!subscribed ? (
              <MetalButton onPress={subscribeToPodcast} label={subscribing ? "Subscribing…" : "Subscribe"} icon="add"
                tone="accent" testID="podcast-subscribe" disabled={subscribing || loadingEpisodes} />
            ) : <Text testID="podcast-subscribed" style={{ color: theme.brandPrimary, fontWeight: "700", fontSize: 13 }}>Subscribed</Text>}
          </View>

          {subscribed && <MetalButton onPress={() => setAutoDownload(!podcast.autoDownload)}
            label={podcast.autoDownload ? "Auto: on" : "Auto: off"} icon="cloud-download-outline" />}

          <MetalButton onPress={refreshThisPodcast} disabled={refreshing || loadingEpisodes}
            label={refreshing ? "Refreshing…" : "Refresh"} icon="refresh-outline" />
        </View>
      </MetalSurface>
      </View>

      {!!loadError && <Text style={{ color: theme.textSecondary, marginHorizontal: 16, marginTop: 8 }}>{loadError}</Text>}
      <FlatList
        data={episodes}
        ListEmptyComponent={discoveryPreview && !loadError ? (
          <Text style={{ color: theme.textSecondary, textAlign: "center", padding: 14 }}>
            {loadingEpisodes ? "Loading episodes…" : "No episodes are available in this feed."}
          </Text>
        ) : null}
        keyExtractor={(item) => item.id}
        contentContainerStyle={{ padding: 12, paddingBottom: 24 }}
        ItemSeparatorComponent={() => <View style={{ height: 14 }} />}
        renderItem={({ item }) => {
          const rec = downloads[item.id];
          const progress = rec?.progress ?? 0;
          const isDone = rec?.status === "done";

          return (
            <MetalSurface contentStyle={{ flexDirection: "row", padding: 12, alignItems: "center", gap: 10 }}><Pressable accessibilityRole="button" accessibilityLabel={"Play " + item.title} onPress={() => {
                const playbackUri = getPlaybackUri(item.id, item.audioUrl);
                player.play(podcast, item, playbackUri);
              }} style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center" }}><Image
                source={{ uri: podcast.artworkUrl }}
                style={{ width: 56, height: 56, borderRadius: 12, backgroundColor: theme.surface }}
              /><View style={{ flex: 1, minWidth: 0, marginLeft: 12 }}>
                <Text
                  style={{ color: isDone ? theme.textTertiary : theme.textPrimary, fontWeight: "700" }}
                  numberOfLines={2}
                >
                  {item.title}
                </Text>
                <Text style={{ color: theme.textSecondary, marginTop: 2, fontSize: 12 }}>
                  {formatAge(item.pubDate)}
                </Text>
                {rec?.status === "error" && <Text testID={"episode-download-error-" + item.id} numberOfLines={2} style={{ color: theme.error, fontSize: 11, lineHeight: 14, marginTop: 4 }}>{rec.errorMessage || "Download failed. Tap Retry to try again."}</Text>}
              </View></Pressable><MetalPlayButton playing={false} size={48} accessibilityLabel={"Play " + item.title} onPress={() => {
                const playbackUri = getPlaybackUri(item.id, item.audioUrl);
                player.play(podcast, item, playbackUri);
              }} /><View
                style={{
                  width: 48,
                  height: 48,
                  borderRadius: 10,
                  backgroundColor: theme.surface,
                  overflow: "hidden",
                  borderWidth: 1,
                  borderColor: theme.divider,
                }}
              >
                {rec && rec.status !== "idle" && rec.status !== "error" && (
                  <View
                    style={{
                      position: "absolute",
                      bottom: 0,
                      left: 0,
                      right: 0,
                      height: `${isDone ? 100 : Math.round(progress * 100)}%`,
                      backgroundColor: isDone ? theme.brandPrimary + "22" : theme.brandPrimary + "55",
                    }}
                  />
                )}

                <Pressable
                  onPress={(e) => {
                    e.stopPropagation();
                    void changeDownload(item, rec);
                  }}
                  testID={"episode-download-" + item.id}
                  accessibilityRole="button"
                  accessibilityLabel={(rec?.status === "error" ? "Retry download " : rec?.status === "downloading" ? "Pause download " : rec?.status === "paused" ? "Resume download " : rec?.status === "queued" ? "Download queued " : rec?.status === "done" ? "Downloaded " : "Download ") + item.title}
                  disabled={rec?.status === "done" || rec?.status === "queued"}
                  style={{ flex: 1, alignItems: "center", justifyContent: "center" }}
                >
                  <Text style={{ color: rec?.status === "error" ? theme.error : rec?.status === "done" ? theme.textTertiary : theme.brandSecondary, fontSize: rec?.status === "error" ? 21 : 24, fontWeight: "800" }}>
                    {rec?.status === "error" ? "↻" : rec?.status === "done" ? "✓" : rec?.status === "downloading" ? "Ⅱ" : rec?.status === "queued" ? "…" : "⬇"}
                  </Text>
                  {rec?.status === "error" && <Text style={{ color: theme.error, fontSize: 10, fontWeight: "700" }}>Retry</Text>}
                </Pressable>
              </View></MetalSurface>
          );
        }}
      />
    </View>
  );
}
