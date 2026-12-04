import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { Alert, Image, Modal, Pressable, ScrollView, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { MetalButton, MetalSurface } from "./Metal";
import { useTheme } from "../theme/ThemeProvider";
import { inspectEpisodeDeletion, executeEpisodeDeletion, cancelEpisodeDeletion, type DeletionPlan } from "../lib/episodeDeletion";
import { recoverPinStorage } from "../lib/pinStorage";
import { formatAudioBytes } from "../lib/pinStoragePresentation";

type DeletionAction = "saveClips" | "archive" | "delete";
type DeletionContextValue = { requestDeleteEpisodes: (ids: string[]) => Promise<void> };
const DeletionContext = createContext<DeletionContextValue | null>(null);

/** Every entry point shares one plan and one consolidated confirmation. */
export function EpisodeDeletionProvider({ children }: { children: React.ReactNode }) {
  const [plan, setPlan] = useState<DeletionPlan | null>(null);
  const pending = useRef<{ promise: Promise<void>; resolve: () => void } | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    void recoverPinStorage().catch(error => { if (mounted.current) Alert.alert("Pin storage recovery", error instanceof Error ? error.message : "A saved audio operation needs attention. Your original audio has been kept."); });
    return () => { mounted.current = false; pending.current?.resolve(); };
  }, []);
  const close = useCallback(() => {
    setPlan(null); pending.current?.resolve(); pending.current = null;
  }, []);
  const requestDeleteEpisodes = useCallback((ids: string[]) => {
    if (pending.current) return pending.current.promise;
    const unique = Array.from(new Set(ids));
    if (!unique.length) { Alert.alert("No downloads", "There are no downloaded episodes to delete."); return Promise.resolve(); }
    let resolve!: () => void;
    const promise = new Promise<void>(done => { resolve = done; });
    pending.current = { promise, resolve };
    void inspectEpisodeDeletion(unique).then(value => {
      if (mounted.current) setPlan(value); else resolve();
    }).catch(error => {
      if (mounted.current) Alert.alert("Could not inspect downloads", error instanceof Error ? error.message : "Please try again. No audio was deleted.");
      close();
    });
    return promise;
  }, [close]);
  return <DeletionContext.Provider value={{ requestDeleteEpisodes }}>
    {children}
    <EpisodeDeletionDialog plan={plan} onClose={close} />
  </DeletionContext.Provider>;
}
export function useEpisodeDeletion(): DeletionContextValue {
  const context = useContext(DeletionContext);
  if (!context) throw new Error("useEpisodeDeletion must be used inside EpisodeDeletionProvider");
  return context;
}

