import { useSharePin } from "../../src/components/SharePinSheet";
import { MetalSurface, MetalPlayButton, MetalButton } from "../../src/components/Metal";
import {
  View,
  Text,
  FlatList,
  Pressable,
  Image,
  Modal,
  LayoutAnimation,
  Platform,
  UIManager,
  Alert,
  TextInput,
} from "react-native";
import { useTheme } from "../../src/theme/ThemeProvider";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "expo-router";
import { getEpisodesForPodcast, getLibrary, removePin } from "../../src/state/library";
import { Pin, Podcast } from "../../src/types/podcast";
import { usePlayer } from "../../src/state/player";
import { enqueueDownload, repairDownload, getDownload } from "../../src/state/downloads";
import Swipeable from "react-native-gesture-handler/Swipeable";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { Ionicons } from "@expo/vector-icons";
import { usePins } from "../../src/state/pins";
import { readJson } from "../../src/lib/storage";
import { getPinPublicationDate } from "../../src/lib/pinPresentation";
import { getAllPins, updatePin } from "../../src/state/pinStore";
import { resolvePinSource, convertPinsToIndependent, isIndependentClipExtractionSupported, cancelPinConversion, getPinConversionState, subscribePinConversion } from "../../src/lib/pinStorage";
import { pinStorageIcons, pinStorageLabels, formatAudioBytes, type PinAudioStatus } from "../../src/lib/pinStoragePresentation";
import { startForegroundSubscription } from "../../src/lib/foregroundPolling";
import { subscribePinStorageUpdates } from "../../src/lib/pinStorageUpdates";

if (Platform.OS === "android" && UIManager.setLayoutAnimationEnabledExperimental) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

type PinRow = {
  pin: Pin;
  podcast: Podcast | null;
  uri: string | null;
  sourceMissing: boolean;
  displayPubDate?: string;
  storageStatus: PinAudioStatus;
  sizeBytes?: number;
};

type PinPlaybackMap = Record<string, number>;

