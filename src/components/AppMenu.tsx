import { useEffect, useState } from "react";
import { Alert, Modal, Pressable, ScrollView, Switch, Text, View, useWindowDimensions } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme } from "../theme/ThemeProvider";
import { useRouter } from "expo-router";
import { useEpisodeDeletion } from "./EpisodeDeletionDialog";
import { getAllDownloads } from "../state/downloads";
import { getSettings, setAutoDeleteListenedDownloads, setContinuousPlay, subscribeSettings } from "../state/settings";
import { MetalSurface } from "./Metal";

export default function AppMenu({ visible, onClose, onThemes, onPlayerCustomization }: { visible: boolean; onClose: () => void; onThemes: () => void; onPlayerCustomization: () => void }) {
  const theme = useTheme(), insets = useSafeAreaInsets(), { height } = useWindowDimensions();
  const router = useRouter();
  const deletion = useEpisodeDeletion();
  const [enabled, setEnabled] = useState(false), [loaded, setLoaded] = useState(false), [busy, setBusy] = useState(false);
  const [continuous, setContinuous] = useState(true);
  useEffect(() => {
    let alive = true, changed = false;
    const unsubscribe = subscribeSettings(settings => { changed = true; if (alive) { setEnabled(settings.autoDeleteListenedDownloads); setContinuous(settings.continuousPlay !== false); setLoaded(true); } });
    getSettings().then(settings => { if (alive && !changed) { setEnabled(settings.autoDeleteListenedDownloads); setContinuous(settings.continuousPlay !== false); setLoaded(true); } }).catch(() => {});
    return () => { alive = false; unsubscribe(); };
  }, []);
  const run = async (task: () => Promise<void>) => {
    setBusy(true); try { await task(); } catch { Alert.alert("Could not finish", "Please try again. Your saved pins have not been deleted."); } finally { setBusy(false); }
  };
  function deleteDownloads() {
    onClose();
    void run(() => deletion.requestDeleteEpisodes(Object.keys(getAllDownloads())));
  }
  const item = (id: string, label: string, icon: React.ComponentProps<typeof Ionicons>["name"], onPress: () => void, danger = false) => (
    <Pressable testID={id} disabled={busy} onPress={onPress} accessibilityRole="button" accessibilityLabel={label}
      style={({ pressed }) => ({ minHeight: 52, paddingVertical: 12, flexDirection: "row", alignItems: "center", gap: 12, opacity: pressed || busy ? 0.6 : 1 })}>
      <Ionicons name={icon} size={22} color={danger ? theme.error : theme.brandPrimary} />
      <Text style={{ color: danger ? theme.error : theme.textPrimary, fontSize: 15, fontWeight: "600", flex: 1 }}>{label}</Text>
      {!danger && <Ionicons name="chevron-forward" size={17} color={theme.textTertiary} />}
    </Pressable>
  );
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={{ flex: 1, paddingTop: insets.top + 58, paddingHorizontal: 12, alignItems: "flex-end" }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Close menu" onPress={onClose} style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: "#00000099" }} />
        <MetalSurface style={{ width: "100%", maxWidth: 380 }} contentStyle={{ paddingHorizontal: 18, paddingBottom: 10 }}>
          <ScrollView style={{ maxHeight: Math.max(200, height - insets.top - insets.bottom - 90) }} keyboardShouldPersistTaps="handled" accessibilityViewIsModal>
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingTop: 8 }}>
              <Text style={{ color: theme.textPrimary, fontSize: 18, fontWeight: "800" }}>PodStacker</Text>
              <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Close menu" style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}><Ionicons name="close" size={24} color={theme.textSecondary} /></Pressable>
            </View>
            {item("menu-player-customization", "Player Customization", "options-outline", () => { onClose(); onPlayerCustomization(); })}
            {item("menu-themes", "Themes", "color-palette-outline", () => { onClose(); onThemes(); })}
            {item("menu-pin-archive", "Pin Archive", "archive-outline", () => { onClose(); router.push("/pin-archive"); })}
            {item("menu-pin-storage", "Pin Storage Preferences", "cut-outline", () => { onClose(); router.push("/pin-storage"); })}
            <View style={{ borderTopWidth: 1, borderTopColor: theme.divider, paddingVertical: 14 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                <Ionicons name="repeat-outline" size={22} color={theme.brandPrimary} />
                <Text style={{ color: theme.textPrimary, fontSize: 14, fontWeight: "600", flex: 1 }}>Continuous Play</Text>
                <Switch testID="menu-continuous-play" accessibilityLabel="Continuous Play" value={continuous} disabled={!loaded || busy}
                  onValueChange={value => void run(() => setContinuousPlay(value))}
                  trackColor={{ false: theme.divider, true: theme.brandPrimary }} thumbColor={theme.isDark ? "#EEF3F7" : "#FFFFFF"} />
              </View>
              <Text style={{ color: theme.textSecondary, fontSize: 12, lineHeight: 18, marginTop: 7, paddingLeft: 32 }}>Play the next unfinished episode in Downloads order.</Text>
            </View>
            <View style={{ borderTopWidth: 1, borderTopColor: theme.divider, paddingVertical: 14 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                <Ionicons name="checkmark-done-outline" size={22} color={theme.brandPrimary} />
                <Text style={{ color: theme.textPrimary, fontSize: 14, fontWeight: "600", flex: 1 }}>Auto-delete at 100%</Text>
                <Switch testID="menu-auto-delete" accessibilityLabel="Auto-delete downloads after full episode playback finishes" value={enabled} disabled={!loaded || busy}
                  onValueChange={value => void run(() => setAutoDeleteListenedDownloads(value))}
                  trackColor={{ false: theme.divider, true: theme.brandPrimary }} thumbColor={theme.isDark ? "#EEF3F7" : "#FFFFFF"} />
              </View>
              <Text style={{ color: theme.textSecondary, fontSize: 12, lineHeight: 18, marginTop: 7, paddingLeft: 32 }}>Delete completed episodes when safe. Episodes with linked Pins are kept unless independent clips are saved successfully.</Text>
            </View>
            <View style={{ borderTopWidth: 1, borderTopColor: theme.divider }}>
              {item("menu-delete-downloads", "Delete all downloads", "download-outline", deleteDownloads, true)}
            </View>
          </ScrollView>
        </MetalSurface>
      </View>
    </Modal>
  );
}
