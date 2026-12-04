import { useMemo } from "react";
import { LayoutAnimation, PanResponder, Pressable, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useTheme } from "../theme/ThemeProvider";

export default function PullDownControls({ open, onChange, children }: { open: boolean; onChange: (open: boolean) => void; children: React.ReactNode }) {
  const theme = useTheme();
  const change = (value: boolean) => { LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut); onChange(value); };
  const pan = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => false,
    onMoveShouldSetPanResponderCapture: (_event, gesture) => Math.abs(gesture.dy) > 12 && Math.abs(gesture.dy) > Math.abs(gesture.dx) * 1.4,
    onPanResponderRelease: (_event, gesture) => { if (gesture.dy > 24) change(true); else if (gesture.dy < -24) change(false); },
  }), [onChange]);
  return <View {...pan.panHandlers}>
    <Pressable testID="downloads-controls-toggle" onPress={() => change(!open)} accessibilityRole="button"
      accessibilityLabel={open ? "Hide download ordering" : "Show download ordering"} accessibilityHint="Tap or pull down to reveal sorting and grouping." accessibilityState={{ expanded: open }}
      hitSlop={{ top: 5, bottom: 5, left: 12, right: 12 }} style={{ height: 26, alignItems: "center", justifyContent: "center" }}>
      <Ionicons name={open ? "chevron-up" : "chevron-down"} size={20} color={theme.brandPrimary} />
    </Pressable>
    {open && <View testID="downloads-controls" style={{ paddingBottom: 9 }}>{children}</View>}
  </View>;
}