export function EpisodeDeletionDialog({ plan, onClose, onDone }: { plan: DeletionPlan | null; onClose: () => void; onDone?: () => void }) {
  const theme = useTheme();
  const [busy, setBusy] = useState<DeletionAction | null>(null), [progress, setProgress] = useState("");
  const [error, setError] = useState<string | null>(null), [confirmDelete, setConfirmDelete] = useState(false), [canceling, setCanceling] = useState(false);
  const working = useRef(false);
  useEffect(() => { if (!working.current) { setError(null); setConfirmDelete(false); setCanceling(false); } }, [plan]);
  if (!plan) return null;
  const count = plan.dependentPins.length, retained = plan.independentPins.length, plural = count === 1 ? "Pin" : "Pins";
  async function run(action: DeletionAction) {
    if (!plan || working.current) return;
    working.current = true; setBusy(action); setError(null); setProgress("Preparing safe storage operation…");
    try {
      await executeEpisodeDeletion(plan, action, setProgress);
      onDone?.(); onClose();
      Alert.alert(action === "archive" ? "Saved in Pin Archive" : "Downloads updated", action === "saveClips"
        ? count + " " + plural + " saved as independent audio. Original episode audio removed."
        : action === "archive" ? "Episodes containing dependent Pins are preserved in Pin Archive. Other selected episode audio was removed."
        : count ? count + " dependent " + plural + " deleted. Independently saved clips were retained." : "Selected downloaded audio removed. Saved independent clips were retained.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The operation could not finish. Please retry or cancel.");
    } finally { working.current = false; setBusy(null); setCanceling(false); setConfirmDelete(false); }
  }
  const choice = (id: string, icon: React.ComponentProps<typeof Ionicons>["name"], title: string, detail: string, action: DeletionAction, recommended = false) => (
    <Pressable key={id} testID={id} accessibilityRole="button" accessibilityLabel={title} disabled={!!busy}
      onPress={() => action === "delete" ? setConfirmDelete(true) : void run(action)}
      style={({ pressed }) => ({ borderWidth: 1, borderColor: recommended ? theme.brandPrimary : theme.divider, borderRadius: 13, padding: 13, flexDirection: "row", gap: 11, opacity: busy ? .45 : pressed ? .72 : 1 })}>
      <Ionicons name={icon} size={23} color={action === "delete" ? theme.error : theme.brandPrimary} />
      <View style={{ flex: 1, minWidth: 0 }}>
        {recommended && <Text style={{ color: theme.brandPrimary, fontWeight: "800", fontSize: 10, marginBottom: 4 }}>RECOMMENDED</Text>}
        <Text style={{ color: action === "delete" ? theme.error : theme.textPrimary, fontWeight: "700", fontSize: 14 }}>{title}</Text>
        <Text style={{ color: theme.textSecondary, fontSize: 12, lineHeight: 18, marginTop: 4 }}>{detail}</Text>
      </View>
    </Pressable>
  );
  const title = confirmDelete ? "Permanently delete?" : count ? "Keep your saved moments" : "Delete downloaded audio?";
  return <Modal visible transparent animationType="fade" onRequestClose={() => { if (!busy) onClose(); }}>
    <View style={{ flex: 1, backgroundColor: "#000000B8", justifyContent: "center", padding: 18 }}>
      <MetalSurface style={{ width: "100%", maxWidth: 460, maxHeight: "90%", alignSelf: "center" }} contentStyle={{ padding: 18, flexShrink: 1 }}>
        <ScrollView style={{ flexShrink: 1 }} keyboardShouldPersistTaps="handled" accessibilityViewIsModal>
          <Text accessibilityRole="header" style={{ color: theme.textPrimary, fontSize: 22, fontWeight: "800", marginBottom: 8 }}>{title}</Text>
          <Text style={{ color: theme.textSecondary, fontSize: 13, lineHeight: 20, marginBottom: 14 }}>
            {confirmDelete ? count + " dependent " + plural + " and " + plan.episodes.length + " episode file(s) will be permanently deleted."
              : count ? "These episodes contain " + count + " dependent " + plural + ". Choose how to preserve them before removing episode audio."
              : "Remove " + plan.episodes.length + " episode file(s) from this phone? Playback of affected audio will stop."}
          </Text>
          {plan.episodes.slice(0, 3).map(({ record, sizeBytes }) => <View key={record.episodeId} style={{ flexDirection: "row", gap: 10, alignItems: "center", marginBottom: 10 }}>
            {record.podcastArtwork ? <Image source={{ uri: record.podcastArtwork }} style={{ width: 44, height: 44, borderRadius: 9 }} /> : <View style={{ width: 44, height: 44, borderRadius: 9, backgroundColor: theme.surfaceVariant, alignItems: "center", justifyContent: "center" }}><Ionicons name="musical-notes-outline" size={21} color={theme.textTertiary} /></View>}
            <View style={{ flex: 1, minWidth: 0 }}><Text numberOfLines={2} style={{ color: theme.textPrimary, fontSize: 13, fontWeight: "700" }}>{record.episodeTitle}</Text><Text numberOfLines={1} style={{ color: theme.textSecondary, fontSize: 12, marginTop: 2 }}>{record.podcastTitle || "Podcast"} · {formatAudioBytes(sizeBytes)}</Text></View>
          </View>)}
          {plan.episodes.length > 3 && <Text style={{ color: theme.textSecondary, fontSize: 12, marginBottom: 10 }}>And {plan.episodes.length - 3} more episodes</Text>}
          <Text style={{ color: theme.textTertiary, fontSize: 12, lineHeight: 18, marginBottom: 12 }}>Episode storage: {formatAudioBytes(plan.totalBytes)}{plan.availableBytes !== null ? " · Free: " + formatAudioBytes(plan.availableBytes) : ""}{plan.estimatedClipBytes !== null ? "\nEstimated clip storage: " + formatAudioBytes(plan.estimatedClipBytes) + " · Estimated savings: " + formatAudioBytes(Math.max(0, plan.totalBytes - plan.estimatedClipBytes)) : ""}</Text>
          {retained > 0 && <Text style={{ color: theme.brandPrimary, fontSize: 12, lineHeight: 18, marginBottom: 12 }}>{retained} independent {retained === 1 ? "Pin keeps" : "Pins keep"} its own saved audio and will be retained.</Text>}
          {error && <Text accessibilityRole="alert" style={{ color: theme.error, fontSize: 13, lineHeight: 20, marginBottom: 12 }}>{error}</Text>}
          {busy ? <View style={{ paddingVertical: 12, gap: 12 }}>
            <Text accessibilityLiveRegion="polite" style={{ color: theme.brandPrimary, fontWeight: "700", fontSize: 14 }}>{progress}</Text>
            {busy === "saveClips" && <MetalButton label={canceling ? "Cancel requested…" : "Cancel before deletion"} disabled={canceling || progress === "Updating audio storage…"} onPress={() => { setCanceling(true); cancelEpisodeDeletion(); }} />}
          </View> : confirmDelete ? <View style={{ gap: 10 }}>
            <MetalButton testID="confirm-delete-episodes" tone="danger" icon="trash-outline" label={count ? "Delete episode audio and " + count + " " + plural : "Delete episode audio"} onPress={() => void run("delete")} />
            <MetalButton label="Go back" onPress={() => setConfirmDelete(false)} />
          </View> : <View style={{ gap: 10 }}>
            {!!count && plan.extractionSupported && choice("delete-save-clips", "cut-outline", "Save clips and delete episode", "Keep captured audio offline. Remove the full episode only after every clip is verified.", "saveClips", true)}
            {!!count && !plan.extractionSupported && <Text style={{ color: theme.textSecondary, fontSize: 12, lineHeight: 18 }}>Saving independent audio requires the new native app build. Archive the full episode to keep its Pins safe on this version.</Text>}
            {!!count && choice("delete-archive", "archive-outline", "Move to Pin Archive", "Keep full audio for episodes with dependent Pins. Other selected downloads will be deleted.", "archive", !plan.extractionSupported)}
            {choice("delete-dependent-pins", "trash-outline", count ? "Delete episode and dependent Pins" : "Delete downloaded audio", count ? "Permanently delete " + count + " dependent " + plural + ". Independent clips remain saved." : "Remove downloaded episode audio. Independent clips remain saved.", "delete")}
            <MetalButton testID="cancel-delete-episodes" label="Cancel" onPress={onClose} />
          </View>}
        </ScrollView>
      </MetalSurface>
    </View>
  </Modal>;
}
