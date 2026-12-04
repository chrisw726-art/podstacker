import { useSharePin } from "../SharePinSheet";
import { FontAwesome, Ionicons } from "@expo/vector-icons";
import { useEffect, useMemo, useRef, useState } from "react";
import { BackHandler, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme } from "../../theme/ThemeProvider";
import { getMetalPalette } from "../../theme/themes";
import { usePlayer } from "../../state/player";
import { usePins } from "../../state/pins";
import { getAllPins, subscribeLibrary } from "../../state/library";
import { getDownload, getPlaybackUri, subscribeDownloads } from "../../state/downloads";
import { getSettings, subscribeSettings } from "../../state/settings";
import { readJson } from "../../lib/storage";
import { usePlayerCustomization, updatePlayerCustomization } from "../../state/playerCustomization";
import { formatPlayerTime, groupPinMarkers, pinClipLength, pinListenedPercent, pinsForPlayingEpisode } from "../../lib/landscapePins";
import type { Pin } from "../../types/podcast";
import SeekBar from "../SeekBar";
import { MetalSurface } from "../Metal";
import PlayerArtwork from "./PlayerArtwork";
import { PlayerActionButton, PlayerTransport } from "./PlayerControls";

type Props = { onExit: () => void; onOpenPins?: () => void; onOpenCustomization?: () => void };
const layouts = [
  {id: "grandTouring", label: "Touring", full: "Grand Touring", icon: "albums-outline"},
  {id: "road", label: "Road", full: "Road Mode", icon: "car-sport-outline"},
  {id: "pinCommand", label: "Pins", full: "Pin Command Center", icon: "pin-outline"},
] as const;

