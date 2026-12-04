import { Ionicons } from "@expo/vector-icons";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ActivityIndicator, Keyboard, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useTheme } from "../../theme/ThemeProvider";
import { MetalButton } from "../Metal";

// The edge-to-edge Android shell can keep its original height when the IME appears.
export function CountryKeyboardViewport({ children }: { children: ReactNode }) {
  const view = useRef<View>(null);
  const keyboard = useRef<{ screenY: number; height: number } | undefined>(undefined);
  const [inset, setInset] = useState(0);

  const measure = useCallback(() => {
    view.current?.measureInWindow((_x, y, _width, height) => {
      const event = keyboard.current;
      if (event) setInset(Math.min(event.height, Math.max(0, y + height - event.screenY)));
    });
  }, []);

  useEffect(() => {
    const show = Keyboard.addListener("keyboardDidShow", event => {
      keyboard.current = event.endCoordinates;
      measure();
    });
    const hide = Keyboard.addListener("keyboardDidHide", () => {
      keyboard.current = undefined;
      setInset(0);
    });
    return () => { show.remove(); hide.remove(); };
  }, [measure]);

  return <View ref={view} collapsable={false} onLayout={measure} style={{ flex: 1, minHeight: 0, paddingBottom: inset }}>{children}</View>;
}

type SearchFieldProps = {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  accessibilityLabel: string;
  testID: string;
};

export function SearchField({ value, onChange, placeholder, accessibilityLabel, testID }: SearchFieldProps) {
  const theme = useTheme();
  return (
    <View style={[styles.search, { backgroundColor: theme.surfaceVariant, borderColor: theme.divider }]}>
      <Ionicons name="search-outline" size={20} color={theme.brandPrimary} />
      <TextInput
        testID={testID}
        accessibilityLabel={accessibilityLabel}
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor={theme.textTertiary}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="search"
        style={[styles.input, { color: theme.textPrimary }]}
      />
      {value.length > 0 && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Clear search"
          onPress={() => onChange("")}
          style={styles.iconButton}
        >
          <Ionicons name="close-circle" size={20} color={theme.textSecondary} />
        </Pressable>
      )}
    </View>
  );
}

export function BackLink({ label, onPress }: { label: string; onPress: () => void }) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={"Back to " + label}
      onPress={onPress}
      style={({ pressed }) => [styles.back, { opacity: pressed ? 0.65 : 1 }]}
    >
      <Ionicons name="chevron-back" size={20} color={theme.brandPrimary} />
      <Text numberOfLines={1} style={[styles.backText, { color: theme.brandPrimary }]}>{label}</Text>
    </Pressable>
  );
}

export function StatusMessage({
  message, loading = false, error = false, onRetry,
}: {
  message: string;
  loading?: boolean;
  error?: boolean;
  onRetry?: () => void;
}) {
  const theme = useTheme();
  return (
    <View style={styles.status} accessibilityLiveRegion="polite">
      {loading && <ActivityIndicator color={theme.brandPrimary} />}
      <Text style={[styles.statusText, { color: error ? theme.error : theme.textSecondary }]}>{message}</Text>
      {onRetry && (
        <View style={styles.statusAction}>
          <MetalButton label="Try again" icon="refresh-outline" onPress={onRetry} />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  search: { minHeight: 48, flexDirection: "row", alignItems: "center", borderWidth: 1, borderRadius: 13, paddingLeft: 12 },
  input: { flex: 1, minWidth: 0, minHeight: 48, paddingHorizontal: 9, paddingVertical: 10, fontSize: 15 },
  iconButton: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  back: { minHeight: 44, flexDirection: "row", alignItems: "center", alignSelf: "flex-start", gap: 3, paddingRight: 12 },
  backText: { fontSize: 13, fontWeight: "700", flexShrink: 1 },
  status: { paddingVertical: 16, paddingHorizontal: 10, alignItems: "center", gap: 9 },
  statusText: { fontSize: 14, lineHeight: 20, textAlign: "center" },
  statusAction: { height: 44, flexShrink: 0 },
});
