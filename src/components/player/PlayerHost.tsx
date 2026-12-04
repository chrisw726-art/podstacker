import { useCallback, useEffect, useState } from "react";
import { AppState, BackHandler, StatusBar, StyleSheet, View, useWindowDimensions } from "react-native";
import { usePathname, useRouter } from "expo-router";
import { usePlayer } from "../../state/player";
import { getPlayerCustomization, usePlayerCustomization } from "../../state/playerCustomization";
import { useTheme } from "../../theme/ThemeProvider";
import MiniPlayer from "../MiniPlayer";
import LandscapePlayer from "./LandscapePlayer";

// This host owns presentation only. PlayerProvider remains the sole audio owner.
// Keep the portrait component mounted while its full-screen landscape sibling is visible.
export default function PlayerHost({onLandscapeActiveChange}: {onLandscapeActiveChange?: (active: boolean) => void}) {
  const player = usePlayer(), preferences = usePlayerCustomization(), theme = useTheme();
  const pathname = usePathname(), router = useRouter();
  const {width, height} = useWindowDimensions();
  const landscape = width > height && height > 0;
  const [dismissed, setDismissed] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [preferencesReady, setPreferencesReady] = useState(false);
  const [foreground, setForeground] = useState(AppState.currentState !== "background" && AppState.currentState !== "inactive");
  const showDock = pathname === "/" || ["/library", "/search", "/downloads", "/pins", "/stacks", "/audiobooks"].some(route => pathname === route || pathname.startsWith(route + "/"));
  const active = foreground && showDock && landscape && (manualOpen || (preferencesReady && preferences.landscapeEnabled)) && Boolean(player.episode) && !dismissed;

  const closeLandscape = useCallback(() => {setDismissed(true); setManualOpen(false);}, []);
  const openLandscape = useCallback(() => {setDismissed(false); setManualOpen(true);}, []);
  const openCustomization = useCallback(() => {router.push("/player-customization");}, [router]);
  const openPins = useCallback(() => {setDismissed(true); setManualOpen(false); router.dismissTo("/pins");}, [router]);

  useEffect(() => {if (!landscape) {setDismissed(false); setManualOpen(false);}}, [landscape]);
  useEffect(() => {
    let alive = true;
    void getPlayerCustomization().then(() => {if (alive) setPreferencesReady(true);}).catch(() => {});
    return () => {alive = false;};
  }, []);
  useEffect(() => {
    const listener = AppState.addEventListener("change", state => setForeground(state === "active"));
    return () => listener.remove();
  }, []);
  useEffect(() => {onLandscapeActiveChange?.(active);}, [active, onLandscapeActiveChange]);
  useEffect(() => {
    if (!active) return;
    const listener = BackHandler.addEventListener("hardwareBackPress", () => {closeLandscape(); return true;});
    return () => listener.remove();
  }, [active, closeLandscape]);

  return <>
    <MiniPlayer hidden={!foreground || !showDock || active} onOpenCustomization={openCustomization}
      onOpenLandscape={showDock && landscape && Boolean(player.episode) ? openLandscape : undefined}/>
    {active && <View testID="landscape-player-host" accessibilityViewIsModal
      style={[StyleSheet.absoluteFillObject, {zIndex: 40, elevation: 40, backgroundColor: theme.appBackground}]}>
      <StatusBar hidden />
      <LandscapePlayer onExit={closeLandscape} onOpenPins={openPins} onOpenCustomization={openCustomization}/>
    </View>}
  </>;
}
