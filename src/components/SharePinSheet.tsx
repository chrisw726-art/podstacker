import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Image, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, Share, Text, TextInput, View } from "react-native";
import * as Clipboard from "expo-clipboard";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme } from "../theme/ThemeProvider";
import { MetalButton, MetalSurface } from "./Metal";
import type { Pin } from "../types/podcast";
import { preparePinShare } from "../lib/sharePinMetadata";
import { buildPinShareMessage, buildPinShareUrl, MAX_PERSONAL_MESSAGE_LENGTH, PinShareError, type ShareablePin } from "../lib/pinSharing";
import { formatPinTime } from "../lib/pinStoragePresentation";

type SharePinContextValue = { openSharePin: (pin: Pin) => void };
const SharePinContext = createContext<SharePinContextValue | null>(null);

/** One presentation surface. Sharing never sends a playback command or an audio file. */
export function SharePinProvider({ children }: { children: React.ReactNode }) {
  const [selection, setSelection] = useState<{ pin: Pin; sequence: number } | null>(null);
  const sequence = useRef(0);
  const openSharePin = useCallback((pin: Pin) => setSelection({ pin, sequence: ++sequence.current }), []);
  const close = useCallback(() => setSelection(null), []);
  const value = useMemo(() => ({ openSharePin }), [openSharePin]);
  return <SharePinContext.Provider value={value}>
    {children}
    {selection && <SharePinSheet key={selection.sequence} pin={selection.pin} onClose={close} />}
  </SharePinContext.Provider>;
}

export function useSharePin(): SharePinContextValue {
  const value = useContext(SharePinContext);
  if (!value) throw new Error("useSharePin must be used inside SharePinProvider");
  return value;
}

function publicError(reason: unknown, fallback: string): string {
  return reason instanceof PinShareError ? reason.message : fallback;
}

