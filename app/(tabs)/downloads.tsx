import { useEpisodeDeletion } from "../../src/components/EpisodeDeletionDialog";
import DraggableFlatList from "react-native-draggable-flatlist";
import { useListPreferences } from "../../src/state/listPreferences";
import { applyListOrder } from "../../src/lib/listOrder";
import PullDownControls from "../../src/components/PullDownControls";
import { getPlaybackUri } from "../../src/state/downloads";
import * as FileSystem from "expo-file-system/legacy";
import { View, Text, FlatList, Pressable, Alert, Image } from "react-native";
import { useTheme } from "../../src/theme/ThemeProvider";
import { useState, useEffect, useContext, useRef, useMemo } from "react";
import {
  getAllDownloads,
  subscribeDownloads,
  getDownloadRevision,
  retryDownload,
  DownloadRecord,
} from "../../src/state/downloads";
import Swipeable from "react-native-gesture-handler/Swipeable";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { KEYS, readJson } from "../../src/lib/storage";
import { PlayerContext } from "../../src/state/player";
import { startForegroundPolling, startForegroundSubscription } from "../../src/lib/foregroundPolling";
import { getLibrary, getEpisodesForPodcast, subscribeLibrary } from "../../src/state/library";
import type { Podcast, Episode } from "../../src/types/podcast";
import { MetalSurface, MetalPlayButton, MetalButton } from "../../src/components/Metal";
import {
  buildDownloadRows, getDownloadStatus, getPodcastMetadata, getDownloadedEpisodeMetadata, formatEpisodeDateAndDuration,
  DownloadGrouping, DownloadSort,
} from "../../src/lib/downloadPresentation";

/* --------------------------------
   Playback progress helpers
-------------------------------- */

type PlaybackRecord = {
  positionSeconds: number;
  durationSeconds: number;
  updatedAt: number;
};

type PlaybackMap = Record<string, PlaybackRecord>;

async function loadPlaybackMap(): Promise<PlaybackMap> {
  return readJson<PlaybackMap>(KEYS.PLAYBACK, {});
}

