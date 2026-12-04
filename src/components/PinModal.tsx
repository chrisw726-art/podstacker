import { MetalSurface, MetalButton } from "./Metal";
import { View, Text, Modal, Pressable, TextInput, ScrollView, Alert } from "react-native";
import { useEffect, useRef, useState } from "react";
import { useTheme } from "../theme/ThemeProvider";
import { usePins } from "../state/pins";

interface PinModalProps {
  visible: boolean;
  onClose: () => void;
}

export default function PinModal({ visible, onClose }: PinModalProps) {
  const theme = useTheme();
  const pins = usePins();

  const [title, setTitle] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  useEffect(() => {
    if (pins.pendingPin) {
      setTitle(`Moment at ${formatTime(pins.pendingPin.startSeconds)}`);
      setNotes("");
    }
  }, [pins.pendingPin]);

 const handleSave = async () => {
  const cleanTitle = title.trim();
  if (!cleanTitle || savingRef.current) return;
  savingRef.current = true; setSaving(true);
  try {
    await pins.savePendingPin({ title: cleanTitle, note: notes.trim() });
    setTitle(""); setNotes(""); onClose();
  } catch (error) {
    Alert.alert("Pin was not saved", error instanceof Error ? error.message : "Your capture is still open. Please try saving again.");
  } finally { savingRef.current = false; setSaving(false); }
};


  const handleCancel = () => {
    if (savingRef.current) return;
    pins.dismissPending();
    setTitle("");
    setNotes("");
    onClose();
  };

  if (!pins.pendingPin) return null;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={handleCancel}
    >
      <ScrollView keyboardShouldPersistTaps="handled" style={{ flex: 1, backgroundColor: "rgba(0, 0, 0, 0.78)" }} contentContainerStyle={{ flexGrow: 1, justifyContent: "center", alignItems: "center", paddingHorizontal: 20, paddingVertical: 24 }}>
        <MetalSurface style={{ width: "100%", maxWidth: 420 }} contentStyle={{ padding: 22 }}>
          {/* Header */}
          <Text
            style={{
              fontSize: 18,
              fontWeight: "800",
              color: theme.textPrimary,
              marginBottom: 14,
            }}
          >
            New pinned moment
          </Text>

          {/* Primary: Moment name */}
          <View style={{ marginBottom: 18 }}>
            <Text
              style={{
                fontSize: 13,
                color: theme.textSecondary,
                marginBottom: 6,
              }}
            >
              Name this moment
            </Text>

            <TextInput
  value={title}
  onChangeText={setTitle}
  placeholder="Name this moment"
  placeholderTextColor={theme.textSecondary}
  accessibilityLabel="Moment name"
  autoFocus
  style={{
    backgroundColor: theme.surfaceVariant,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 14,
    fontSize: 18,
    color: theme.textPrimary,
    fontWeight: "700",

    borderWidth: 1.5,
    borderColor: theme.brandPrimary,

    shadowColor: theme.brandPrimary,
    shadowOpacity: 0.15,
    shadowRadius: 8,
  }}
/>

          </View>

          {/* Context */}
          <View style={{ marginBottom: 18 }}>
            <Text
              style={{
                fontSize: 13,
                color: theme.textSecondary,
                marginBottom: 6,
              }}
            >
              From
            </Text>

            <MetalSurface  contentStyle={{ padding: 12 }}>
              <Text
                style={{
                  fontSize: 14,
                  fontWeight: "600",
                  color: theme.textPrimary,
                  marginBottom: 4,
                }}
                numberOfLines={1}
              >
                {pins.pendingPin.episode.title}
              </Text>

              <Text
                style={{
                  fontSize: 12,
                  color: theme.textSecondary,
                  marginBottom: 6,
                }}
                numberOfLines={1}
              >
                {pins.pendingPin.podcast.title}
              </Text>

              <Text style={{ fontSize: 12, color: theme.textSecondary }}>
                {formatTime(pins.pendingPin.startSeconds)} →{" "}
                {formatTime(pins.pendingPin.endSeconds)} (
                {Math.floor(
                  pins.pendingPin.endSeconds -
                    pins.pendingPin.startSeconds
                )}
                s)
              </Text>
            </MetalSurface>
          </View>

          {/* Notes */}
          <View style={{ marginBottom: 20 }}>
            <Text
              style={{
                fontSize: 13,
                color: theme.textSecondary,
                marginBottom: 6,
              }}
            >
              Notes (optional)
            </Text>

            <TextInput
              value={notes}
              onChangeText={setNotes}
              placeholder="Add a thought, context, or reminder…"
              placeholderTextColor={theme.textSecondary}
              accessibilityLabel="Pin notes"
              multiline
              style={{
                backgroundColor: theme.surfaceVariant,
                borderRadius: 12,
                borderWidth: 1,
                borderColor: theme.divider,
                padding: 14,
                fontSize: 14,
                color: theme.textPrimary,
                minHeight: 80,
                textAlignVertical: "top",
              }}
            />
          </View>

          {/* Actions */}
          <View style={{ flexDirection: "row", gap: 12 }}>
            <View style={{ flex: 1 }}><MetalButton onPress={handleCancel} disabled={saving} label="Discard" /></View>

            <View style={{ flex: 1 }}><MetalButton onPress={handleSave} disabled={saving} label={saving ? "Saving…" : "Save"} icon="checkmark" tone="accent" /></View>
          </View>
        </MetalSurface>
      </ScrollView>
    </Modal>
  );
}

function formatTime(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);

  if (h > 0) {
    return `${h}:${m.toString().padStart(2, "0")}:${s
      .toString()
      .padStart(2, "0")}`;
  }

  return `${m}:${s.toString().padStart(2, "0")}`;
}
