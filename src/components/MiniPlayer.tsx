import { AccessibilityInfo, Keyboard, LayoutAnimation, PanResponder, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FontAwesome, Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme } from "../theme/ThemeProvider";
import { getMetalPalette } from "../theme/themes";
import { usePlayer } from "../state/player";
import { usePins } from "../state/pins";
import { getSettings, subscribeSettings } from "../state/settings";
import { updatePlayerCustomization, usePlayerCustomization } from "../state/playerCustomization";
import { expandedAfterPlayerSwipe, shouldClaimPlayerSwipe } from "../lib/playerGestures";
import { MetalPlayButton } from "./Metal";
import SeekBar from "./SeekBar";
import PlayerArtwork from "./player/PlayerArtwork";
import { PlayerActionButton, PlayerTransport } from "./player/PlayerControls";

type Props = { hidden?: boolean; onOpenCustomization?: () => void; onOpenLandscape?: () => void };

/** One portrait presentation. Rotation and appearance never recreate the audio owner. */
export default function MiniPlayer({ hidden = false, onOpenCustomization, onOpenLandscape }: Props) {
  const theme = useTheme(), chrome = useMemo(() => getMetalPalette(theme), [theme]);
  const insets = useSafeAreaInsets(), { width, height } = useWindowDimensions();
  const player = usePlayer(), pins = usePins(), customization = usePlayerCustomization();
  const [expanded, setExpanded] = useState(false);
  const [seekPreview, setSeekPreview] = useState<number | null>(null);
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(true);
  const [intervals, setIntervals] = useState({ backward: 15, forward: 30 });
  const [classicMeasure, setClassicMeasure] = useState<{ compact: boolean; height: number } | null>(null);
  const seekActive = useRef(false), scrollActive = useRef(false);
  const compact = height < 700;
  const landscape = width > height;
  const layout = customization.portraitLayout;
  const thumb = layout !== "standard";
  const leftThumb = layout === "leftThumb";
  const contentWidth = Math.max(180, Math.min(760, width - Math.max(insets.left, 12) - Math.max(insets.right, 12)) - (compact ? 24 : 32) - 2);
  const thumbShare = customization.portraitArtworkSize === "small" ? 0.45 : customization.portraitArtworkSize === "medium" ? 0.50 : 0.55;
  const artSize = thumb
    ? Math.floor(Math.min(contentWidth * thumbShare, compact ? 160 : 220))
    : Math.min(compact ? 106 : 164, Math.floor(contentWidth * (customization.portraitArtworkSize === "small" ? 0.38 : customization.portraitArtworkSize === "medium" ? 0.45 : 0.52)));
  const captureMismatch = pins.captureState.status === "marking" && Boolean(pins.pendingPin && (pins.pendingPin.episode.id !== player.episode?.id || pins.pendingPin.podcast.id !== player.podcast?.id));
  const maxPanelHeight = Math.max(150, Math.min(height * 0.74, height - insets.top - insets.bottom - 154));
  // Keep Classic's seek and action controls visible while only its artwork/metadata can scroll.
  const classicControlsHeight = classicMeasure?.compact === compact ? classicMeasure.height : compact ? 167 : 198;
  const expandedChromeHeight = compact ? 91 : 104; // Footer, rim, panel padding and the 44px heading row.
  const scrollHeight = thumb ? Math.max(100, maxPanelHeight - (compact ? 65 : 76))
    : Math.max(48, maxPanelHeight - expandedChromeHeight - classicControlsHeight);

  const changeExpansion = useCallback((value: boolean) => {
    if (value && onOpenLandscape) { onOpenLandscape(); return; }
    if (customization.portraitAnimations && !reducedMotion) LayoutAnimation.configureNext({ ...LayoutAnimation.Presets.easeInEaseOut, duration: 200 });
    setExpanded(value);
  }, [onOpenLandscape, customization.portraitAnimations, reducedMotion]);
  const swipe = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => false,
    onStartShouldSetPanResponderCapture: () => false,
    onMoveShouldSetPanResponder: (_event, gesture) => !seekActive.current && !scrollActive.current && shouldClaimPlayerSwipe(expanded, gesture),
    onMoveShouldSetPanResponderCapture: (_event, gesture) => !seekActive.current && !scrollActive.current && shouldClaimPlayerSwipe(expanded, gesture),
    onPanResponderRelease: (_event, gesture) => {
      const next = expandedAfterPlayerSwipe(expanded, gesture);
      if (next !== expanded) changeExpansion(next);
    },
    onPanResponderTerminationRequest: () => false,
  }), [expanded, changeExpansion]);

  useEffect(() => {
    const show = Keyboard.addListener("keyboardDidShow", () => setKeyboardVisible(true));
    const hide = Keyboard.addListener("keyboardDidHide", () => setKeyboardVisible(false));
    return () => { show.remove(); hide.remove(); };
  }, []);
  useEffect(() => {
    let mounted = true;
    void AccessibilityInfo.isReduceMotionEnabled().then(value => { if (mounted) setReducedMotion(value); }).catch(() => {});
    const subscription = AccessibilityInfo.addEventListener("reduceMotionChanged", setReducedMotion);
    return () => { mounted = false; subscription.remove(); };
  }, []);
  useEffect(() => {
    let mounted = true, receivedUpdate = false;
    const apply = (settings: Awaited<ReturnType<typeof getSettings>>) => {
      if (mounted) setIntervals({ backward: settings.skipBackwardSeconds, forward: settings.skipForwardSeconds });
    };
    const unsubscribe = subscribeSettings(settings => { receivedUpdate = true; apply(settings); });
    void getSettings().then(settings => { if (!receivedUpdate) apply(settings); }).catch(error => console.warn("Player intervals could not be loaded", error));
    return () => { mounted = false; unsubscribe(); };
  }, []);
  useEffect(() => { scrollActive.current = false; }, [expanded, layout, hidden]);
  useEffect(() => {
    if (pins.captureState.status === "marking" && (player.pin || !player.episode || !player.podcast || player.episode.mediaKind === "audiobook" || captureMismatch)) pins.dismissPending();
  }, [pins.captureState.status, player.pin, player.episode?.id, player.episode?.mediaKind, player.podcast?.id, captureMismatch]);

  const marking = pins.captureState.status === "marking";
  const audiobook = player.episode?.mediaKind === "audiobook";
  const episodeNavigation = Boolean(player.episode && !player.pin && !audiobook);
  const captureDisabled = !player.episode || !player.podcast || Boolean(player.pin) || audiobook;
  const duration = Number.isFinite(player.durationSeconds) ? Math.max(0, player.durationSeconds) : 0;
  const position = seekPreview ?? (Number.isFinite(player.positionSeconds) ? Math.max(0, player.positionSeconds) : 0);
  const progress = duration > 0 ? Math.min(100, Math.max(0, position / duration * 100)) : 0;
  const title = player.pin?.title || player.episode?.title || "Choose an episode";
  const podcastTitle = player.podcast?.title || player.pin?.podcastTitle || "Podcast";
  const nextLabel = player.pin ? "Next pin" : audiobook ? "Next chapter" : "Next episode";
  const status = marking ? "MARKING A MOMENT" : player.pin ? "PIN CLIP" : audiobook ? "AUDIOBOOK" : "NOW PLAYING";
  const footerStyle = { backgroundColor: theme.appBackground, paddingLeft: Math.max(insets.left, 12), paddingRight: Math.max(insets.right, 12), paddingTop: 8, paddingBottom: 10, flexShrink: 0 as const };
  const handleCapture = () => {
    if (captureMismatch) { pins.dismissPending(); return; }
    if (captureDisabled) { if (player.pin || audiobook) pins.dismissPending(); return; }
    if (pins.captureState.status === "idle") pins.startCapture(player.positionSeconds, player.episode!, player.podcast!);
    else pins.endCapture(player.positionSeconds);
  };
  const next = () => { void player.nextMedia({ autoplay: true }).catch(error => console.warn("Next item could not be played", error)); };
  const previous = () => { void player.previousEpisode().catch(error => console.warn("Previous episode could not be played", error)); };
  const chooseLayout = (portraitLayout: typeof layout) => { void updatePlayerCustomization({ portraitLayout }).catch(error => console.warn("Player layout could not be saved", error)); };
  const artwork = (size: number) => <PlayerArtwork episode={player.episode ?? undefined} podcast={player.podcast ?? undefined} pin={player.pin ?? undefined} size={size} radius={Math.max(10, Math.min(22, size * 0.1))} testID="player-artwork"/>;
  const metadata = (centered = false) => <View style={{ alignItems: centered ? "center" : "flex-start", width: "100%", minWidth: 0, gap: 3 }}>
    <Text testID="player-mode" style={{ color: marking ? theme.error : theme.brandPrimary, fontSize: 9, fontWeight: "900", letterSpacing: 1.4 }}>{status}</Text>
    <Text testID="player-episode-title" numberOfLines={compact ? 1 : 2} style={{ color: theme.textPrimary, fontSize: thumb ? 14 : 15, lineHeight: thumb ? 18 : 20, fontWeight: "800", textAlign: centered ? "center" : "left" }}>{title}</Text>
    <Text testID="player-podcast-title" numberOfLines={1} style={{ color: theme.textSecondary, fontSize: 12, lineHeight: 16, textAlign: centered ? "center" : "left" }}>{podcastTitle}</Text>
  </View>;
  const capture = <PlayerActionButton testID="player-capture" label={marking ? "Finish pin" : "Capture pin"}
    icon={marking ? "stop-circle" : <FontAwesome name="thumb-tack" size={20} color={theme.brandPrimary}/>}
    active={marking} disabled={captureDisabled} onPress={handleCapture} height={compact ? 44 : 48} compact={thumb || compact}
    style={thumb ? { width: "100%" } : { flex: 1 }}/>;
  const nextButton = <PlayerActionButton testID="player-next" label={nextLabel} icon="play-skip-forward" onPress={next}
    height={compact ? 44 : 48} compact={thumb || compact} style={thumb ? { width: "100%" } : { flex: 1 }}/>;
  const transport = <PlayerTransport playing={player.playing} backwardSeconds={intervals.backward} forwardSeconds={intervals.forward}
    onToggle={() => { void (player.playing ? player.pause() : player.resume()); }} onBackward={() => { void player.skipBackward(intervals.backward); }}
    onForward={() => { void player.skipForward(intervals.forward); }} onPrevious={episodeNavigation ? previous : undefined} onNext={episodeNavigation ? next : undefined}
    vertical={thumb} primarySize={compact ? 64 : thumb ? 76 : 84} skipSize={compact ? 44 : 52}/>;
  const timeline = <View style={{ width: "100%", marginTop: compact ? 2 : 5 }}>
    <SeekBar identity={(player.episode?.id || "") + ":" + (player.pin?.id || "")} position={player.positionSeconds} duration={duration}
      label={player.pin ? "Seek within pin clip" : audiobook ? "Seek audiobook chapter" : "Seek episode"} onSeek={seconds => player.seekTo(seconds)}
      onPreview={setSeekPreview} onInteractionChange={value => { seekActive.current = value; }}/>
    <View style={styles.timeRow}>
      <Text style={[styles.time, { color: theme.textSecondary }]}>{formatTime(position)}</Text>
      <Text style={[styles.percentage, { color: theme.textSecondary }]}>{Math.round(progress)}% played</Text>
      <Text style={[styles.time, { color: theme.textSecondary }]}>{duration > 0 ? formatTime(duration) : "--:--"}</Text>
    </View>
  </View>;

  // Keep the component mounted when the landscape host covers it so portrait expansion is restored.
  if (hidden || keyboardVisible) return null;
  if (!player.episode) return <View testID="player-footer" style={footerStyle}>
    <LinearGradient colors={chrome.rim} style={styles.rim}><LinearGradient colors={chrome.panel} style={[styles.panel, styles.idle]}>
      <Ionicons name="headset-outline" size={27} color={theme.brandPrimary}/>
      <View style={{ flex: 1, minWidth: 0 }}><Text style={{ color: theme.textPrimary, fontSize: 14, fontWeight: "800" }}>Ready when you are.</Text><Text style={{ color: theme.textSecondary, fontSize: 11, marginTop: 4 }}>Choose an episode to start listening.</Text></View>
    </LinearGradient></LinearGradient>
  </View>;

  if (!expanded || (landscape && onOpenLandscape)) return <View testID="player-footer" {...swipe.panHandlers} style={footerStyle}>
    <LinearGradient colors={chrome.rim} style={styles.rim}><LinearGradient colors={chrome.panel} style={[styles.panel, styles.dock]}>
      <View style={styles.dockRow}>
        <Pressable testID="player-expand" accessibilityRole="button" accessibilityLabel="Expand player" accessibilityState={{ expanded: false }}
          accessibilityHint="Tap or swipe up to show the full playback controls." onPress={() => changeExpansion(true)} style={({ pressed }) => ({ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 9, minHeight: 56, opacity: pressed ? 0.7 : 1 })}>
          {artwork(compact ? 42 : 48)}
          <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
            <View style={{ flexDirection: "row", gap: 4, alignItems: "center" }}><Text style={{ color: marking ? theme.error : theme.brandPrimary, fontSize: 8, fontWeight: "900", letterSpacing: 1 }}>{marking ? "MARKING" : player.pin ? "PIN CLIP" : audiobook ? "AUDIOBOOK" : "NOW PLAYING"}</Text><Ionicons name="chevron-up" size={12} color={theme.brandPrimary}/></View>
            <Text numberOfLines={1} style={{ color: theme.textPrimary, fontSize: 12, lineHeight: 16, fontWeight: "800" }}>{title}</Text>
            <Text numberOfLines={1} style={{ color: theme.textSecondary, fontSize: 10 }}>{podcastTitle}</Text>
          </View>
        </Pressable>
        <MetalPlayButton testID="player-play-pause" playing={player.playing} size={56} onPress={() => { void (player.playing ? player.pause() : player.resume()); }}/>
        <Pressable testID="player-forward-30" accessibilityRole="button" accessibilityLabel="Forward 30 seconds" onPress={() => { void player.skipForward(30); }}
          style={({ pressed }) => ({ width: 52, height: 52, borderRadius: 17, opacity: pressed ? 0.75 : 1 })}>
          <LinearGradient colors={chrome.subtleRim} style={[styles.rim, { borderRadius: 17, maxWidth: undefined }]}><LinearGradient colors={chrome.subtleFace} style={{ flex: 1, minHeight: 50, borderRadius: 16, justifyContent: "center", alignItems: "center", gap: 1 }}>
            <Ionicons name="play-forward" size={22} color={theme.textPrimary}/><Text style={{ color: theme.textPrimary, fontSize: 11, fontWeight: "900" }}>30</Text>
          </LinearGradient></LinearGradient>
        </Pressable>
      </View>
      <View testID="player-progress" accessible accessibilityRole="progressbar" accessibilityLabel={player.pin ? "Pin playback progress" : "Episode playback progress"} accessibilityValue={{ min: 0, max: 100, now: Math.round(progress) }} style={{ height: 3, borderRadius: 2, overflow: "hidden", backgroundColor: theme.appBackground, marginTop: 8 }}>
        <LinearGradient colors={[theme.brandPrimary, theme.brandSecondary]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={{ height: "100%", width: (progress + "%") as `${number}%` }}/>
      </View>
      <View style={[styles.timeRow, { marginTop: 5 }]}><Text style={[styles.time, { color: theme.textSecondary }]}>{formatTime(position)}</Text><Text style={[styles.percentage, { color: theme.textSecondary }]}>{Math.round(progress)}%</Text><Text style={[styles.time, { color: theme.textSecondary }]}>{duration > 0 ? formatTime(duration) : "--:--"}</Text></View>
      {marking && !captureDisabled && <Pressable testID="player-compact-finish" accessibilityRole="button" accessibilityLabel="Finish pin capture" onPress={handleCapture}
        style={({ pressed }) => ({ minHeight: 44, flexDirection: "row", gap: 7, justifyContent: "center", alignItems: "center", marginTop: 6, borderRadius: 10, backgroundColor: theme.error + "24", opacity: pressed ? 0.7 : 1 })}>
        <Ionicons name="stop-circle" size={20} color={theme.error}/><Text style={{ color: theme.error, fontSize: 11, fontWeight: "800" }}>Finish pin</Text>
      </Pressable>}
    </LinearGradient></LinearGradient>
  </View>;

  return <View testID="player-footer" {...swipe.panHandlers} style={footerStyle}>
    <LinearGradient colors={chrome.rim} style={styles.rim}><LinearGradient colors={chrome.panel} style={[styles.panel, { padding: compact ? 11 : 15 }]}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 4, marginBottom: compact ? 5 : 10 }}>
        <View accessibilityRole="radiogroup" accessibilityLabel="Player layout" style={{ flexDirection: "row", flex: 1, minWidth: 0, padding: 2, borderRadius: 12, backgroundColor: theme.appBackground, borderWidth: 1, borderColor: theme.divider }}>
          {(["standard", "rightThumb", "leftThumb"] as const).map(value => <Pressable testID={"player-layout-" + value} key={value} accessibilityRole="radio"
            accessibilityLabel={(value === "standard" ? "Classic" : value === "rightThumb" ? "Right thumb" : "Left thumb") + " player layout"}
            accessibilityState={{ checked: value === layout }} onPress={() => chooseLayout(value)}
            style={({ pressed }) => ({ minHeight: 36, flex: 1, alignItems: "center", justifyContent: "center", borderRadius: 9, backgroundColor: value === layout ? theme.surfaceVariant : "transparent", opacity: pressed ? 0.7 : 1 })}>
            <Text style={{ color: value === layout ? theme.brandPrimary : theme.textSecondary, fontSize: 10, fontWeight: "800" }}>{value === "standard" ? "Classic" : value === "rightThumb" ? "Right" : "Left"}</Text>
          </Pressable>)}
        </View>
        {onOpenCustomization && <Pressable testID="player-customize" accessibilityRole="button" accessibilityLabel="Player customization" onPress={onOpenCustomization} style={styles.iconButton}><Ionicons name="options-outline" size={21} color={theme.textSecondary}/></Pressable>}
        <Pressable testID="player-collapse" accessibilityRole="button" accessibilityLabel="Minimize player" accessibilityState={{ expanded: true }} onPress={() => changeExpansion(false)} style={styles.iconButton}><Ionicons name="chevron-down" size={22} color={theme.textSecondary}/></Pressable>
      </View>
      <ScrollView testID="player-expanded-scroll" style={{ maxHeight: scrollHeight, flexGrow: 0 }}
        showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 2 }}
        onTouchStart={() => { scrollActive.current = true; }} onTouchEnd={() => { scrollActive.current = false; }} onTouchCancel={() => { scrollActive.current = false; }}>
        {thumb ? <View testID={"player-body-" + layout} style={{ flexDirection: leftThumb ? "row-reverse" : "row", alignItems: "stretch", gap: 12 }}>
          <View testID="player-artwork-column" style={{ width: artSize, gap: compact ? 6 : 8, justifyContent: "space-between", minWidth: 0 }}>
            {artwork(artSize)}{metadata()}
          </View>
          <View testID="player-thumb-controls" style={{ flex: 1, minWidth: 96, alignItems: "stretch", gap: compact ? 4 : 7 }}>
            {transport}{capture}{!episodeNavigation && nextButton}
          </View>
        </View> : <View testID="player-body-standard" style={{ flexDirection: compact ? "row" : "column", gap: compact ? 10 : 7, alignItems: "center" }}>
          {artwork(artSize)}
          <View testID="player-classic-metadata" style={{ width: compact ? undefined : "100%", flex: compact ? 1 : undefined, minWidth: 0, gap: compact ? 6 : 7 }}>
            {metadata(!compact)}
          </View>
        </View>}
        {thumb && timeline}
      </ScrollView>
      {!thumb && <View testID="player-classic-controls" style={{ width: "100%", gap: compact ? 6 : 8, flexShrink: 0 }}
        onLayout={event => {
          const measured = event.nativeEvent.layout.height;
          if (Number.isFinite(measured) && measured > 0) setClassicMeasure(previous => previous?.compact === compact && Math.abs(previous.height - measured) < 0.5 ? previous : { compact, height: measured });
        }}>
        {timeline}{transport}
        <View style={{ flexDirection: "row", gap: 8, width: "100%" }}>{capture}{!episodeNavigation && nextButton}</View>
      </View>}
    </LinearGradient></LinearGradient>
  </View>;
}

function formatTime(seconds: number) {
  const value = Math.floor(Math.max(0, seconds)), hours = Math.floor(value / 3600), minutes = Math.floor(value % 3600 / 60), rest = String(value % 60).padStart(2, "0");
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${rest}` : `${minutes}:${rest}`;
}
const styles = StyleSheet.create({
  rim: { width: "100%", maxWidth: 760, alignSelf: "center", padding: 1, borderRadius: 25 },
  panel: { borderRadius: 24, overflow: "hidden", padding: 14 },
  dock: { paddingHorizontal: 11, paddingVertical: 10 },
  dockRow: { flexDirection: "row", gap: 8, alignItems: "center" },
  idle: { flexDirection: "row", alignItems: "center", gap: 12 },
  timeRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  time: { fontSize: 11, fontVariant: ["tabular-nums"] },
  percentage: { fontSize: 10, fontVariant: ["tabular-nums"] },
  iconButton: { width: 44, height: 44, alignItems: "center", justifyContent: "center", borderRadius: 10 },
});
