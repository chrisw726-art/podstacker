import { useEffect, useState } from "react";
import { Alert, Pressable, ScrollView, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { MetalButton, MetalSurface } from "../src/components/Metal";
import { useTheme } from "../src/theme/ThemeProvider";
import { getSettings, setPinStorageMode, subscribeSettings, type PinStorageMode } from "../src/state/settings";
import { getAudioStorageSummary, isIndependentClipExtractionSupported } from "../src/lib/pinStorage";
import { formatAudioBytes } from "../src/lib/pinStoragePresentation";
import { startForegroundSubscription } from "../src/lib/foregroundPolling";
import { subscribePinStorageUpdates } from "../src/lib/pinStorageUpdates";

const modes: { key: PinStorageMode; title: string; detail: string; icon: React.ComponentProps<typeof Ionicons>["name"] }[] = [
  { key: "ask", title: "Ask when deleting an episode", detail: "Create linked Pins first. Choose saved clips, Pin Archive, or explicit deletion when removing an episode. Recommended default.", icon: "help-circle-outline" },
  { key: "reference", title: "Reference original episode", detail: "Use minimal extra storage. You will still be warned before deleting audio that has dependent Pins.", icon: "link-outline" },
  { key: "independent", title: "Automatically save independent clips", detail: "Save each new Pin as its own offline audio file. If saving fails, keep the linked Pin and original episode for recovery.", icon: "cut-outline" },
];

export default function PinStorageScreen() {
  const theme = useTheme(), router = useRouter();
  const [mode, setMode] = useState<PinStorageMode>("ask"), [loaded, setLoaded] = useState(false), [saving, setSaving] = useState(false);
  const [summary, setSummary] = useState<Awaited<ReturnType<typeof getAudioStorageSummary>> | null>(null), [error, setError] = useState("");
  const supported = isIndependentClipExtractionSupported();
  useEffect(() => {
    let alive = true, changed = false;
    const unsubscribe = subscribeSettings(settings => { changed = true; if (alive) { setMode(settings.pinStorageMode); setLoaded(true); } });
    void getSettings().then(settings => { if (alive && !changed) { setMode(settings.pinStorageMode); setLoaded(true); } }).catch(() => { if (alive) setError("Could not load preferences. Please return and try again."); });
    return () => { alive = false; unsubscribe(); };
  }, []);
  useEffect(() => startForegroundSubscription({ read: getAudioStorageSummary, apply: setSummary,
    subscribe: subscribePinStorageUpdates,
    onError: () => setError("Storage information is unavailable. Your files have not changed."),
  }), []);
  async function select(value: PinStorageMode) {
    if (!loaded || saving) return;
    setSaving(true);
    try { await setPinStorageMode(value); } catch { Alert.alert("Could not save preference", "Your previous setting was kept. Please try again."); }
    finally { setSaving(false); }
  }
  return <ScrollView style={{ flex: 1, backgroundColor: theme.appBackground }} contentContainerStyle={{ padding: 14, paddingBottom: 28, gap: 14 }}>
    <View style={{ alignSelf: "flex-start", height: 44 }}><MetalButton label="Back" icon="chevron-back" onPress={() => router.back()} /></View>
    <Text accessibilityRole="header" style={{ color: theme.textPrimary, fontSize: 25, fontWeight: "800" }}>Pin Storage Preferences</Text>
    <Text style={{ color: theme.textSecondary, fontSize: 13, lineHeight: 20 }}>Changing this preference applies to new Pins. Existing Pins, timestamps, notes and listening progress stay as they are.</Text>
    {error ? <Text accessibilityRole="alert" style={{ color: theme.error, fontSize: 13 }}>{error}</Text> : null}
    {modes.map(option => {
      const disabled = !loaded || saving || (option.key === "independent" && !supported), selected = mode === option.key;
      return <Pressable key={option.key} testID={"pin-storage-mode-" + option.key} disabled={disabled} accessibilityRole="radio" accessibilityLabel={option.title} accessibilityState={{ checked: selected, disabled }} onPress={() => void select(option.key)}
        style={{ opacity: disabled ? .55 : 1, borderWidth: 2, borderColor: selected ? theme.brandPrimary : "transparent", borderRadius: 18 }}>
        <MetalSurface contentStyle={{ padding: 15, flexDirection: "row", gap: 12, alignItems: "flex-start" }}>
          <Ionicons name={option.icon} size={25} color={theme.brandPrimary} />
          <View style={{ flex: 1, minWidth: 0 }}><Text style={{ color: theme.textPrimary, fontWeight: "700", fontSize: 15 }}>{option.title}</Text><Text style={{ color: theme.textSecondary, fontSize: 12, lineHeight: 19, marginTop: 5 }}>{option.detail}</Text></View>
          <Ionicons name={selected ? "checkmark-circle" : "ellipse-outline"} size={22} color={selected ? theme.brandPrimary : theme.textTertiary} />
        </MetalSurface>
      </Pressable>;
    })}
    {!supported && <Text style={{ color: theme.textSecondary, fontSize: 12, lineHeight: 19 }}>Independent audio saving requires a new Android or iOS build containing the clip extraction module.</Text>}
    <MetalSurface contentStyle={{ padding: 16, gap: 11 }}>
      <Text style={{ color: theme.textPrimary, fontWeight: "800", fontSize: 18 }}>Audio storage</Text>
      {summary ? <>
        {[
          ["Podcast downloads", formatAudioBytes(summary.downloadsBytes)],
          ["Audiobook downloads", formatAudioBytes(summary.audiobooksBytes)],
          ["Pin Archive · " + summary.archivedEpisodes + " episodes", formatAudioBytes(summary.archiveBytes)],
          ["Independent audio · " + summary.independentClips + " clips", formatAudioBytes(summary.clipsBytes)],
          ["Total audio storage", formatAudioBytes(summary.totalBytes)],
        ].map(([label, value]) => <View key={label} style={{ flexDirection: "row", gap: 10, justifyContent: "space-between" }}><Text style={{ color: theme.textSecondary, fontSize: 13, flex: 1 }}>{label}</Text><Text style={{ color: theme.textPrimary, fontSize: 13, fontWeight: "700" }}>{value}</Text></View>)}
        <Text style={{ color: theme.textTertiary, fontSize: 11, lineHeight: 17 }}>Measured local file sizes. Shared physical files are counted once.</Text>
      </> : <Text style={{ color: theme.textSecondary }}>Measuring audio files…</Text>}
      <View style={{ height: 44 }}><MetalButton label="Open Pin Archive" icon="archive-outline" onPress={() => router.push("/pin-archive")} /></View>
    </MetalSurface>
  </ScrollView>;
}
