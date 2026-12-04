import type { ReactElement } from "react";
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { useTheme } from "../../theme/ThemeProvider";
import { getMetalPalette } from "../../theme/themes";
import { MetalPlayButton } from "../Metal";

type Icon = React.ComponentProps<typeof Ionicons>["name"] | ReactElement;
export type PlayerActionButtonProps = {
  testID: string; label: string; icon: Icon; onPress: () => void;
  disabled?: boolean; active?: boolean; height?: number; style?: StyleProp<ViewStyle>; compact?: boolean;
};

/** Shared presentation only: playback and capture stay with the existing controller/provider. */
export function PlayerActionButton({ testID, label, icon, onPress, disabled = false, active = false, height = 48, style, compact = false }: PlayerActionButtonProps) {
  const theme = useTheme(), palette = getMetalPalette(theme);
  const ink = active ? "#FFFFFF" : theme.textPrimary;
  const face = active ? ["#742C40", "#40202B"] as const : palette.subtleFace;
  return <Pressable testID={testID} onPress={onPress} disabled={disabled} accessibilityRole="button"
    accessibilityLabel={label} accessibilityState={{ disabled, selected: active }}
    style={({ pressed }) => [{ minHeight: 44, height: Math.max(44, height), borderRadius: 14, flexShrink: 0,
      opacity: disabled ? 0.4 : pressed ? 0.78 : 1, transform: [{ scale: pressed ? 0.98 : 1 }] }, style]}>
    <LinearGradient colors={active ? [theme.error, theme.textPrimary] : palette.subtleRim} style={styles.rim}>
      <LinearGradient colors={face} style={[styles.face, compact && styles.compactFace]}>
        {typeof icon === "string" ? <Ionicons name={icon} size={compact ? 20 : 22} color={ink}/> : icon}
        <Text numberOfLines={compact ? 2 : 1} style={{ color: ink, fontSize: compact ? 11 : 12, fontWeight: "800", textAlign: "center", flexShrink: 1 }}>{label}</Text>
      </LinearGradient>
    </LinearGradient>
  </Pressable>;
}

export type PlayerTransportProps = {
  playing: boolean; backwardSeconds: number; forwardSeconds: number;
  onToggle: () => void; onBackward: () => void; onForward: () => void;
  onPrevious?: () => void; onNext?: () => void;
  vertical?: boolean; primarySize?: number; skipSize?: number; idPrefix?: string;
};
export function PlayerTransport({ playing, backwardSeconds, forwardSeconds, onToggle, onBackward, onForward, onPrevious, onNext, vertical = false, primarySize = 80, skipSize = 52, idPrefix = "player" }: PlayerTransportProps) {
  const theme = useTheme(), palette = getMetalPalette(theme);
  function skip(direction: "rewind" | "forward", seconds: number, onPress: () => void) {
    return <Pressable testID={idPrefix + "-" + direction} accessibilityRole="button"
      accessibilityLabel={(direction === "rewind" ? "Rewind " : "Forward ") + seconds + " seconds"} onPress={onPress}
      style={({ pressed }) => ({ width: Math.max(44, skipSize), height: Math.max(44, skipSize), borderRadius: 18, flexShrink: 0, opacity: pressed ? 0.76 : 1 })}>
      <LinearGradient colors={palette.subtleRim} style={[styles.rim, { borderRadius: 18 }]}>
        <LinearGradient colors={palette.subtleFace} style={[styles.face, { borderRadius: 17, flexDirection: "column", gap: 1, paddingHorizontal: 1 }]}>
          <Ionicons name={direction === "rewind" ? "play-back" : "play-forward"} size={skipSize >= 52 ? 24 : 21} color={theme.textPrimary}/>
          <Text style={{ color: theme.textSecondary, fontSize: 10, fontWeight: "800", fontVariant: ["tabular-nums"] }}>{seconds}s</Text>
        </LinearGradient>
      </LinearGradient>
    </Pressable>;
  }
  function episodeNavigation(direction: "previous" | "next", onPress: () => void) {
    return <Pressable testID={idPrefix + "-" + direction + "-episode"} accessibilityRole="button"
      accessibilityLabel={direction === "previous" ? "Previous episode" : "Next episode"} onPress={onPress}
      style={({ pressed }) => ({ width: Math.max(44, skipSize), height: Math.max(44, skipSize), borderRadius: 18, flexShrink: 0, opacity: pressed ? 0.76 : 1 })}>
      <LinearGradient colors={palette.subtleRim} style={[styles.rim, { borderRadius: 18 }]}>
        <LinearGradient colors={palette.subtleFace} style={[styles.face, { borderRadius: 17, flexDirection: "column", gap: 1, paddingHorizontal: 1 }]}>
          <Ionicons name={direction === "previous" ? "play-skip-back" : "play-skip-forward"} size={skipSize >= 52 ? 24 : 21} color={theme.textPrimary}/>
          <Text style={{ color: theme.textSecondary, fontSize: 10, fontWeight: "800" }}>{direction === "previous" ? "Prev" : "Next"}</Text>
        </LinearGradient>
      </LinearGradient>
    </Pressable>;
  }
  if (onPrevious && onNext) return <View testID={idPrefix + "-transport"}
    style={{ width: "100%", flexDirection: vertical ? "column" : "row", alignItems: "center", justifyContent: vertical ? "center" : "space-between", gap: vertical ? 6 : 0, flexShrink: 0 }}>
    <View testID={idPrefix + "-previous-pair"} style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
      {episodeNavigation("previous", onPrevious)}{skip("rewind", backwardSeconds, onBackward)}
    </View>
    <MetalPlayButton testID={idPrefix + "-play-pause"} playing={playing} size={Math.max(64, primarySize)} onPress={onToggle}/>
    <View testID={idPrefix + "-next-pair"} style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
      {episodeNavigation("next", onNext)}{skip("forward", forwardSeconds, onForward)}
    </View>
  </View>;
  return <View testID={idPrefix + "-transport"} style={{ flexDirection: vertical ? "column" : "row", alignItems: "center", justifyContent: "center", gap: vertical ? 6 : 22, flexShrink: 0 }}>
    {skip("rewind", backwardSeconds, onBackward)}
    <MetalPlayButton testID={idPrefix + "-play-pause"} playing={playing} size={Math.max(64, primarySize)} onPress={onToggle}/>
    {skip("forward", forwardSeconds, onForward)}
  </View>;
}

const styles = StyleSheet.create({
  rim: { flex: 1, padding: 1, borderRadius: 14 },
  face: { flex: 1, borderRadius: 13, minHeight: 42, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 7, paddingHorizontal: 10 },
  compactFace: { paddingHorizontal: 5, gap: 5 },
});
