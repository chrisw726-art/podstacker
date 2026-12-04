import { View, Text, Pressable, ScrollView } from "react-native";
import { useTheme, useThemeContext } from "../src/theme/ThemeProvider";
import { themes, themeDetails } from "../src/theme/themes";
import { MetalSurface } from "../src/components/Metal";
import { LinearGradient } from "expo-linear-gradient";
import { Ionicons } from "@expo/vector-icons";

export default function SettingsScreen() {
  const theme = useTheme();
  const { themeName, setTheme, availableThemes } = useThemeContext();
  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.appBackground }} contentContainerStyle={{ padding: 16, paddingBottom: 32 }}>
      <Text style={{ color: theme.textPrimary, fontSize: 28, fontWeight: "800", letterSpacing: -0.7 }}>Your finish</Text>
      <Text style={{ color: theme.textSecondary, fontSize: 13, lineHeight: 20, marginTop: 5, marginBottom: 20 }}>Brushed metal. Rich accents. Make it yours.</Text>
      <View style={{ gap: 10 }}>
        {availableThemes.map(name => {
          const option = themes[name];
          const selected = themeName === name;
          const detail = themeDetails[name];
          return (
            <Pressable key={name} testID={"theme-" + name} accessibilityRole="radio" accessibilityLabel={detail?.name || name} accessibilityState={{ checked: selected }} onPress={() => setTheme(name)}
              style={({ pressed }) => ({ borderWidth: 2, borderColor: selected ? theme.brandPrimary : "transparent", borderRadius: 19, opacity: pressed ? 0.8 : 1 })}>
              <MetalSurface contentStyle={{ padding: 12, flexDirection: "row", alignItems: "center", gap: 12 }}>
                <LinearGradient colors={option.metal.panel} style={{ width: 72, height: 58, borderRadius: 12, borderWidth: 1, borderColor: option.metal.rim[0], overflow: "hidden", justifyContent: "center", paddingLeft: 9 }}>
                  <View style={{ position: "absolute", left: 0, right: 0, top: 15, height: 1, backgroundColor: option.divider }} />
                  <View style={{ position: "absolute", left: 0, right: 0, top: 39, height: 1, backgroundColor: option.divider }} />
                  <LinearGradient colors={option.metal.button} style={{ width: 28, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center" }}>
                    <Ionicons name="play" size={12} color={option.metal.buttonInk} />
                  </LinearGradient>
                  <View style={{ position: "absolute", right: 8, width: 18, height: 4, borderRadius: 2, backgroundColor: option.brandPrimary }} />
                </LinearGradient>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={{ color: theme.textPrimary, fontSize: 15, fontWeight: "700" }}>{detail?.name || name}</Text>
                  <Text style={{ color: theme.textSecondary, fontSize: 11, lineHeight: 16, marginTop: 4 }}>{detail?.description || "Brushed metal"}</Text>
                </View>
                <Ionicons name={selected ? "checkmark-circle" : "ellipse-outline"} size={22} color={selected ? theme.brandPrimary : theme.textTertiary} />
              </MetalSurface>
            </Pressable>
          );
        })}
      </View>
    </ScrollView>
  );
}
