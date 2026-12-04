import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { Alert, Pressable, ScrollView, Switch, Text, View } from "react-native";
import { MetalButton, MetalSurface } from "../src/components/Metal";
import { useTheme } from "../src/theme/ThemeProvider";
import { resetPlayerCustomization, updatePlayerCustomization, usePlayerCustomization, type PlayerCustomization } from "../src/state/playerCustomization";

const artworkChoices = [{ value: "small", label: "Small" }, { value: "medium", label: "Medium" }, { value: "large", label: "Large" }] as const;

export default function PlayerCustomizationScreen() {
  const theme = useTheme(), router = useRouter(), settings = usePlayerCustomization();
  const save = (patch: Partial<PlayerCustomization>) => { void updatePlayerCustomization(patch).catch(() => Alert.alert("Could not save player settings", "Please try again.")); };
  const reset = (section: "portrait" | "landscape" | "all") => { void resetPlayerCustomization(section).catch(() => Alert.alert("Could not reset player settings", "Please try again.")); };
  return <ScrollView testID="player-customization-screen" style={{ flex: 1, backgroundColor: theme.appBackground }} contentContainerStyle={{ padding: 16, paddingBottom: 28 }}>
    <View style={{ height: 44, alignSelf: "flex-start", marginBottom: 8 }}><MetalButton testID="customization-back" label="Back" icon="chevron-back" onPress={() => router.back()}/></View>
    <Text accessibilityRole="header" style={{ color: theme.textPrimary, fontSize: 27, fontWeight: "800", letterSpacing: -0.6 }}>Player Customization</Text>
    <Text style={{ color: theme.textSecondary, fontSize: 13, lineHeight: 20, marginTop: 5, marginBottom: 20 }}>Made for your hands. Finished in your app theme.</Text>
    <Section title="Portrait player" subtitle="The expanded player stays in its bottom panel.">
      <Text style={{ color: theme.textSecondary, fontSize: 12, fontWeight: "700" }}>CONTROL LAYOUT</Text>
      <View style={{ flexDirection: "row", gap: 8 }}>
        {([{ id: "standard", label: "Classic" }, { id: "rightThumb", label: "Right thumb" }, { id: "leftThumb", label: "Left thumb" }] as const).map(layout => <Pressable key={layout.id}
          testID={"customize-portrait-" + layout.id} accessibilityRole="radio" accessibilityLabel={layout.label + " portrait layout"} accessibilityState={{ checked: settings.portraitLayout === layout.id }}
          onPress={() => save({ portraitLayout: layout.id })} style={({ pressed }) => ({ flex: 1, minWidth: 0, opacity: pressed ? 0.7 : 1 })}>
          <LayoutPreview layout={layout.id} selected={settings.portraitLayout === layout.id}/>
          <Text numberOfLines={2} style={{ color: settings.portraitLayout === layout.id ? theme.brandPrimary : theme.textSecondary, fontSize: 11, fontWeight: "700", textAlign: "center", marginTop: 7 }}>{layout.label}</Text>
        </Pressable>)}
      </View>
      <Choices label="Artwork size" id="portrait-artwork" value={settings.portraitArtworkSize} options={artworkChoices} onChange={value => save({ portraitArtworkSize: value })}/>
      <View style={{ height: 44 }}><MetalButton testID="reset-portrait" label="Reset portrait appearance" icon="refresh-outline" onPress={() => reset("portrait")}/></View>
    </Section>
    <Section title="Landscape player" subtitle="An optional full-screen console when your phone rotates sideways.">
      <SettingSwitch id="landscape-enabled" label="Open landscape player automatically" value={settings.landscapeEnabled} onChange={value => save({ landscapeEnabled: value })}/>
      <Text style={{ color: theme.textSecondary, fontSize: 12, fontWeight: "700" }}>CONSOLE LAYOUT</Text>
      {([
        { id: "grandTouring", label: "Grand Touring", hint: "Artwork, timing and comfortable playback controls.", icon: "car-sport-outline" },
        { id: "road", label: "Road Mode", hint: "Extra-large controls and a calm, readable display.", icon: "speedometer-outline" },
        { id: "pinCommand", label: "Pin Command Center", hint: "Current-episode Pins, notes and clip controls.", icon: "bookmark-outline" },
      ] as const).map(layout => <Pressable key={layout.id} testID={"customize-landscape-" + layout.id}
        accessibilityRole="radio" accessibilityLabel={layout.label + " landscape layout"} accessibilityState={{ checked: settings.landscapeLayout === layout.id }}
        onPress={() => save({ landscapeLayout: layout.id })} style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}>
        <View style={{ minHeight: 78, flexDirection: "row", alignItems: "center", gap: 12, padding: 10, borderRadius: 13,
          backgroundColor: theme.appBackground, borderWidth: 1, borderColor: settings.landscapeLayout === layout.id ? theme.brandPrimary : theme.divider }}>
          <LandscapePreview mode={layout.id}/>
          <View style={{ flex: 1, minWidth: 0 }}><Text style={{ color: theme.textPrimary, fontWeight: "700", fontSize: 13 }}>{layout.label}</Text>
            <Text style={{ color: theme.textSecondary, fontSize: 11, lineHeight: 16, marginTop: 3 }}>{layout.hint}</Text></View>
          <Ionicons name={settings.landscapeLayout === layout.id ? "checkmark-circle" : "ellipse-outline"} size={20} color={settings.landscapeLayout === layout.id ? theme.brandPrimary : theme.textTertiary}/>
        </View>
      </Pressable>)}
      <Choices label="Artwork size" id="landscape-artwork" value={settings.landscapeArtworkSize} options={artworkChoices} onChange={value => save({ landscapeArtworkSize: value })}/>
      <SettingSwitch id="landscape-pin-markers" label="Show saved Pin timeline markers" value={settings.landscapePinMarkers} onChange={value => save({ landscapePinMarkers: value })}/>
      <Text style={{ color: theme.textSecondary, fontSize: 11, lineHeight: 17 }}>Set up your preferred controls while parked.</Text>
      <View style={{ height: 44 }}><MetalButton testID="reset-landscape" label="Reset landscape appearance" icon="refresh-outline" onPress={() => reset("landscape")}/></View>
    </Section>
    <MetalSurface contentStyle={{ padding: 14, gap: 8 }}>
      <Text style={{ color: theme.textPrimary, fontWeight: "700", fontSize: 14 }}>Your player appearance</Text>
      <Text style={{ color: theme.textSecondary, fontSize: 12, lineHeight: 19 }}>Changes apply automatically and keep your current audio playing. Resetting appearance keeps your Library, downloads, Pins and app theme.</Text>
    </MetalSurface>
    <View style={{ height: 46, marginTop: 18 }}><MetalButton testID="reset-player-customization" label="Reset Player Customization" icon="refresh-outline" onPress={() => reset("all")}/></View>
  </ScrollView>;
}

