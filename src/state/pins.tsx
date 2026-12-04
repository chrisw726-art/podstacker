import { createContext, useContext, useEffect, useRef, useState } from "react";
import { Episode, Podcast, Pin } from "../types/podcast";
import { addPin, getAllPins, subscribePins, updatePin } from "./pinStore";
import { getSettings } from "./settings";
import { convertPinsToIndependent } from "../lib/pinStorage";

type PendingPin = { episode: Episode; podcast: Podcast; startSeconds: number; endSeconds: number };
type CaptureState = { status: "idle" } | { status: "marking"; startSeconds: number };
type PinsContextType = {
  pins: Record<string, Pin[]>;
  pendingPin: PendingPin | null;
  captureState: CaptureState;
  startCapture: (startSeconds: number, episode: Episode, podcast: Podcast) => void;
  endCapture: (endSeconds: number) => void;
  savePendingPin: (data: { title: string; note: string }) => Promise<void>;
  dismissPending: () => void;
  getPinsForEpisode: (episodeId: string) => Pin[];
};
const PinsContext = createContext<PinsContextType | null>(null);

export function PinsProvider({ children }: { children: React.ReactNode }) {
  const [pins, setPins] = useState<Record<string, Pin[]>>({});
  const [pendingPin, setPendingPin] = useState<PendingPin | null>(null);
  const [captureState, setCaptureState] = useState<CaptureState>({ status: "idle" });
  const captureIds = useRef(new WeakMap<PendingPin, string>());
  const saveRequests = useRef(new WeakMap<PendingPin, Promise<void>>());

  useEffect(() => {
    let mounted = true, revision = 0;
    const load = async () => {
      const request = ++revision;
      try { const saved = await getAllPins(); if (mounted && request === revision) setPins(saved); }
      catch (error) { console.warn("Saved Pins could not be loaded", error); }
    };
    void load();
    const unsubscribe = subscribePins(() => { void load(); });
    return () => { mounted = false; ++revision; unsubscribe(); };
  }, []);

  function startCapture(startSeconds: number, episode: Episode, podcast: Podcast) {
    if (episode.mediaKind === "audiobook") { dismissPending(); return; }
    setCaptureState({ status: "marking", startSeconds });
    setPendingPin({ episode, podcast, startSeconds, endSeconds: startSeconds });
  }

  function endCapture(endSeconds: number) {
    if (captureState.status !== "marking" || !pendingPin) return;
    setPendingPin({ ...pendingPin, endSeconds });
    setCaptureState({ status: "idle" });
  }

  async function saveIndependentIfPreferred(pin: Pin) {
    try {
      if ((await getSettings()).pinStorageMode !== "independent") return;
      await convertPinsToIndependent([pin.id]);
    } catch (error) {
      // The reference was already durably saved. Failed native extraction must
      // never discard its title, note, timestamps or capture identity.
      const extractionError = error instanceof Error ? error.message : "Independent audio could not be saved. The original Pin is safe.";
      try { await updatePin(pin.podcastId, pin.id, { extractionError }); }
      catch (saveError) { console.warn("Pin extraction status could not be saved", saveError); }
    }
  }

  async function savePendingPin(data: { title: string; note: string }) {
    if (!pendingPin) return;
    if (pendingPin.episode.mediaKind === "audiobook") { dismissPending(); return; }
    const capture = pendingPin;
    const existing = saveRequests.current.get(capture);
    if (existing) return existing;
    let id = captureIds.current.get(capture);
    if (!id) { id = `${Date.now()}-${Math.random().toString(36).slice(2)}`; captureIds.current.set(capture, id); }
    const newPin: Pin = {
      id, createdAt: Date.now(),
      podcastId: capture.podcast.id, episodeId: capture.episode.id,
      positionSeconds: capture.startSeconds, endSeconds: capture.endSeconds,
      title: data.title, note: data.note,
      episodeTitle: capture.episode.title, audioUrl: capture.episode.audioUrl,
      episodeUrl: capture.episode.episodeUrl,
      pubDate: capture.episode.pubDate, durationSeconds: capture.episode.durationSeconds,
      duration: capture.episode.duration, podcastTitle: capture.podcast.title,
      podcastArtwork: capture.podcast.artworkUrl, feedUrl: capture.podcast.feedUrl,
      source: capture.podcast.source,
    };
    const task = (async () => {
      await addPin(newPin.podcastId, newPin);
      // A display-refresh failure must not falsely report a failed durable save.
      try { setPins(await getAllPins()); }
      catch (error) { console.warn("Saved Pin display could not refresh", error); }
      setPendingPin(current => current === capture ? null : current);
      // Saving the capture remains responsive; the shared extraction service
      // publishes longer-running work and never starts playback.
      void saveIndependentIfPreferred(newPin);
    })();
    saveRequests.current.set(capture, task);
    try { await task; }
    catch (error) { saveRequests.current.delete(capture); throw error; }
  }

  function dismissPending() { setPendingPin(null); setCaptureState({ status: "idle" }); }
  function getPinsForEpisode(episodeId: string): Pin[] {
    return Object.values(pins).flat().filter(pin => pin.episodeId === episodeId);
  }
  return <PinsContext.Provider value={{ pins, pendingPin, captureState, startCapture, endCapture, savePendingPin, dismissPending, getPinsForEpisode }}>{children}</PinsContext.Provider>;
}
export function usePins() {
  const context = useContext(PinsContext);
  if (!context) throw new Error("usePins must be used inside PinsProvider");
  return context;
}
