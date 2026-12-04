import * as FS from "expo-file-system/legacy";
import { useEffect, useRef, useState } from "react";
import { Alert, FlatList, Image, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { MetalButton, MetalPlayButton, MetalSurface } from "../src/components/Metal";
import { useSharePin } from "../src/components/SharePinSheet";
import { useEpisodeDeletion } from "../src/components/EpisodeDeletionDialog";
import { useTheme } from "../src/theme/ThemeProvider";
import { usePlayer } from "../src/state/player";
import { getArchivedDownloads, getPlaybackUri, restoreArchivedDownload, type DownloadRecord } from "../src/state/downloads";
import { getAllPins } from "../src/state/pinStore";
import { KEYS, readJson } from "../src/lib/storage";
import { convertPinsToIndependent, getAudioStorageSummary, isIndependentClipExtractionSupported, resolvePinSource } from "../src/lib/pinStorage";
import { formatAudioBytes, formatPinTime } from "../src/lib/pinStoragePresentation";
import { formatEpisodeDateAndDuration, getDownloadedEpisodeMetadata } from "../src/lib/downloadPresentation";
import { startForegroundSubscription } from "../src/lib/foregroundPolling";
import { subscribePinStorageUpdates } from "../src/lib/pinStorageUpdates";
import type { Episode, Pin, Podcast } from "../src/types/podcast";

type ArchiveRow = { record: DownloadRecord; pins: Pin[]; sizeBytes?: number; dependentIds: string[]; podcast: Podcast; positionSeconds: number; durationSeconds: number };
function episode(record: DownloadRecord): Episode { return { id: record.episodeId, podcastId: record.podcastId, title: record.episodeTitle, audioUrl: record.audioUrl, durationSeconds: record.durationSeconds, duration: record.duration, pubDate: record.pubDate, episodeUrl: record.episodeUrl }; }
export default function PinArchiveScreen() {
  const theme = useTheme(), router = useRouter(), player = usePlayer(), deletion = useEpisodeDeletion();
  const sharing = useSharePin();
  const [rows, setRows] = useState<ArchiveRow[]>([]), [storage, setStorage] = useState(0), [loading, setLoading] = useState(true), [error, setError] = useState("");
  const [expanded, setExpanded] = useState<Record<string, boolean>>({}), [busy, setBusy] = useState<string | null>(null), [progress, setProgress] = useState("");
  const [revision, setRevision] = useState(0);
  const actionBusy = useRef(false);
  const mounted = useRef(true);
  const latestPlayer = useRef(player); latestPlayer.current = player;
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => startForegroundSubscription({
    read: async () => {
      const [allPins, library, playback, summary, episodes] = await Promise.all([getAllPins(), readJson<Record<string, Podcast>>(KEYS.LIBRARY, {}), readJson<Record<string, { positionSeconds?: number; durationSeconds?: number }>>(KEYS.PLAYBACK, {}), getAudioStorageSummary(), readJson<Record<string, Episode[]>>(KEYS.EPISODES, {})]);
      const list = await Promise.all(getArchivedDownloads().map(async record => {
        const pins = Object.values(allPins).flat().filter(pin => pin.episodeId === record.episodeId && pin.podcastId === record.podcastId);
        const info = await FS.getInfoAsync(getPlaybackUri(record.episodeId, record.audioUrl));
        const pinSources = await Promise.all(pins.map(async pin => ({ id: pin.id, source: await resolvePinSource(pin) })));
        const dependentIds = pinSources.filter(item => item.source.status !== "independent").map(item => item.id);
        const podcast = library[record.podcastId] ?? { id: record.podcastId, title: record.podcastTitle || "Podcast", artworkUrl: record.podcastArtwork, feedUrl: record.podcastFeedUrl || "", source: record.podcastSource || "apple", addedAt: 0 };
        const metadata = getDownloadedEpisodeMetadata(record, episodes[record.podcastId] ?? [], undefined, playback[record.episodeId]?.durationSeconds);
        return { record, pins, dependentIds, podcast, sizeBytes: info.exists && "size" in info ? info.size : undefined, positionSeconds: playback[record.episodeId]?.positionSeconds ?? 0, durationSeconds: metadata.durationSeconds ?? 0 };
      }));
      return { list: list.sort((a, b) => (b.record.archivedAt ?? 0) - (a.record.archivedAt ?? 0)), bytes: summary.archiveBytes };
    },
    apply: value => { setRows(value.list); setStorage(value.bytes); setLoading(false); setError(""); },
    subscribe: subscribePinStorageUpdates,
    onError: () => { setLoading(false); setError("Could not load the archive. No saved audio has changed."); },
  }), [revision]);
  async function run(id: string, task: () => Promise<void>) {
    if (actionBusy.current) return; actionBusy.current = true; setBusy(id);
    try { await task(); if (mounted.current) setRevision(value => value + 1); } catch (reason) { if (mounted.current) Alert.alert("Could not finish", reason instanceof Error ? reason.message : "Please try again."); }
    finally { actionBusy.current = false; if (mounted.current) { setBusy(null); setProgress(""); } }
  }
  async function playEpisode(row: ArchiveRow) {
    if (player.episode?.id === row.record.episodeId && !player.pin) return player.playing ? player.pause() : player.resume();
    await player.play(row.podcast, episode(row.record), getPlaybackUri(row.record.episodeId, row.record.audioUrl));
  }
  async function playPin(row: ArchiveRow, pin: Pin) {
    const playerBeforeLookup = latestPlayer.current;
    const currentPins = (await getAllPins())[row.record.podcastId]?.filter(item => item.episodeId === row.record.episodeId) ?? [];
    const items = await Promise.all(currentPins.map(async item => ({ pin: item, source: await resolvePinSource(item) })));
    const currentPlayer = latestPlayer.current;
    if (!mounted.current || currentPlayer.episode?.id !== playerBeforeLookup.episode?.id || currentPlayer.pin?.id !== playerBeforeLookup.pin?.id || currentPlayer.playing !== playerBeforeLookup.playing) return;
    const selected = items.find(item => item.pin.id === pin.id);
    if (!selected?.source.uri) throw Error("This Pin's audio is unavailable. Recover it from the Pins screen.");
    player.setPinQueue(items.filter(item => item.source.uri).map(item => ({ podcast: row.podcast, episode: episode(row.record), pin: item.pin, uri: item.source.uri!, resolveSource: async () => {
      const current = (await getAllPins())[item.pin.podcastId]?.find(candidate => candidate.id === item.pin.id);
      if (!current) throw Error("This Pin is no longer saved.");
      const source = await resolvePinSource(current);
      if (!source.uri) throw Error("This Pin’s audio is missing. Recover it from Pins.");
      return { pin: current, uri: source.uri };
    } })));
    if (currentPlayer.pin?.id === pin.id) return currentPlayer.playing ? currentPlayer.pause() : currentPlayer.resume();
    await player.playPin(row.podcast, episode(row.record), selected.source.uri, selected.pin);
  }
  return <View style={{ flex: 1, backgroundColor: theme.appBackground, padding: 12 }}>
    <View style={{ flexDirection: "row", alignItems: "center", gap: 12, marginBottom: 14 }}><View style={{ height: 44 }}><MetalButton label="Back" icon="chevron-back" onPress={() => router.back()} /></View><View style={{ flex: 1 }}><Text accessibilityRole="header" style={{ color: theme.textPrimary, fontWeight: "800", fontSize: 25 }}>Pin Archive</Text><Text style={{ color: theme.textSecondary, fontSize: 12, marginTop: 3 }}>{rows.length} episodes · {formatAudioBytes(storage)}</Text></View></View>
    {error ? <View style={{ gap: 10 }}><Text accessibilityRole="alert" style={{ color: theme.error }}>{error}</Text><View style={{ height: 44 }}><MetalButton label="Retry" onPress={() => setRevision(value => value + 1)} /></View></View> : null}
    <FlatList data={rows} keyExtractor={row => row.record.episodeId} contentContainerStyle={{ paddingBottom: 24, gap: 12 }}
      ListEmptyComponent={<Text style={{ color: theme.textSecondary, textAlign: "center", lineHeight: 22, padding: 24 }}>{loading ? "Loading archived audio…" : "No archived episodes. When deleting a downloaded episode with Pins, choose Move to Pin Archive to preserve the full audio here."}</Text>}
      renderItem={({ item: row }) => {
        const record = row.record, active = player.episode?.id === record.episodeId && !player.pin, duration = active ? player.durationSeconds : row.durationSeconds;
        const position = active ? player.positionSeconds : row.positionSeconds, progressValue = duration > 0 ? Math.min(1, Math.max(0, position / duration)) : 0;
        return <MetalSurface contentStyle={{ padding: 13, gap: 11 }}>
          <View style={{ flexDirection: "row", gap: 11, alignItems: "center" }}>
            {record.podcastArtwork ? <Image source={{ uri: record.podcastArtwork }} style={{ width: 64, height: 64, borderRadius: 11 }} /> : <View style={{ width: 64, height: 64, borderRadius: 11, backgroundColor: theme.surfaceVariant, alignItems: "center", justifyContent: "center" }}><Ionicons name="archive-outline" size={26} color={theme.textTertiary} /></View>}
            <View style={{ flex: 1, minWidth: 0 }}><Text numberOfLines={2} style={{ color: theme.textPrimary, fontSize: 15, fontWeight: "700" }}>{record.episodeTitle}</Text><Text numberOfLines={1} style={{ color: theme.textSecondary, fontSize: 12, marginTop: 3 }}>{row.podcast.title}</Text><Text style={{ color: theme.textTertiary, fontSize: 11, marginTop: 4 }}>{formatEpisodeDateAndDuration(undefined, duration) || "Duration unavailable"} · {formatAudioBytes(row.sizeBytes)}</Text></View>
            <MetalPlayButton size={48} playing={active && player.playing} disabled={!!busy} onPress={() => void run(record.episodeId, () => playEpisode(row))} />
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}><View style={{ flex: 1, height: 4, borderRadius: 2, backgroundColor: theme.surfaceVariant, overflow: "hidden" }}><View style={{ width: `${progressValue * 100}%`, height: "100%", backgroundColor: theme.brandPrimary }} /></View><Text style={{ color: theme.textSecondary, fontSize: 11 }}>{Math.round(progressValue * 100)}%</Text></View>
          <Text style={{ color: theme.textTertiary, fontSize: 11 }}>{row.pins.length} saved Pins{record.archivedAt ? " · Archived " + new Date(record.archivedAt).toLocaleDateString() : ""}</Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            <View style={{ height: 44 }}><MetalButton label={expanded[record.episodeId] ? "Hide Pins" : "View Pins"} icon="pin-outline" onPress={() => setExpanded(value => ({ ...value, [record.episodeId]: !value[record.episodeId] }))} /></View>
            <View style={{ height: 44 }}><MetalButton label="Restore" icon="download-outline" disabled={!!busy} onPress={() => void run(record.episodeId, () => restoreArchivedDownload(record.episodeId))} /></View>
            <View style={{ height: 44 }}><MetalButton label="Delete" icon="trash-outline" tone="danger" disabled={!!busy} onPress={() => void deletion.requestDeleteEpisodes([record.episodeId])} /></View>
          </View>
          {expanded[record.episodeId] && <View style={{ borderTopWidth: 1, borderTopColor: theme.divider, paddingTop: 10, gap: 10 }}>
            {row.pins.map(pin => <View key={pin.id} style={{ flexDirection: "row", gap: 10, alignItems: "center" }}><View style={{ flex: 1, minWidth: 0 }}><Text numberOfLines={1} style={{ color: theme.textPrimary, fontSize: 13, fontWeight: "700" }}>{pin.title || "Pinned moment"}</Text><Text style={{ color: theme.textSecondary, fontSize: 11, marginTop: 3 }}>{formatPinTime(pin.positionSeconds)} → {formatPinTime(pin.endSeconds ?? pin.positionSeconds)}</Text></View><View style={{ height: 44 }}><MetalButton testID={"archive-share-pin-" + pin.id} label="Share" accessibilityLabel={"Share Pin " + (pin.title || "Pinned moment")} icon="share-social-outline" onPress={() => sharing.openSharePin(pin)} /></View><MetalPlayButton size={44} playing={player.pin?.id === pin.id && player.playing} onPress={() => void run(pin.id, () => playPin(row, pin))} /></View>)}
            {row.dependentIds.length > 0 && isIndependentClipExtractionSupported() && <View style={{ height: 44 }}><MetalButton label="Save Pins as independent clips" icon="cut-outline" disabled={!!busy} onPress={() => void run(record.episodeId, () => convertPinsToIndependent(row.dependentIds, setProgress))} /></View>}
            {progress ? <Text accessibilityLiveRegion="polite" style={{ color: theme.brandPrimary, fontSize: 12 }}>{progress}</Text> : null}
          </View>}
        </MetalSurface>;
      }} />
  </View>;
}