function Section({ title, subtitle, children }: { title: string; subtitle: string; children: React.ReactNode }) {
  const theme = useTheme();
  return <View style={{ marginBottom: 20 }}>
    <Text accessibilityRole="header" style={{ color: theme.textPrimary, fontSize: 21, fontWeight: "800" }}>{title}</Text>
    <Text style={{ color: theme.textSecondary, fontSize: 12, lineHeight: 18, marginTop: 4, marginBottom: 12 }}>{subtitle}</Text>
    <MetalSurface contentStyle={{ padding: 14, gap: 16 }}>{children}</MetalSurface>
  </View>;
}
function Choices<T extends string>({ label, id, value, options, onChange }: { label: string; id: string; value: T; options: readonly { value: T; label: string }[]; onChange: (value: T) => void }) {
  const theme = useTheme();
  return <View style={{ gap: 7 }}><Text style={{ color: theme.textSecondary, fontSize: 12, fontWeight: "700" }}>{label.toUpperCase()}</Text>
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }} accessibilityRole="radiogroup" accessibilityLabel={label}>
      {options.map(option => <Pressable key={option.value} testID={id + "-" + option.value} accessibilityRole="radio" accessibilityLabel={option.label + " " + label}
        accessibilityState={{ checked: option.value === value }} onPress={() => onChange(option.value)}
        style={({ pressed }) => ({ flexGrow: 1, flexBasis: 56, minHeight: 44, borderRadius: 10, justifyContent: "center", alignItems: "center", paddingHorizontal: 8, paddingVertical: 8,
          borderWidth: 1, borderColor: option.value === value ? theme.brandPrimary : theme.divider, backgroundColor: option.value === value ? theme.brandPrimary + "18" : theme.appBackground, opacity: pressed ? 0.7 : 1 })}>
        <Text style={{ color: option.value === value ? theme.brandPrimary : theme.textPrimary, fontSize: 11, fontWeight: "700", textAlign: "center" }}>{option.label}</Text>
      </Pressable>)}
    </View>
  </View>;
}
function SettingSwitch({ id, label, value, onChange }: { id: string; label: string; value: boolean; onChange: (value: boolean) => void }) {
  const theme = useTheme();
  return <View style={{ minHeight: 44, flexDirection: "row", alignItems: "center", gap: 10 }}>
    <Text style={{ color: theme.textPrimary, fontSize: 13, fontWeight: "600", flex: 1 }}>{label}</Text>
    <Switch testID={id} accessibilityLabel={label} value={value} onValueChange={onChange} trackColor={{ false: theme.divider, true: theme.brandPrimary }} thumbColor={theme.isDark ? "#EEF3F7" : "#FFFFFF"}/>
  </View>;
}
function LayoutPreview({ layout, selected }: { layout: "standard" | "rightThumb" | "leftThumb"; selected: boolean }) {
  const theme = useTheme(), thumb = layout !== "standard";
  const art = <View style={{ width: thumb ? 39 : 34, height: thumb ? 39 : 34, borderRadius: 7, backgroundColor: theme.brandPrimary + "33", alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: theme.brandPrimary + "66" }}><Ionicons name="radio-outline" size={18} color={theme.brandPrimary}/></View>;
  const controls = <View style={{ flexDirection: thumb ? "column" : "row", alignItems: "center", gap: 4 }}>{[8, 15, 8].map((size, n) => <View key={n} style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: n === 1 ? theme.brandPrimary : theme.textTertiary }}/>)}</View>;
  return <View pointerEvents="none" style={{ height: 78, borderRadius: 12, borderWidth: selected ? 2 : 1, borderColor: selected ? theme.brandPrimary : theme.divider,
    backgroundColor: theme.appBackground, padding: 7, gap: 6, justifyContent: "center", alignItems: "center" }}>
    <View style={{ flexDirection: layout === "leftThumb" ? "row-reverse" : thumb ? "row" : "column", alignItems: "center", justifyContent: "center", gap: thumb ? 8 : 4 }}>{art}{controls}</View>
    <View style={{ height: 2, alignSelf: "stretch", borderRadius: 2, backgroundColor: theme.brandPrimary + "88" }}/>
  </View>;
}
function LandscapePreview({ mode }: { mode: "grandTouring" | "road" | "pinCommand" }) {
  const theme = useTheme();
  return <View pointerEvents="none" style={{ width: 86, height: 48, borderRadius: 7, borderWidth: 1, borderColor: theme.divider, backgroundColor: theme.surfaceVariant, flexDirection: "row", padding: 5, gap: 5 }}>
    <View style={{ width: mode === "road" ? 20 : 28, height: 28, backgroundColor: theme.brandPrimary + "44", borderRadius: 4, alignSelf: "center" }}/>
    <View style={{ flex: 1, justifyContent: "space-around" }}>
      <View style={{ height: 3, borderRadius: 2, backgroundColor: theme.textSecondary }}/>
      {mode === "pinCommand" ? [0, 1, 2].map(n => <View key={n} style={{ height: 3, backgroundColor: theme.brandPrimary + "99", borderRadius: 1 }}/>)
      : <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>{[7, mode === "road" ? 17 : 13, 7].map((size, n) => <View key={n} style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: n === 1 ? theme.brandPrimary : theme.textTertiary }}/>)}</View>}
      <View style={{ height: 2, borderRadius: 1, backgroundColor: theme.brandPrimary }}/>
    </View>
  </View>;
}