export default function LandscapePlayer({onExit, onOpenPins, onOpenCustomization}: Props) {
  const theme = useTheme(), chrome = getMetalPalette(theme), insets = useSafeAreaInsets();
  const player = usePlayer(), pins = usePins(), preferences = usePlayerCustomization();
  const sharing = useSharePin();
  const {width, height} = useWindowDimensions();
  const [rows, setRows] = useState<Pin[]>([]), [savedProgress, setSavedProgress] = useState<Record<string, number>>({});
  const [inspected, setInspected] = useState<Pin[]>([]), [error, setError] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<number | null>(null);
  const [backward, setBackward] = useState(15), [forward, setForward] = useState(30);
  const [downloadRevision, setDownloadRevision] = useState(0);
  const [markerWidth, setMarkerWidth] = useState(0);
  const alive = useRef(true), current = useRef(player); current.current = player;
  const podcastId = player.podcast?.id, episodeId = player.episode?.id;
  const layout = preferences.landscapeLayout, road = layout === "road", pinCommand = layout === "pinCommand";
  const isAudiobook = player.episode?.mediaKind === "audiobook", marking = pins.captureState.status === "marking";
  const captureDisabled = !player.episode || !player.podcast || Boolean(player.pin) || isAudiobook;
  const duration = Number.isFinite(player.durationSeconds) ? Math.max(0, player.durationSeconds) : 0;
  const position = preview ?? (Number.isFinite(player.positionSeconds) ? Math.max(0, player.positionSeconds) : 0);
  const percentage = duration ? Math.min(100, Math.max(0, position / duration * 100)) : 0;
  const remaining = Math.max(0, duration - position);
  const short = height < 380;
  const compactPin = pinCommand && height < 500;
  const usableWidth = Math.max(300, width - insets.left - insets.right - 32);
  const narrow = usableWidth < 620, pinNarrow = usableWidth < 570;
  const markerHeight = pinCommand && preferences.landscapePinMarkers && rows.length > 0 && !player.pin && duration > 0 ? 56 : 0;
  const pinPanelHeight = Math.max(120, height - insets.top - insets.bottom - 133 - markerHeight);
  const availableHeight = Math.max(100, height - insets.top - insets.bottom - (pinCommand && preferences.landscapePinMarkers && rows.length && !player.pin ? 166 : 122));
  const scale = preferences.landscapeArtworkSize === "small" ? 0.72 : preferences.landscapeArtworkSize === "medium" ? 0.86 : 1;
  const artSize = Math.floor(Math.max(76, Math.min(usableWidth * (pinCommand ? 0.22 : 0.28), availableHeight * (pinCommand ? 0.65 : 0.95), compactPin ? 88 : road ? 172 : 224) * scale));
  const title = player.pin?.title || player.episode?.title || "Ready when you are";
  const nextLabel = player.pin ? "Next pin" : isAudiobook ? "Next chapter" : "Next episode";
  const markerBuckets = Math.max(1, Math.min(16, Math.floor(markerWidth / 44) || 8));
  const markerGroups = useMemo(() => groupPinMarkers(rows, duration, markerBuckets), [rows, duration, markerBuckets]);
  const markerByBucket = useMemo(() => new Map(markerGroups.map(group => [group.bucket, group.pins])), [markerGroups]);

  useEffect(() => {
    alive.current = true;
    return () => {alive.current = false;};
  }, []);

  useEffect(() => {
    let mounted = true, changed = false;
    const apply = (settings: {skipForwardSeconds: number; skipBackwardSeconds: number}) => {
      if (mounted) {setBackward(settings.skipBackwardSeconds); setForward(settings.skipForwardSeconds);}
    };
    const unsubscribe = subscribeSettings(settings => {changed = true; apply(settings);});
    void getSettings().then(settings => {if (!changed) apply(settings);}).catch(() => {});
    return () => {mounted = false; unsubscribe();};
  }, []);

  useEffect(() => {
    const unsubscribe = subscribeDownloads(() => setDownloadRevision(value => value + 1));
    return () => { unsubscribe(); };
  }, []);

  useEffect(() => {
    let mounted = true, revision = 0;
    setRows([]); setInspected([]); setError(null); setPreview(null);
    async function load() {
      const request = ++revision;
      if (!podcastId || !episodeId || isAudiobook) return;
      try {
        const [stored, progress] = await Promise.all([getAllPins(), readJson<Record<string, number>>("PIN_PLAYBACK", {})]);
        if (mounted && request === revision) {setRows(pinsForPlayingEpisode(stored, podcastId, episodeId)); setSavedProgress(progress);}
      } catch {if (mounted) setError("Saved pins could not be loaded. Open Pins to try again.");}
    }
    void load();
    const unsubscribe = subscribeLibrary(() => {void load();});
    return () => {mounted = false; ++revision; unsubscribe();};
  }, [podcastId, episodeId, isAudiobook, pins.pins, player.pin?.id]);

  useEffect(() => {
    if (!inspected.length) return;
    // Installed when details open, after the host listener: Back closes details first.
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      setInspected([]);
      return true;
    });
    return () => subscription.remove();
  }, [inspected.length]);

  function run(action: () => Promise<void> | void) {
    if (busy) return;
    setBusy(true); setError(null);
    void Promise.resolve().then(action).catch(() => {if (alive.current) setError("That action could not be completed. Please try again.");})
      .finally(() => {if (alive.current) setBusy(false);});
  }
  function control(action: () => Promise<void> | void) {
    void Promise.resolve().then(action).catch(() => {if (alive.current) setError("Playback control could not be completed.");});
  }
  function capture() {
    if (marking && (!pins.pendingPin || pins.pendingPin.episode.id !== player.episode?.id || pins.pendingPin.podcast.id !== player.podcast?.id)) {
      // A capture belongs to its original media. Rotation alone never changes that identity.
      pins.dismissPending();
      return;
    }
    if (captureDisabled || !player.episode || !player.podcast) return;
    if (marking) pins.endCapture(player.positionSeconds);
    else pins.startCapture(player.positionSeconds, player.episode, player.podcast);
  }
  function ready(pin: Pin) {
    void downloadRevision;
    return pinClipLength(pin) > 0 && getDownload(pin.episodeId)?.status === "done";
  }
  function playClip(pin: Pin) {
    const now = current.current;
    if (!now.podcast || !now.episode || now.podcast.id !== pin.podcastId || now.episode.id !== pin.episodeId) return;
    if (!ready(pin)) {setError("This clip needs its downloaded episode. Open Pins to recover the source."); return;}
    if (now.pin?.id === pin.id) {run(() => now.playing ? now.pause() : now.resume()); return;}
    const uri = getPlaybackUri(pin.episodeId, pin.audioUrl || now.episode.audioUrl);
    if (!uri.startsWith("file:")) {setError("This clip needs its downloaded episode. Open Pins to recover the source."); return;}
    pins.dismissPending();
    setInspected([]);
    run(() => now.playPin(now.podcast!, {...now.episode!, title: pin.episodeTitle || now.episode!.title}, uri, pin));
  }
  function seekInEpisode(pin: Pin) {
    const now = current.current;
    if (now.pin || !now.episode || now.episode.id !== pin.episodeId || now.episode.podcastId !== pin.podcastId) return;
    setInspected([]);
    run(() => now.seekTo(pin.positionSeconds));
  }
  function returnToEpisode() {
    const now = current.current;
    if (!now.pin || !now.podcast || !now.episode) return;
    const uri = getPlaybackUri(now.episode.id, now.episode.audioUrl || now.pin.audioUrl || "");
    if (!uri) {setError("The full episode source is unavailable. Open Pins for recovery."); return;}
    pins.dismissPending(); setInspected([]);
    // Explicitly return to full-episode mode at its own saved resume position.
    // Seeking to a marker is a second explicit action after this mode switch completes.
    run(() => now.play(now.podcast!, now.episode!, uri));
  }

  const captureButton = <PlayerActionButton testID="landscape-capture" label={marking ? "Finish Pin" : "Capture Pin"}
    icon={marking ? "stop-circle" : <FontAwesome name="thumb-tack" size={21} color={theme.brandPrimary}/>}
    active={marking} disabled={captureDisabled || busy} height={road ? 58 : compactPin ? 44 : 48} onPress={capture}/>;
  const transport = <PlayerTransport idPrefix="landscape" playing={player.playing} backwardSeconds={backward} forwardSeconds={forward}
    primarySize={road ? (short ? 88 : 104) : (short || compactPin ? 72 : 88)} skipSize={road ? 64 : 52}
    onToggle={() => control(() => player.playing ? player.pause() : player.resume())}
    onBackward={() => control(() => player.skipBackward(backward))} onForward={() => control(() => player.skipForward(forward))}/>;
  const controls = <View style={{width: road ? Math.max(short ? 260 : 276, Math.min(330, usableWidth * 0.47)) : Math.max(short ? 220 : 236, Math.min(252, usableWidth * (pinCommand ? 0.32 : 0.35))), gap: compactPin ? 8 : short ? 6 : 10, justifyContent: "center"}}>
    {transport}
    <View style={{flexDirection: "row", gap: 8}}>
      <View style={{flex: 1}}>{captureButton}</View>
      {road && <View style={{width: 76}}><PlayerActionButton testID="landscape-next" label="Next" icon="play-skip-forward" height={58} compact
        disabled={busy} onPress={() => run(() => player.nextMedia({autoplay: true}))}/></View>}
    </View>
    {!road && <View style={{flexDirection: "row", gap: 8}}>
      <View style={{flex: 1}}><PlayerActionButton testID="landscape-previous" label="Previous" icon="play-skip-back" compact height={compactPin ? 44 : 48}
        onPress={() => run(() => player.previousMedia())} disabled={busy}/></View>
      <View style={{flex: 1}}><PlayerActionButton testID="landscape-next" label={nextLabel} icon="play-skip-forward" compact height={compactPin ? 44 : 48}
        onPress={() => run(() => player.nextMedia({autoplay: true}))} disabled={busy}/></View>
    </View>}
  </View>;

  const metadata = <View style={{gap: 5, minWidth: 0}}>
    <Text style={{color: marking ? theme.error : theme.brandPrimary, fontSize: 10, fontWeight: "800", letterSpacing: 1.3}}>
      {marking ? "CAPTURING A MOMENT" : player.pin ? "PIN CLIP" : isAudiobook ? "AUDIOBOOK" : "NOW PLAYING"}
    </Text>
    <Text testID="landscape-title" numberOfLines={road ? 3 : 2} style={{color: theme.textPrimary, fontSize: compactPin ? 16 : road ? 25 : 21, lineHeight: compactPin ? 19 : road ? 30 : 26, fontWeight: "800", letterSpacing: -0.4}}>{title}</Text>
    <Text numberOfLines={1} style={{color: theme.textSecondary, fontSize: 13, fontWeight: "600"}}>{player.podcast?.title || player.pin?.podcastTitle}</Text>
    {!!player.pin && <Text style={{color: theme.brandPrimary, fontSize: 11}}>{formatPlayerTime(player.pin.positionSeconds)} → {formatPlayerTime(player.pin.endSeconds ?? player.pin.positionSeconds)} · bounded clip</Text>}
  </View>;

  function inspect(pinList: Pin[]) {setInspected(pinList); setError(null);}
  const pinPanel = <MetalSurface testID="landscape-pin-panel" style={{flex: 1, minWidth: 190, ...(compactPin ? {height: pinPanelHeight} : {}), ...(pinNarrow ? {width: "100%", flexBasis: "100%"} : {})}} contentStyle={{padding: 12, ...(compactPin ? {flex: 1, minHeight: 0} : {})}}>
    <View style={{flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 5}}>
      <Text style={{color: theme.textPrimary, fontSize: 15, fontWeight: "800"}}>Episode Pins</Text>
      <Text testID="landscape-pin-count" style={{color: theme.brandPrimary, fontSize: 13, fontWeight: "800"}}>{rows.length}</Text>
    </View>
    <ScrollView testID="landscape-pin-list" style={compactPin ? {flex: 1, minHeight: 0} : {maxHeight: Math.max(100, availableHeight - 34)}} contentContainerStyle={{paddingBottom: 2}} nestedScrollEnabled>
      {!rows.length && <View style={{paddingVertical: 14, gap: 8}}>
        <FontAwesome name="thumb-tack" size={26} color={theme.brandPrimary}/>
        <Text style={{color: theme.textPrimary, fontSize: 14, fontWeight: "700"}}>{isAudiobook ? "Podcast pins" : "Keep the good parts."}</Text>
        <Text style={{color: theme.textSecondary, fontSize: 12, lineHeight: 18}}>{isAudiobook ? "Capture is available during podcast episodes." : "Tap Capture Pin to mark a moment in this episode."}</Text>
      </View>}
      {rows.map(pin => <Pressable key={pin.id} testID={"landscape-pin-" + pin.id} accessibilityRole="button"
        accessibilityLabel={pin.title + ", " + formatPlayerTime(pin.positionSeconds) + " to " + formatPlayerTime(pin.endSeconds ?? pin.positionSeconds)}
        onPress={() => inspect([pin])} style={({pressed}) => ({paddingVertical: 10, opacity: pressed ? 0.7 : 1, borderBottomWidth: 1, borderBottomColor: theme.divider})}>
        <Text numberOfLines={1} style={{color: player.pin?.id === pin.id ? theme.brandPrimary : theme.textPrimary, fontSize: 13, fontWeight: "700"}}>{pin.title || "Saved moment"}</Text>
        <Text style={{color: theme.textSecondary, fontSize: 10, marginTop: 4}}>{formatPlayerTime(pin.positionSeconds)} → {formatPlayerTime(pin.endSeconds ?? pin.positionSeconds)} · {formatPlayerTime(pinClipLength(pin))}</Text>
        {!!pin.note && <Text numberOfLines={2} style={{color: theme.textSecondary, fontSize: 11, lineHeight: 16, marginTop: 4}}>{pin.note}</Text>}
        <View style={{flexDirection: "row", gap: 8, alignItems: "center", marginTop: 6}}>
          <View style={{height: 3, flex: 1, backgroundColor: theme.appBackground, borderRadius: 2, overflow: "hidden"}}><View style={{height: 3, width: `${pinListenedPercent(pin, savedProgress, player.pin?.id, player.positionSeconds)}%`, backgroundColor: theme.brandPrimary}}/></View>
          <Text style={{color: theme.textTertiary, fontSize: 10}}>{pinListenedPercent(pin, savedProgress, player.pin?.id, player.positionSeconds)}%</Text>
        </View>
        {!ready(pin) && <Text style={{color: theme.textTertiary, fontSize: 10, marginTop: 4}}>Inspect timing/source in Pins</Text>}
      </Pressable>)}
    </ScrollView>
  </MetalSurface>;

  return <LinearGradient colors={chrome.panel} testID="landscape-player" style={{flex: 1, paddingTop: insets.top + 8, paddingBottom: insets.bottom + 8, paddingLeft: insets.left + 16, paddingRight: insets.right + 16}}>
    <View style={{flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 8}}>
      <View style={{flex: 1, minWidth: 0}}><Text numberOfLines={1} style={{color: theme.brandPrimary, fontSize: 11, fontWeight: "800", letterSpacing: 1.8}}>PODSTACKER</Text>
        <Text numberOfLines={1} style={{color: theme.textSecondary, fontSize: 10, marginTop: 2}}>{layouts.find(item => item.id === layout)?.full}</Text></View>
      <View accessibilityRole="radiogroup" accessibilityLabel="Landscape layout" style={{flexDirection: "row", backgroundColor: theme.appBackground, borderRadius: 14, padding: 3}}>
        {layouts.map(item => <Pressable key={item.id} testID={"landscape-layout-" + item.id} accessibilityRole="radio" accessibilityLabel={item.full}
          accessibilityState={{checked: layout === item.id}} onPress={() => {void updatePlayerCustomization({landscapeLayout: item.id}).catch(() => setError("This layout could not be saved."));}}
          style={({pressed}) => ({minHeight: 44, minWidth: 52, paddingHorizontal: short ? 8 : 12, borderRadius: 11, justifyContent: "center", alignItems: "center", opacity: pressed ? 0.7 : 1, backgroundColor: layout === item.id ? theme.surfaceVariant : "transparent"})}>
          <Text style={{color: layout === item.id ? theme.brandPrimary : theme.textSecondary, fontSize: 11, fontWeight: "700"}}>{item.label}</Text>
        </Pressable>)}
      </View>
      {onOpenCustomization && <Pressable testID="landscape-customization" accessibilityRole="button" accessibilityLabel="Player Customization" onPress={onOpenCustomization} style={styles.headerButton}><Ionicons name="options-outline" size={22} color={theme.textSecondary}/></Pressable>}
      <Pressable testID="landscape-exit" accessibilityRole="button" accessibilityLabel="Exit landscape player" onPress={onExit} style={styles.headerButton}><Ionicons name="contract-outline" size={23} color={theme.textPrimary}/></Pressable>
    </View>

    <ScrollView testID="landscape-body-scroll" style={{flex: 1, minHeight: 0}} contentContainerStyle={{flexGrow: 1, justifyContent: "center", paddingBottom: 4}} nestedScrollEnabled>
      <View testID={"landscape-layout-body-" + layout} style={{flexDirection: "row", flexWrap: pinCommand && pinNarrow ? "wrap" : "nowrap", alignItems: "center", gap: road ? 20 : 16}}>
        {pinCommand ? <>
          <View style={{width: Math.max(132, Math.min(190, usableWidth * 0.23)), gap: 8}}>
            <PlayerArtwork episode={player.episode ?? undefined} podcast={player.podcast ?? undefined} pin={player.pin ?? undefined} size={artSize} radius={18} testID="landscape-artwork"/>
            {metadata}
          </View>
          {controls}{pinPanel}
        </> : road ? <>
          <View style={{flex: 1, minWidth: 0, flexDirection: narrow ? "column" : "row", gap: 12, alignItems: narrow ? "flex-start" : "center"}}>
            <PlayerArtwork episode={player.episode ?? undefined} podcast={player.podcast ?? undefined} pin={player.pin ?? undefined} size={artSize} radius={20} testID="landscape-artwork"/>
            <View style={{flex: 1, minWidth: 0}}>{metadata}</View>
          </View>
          {controls}
        </> : narrow ? <>
          <View style={{flex: 1, minWidth: 0, gap: 8}}>
            <View style={{flexDirection: "row", alignItems: "center", gap: 10}}>
              <PlayerArtwork episode={player.episode ?? undefined} podcast={player.podcast ?? undefined} pin={player.pin ?? undefined} size={artSize} radius={20} testID="landscape-artwork"/>
              <View style={{flex: 1, minWidth: 0}}>{metadata}</View>
            </View>
          </View>{controls}
        </> : <>
          <PlayerArtwork episode={player.episode ?? undefined} podcast={player.podcast ?? undefined} pin={player.pin ?? undefined} size={artSize} radius={20} testID="landscape-artwork"/>
          <View style={{flex: 1, minWidth: 0, gap: 12}}>{metadata}
            <View style={{flexDirection: "row", alignItems: "baseline", gap: 12}}><Text style={{color: theme.textPrimary, fontSize: short ? 25 : 34, fontVariant: ["tabular-nums"], fontWeight: "700"}}>{formatPlayerTime(position)}</Text><Text style={{color: theme.brandPrimary, fontSize: 13, fontWeight: "700"}}>{Math.round(percentage)}%</Text></View>
          </View>{controls}
        </>}
      </View>
    </ScrollView>

    {!!error && <View style={{flexDirection: "row", alignItems: "center", gap: 10, marginTop: 3}}><Text testID="landscape-error" style={{flex: 1, color: theme.error, fontSize: 11}}>{error}</Text>
      {!!onOpenPins && <Pressable testID="landscape-open-pins" accessibilityRole="button" accessibilityLabel="Open Pins" onPress={onOpenPins} style={{minHeight: 44, justifyContent: "center", paddingHorizontal: 10}}><Text style={{color: theme.brandPrimary, fontWeight: "700", fontSize: 12}}>Open Pins</Text></Pressable>}
    </View>}
    <View testID="landscape-timeline" style={{marginTop: 4, borderTopWidth: 1, borderTopColor: theme.divider, paddingTop: 3}}>
      {pinCommand && preferences.landscapePinMarkers && !player.pin && rows.length > 0 && duration > 0 && <View onLayout={event => setMarkerWidth(event.nativeEvent.layout.width)}>
        <Text style={{color: theme.textTertiary, fontSize: 9}}>PIN MARKERS · CLOSE MARKERS ARE GROUPED</Text>
        <View style={{flexDirection: "row", minHeight: 44}}>
          {Array.from({length: markerBuckets}, (_, bucket) => <View key={bucket} style={{flex: 1, alignItems: "center"}}>
            {markerByBucket.has(bucket) && <Pressable testID={"landscape-marker-" + bucket} accessibilityRole="button"
              accessibilityLabel={`Inspect ${markerByBucket.get(bucket)!.length} ${markerByBucket.get(bucket)!.length === 1 ? "pin" : "pins"} near ${formatPlayerTime(markerByBucket.get(bucket)![0].positionSeconds)}`}
              onPress={() => inspect(markerByBucket.get(bucket)!)} style={{minWidth: 44, height: 44, flexDirection: "row", gap: 3, justifyContent: "center", alignItems: "center"}}>
              <FontAwesome name="thumb-tack" size={16} color={theme.isDark ? "#E9BE69" : "#805719"}/>{markerByBucket.get(bucket)!.length > 1 && <Text style={{color: theme.textSecondary, fontSize: 10}}>{markerByBucket.get(bucket)!.length}</Text>}
            </Pressable>}
          </View>)}
        </View>
      </View>}
      <SeekBar identity={(episodeId || "") + ":" + (player.pin?.id || "")} position={player.positionSeconds} duration={duration}
        label={player.pin ? "Seek within saved pin clip" : isAudiobook ? "Seek audiobook chapter" : "Seek episode"}
        onSeek={seconds => player.seekTo(seconds)} onPreview={setPreview}/>
      <View style={{flexDirection: "row", justifyContent: "space-between", gap: 8}}>
        <Text style={[styles.time, {color: theme.textSecondary}]}>{formatPlayerTime(position)}</Text>
        <Text style={[styles.time, {color: theme.brandPrimary}]}>{Math.round(percentage)}% · {duration ? "−" + formatPlayerTime(remaining) + " left" : "Duration unavailable"}</Text>
        <Text style={[styles.time, {color: theme.textSecondary}]}>{duration ? formatPlayerTime(duration) : "--:--"}</Text>
      </View>
    </View>

    {inspected.length > 0 && <View testID="landscape-pin-inspector" style={styles.inspectorShade}>
      <Pressable accessibilityRole="button" accessibilityLabel="Close pin details" onPress={() => setInspected([])} style={StyleSheet.absoluteFill}/>
      <MetalSurface style={{width: "100%", maxWidth: 620, maxHeight: "94%"}} contentStyle={{padding: 16}}>
        <View style={{flexDirection: "row", alignItems: "center", gap: 10}}><Text style={{flex: 1, color: theme.textPrimary, fontSize: 20, fontWeight: "800"}}>Saved {inspected.length > 1 ? "Pins" : "Pin"}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Close pin details" onPress={() => setInspected([])} style={styles.headerButton}><Ionicons name="close" size={24} color={theme.textSecondary}/></Pressable></View>
        <ScrollView style={{maxHeight: Math.max(120, height - insets.top - insets.bottom - 100)}} contentContainerStyle={{paddingBottom: 6}} nestedScrollEnabled>
          {inspected.map(pin => <View key={pin.id} style={{paddingVertical: 10, gap: 8, borderTopWidth: 1, borderTopColor: theme.divider}}>
            <Text style={{color: theme.textPrimary, fontSize: 17, fontWeight: "800"}}>{pin.title || "Saved moment"}</Text>
            <Text style={{color: theme.textSecondary, fontSize: 12}}>{pin.episodeTitle || player.episode?.title}</Text>
            <Text style={{color: theme.brandPrimary, fontSize: 12}}>{formatPlayerTime(pin.positionSeconds)} → {formatPlayerTime(pin.endSeconds ?? pin.positionSeconds)} · {formatPlayerTime(pinClipLength(pin))} clip</Text>
            {!!pin.note && <Text style={{color: theme.textPrimary, fontSize: 13, lineHeight: 19}}>{pin.note}</Text>}
            <View style={{alignSelf: "flex-start", height: 44}}><PlayerActionButton testID={"landscape-share-pin-" + pin.id} label="Share Pin" icon="share-social-outline" onPress={() => sharing.openSharePin(pin)}/></View>
            <Text style={{color: theme.textSecondary, fontSize: 11}}>{pinListenedPercent(pin, savedProgress, player.pin?.id, player.positionSeconds)}% of clip listened</Text>
            <View style={{flexDirection: "row", gap: 10}}>
              <View style={{flex: 1}}><PlayerActionButton testID={"landscape-play-pin-" + pin.id} label={player.pin?.id === pin.id && player.playing ? "Pause clip" : "Play clip"}
                icon={player.pin?.id === pin.id && player.playing ? "pause" : "play"} disabled={busy || !ready(pin)} onPress={() => playClip(pin)}/></View>
              <View style={{flex: 1}}>{player.pin ? <PlayerActionButton testID={"landscape-return-episode-" + pin.id} label="Return to episode" icon="return-up-back" disabled={busy} onPress={returnToEpisode}/>
                : <PlayerActionButton testID={"landscape-seek-pin-" + pin.id} label="Seek here in episode" icon="navigate-outline" disabled={busy || !duration} onPress={() => seekInEpisode(pin)}/>}</View>
            </View>
            {!!player.pin && <Text style={{color: theme.textSecondary, fontSize: 11, lineHeight: 16}}>Playing a bounded clip. Return to the full episode at its saved position, then choose this marker to seek there.</Text>}
            {!ready(pin) && <Text style={{color: theme.textSecondary, fontSize: 11}}>This clip needs valid timing and downloaded audio. Open Pins to inspect or recover it.</Text>}
          </View>)}
          {!!onOpenPins && <PlayerActionButton testID="landscape-inspector-open-pins" label="Open Pins" icon="open-outline" onPress={onOpenPins}/>}
        </ScrollView>
      </MetalSurface>
    </View>}
  </LinearGradient>;
}

const styles = StyleSheet.create({
  headerButton: {width: 44, height: 44, alignItems: "center", justifyContent: "center", borderRadius: 12},
  time: { fontSize: 11, fontWeight: "600", fontVariant: ["tabular-nums"]},
  inspectorShade: {...StyleSheet.absoluteFillObject, backgroundColor: "#000000B5", alignItems: "center", justifyContent: "center", padding: 18},
});