export default function DownloadsScreen() {
  const theme = useTheme();
  const { requestDeleteEpisodes } = useEpisodeDeletion();
  const player = useContext(PlayerContext);
  const isPinMode = !!player?.pin;
  const playbackRequest = useRef(0);

  useEffect(() => () => { ++playbackRequest.current; }, []);

  const [downloads, setDownloads] = useState<DownloadRecord[]>([]);
  const [playbackMap, setPlaybackMap] = useState<PlaybackMap>({});

  const [library, setLibrary] = useState<Record<string, Podcast>>({});
  const [episodeCache, setEpisodeCache] = useState<Record<string, Episode[]>>({});
  const downloadPodcastIds = [...new Set(downloads.map(item => item.podcastId))].sort().join("\n");
  const draggingRef = useRef(false), suppressCardTap = useRef(false);
  const preferences = useListPreferences("downloads");
  const { sort, grouping } = preferences;
  const [controlsOpen, setControlsOpen] = useState(false);
  const scrollOffset = useRef(0), touchY = useRef<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const orderFailure = () => Alert.alert("Order not saved", "Please try moving the item again.");

  useEffect(() => startForegroundSubscription({
    read: async () => {
      const ids = downloadPodcastIds.split("\n").filter(Boolean);
      const [map, episodes] = await Promise.all([
        getLibrary(),
        Promise.all(ids.map(async id => [id, await getEpisodesForPodcast(id)] as const)),
      ]);
      return { map, episodes };
    },
    apply: ({ map, episodes }) => {
      setLibrary(map);
      setEpisodeCache(Object.fromEntries(episodes));
    },
    subscribe: subscribeLibrary,
  }), [downloadPodcastIds]);

  /* -----------------------------
     Download list subscription
  ----------------------------- */

  useEffect(() => startForegroundSubscription({
    read: () => Object.values(getAllDownloads()),
    apply: setDownloads,
    subscribe: subscribeDownloads,
  }), []);

  /* -----------------------------
     Playback persistence
  ----------------------------- */

  useEffect(() => startForegroundPolling({
    read: loadPlaybackMap,
    apply: setPlaybackMap,
    intervalMs: 1000,
  }), []);

  /* -----------------------------
     Helpers
  ----------------------------- */

  const getProgress = (episodeId: string) => {
    if (
      !isPinMode &&
      player?.episode?.id === episodeId &&
      player.durationSeconds > 0
    ) {
      return Math.min(
        1,
        player.positionSeconds / player.durationSeconds
      );
    }

    const rec = playbackMap[episodeId];
    if (!rec || !rec.durationSeconds) return 0;
    return Math.min(1, rec.positionSeconds / rec.durationSeconds);
  };

  const episodeMetadata = (item: DownloadRecord) => getDownloadedEpisodeMetadata(
    item, episodeCache[item.podcastId] ?? [],
    !player?.pin && player?.episode ? {
      episodeId: player.episode.id, podcastId: player.episode.podcastId,
      durationSeconds: player.durationSeconds, pubDate: player.episode.pubDate,
    } : undefined,
    playbackMap[item.episodeId]?.durationSeconds,
  );

  const handleDelete = async (episodeId: string) => {
    ++playbackRequest.current;
    await requestDeleteEpisodes([episodeId]);
  };

  const handlePlayPause = async (item: DownloadRecord) => {
    if (!player) return;
    const request = ++playbackRequest.current;
    const revision = getDownloadRevision();

    // The provider replaces a pin session atomically. Only full-episode mode
    // can take the pause/resume shortcut, including for the SAME episode.
    const isCurrent = !player.pin && player.episode?.id === item.episodeId;

    if (isCurrent && player.playing) {
      player.pause();
      return;
    }

    if (isCurrent && !player.playing) {
      player.resume();
      return;
    }

    let uri = getPlaybackUri(item.episodeId, item.audioUrl);

    if (
      typeof FileSystem.documentDirectory === "string" &&
      uri.startsWith(FileSystem.documentDirectory)
    ) {
      const info = await FileSystem.getInfoAsync(uri);
      if (request !== playbackRequest.current || revision !== getDownloadRevision()) return;
      if (!info.exists) {
        await player.release();
        if (request !== playbackRequest.current || revision !== getDownloadRevision()) return;
        // Keep missing-source metadata and Pins available for recovery.
        if (request !== playbackRequest.current || revision !== getDownloadRevision()) return;
        uri = item.audioUrl;
      }
    }

    const resolved = episodeMetadata(item);
    const episode = {
      id: item.episodeId,
      title: item.episodeTitle,
      audioUrl: item.audioUrl,
      episodeUrl: item.episodeUrl ?? (episodeCache[item.podcastId] ?? []).find(candidate => candidate.id === item.episodeId && candidate.podcastId === item.podcastId)?.episodeUrl,
      durationSeconds: resolved.durationSeconds,
      duration: item.duration,
      description: "",
      pubDate: resolved.pubDate,
      podcastId: item.podcastId,
    };

    const podcast = library[item.podcastId] ?? {
      id: item.podcastId,
      title: item.podcastTitle || "",
      artworkUrl: item.podcastArtwork || "",
      feedUrl: item.podcastFeedUrl ?? "",
      source: item.podcastSource ?? "apple" as const,
      language: item.podcastLanguage,
      addedAt: Date.now(),
    };

    if (request !== playbackRequest.current || revision !== getDownloadRevision()) return;
    await player.play(podcast, episode, uri);
  };

  const presentation = useMemo(
    () => buildDownloadRows(sort === "manual" ? applyListOrder(downloads, preferences.order, item => item.episodeId) : downloads, sort, grouping, library),
    [downloads, sort, grouping, library, preferences.order],
  );

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <View style={{ flex: 1, backgroundColor: theme.appBackground, paddingHorizontal: 10, paddingTop: 0 }}>
        <PullDownControls open={controlsOpen} onChange={setControlsOpen}>
        <View style={{ flexDirection: "row", gap: 7, marginBottom: 8 }}>
          <View style={{ flex: 1 }}>
            <MetalButton
              label={sort === "manual" ? "Custom order" : sort === "oldest" ? "Oldest first" : "Newest first"}
              onPress={() => void preferences.setSort(sort === "oldest" ? "newest" : "oldest").catch(orderFailure)}
              testID="downloads-sort"
            />
          </View>
          <View style={{ flex: 1 }}>
            <MetalButton
              label={"Group: " + (grouping === "off" ? "Off" : grouping === "podcast" ? "Podcast" : "Publisher")}
              onPress={() => void preferences.setGrouping(grouping === "off" ? "podcast" : grouping === "podcast" ? "publisher" : "off").catch(orderFailure)}
              testID="downloads-group"
            />
          </View>
        </View>
        </PullDownControls>

        <DraggableFlatList
          data={presentation.rows}
          containerStyle={{ flex: 1 }}
          activationDistance={8}
          onDragBegin={() => { draggingRef.current = true; suppressCardTap.current = true; setDragging(true); touchY.current = null; }}
          onDragEnd={({ data, from, to }) => { draggingRef.current = false; setDragging(false); if (from !== to) void preferences.saveOrder(data.filter(row => row.kind === "download").map(row => row.kind === "download" ? row.record.episodeId : "")).catch(orderFailure); }}
          onScrollOffsetChange={offset => { scrollOffset.current = offset; }}
          onTouchStart={event => { touchY.current = scrollOffset.current <= 0 && !dragging ? event.nativeEvent.pageY : null; }}
          onTouchMove={event => { if (touchY.current !== null && !dragging && scrollOffset.current <= 0 && event.nativeEvent.pageY - touchY.current > 48) { setControlsOpen(true); touchY.current = null; } }}
          onTouchEnd={() => { touchY.current = null; }}
          keyExtractor={item => item.key}
          contentContainerStyle={{ paddingBottom: 16 }}
          ItemSeparatorComponent={() => <View style={{ height: 7 }} />}
          ListEmptyComponent={
            <View style={{ paddingVertical: 24, alignItems: "center" }}>
              <Text style={{ color: theme.textSecondary, fontSize: 14 }}>No downloads yet.</Text>
              <Text style={{ color: theme.textTertiary, fontSize: 12, marginTop: 5 }}>Download an episode from its podcast page.</Text>
            </View>
          }
          renderItem={({ item, drag, isActive }) => {
            if (item.kind === "heading") {
              return (
                <View testID={"downloads-heading-" + item.key} style={{ paddingTop: item.level === "status" ? 7 : 5, paddingBottom: 1 }}>
                  <Text style={{ color: theme.textPrimary, fontSize: item.level === "status" ? 14 : 13, fontWeight: "700" }}>{item.title}</Text>
                  {item.detail && <Text style={{ color: theme.textTertiary, fontSize: 10, marginTop: 2 }}>{item.detail}</Text>}
                </View>
              );
            }
            const record = item.record;
            const progress = getProgress(record.episodeId);
            const isPlaying = !isPinMode && player?.episode?.id === record.episodeId && player.playing;
            const metadata = getPodcastMetadata(record, library);
            const resolved = episodeMetadata(record);
            const transferProgress = Math.min(1, Math.max(0, record.progress || 0));
            const barProgress = record.status === "done" ? progress : transferProgress;

            return (
              <Swipeable
                renderRightActions={() => (
                  <Pressable
                    onPress={event => { event?.stopPropagation?.(); return handleDelete(record.episodeId); }}
                    style={{ backgroundColor: theme.error, justifyContent: "center", alignItems: "center", width: 78, borderRadius: 15, marginLeft: 6 }}
                    accessibilityRole="button"
                    accessibilityLabel={"Delete " + record.episodeTitle}
                  >
                    <Text style={{ color: "#fff", fontWeight: "700", fontSize: 12 }}>Delete</Text>
                  </Pressable>
                )}
                overshootRight={false}
                enabled={!isActive}
              >
                <Pressable accessible={false} testID={"download-drag-" + record.episodeId}
                  onPressIn={() => { if (!draggingRef.current) suppressCardTap.current = false; }}
                  onPress={() => {
                    if (record.status === "done" && !draggingRef.current && !suppressCardTap.current) {
                      void handlePlayPause(record).catch(() => Alert.alert("Could not play", "Please try this episode again."));
                    }
                  }}
                  onLongPress={preferences.loaded ? () => { suppressCardTap.current = true; drag(); } : undefined}
                  delayLongPress={350} disabled={isActive}>
                <MetalSurface testID={"download-card-" + record.episodeId} style={{ borderRadius: 16, borderWidth: isActive ? 1 : 0, borderColor: theme.brandPrimary, opacity: isActive ? 0.92 : 1 }} contentStyle={{ borderRadius: 15, padding: 8 }}>
                  <View style={{ flexDirection: "row", alignItems: "center" }}>
                    <View
                      testID={"download-artwork-" + record.episodeId}
                      style={{ width: 72, height: 72, flexShrink: 0, borderRadius: 10, overflow: "hidden", backgroundColor: theme.surfaceVariant, marginRight: 10, borderWidth: 1, borderColor: "rgba(255,255,255,0.12)" }}
                    >
                      {record.podcastArtwork ? (
                        <Image source={{ uri: record.podcastArtwork }} style={{ width: 72, height: 72 }} accessibilityLabel={metadata.title + " artwork"} />
                      ) : (
                        <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
                          <Text style={{ fontSize: 22 }}>🎧</Text>
                        </View>
                      )}
                    </View>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={{ color: theme.textPrimary, fontSize: 14, lineHeight: 17, fontWeight: "700" }} numberOfLines={2}>{record.episodeTitle}</Text>
                      <Text style={{ color: theme.textSecondary, fontSize: 11, lineHeight: 14, marginTop: 3 }} numberOfLines={1}>
                        {metadata.title}{metadata.publisher ? " · " + metadata.publisher : ""}
                      </Text>
                      <Text style={{ color: record.status === "done" ? theme.textTertiary : theme.brandPrimary, fontSize: 10, lineHeight: 13, marginTop: 3 }} numberOfLines={1}>
                        {record.status === "done"
                          ? formatEpisodeDateAndDuration(resolved.pubDate, resolved.durationSeconds)
                          : getDownloadStatus(record)}
                      </Text>
                    </View>
                    {record.status === "error" && (
                      <View style={{ marginLeft: 8, flexShrink: 0 }}>
                        <MetalButton label="Retry" testID={"download-retry-" + record.episodeId} accessibilityLabel={"Retry download " + record.episodeTitle}
                          onPress={event => { event?.stopPropagation?.(); void retryDownload(record.episodeId).catch(() => Alert.alert("Could not retry", "Please check your connection and phone storage, then try again.")); }} />
                      </View>
                    )}
                    {record.status === "done" && (
                      <View style={{ marginLeft: 8, flexShrink: 0 }}>
                        <MetalPlayButton
                          playing={!!isPlaying}
                          onPress={event => { event?.stopPropagation?.(); return handlePlayPause(record); }}
                          size={48}
                          testID={"download-play-" + record.episodeId}
                          accessibilityLabel={(isPlaying ? "Pause " : "Play ") + record.episodeTitle}
                        />
                      </View>
                    )}
                  </View>
                  {record.status === "error" && <Text testID={"download-error-" + record.episodeId} numberOfLines={2} style={{ color: theme.error, fontSize: 11, lineHeight: 14, marginTop: 6 }}>{record.errorMessage || "Tap Retry to try this episode again."}</Text>}
                  <View style={{ height: 3, borderRadius: 2, backgroundColor: theme.divider, marginTop: 6, overflow: "hidden" }}>
                    <View testID={"download-progress-" + record.episodeId} style={{ height: "100%", width: (barProgress * 100 + "%") as `${number}%`, backgroundColor: theme.brandPrimary }} />
                  </View>
                </MetalSurface></Pressable>
              </Swipeable>
            );
          }}
        />
      </View>
    </GestureHandlerRootView>
  );
}
