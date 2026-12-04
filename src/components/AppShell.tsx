import { usePathname, useRouter } from "expo-router";
import { Animated, Image, Pressable, ScrollView, StyleSheet, Text, View, StatusBar, useWindowDimensions } from "react-native";
import { useTheme } from "../theme/ThemeProvider";
import { getMetalPalette } from "../theme/themes";
import { useState, useEffect, useMemo } from "react";
import { usePins } from "../state/pins";
import { FontAwesome, Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import PinModal from "./PinModal";
import AppMenu from "./AppMenu";
import PlayerHost from "./player/PlayerHost";

const tabs = [
  { key: "library", label: "Library", route: "/library", icon: "library-outline" },
  { key: "search", label: "Search", route: "/search", icon: "search-outline" },
  { key: "downloads", label: "Downloads", route: "/downloads", icon: "download-outline" },
  { key: "pins", label: "Pins", route: "/pins", icon: "pin-outline" },
  { key: "audiobooks", label: "Audiobooks", route: "/audiobooks", icon: "book-outline" },
] as const;
const audioTabs = [
  { key: "search", label: "Search", route: "/audiobooks", icon: "search-outline" },
  { key: "categories", label: "Categories", route: "/audiobooks/categories", icon: "grid-outline" },
  { key: "downloads", label: "Downloads", route: "/audiobooks/downloads", icon: "download-outline" },
] as const;

export function AppShell({ children }: { children: React.ReactNode }) {
  const theme = useTheme(), chrome = getMetalPalette(theme), insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const router = useRouter(), path = usePathname();
  const [pinModalVisible, setPinModalVisible] = useState(false);
  const [menuVisible, setMenuVisible] = useState(false);
  const [landscapePlayerVisible, setLandscapePlayerVisible] = useState(false);
  const pins = usePins(), audiobookOpen = path.startsWith("/audiobooks");
  const [unfold] = useState(() => new Animated.Value(audiobookOpen ? 1 : 0));
  const secondaryHeight = useMemo(
    () => unfold.interpolate({ inputRange: [0, 1], outputRange: [0, 48] }),
    [unfold],
  );
  const secondaryTranslation = useMemo(
    () => unfold.interpolate({ inputRange: [0, 1], outputRange: [-48, 0] }),
    [unfold],
  );
  const logoWidth = Math.max(120, Math.min(208, width - insets.left - insets.right - 132));
  useEffect(() => {
    if (pins.pendingPin && pins.captureState.status === "idle") setPinModalVisible(true);
  }, [pins.pendingPin, pins.captureState.status]);
  useEffect(() => {
    const animation = Animated.timing(unfold, { toValue: audiobookOpen ? 1 : 0, duration: 220, useNativeDriver: false });
    animation.start();
    return () => animation.stop();
  }, [audiobookOpen, unfold]);
  function isActive(tab: string) {
    if (tab === "library") return path === "/" || path.startsWith("/library");
    if (tab === "pins" && path === "/stacks") return true;
    return path.startsWith("/" + tab);
  }
  function audioActive(key: string) {
    if (key === "categories") return path.startsWith("/audiobooks/categories");
    if (key === "downloads") return path.startsWith("/audiobooks/downloads");
    return !path.startsWith("/audiobooks/categories") && !path.startsWith("/audiobooks/downloads");
  }
  return (
    <View testID="app-shell" style={{ flex: 1, width: "100%", minWidth: 0, alignSelf: "stretch", paddingBottom: insets.bottom, backgroundColor: theme.appBackground }}>
      <View testID="app-main-presentation" accessibilityElementsHidden={landscapePlayerVisible}
        importantForAccessibility={landscapePlayerVisible ? "no-hide-descendants" : "auto"}
        style={{flex: 1, width: "100%", minHeight: 0}}>
      <StatusBar barStyle={theme.isDark ? "light-content" : "dark-content"} backgroundColor={theme.surface} />
      <LinearGradient colors={chrome.panel} style={{ width: "100%", paddingTop: insets.top, paddingLeft: insets.left, paddingRight: insets.right }}>
        <View style={styles.identityRow}>
          <View style={{ flex: 1, minWidth: 0 }}>
            {/* Original transparent artwork, with only its empty right margin clipped. */}
            <View style={{ width: logoWidth, height: 40, overflow: "hidden" }}>
              <Image testID="header-original-logo" accessibilityLabel="PodStacker" source={require("../../assets/branding/logo_horizontal_3x.png")}
                resizeMode="contain" style={{ width: logoWidth * 1.46, height: logoWidth * 1.46 * 0.15 }} />
            </View>
          </View>
          <Pressable onPress={() => setMenuVisible(true)} accessibilityRole="button" accessibilityLabel="Open menu"
            style={({ pressed }) => [styles.settings, { backgroundColor: theme.surfaceVariant, borderColor: theme.divider, opacity: pressed ? 0.7 : 1 }]}>
            <Ionicons name="menu-outline" size={23} color={theme.textSecondary} />
          </Pressable>
        </View>
      </LinearGradient>
      <View testID="app-top-navigation" style={{ width: "100%", alignSelf: "stretch", flexShrink: 0, paddingLeft: insets.left, paddingRight: insets.right, backgroundColor: theme.surface, borderBottomWidth: 1, borderBottomColor: theme.divider }}>
        <ScrollView testID="main-navigation-scroll" horizontal showsHorizontalScrollIndicator={false}
          style={{ width: "100%", height: 52, flexGrow: 0, flexShrink: 0 }}
          contentContainerStyle={{ flexDirection: "row", flexGrow: 1, alignItems: "stretch", paddingHorizontal: 6 }}>
          {tabs.map(tab => {
            const active = isActive(tab.key), color = active ? theme.brandPrimary : theme.textSecondary;
            return <Pressable testID={"main-nav-" + tab.key} key={tab.key} disabled={active} onPress={() => router.dismissTo(tab.route)}
              accessibilityRole="tab" accessibilityLabel={tab.label} accessibilityState={{ selected: active }}
              style={[styles.tab, { backgroundColor: active ? theme.brandPrimary + "14" : "transparent", borderBottomColor: active ? theme.brandPrimary : "transparent" }]}>
              {tab.key === "pins" ? <FontAwesome name="thumb-tack" size={20} color={color} /> : <Ionicons name={tab.icon} size={20} color={color} />}
              <Text numberOfLines={1} style={{ color, fontWeight: active ? "800" : "600", fontSize: 11 }}>{tab.label}</Text>
            </Pressable>;
          })}
        </ScrollView>
        <Animated.View testID="audiobook-secondary-navigation" pointerEvents={audiobookOpen ? "auto" : "none"}
          accessibilityElementsHidden={!audiobookOpen} importantForAccessibility={audiobookOpen ? "auto" : "no-hide-descendants"}
          style={{ width: "100%", height: secondaryHeight, overflow: "hidden" }}>
          <Animated.View style={{ width: "100%", height: 48, flexDirection: "row", opacity: unfold, transform: [{ translateY: secondaryTranslation }], borderTopWidth: 1, borderTopColor: theme.divider }}>
            {audioTabs.map(tab => {
              const active = audioActive(tab.key), color = active ? theme.brandPrimary : theme.textSecondary;
              return <Pressable testID={"audiobook-nav-" + tab.key} key={tab.key} onPress={() => router.dismissTo(tab.route)} accessibilityRole="tab"
                accessibilityLabel={"Audiobooks " + tab.label} accessibilityState={{ selected: audiobookOpen && active }}
                style={[styles.audioTab, { backgroundColor: active ? theme.brandPrimary + "12" : "transparent" }]}>
                <Ionicons name={tab.icon} size={17} color={color} /><Text style={{ color, fontSize: 11, fontWeight: active ? "800" : "600" }}>{tab.label}</Text>
              </Pressable>;
            })}
          </Animated.View>
        </Animated.View>
      </View>
      <View testID="app-content" style={{ flex: 1, width: "100%", minWidth: 0, minHeight: 0, alignSelf: "stretch", backgroundColor: theme.appBackground }}>{children}</View>
      </View>
      <PlayerHost onLandscapeActiveChange={setLandscapePlayerVisible} />
      <AppMenu visible={menuVisible} onClose={() => setMenuVisible(false)} onThemes={() => router.push("/settings")}
        onPlayerCustomization={() => router.push("/player-customization")} />
      <PinModal visible={pinModalVisible} onClose={() => setPinModalVisible(false)} />
    </View>
  );
}
const styles = StyleSheet.create({
  identityRow: { height: 56, width: "100%", paddingHorizontal: 12, flexDirection: "row", alignItems: "center", gap: 8 },
  settings: { width: 40, height: 44, borderRadius: 13, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  tab: { flexGrow: 1, flexShrink: 0, minWidth: 68, height: 50, paddingHorizontal: 6, gap: 3, alignItems: "center", justifyContent: "center", borderBottomWidth: 2 },
  audioTab: { flex: 1, minWidth: 0, height: 48, gap: 3, alignItems: "center", justifyContent: "center" },
});