export default function PinsScreen() {
  const router = useRouter();
  const theme = useTheme();
  const player = usePlayer();
  const pinsState = usePins();
  const sharing = useSharePin();

  const [pins, setPins] = useState<PinRow[]>([]);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [missingPin, setMissingPin] = useState<PinRow | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [workingPin, setWorkingPin] = useState<string | null>(null);
  const [conversionProgress, setConversionProgress] = useState("");
  const [conversionState, setConversionState] = useState<ReturnType<typeof getPinConversionState>>(null);
  const [editing, setEditing] = useState<Pin | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editNote, setEditNote] = useState("");
  const rowRequest = useRef(0);
  const actionBusy = useRef(false);
  const mounted = useRef(true);
  const latestPlayer = useRef(player); latestPlayer.current = player;
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; ++rowRequest.current; }; }, []);
  const [pinPlayback, setPinPlayback] = useState<PinPlaybackMap>({});

  useEffect(() => startForegroundSubscription({
    read: async () => ({ rows: await readPinRows(), progress: await readJson<PinPlaybackMap>("PIN_PLAYBACK", {}) }),
    apply: value => { setPins(value.rows); setPinPlayback(value.progress); setLoading(false); setLoadError(""); },
    subscribe: subscribePinStorageUpdates,
    onError: () => { setLoading(false); setLoadError("Could not load Pin audio. Your Pins are still saved."); },
  }), []);

  useEffect(() => startForegroundSubscription({ read: getPinConversionState, apply: setConversionState, subscribe: subscribePinConversion }), []);

  async function loadPinPlayback() {
    const map = await readJson<PinPlaybackMap>("PIN_PLAYBACK", {});
    if (mounted.current) setPinPlayback(map);
  }

  async function readPinRows(): Promise<PinRow[]> {
    const lib = await getLibrary();
    const rows: PinRow[] = [];
    const storedPins = await getAllPins();
    for (const podcastId of new Set([...Object.keys(lib), ...Object.keys(storedPins)])) {
      const pinList = storedPins[podcastId] ?? [];
      const snapshot = pinList[0];
      const podcast: Podcast | undefined = lib[podcastId] ?? (snapshot ? { id: podcastId, title: snapshot.podcastTitle || "Podcast", artworkUrl: snapshot.podcastArtwork, feedUrl: snapshot.feedUrl || "", source: snapshot.source || "apple", addedAt: 0 } : undefined);
      if (!podcast) continue;
      const cachedEpisodes = await getEpisodesForPodcast(podcast.id);

      for (const pin of pinList) {
        const source = await resolvePinSource(pin);

        rows.push({
          pin,
          displayPubDate: getPinPublicationDate(pin, cachedEpisodes),
          podcast: podcast ?? null,
          uri: source.uri,
          sourceMissing: source.status === "missing" || !source.uri,
          storageStatus: source.status,
          sizeBytes: source.sizeBytes,
        });
      }
    }

    rows.sort((a, b) => b.pin.createdAt - a.pin.createdAt);
    return rows;
  }
  async function loadPins() {
    const request = ++rowRequest.current;
    const rows = await readPinRows();
    if (!mounted.current || request !== rowRequest.current) return;
    setPins(rows); setLoading(false); setLoadError("");
  }

  function formatTime(seconds: number) {
    const m = Math.floor(seconds / 60);
    const s = Math.floor(seconds % 60);
    return `${m}:${s.toString().padStart(2, "0")}`;
  }

  function formatLength(pin: Pin) {
    return formatTime(
      Math.max(1, (pin.endSeconds ?? pin.positionSeconds) - pin.positionSeconds)
    );
  }

  async function handlePlay(row: PinRow) {
    pinsState.dismissPending();

    const playerBeforeLookup = latestPlayer.current;
    const latest = (await getAllPins())[row.pin.podcastId]?.find(pin => pin.id === row.pin.id);
    if (!latest) throw Error("This Pin is no longer saved.");
    const currentSource = await resolvePinSource(latest);
    if (!mounted.current || latestPlayer.current.episode?.id !== playerBeforeLookup.episode?.id || latestPlayer.current.pin?.id !== playerBeforeLookup.pin?.id || latestPlayer.current.playing !== playerBeforeLookup.playing) return;
    if (!currentSource.uri) {
      await player.pause();
      await player.release();
      setMissingPin(row);
      return;
    }

    player.setPinQueue(
      pins
        .filter(p => !p.sourceMissing && p.uri && p.podcast)
        .map(p => ({
          podcast: p.podcast!,
          episode: {
            id: p.pin.episodeId,
            podcastId: p.pin.podcastId,
            title: p.pin.episodeTitle ?? "Pinned episode",
            audioUrl: p.pin.audioUrl ?? "",
            durationSeconds: p.pin.durationSeconds,
            duration: p.pin.duration,
          },
          uri: p.uri!,
          pin: p.pin,
          resolveSource: async () => {
            const pin = (await getAllPins())[p.pin.podcastId]?.find(item => item.id === p.pin.id);
            if (!pin) throw Error("This Pin is no longer saved.");
            const source = await resolvePinSource(pin);
            if (!source.uri) throw Error("This Pin’s audio is missing. Recover it from Pins.");
            return { pin, uri: source.uri };
          },
        }))
    );

    if (!row.podcast) return;

    await player.playPin(
      row.podcast,
      {
        id: row.pin.episodeId,
        podcastId: row.pin.podcastId,
        title: row.pin.episodeTitle ?? "Pinned episode",
        audioUrl: row.pin.audioUrl ?? "",
        durationSeconds: row.pin.durationSeconds,
        duration: row.pin.duration,
      },
      currentSource.uri,
      latest
    );
  }

  async function handleDelete(row: PinRow) {
    Alert.alert("Delete Pin?", row.pin.independentAudio ? "Delete this Pin and its independent audio file? Other Pins and the full episode stay saved." : "Delete this saved Pin? The original episode audio stays saved.", [
      { text: "Cancel", style: "cancel" },
      { text: "Delete Pin", style: "destructive", onPress: () => void runPinAction(row.pin.id, async () => {
        if (!mounted.current) return;
        const currentPlayer = latestPlayer.current;
        if (currentPlayer.pin?.id === row.pin.id) await currentPlayer.release();
        await removePin(row.pin.podcastId, row.pin.id);
        await Promise.all([loadPins(), loadPinPlayback()]);
      }) },
    ]);
  }

  async function runPinAction(id: string, action: () => Promise<void>) {
    if (actionBusy.current) return;
    actionBusy.current = true; setWorkingPin(id);
    try { await action(); } catch (error) { if (mounted.current) Alert.alert("Could not finish", error instanceof Error ? error.message : "Please try again. Your Pin is still saved."); }
    finally { actionBusy.current = false; if (mounted.current) { setWorkingPin(null); setConversionProgress(""); } }
  }
  function editPin(pin: Pin) { setEditing(pin); setEditTitle(pin.title); setEditNote(pin.note); }
  async function saveEdit() {
    if (!editing) return;
    await runPinAction(editing.id, async () => { await updatePin(editing.podcastId, editing.id, { title: editTitle.trim(), note: editNote }); setEditing(null); await loadPins(); });
  }

  function toggleExpand(id: string) {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setExpanded(prev => ({ ...prev, [id]: !prev[id] }));
  }

  if (loading) {
    return (
      <View style={{ flex: 1, backgroundColor: theme.appBackground, alignItems: "center", justifyContent: "center" }}>
        <Text style={{ color: theme.textSecondary }}>Loading pins…</Text>
      </View>
    );
  }

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <View style={{ flex: 1, backgroundColor: theme.appBackground, padding: 12 }}>
        <View style={{ marginBottom: 14 }}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
            <Text style={{ color: theme.textPrimary, fontSize: 26, fontWeight: "800", letterSpacing: -0.6 }}>Pins</Text>
            <View style={{ height: 44, flexShrink: 0 }}>
              <MetalButton label="Stacks" icon="layers-outline" onPress={() => router.push("/stacks")} />
            </View>
          </View>
          <Text style={{ color: theme.textSecondary, fontSize: 12, marginTop: 4 }}>Your saved moments, ready to revisit.</Text>
        </View>
        {!!(conversionState?.message || conversionProgress) && <View testID="pin-conversion-progress" style={{ flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 10, paddingHorizontal: 10, borderRadius: 12, backgroundColor: theme.surfaceVariant, minHeight: 48 }}>
          <Ionicons name="cut-outline" size={19} color={theme.brandPrimary} />
          <Text accessibilityLiveRegion="polite" numberOfLines={2} style={{ color: theme.brandPrimary, fontSize: 12, lineHeight: 17, fontWeight: "700", flex: 1 }}>{conversionState?.message || conversionProgress}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Cancel saving independent Pin audio" onPress={cancelPinConversion} style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}><Ionicons name="close" size={20} color={theme.textSecondary} /></Pressable>
        </View>}
        {!!loadError && <Text accessibilityRole="alert" style={{ color: theme.error, fontSize: 12, marginBottom: 10 }}>{loadError}</Text>}
        <FlatList
          data={pins}
          keyExtractor={(item) => item.pin.id}
          ItemSeparatorComponent={() => <View style={{ height: 10 }} />}
          contentContainerStyle={{ paddingBottom: 24 }}
          ListEmptyComponent={<Text style={{ color: theme.textSecondary, textAlign: "center", padding: 24 }}>Your saved Pins will appear here.</Text>}
          renderItem={({ item }) => {
            const isExpanded = !!expanded[item.pin.id];
            const isActive = player.pin?.id === item.pin.id && player.playing;
            const isThisPin = player.pin?.id === item.pin.id;

            const pinLength =
              Math.max(1, (item.pin.endSeconds ?? item.pin.positionSeconds) - item.pin.positionSeconds);

            let pinProgress = 0;

            if (isThisPin && player.durationSeconds > 0) {
              pinProgress = Math.min(1, Math.max(0, player.positionSeconds / player.durationSeconds));
            } else {
              const saved = pinPlayback[item.pin.id];
              if (saved && pinLength > 0) {
                pinProgress = Math.min(1, Math.max(0, saved / pinLength));
              }
            }

            const artwork =
              item.pin.podcastArtwork ||
              item.pin.episodeImage ||
              item.podcast?.artworkUrl ||
              undefined;

            const podcastTitle =
              item.pin.podcastTitle?.trim() ||
              item.podcast?.title ||
              "Podcast";

            return (
              <Swipeable
                renderRightActions={() => (
                  <Pressable
                    onPress={() => handleDelete(item)}
                    style={{
                      backgroundColor: theme.error,
                      justifyContent: "center",
                      alignItems: "center",
                      width: 90,
                      borderRadius: 14,
                      marginLeft: 8,
                    }}
                  >
                    <Text style={{ color: "#fff", fontWeight: "700", fontSize: 16 }}>Delete</Text>
                  </Pressable>
                )}
                overshootRight={false}
              >
                <MetalSurface style={{ opacity: item.sourceMissing ? 0.75 : 1 }} contentStyle={{ paddingHorizontal: 14, paddingVertical: 12 }}>
                  {/* TOP CELL */}
                  <View testID="pin-card-top" style={{ flexDirection: "row", alignItems: "flex-start", minHeight: 92 }}>
                    {/* LEFT */}
                    <View style={{ alignItems: "center", marginRight: 12 }}>
                      <View
                        style={{
                          width: 56,
                          height: 56,
                          borderRadius: 12,
                          overflow: "hidden",
                          backgroundColor: theme.surfaceVariant,
                          alignItems: "center",
                          justifyContent: "center",
                        }}
                      >
                        {artwork ? (
                          <Image source={{ uri: artwork }} style={{ width: 56, height: 56 }} />
                        ) : (
                          <Text style={{ color: theme.textTertiary, fontSize: 22 }}>📌</Text>
                        )}
                      </View>

                      <Pressable accessibilityRole="button" accessibilityLabel={isExpanded ? "Collapse pin details" : "Expand pin details"} accessibilityState={{ expanded: isExpanded }} onPress={() => toggleExpand(item.pin.id)} style={{ marginTop: 4, width: 44, height: 32, alignItems: "center", justifyContent: "center", borderRadius: 10, backgroundColor: theme.surfaceVariant }} hitSlop={6}>
                        <Ionicons name={isExpanded ? "chevron-up" : "chevron-down"} size={20} color={theme.textSecondary} />
                      </Pressable>
                    </View>

                    {/* CENTER */}
                    <View style={{ flex: 1, minWidth: 0, paddingRight: 10 }}>
                      <Text style={{ color: theme.textPrimary, fontWeight: "700", fontSize: 16 }} numberOfLines={1}>
                        {item.pin.title || item.pin.episodeTitle || "Pinned moment"}
                      </Text>

                      <Text style={{ color: theme.textSecondary, fontSize: 13, marginTop: 2 }} numberOfLines={1}>
                        {podcastTitle}
                      </Text>

                      <View style={{ flexDirection: "row", alignItems: "center", gap: 4, marginTop: 5, minHeight: 15 }}>
                        <Ionicons name={pinStorageIcons[item.storageStatus]} size={12} color={item.sourceMissing ? theme.error : theme.textTertiary} />
                        <Text numberOfLines={1} style={{ color: item.sourceMissing ? theme.error : theme.textTertiary, fontSize: 10, flexShrink: 1 }}>{pinStorageLabels[item.storageStatus]}</Text>
                      </View>
                      {item.pin.note ? (
                        <Text style={{ color: theme.textTertiary, fontSize: 12, marginTop: 4 }} numberOfLines={1}>
                          {item.pin.note}
                        </Text>
                      ) : null}
                    </View>

                    {/* RIGHT */}
                    <View style={{ alignItems: "center", width: 64 }}>
                      {item.sourceMissing ? <Pressable testID="pin-recover-audio" accessibilityRole="button" accessibilityLabel="Recover missing Pin audio" onPress={() => setMissingPin(item)} style={{ width: 48, height: 48, flexGrow: 0, borderRadius: 24, alignItems: "center", justifyContent: "center", backgroundColor: theme.surfaceVariant, borderWidth: 1, borderColor: theme.divider }}><Ionicons name="cloud-download-outline" size={24} color={theme.brandPrimary} /></Pressable> : <MetalPlayButton playing={isActive} size={48} accessibilityLabel={isActive ? "Pause pin" : "Play pin"} onPress={() => void runPinAction(item.pin.id, async () => {
                          if (item.sourceMissing) {
                            await player.pause();
                            await player.release();
                            setMissingPin(item);
                            return;
                          }

                          if (isThisPin && player.playing) {
                            await player.pause();
                            return;
                          }

                          if (isThisPin && !player.playing) {
                            await player.resume();
                            return;
                          }

                          await handlePlay(item);
                        })} />}

                      <Text style={{ color: theme.textTertiary, fontSize: 11, marginTop: 4 }}>
                        {formatLength(item.pin)}
                      </Text>

                      <View style={{ width: "100%", flexDirection: "row", alignItems: "center", marginTop: 6 }}>
                        <View style={{ flex: 1, height: 4, borderRadius: 2, backgroundColor: theme.surfaceVariant, overflow: "hidden" }}>
                          <View
                            style={{
                              width: `${pinProgress * 100}%`,
                              height: "100%",
                              backgroundColor: theme.brandPrimary,
                            }}
                          />
                        </View>
                        <Text style={{ color: theme.textTertiary, fontSize: 11, marginLeft: 4 }}>
                          {Math.round(pinProgress * 100)}%
                        </Text>
                      </View>
                    </View>
                  </View>

                  {/* BOTTOM CELL */}
                  {isExpanded && (
                    <View
                      style={{
                        marginTop: 12,
                        paddingTop: 10,
                        borderTopWidth: 1,
                        borderTopColor: theme.surfaceVariant,
                      }}
                    >
                      <Text style={{ color: theme.textSecondary, fontSize: 12 }}>
                        {podcastTitle}
                      </Text>

                      <Text
                        style={{
                          color: theme.textPrimary,
                          fontSize: 14,
                          fontWeight: "600",
                          marginTop: 4,
                        }}
                      >
                        {item.pin.episodeTitle || "Episode"}
                      </Text>

                      {(item.displayPubDate || item.pin.endSeconds) && (
                        <View style={{ flexDirection: "row", flexWrap: "wrap", marginTop: 6 }}>
                          {item.displayPubDate && (
                            <Text style={{ color: theme.textTertiary, fontSize: 12 }}>
                              {new Date(item.displayPubDate).toLocaleDateString()}
                            </Text>
                          )}

                          <Text style={{ color: theme.textTertiary, fontSize: 12 }}>
                            {"  "}•{"  "}
                            {formatTime(item.pin.positionSeconds)} →{" "}
                            {formatTime(item.pin.endSeconds ?? item.pin.positionSeconds)} ·{" "}
                            {formatLength(item.pin)}
                          </Text>
                        </View>
                      )}

                      <Text style={{ color: theme.textTertiary, fontSize: 11, lineHeight: 17, marginTop: 8 }}>{pinStorageLabels[item.storageStatus]}{item.sizeBytes !== undefined ? " · " + formatAudioBytes(item.sizeBytes) : ""}{item.pin.durationSeconds ? " · Original episode: " + formatTime(item.pin.durationSeconds) : ""}</Text>
                      {!!item.pin.extractionError && <Text style={{ color: theme.error, fontSize: 12, lineHeight: 18, marginTop: 6 }}>Independent saving failed: {item.pin.extractionError}. The original Pin is preserved.</Text>}
                      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 10 }}>
                        {item.storageStatus !== "independent" && !item.sourceMissing && isIndependentClipExtractionSupported() && <View style={{ height: 44 }}><MetalButton label="Save audio clip" icon="cut-outline" disabled={!!workingPin} onPress={() => void runPinAction(item.pin.id, async () => { await convertPinsToIndependent([item.pin.id], setConversionProgress); await loadPins(); })} /></View>}
                        {item.sourceMissing && <View style={{ height: 44 }}><MetalButton label="Recover audio" icon="cloud-download-outline" onPress={() => setMissingPin(item)} /></View>}
                        <View style={{ height: 44 }}><MetalButton testID={"pin-share-" + item.pin.id} label="Share Pin" icon="share-social-outline" onPress={() => sharing.openSharePin(item.pin)} /></View>
                        <View style={{ height: 44 }}><MetalButton label="Edit" icon="create-outline" onPress={() => editPin(item.pin)} /></View>
                        <View style={{ height: 44 }}><MetalButton label="Delete Pin" icon="trash-outline" tone="danger" disabled={!!workingPin} onPress={() => void handleDelete(item)} /></View>
                      </View>

                      {item.pin.note ? (
                        <Text
                          style={{
                            color: theme.textSecondary,
                            fontSize: 13,
                            marginTop: 10,
                            lineHeight: 18,
                          }}
                        >
                          {item.pin.note}
                        </Text>
                      ) : null}
                    </View>
                  )}
                </MetalSurface>
              </Swipeable>
            );
          }}
        />
      </View>

      {/* Missing source modal */}
      <Modal visible={!!missingPin} transparent animationType="fade" onRequestClose={() => setMissingPin(null)}>
        <View style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.6)", alignItems: "center", justifyContent: "center", padding: 24 }}>
          <MetalSurface style={{ width: "100%", maxWidth: 360 }} contentStyle={{ padding: 22 }}>
            <Text style={{ color: theme.textPrimary, fontSize: 18, fontWeight: "700", marginBottom: 12 }}>
              Source missing
            </Text>

            <Text style={{ color: theme.textSecondary, fontSize: 14, marginBottom: 20 }}>
              This Pin is still saved, but its audio is unavailable. Download the original episode to recover a linked Pin.
            </Text>

            <View style={{ gap: 10 }}>
            <View style={{ height: 44 }}><MetalButton disabled={!missingPin?.pin.audioUrl || !!workingPin} onPress={() => { const row = missingPin; if (!row) return; void runPinAction(row.pin.id, async () => {
                if (row.pin.audioUrl) {
                  if (getDownload(row.pin.episodeId)) await repairDownload(row.pin.episodeId);
                  await enqueueDownload(
                    row.pin.podcastId,
                    {
                      id: row.pin.episodeId,
                      podcastId: row.pin.podcastId,
                      title: row.pin.episodeTitle ?? "Pinned episode",
                      audioUrl: row.pin.audioUrl,
                      durationSeconds: row.pin.durationSeconds,
                      duration: row.pin.duration,
                    },
                    row.pin.podcastArtwork,
                    row.podcast ?? undefined
                  );
                }
                setMissingPin(null);
              }); }} label="Download episode" icon="cloud-download-outline" tone="accent" /></View>

            {missingPin?.pin.independentAudio && <Text style={{ color: theme.textSecondary, fontSize: 12, lineHeight: 18 }}>The independent clip file is missing. Downloading recovers the original episode; save the clip again once it is available.</Text>}
            <View style={{ height: 44 }}><MetalButton onPress={() => { const row = missingPin; setMissingPin(null); if (row) void handleDelete(row); }} label="Delete this Pin" icon="trash-outline" tone="danger" /></View>
            <View style={{ height: 44 }}><MetalButton onPress={() => setMissingPin(null)} label="Cancel" /></View>
            </View>
          </MetalSurface>
        </View>
      </Modal>
      <Modal visible={!!editing} transparent animationType="fade" onRequestClose={() => setEditing(null)}>
        <View style={{ flex: 1, backgroundColor: "#000000B8", justifyContent: "center", padding: 20 }}>
          <MetalSurface contentStyle={{ padding: 18, gap: 12 }}>
            <Text style={{ color: theme.textPrimary, fontSize: 20, fontWeight: "800" }}>Edit Pin</Text>
            <TextInput accessibilityLabel="Pin title" value={editTitle} onChangeText={setEditTitle} placeholder="Pin title" placeholderTextColor={theme.textTertiary} style={{ color: theme.textPrimary, backgroundColor: theme.surfaceVariant, borderRadius: 10, padding: 12 }} />
            <TextInput accessibilityLabel="Pin notes" value={editNote} onChangeText={setEditNote} placeholder="Notes" placeholderTextColor={theme.textTertiary} multiline style={{ color: theme.textPrimary, backgroundColor: theme.surfaceVariant, borderRadius: 10, padding: 12, minHeight: 90, maxHeight: 180, textAlignVertical: "top" }} />
            <View style={{ height: 44 }}><MetalButton label="Save" disabled={!!workingPin} onPress={() => void saveEdit()} tone="accent" /></View>
            <View style={{ height: 44 }}><MetalButton label="Cancel" disabled={!!workingPin} onPress={() => setEditing(null)} /></View>
          </MetalSurface>
        </View>
      </Modal>
    </GestureHandlerRootView>
  );
}