export function SharePinSheet({ pin, onClose }: { pin: Pin; onClose: () => void }) {
  const theme = useTheme(), insets = useSafeAreaInsets();
  const [prepared, setPrepared] = useState<{ pin: Pin; metadata: ShareablePin; url: string } | null>(null);
  const [loading, setLoading] = useState(true), [attempt, setAttempt] = useState(0);
  const [message, setMessage] = useState(""), [error, setError] = useState<string | null>(null), [status, setStatus] = useState("");
  const [busy, setBusy] = useState<"share" | "copy" | null>(null);
  const activeRequest = useRef(0), mounted = useRef(true), actionBusy = useRef(false);
  const currentPin = useRef(pin); currentPin.current = pin;
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; ++activeRequest.current; }; }, []);
  useEffect(() => {
    const request = ++activeRequest.current;
    setPrepared(null); setLoading(true); setError(null); setStatus(""); setMessage("");
    void preparePinShare(pin).then(metadata => {
      const url = buildPinShareUrl(metadata);
      if (mounted.current && activeRequest.current === request) setPrepared({ pin, metadata, url });
    }).catch(reason => {
      if (mounted.current && activeRequest.current === request) setError(publicError(reason, "This Pin could not be prepared for sharing. Please try again."));
    }).finally(() => { if (mounted.current && activeRequest.current === request) setLoading(false); });
    return () => { if (activeRequest.current === request) ++activeRequest.current; };
  }, [pin, attempt]);
  const ready = prepared?.pin === pin ? prepared : null;
  const messageTooLong = message.length > MAX_PERSONAL_MESSAGE_LENGTH;
  const close = () => { if (!actionBusy.current) onClose(); };
  async function runAction(kind: "share" | "copy") {
    if (actionBusy.current || !ready || loading) return;
    actionBusy.current = true; setBusy(kind); setError(null); setStatus("");
    const selected = ready;
    try {
      if (kind === "copy") {
        const copied = await Clipboard.setStringAsync(selected.url);
        if (copied === false) throw new Error("Clipboard operation failed");
        if (mounted.current && currentPin.current === selected.pin) setStatus("Link copied");
      } else {
        const outgoing = buildPinShareMessage(selected.metadata, selected.url, message);
        const result = await Share.share({ title: selected.metadata.title, message: outgoing });
        if (mounted.current && currentPin.current === selected.pin) setStatus(result.action === Share.dismissedAction ? "Sharing canceled" : "Sharing options closed. You can share again or copy the link.");
      }
    } catch (reason) {
      if (mounted.current && currentPin.current === selected.pin) setError(publicError(reason, kind === "copy" ? "Could not copy the link. Please try Copy Link again." : "Could not open sharing options. Please try again or use Copy Link."));
    } finally {
      actionBusy.current = false;
      if (mounted.current && currentPin.current === selected.pin) setBusy(null);
    }
  }
  return <Modal visible transparent animationType="fade" onRequestClose={close} statusBarTranslucent>
    <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
      <View style={{ flex: 1, justifyContent: "flex-end", paddingHorizontal: 12, paddingTop: insets.top + 12, paddingBottom: Math.max(12, insets.bottom), backgroundColor: "#000000B8" }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Close Share Pin" onPress={close} disabled={!!busy} style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }} />
        <MetalSurface testID="share-pin-sheet" style={{ width: "100%", maxWidth: 560, maxHeight: "100%", alignSelf: "center" }} contentStyle={{ padding: 18, flexShrink: 1 }}>
          <ScrollView style={{ flexShrink: 1 }} keyboardShouldPersistTaps="handled" accessibilityViewIsModal contentContainerStyle={{ gap: 14 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
              <Ionicons name="share-social-outline" size={24} color={theme.brandPrimary} />
              <Text accessibilityRole="header" style={{ color: theme.textPrimary, fontSize: 24, fontWeight: "800", flex: 1 }}>Share Pin</Text>
              <Pressable testID="share-pin-close" accessibilityRole="button" accessibilityLabel="Close Share Pin" onPress={close} disabled={!!busy} style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center", opacity: busy ? .45 : 1 }}><Ionicons name="close" size={24} color={theme.textSecondary} /></Pressable>
            </View>
            {loading && <Text testID="share-pin-loading" accessibilityLiveRegion="polite" style={{ color: theme.textSecondary, fontSize: 14 }}>Preparing your link…</Text>}
            {ready && <>
              <View style={{ flexDirection: "row", gap: 13, alignItems: "center" }}>
                {ready.metadata.artworkUrl ? <Image testID="share-pin-artwork" source={{ uri: ready.metadata.artworkUrl }} resizeMode="cover" style={{ width: 72, height: 72, borderRadius: 12, flexShrink: 0 }} /> : <View style={{ width: 72, height: 72, borderRadius: 12, backgroundColor: theme.surfaceVariant, alignItems: "center", justifyContent: "center" }}><Ionicons name="musical-notes-outline" size={28} color={theme.textTertiary} /></View>}
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text numberOfLines={2} style={{ color: theme.textPrimary, fontSize: 17, fontWeight: "800" }}>{ready.metadata.title}</Text>
                  <Text numberOfLines={1} style={{ color: theme.textSecondary, fontSize: 13, marginTop: 4 }}>{ready.metadata.podcast}</Text>
                  <Text numberOfLines={2} style={{ color: theme.textTertiary, fontSize: 12, marginTop: 3 }}>{ready.metadata.episode}</Text>
                </View>
              </View>
              <Text style={{ color: theme.brandPrimary, fontSize: 12, fontWeight: "700" }}>{formatPinTime(ready.metadata.endSeconds - ready.metadata.startSeconds)} clip · {formatPinTime(ready.metadata.startSeconds)} → {formatPinTime(ready.metadata.endSeconds)}</Text>
              <View style={{ gap: 7 }}>
                <Text style={{ color: theme.textPrimary, fontSize: 13, fontWeight: "700" }}>Personal message <Text style={{ color: theme.textTertiary, fontWeight: "400" }}>(optional)</Text></Text>
                <TextInput testID="share-pin-message" accessibilityLabel="Personal message, optional" multiline value={message} editable={!busy} onChangeText={value => { setMessage(value); setError(null); setStatus(""); }} placeholder="What would you like to say?" placeholderTextColor={theme.textTertiary} textAlignVertical="top" style={{ minHeight: 72, maxHeight: 144, borderRadius: 12, padding: 12, borderWidth: 1, borderColor: messageTooLong ? theme.error : theme.divider, backgroundColor: theme.surfaceVariant, color: theme.textPrimary, fontSize: 14, lineHeight: 20 }} />
                <Text testID="share-pin-message-count" style={{ color: messageTooLong ? theme.error : theme.textTertiary, fontSize: 11, textAlign: "right" }}>{message.length}/{MAX_PERSONAL_MESSAGE_LENGTH}</Text>
                {messageTooLong && <Text accessibilityRole="alert" style={{ color: theme.error, fontSize: 12 }}>Please shorten your message to {MAX_PERSONAL_MESSAGE_LENGTH} characters. Copy Link is still available.</Text>}
              </View>
              <Text style={{ color: theme.textSecondary, fontSize: 12, lineHeight: 18 }}>Anyone with this link can access the displayed Pin information and listen in a browser. Private Pin notes stay private.</Text>
            </>}
            {error && <Text testID="share-pin-error" accessibilityRole="alert" style={{ color: theme.error, fontSize: 13, lineHeight: 20 }}>{error}</Text>}
            {!!status && <Text testID="share-pin-status" accessibilityLiveRegion="polite" style={{ color: theme.brandPrimary, fontSize: 13, fontWeight: "700" }}>{status}</Text>}
            {!loading && !ready && <View style={{ height: 46 }}><MetalButton testID="share-pin-retry" label="Try again" icon="refresh-outline" onPress={() => setAttempt(value => value + 1)} /></View>}
            {ready && <View style={{ flexDirection: "row", gap: 10 }}>
              <View style={{ height: 48, flex: 1 }}><MetalButton testID="share-pin-send" label={busy === "share" ? "Opening…" : "Share"} icon="share-social-outline" tone="accent" disabled={!!busy || messageTooLong} onPress={() => void runAction("share")} /></View>
              <View style={{ height: 48, flex: 1 }}><MetalButton testID="share-pin-copy" label={busy === "copy" ? "Copying…" : "Copy Link"} icon="copy-outline" disabled={!!busy} onPress={() => void runAction("copy")} /></View>
            </View>}
            <View style={{ height: 44 }}><MetalButton testID="share-pin-cancel" label="Close" disabled={!!busy} onPress={close} /></View>
          </ScrollView>
        </MetalSurface>
      </View>
    </KeyboardAvoidingView>
  </Modal>;
}
