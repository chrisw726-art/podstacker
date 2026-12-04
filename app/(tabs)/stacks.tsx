import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { MetalButton, MetalSurface } from "../../src/components/Metal";
import { View, Text, StyleSheet } from "react-native";
import { useTheme } from "../../src/theme/ThemeProvider";

export default function StacksScreen() {
  const router = useRouter();
  const theme = useTheme();

  return (
    <View style={{ flex: 1, backgroundColor: theme.appBackground }}>
      <View style={styles.backButton}>
        <MetalButton label="Back to Pins" icon="chevron-back" onPress={() => router.dismissTo("/pins")} />
      </View>
      <View style={styles.container}>
        <MetalSurface style={{ width: "100%", maxWidth: 420 }} contentStyle={{ padding: 32, alignItems: "center" }}>
          <View style={{ width: 72, height: 72, borderRadius: 22, backgroundColor: theme.surfaceVariant, borderWidth: 1, borderColor: theme.divider, alignItems: "center", justifyContent: "center", marginBottom: 22 }}><Ionicons name="layers-outline" size={34} color={theme.brandPrimary} /></View>
          <Text style={[styles.title, { color: theme.textPrimary }]}>Stacks</Text>
          <Text style={[styles.subtitle, { color: theme.textSecondary }]}>
            Curated collections of pins you create and organize.
          </Text>
        </MetalSurface>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  backButton: {
    alignSelf: "flex-start",
    height: 44,
    margin: 12,
  },
  container: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 24
  },

  title: {
    fontSize: 28,
    fontWeight: "800",
    marginBottom: 8,
    letterSpacing: -0.6
  },

  subtitle: {
    fontSize: 14,
    textAlign: "center",
    lineHeight: 20
  }
});
