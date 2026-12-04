import { createAudioPlayer, setAudioModeAsync } from "expo-audio";
import type { AudioStatus } from "expo-audio";
import { Platform } from "react-native";
import type { AudioFactory, Clip, PlaybackStatus, MediaCommand } from "../state/playbackController";

type NativeMediaCommands = {
  podStackerMediaCommandsVersion?: number;
  setPodStackerRemoteReady?: (ready: boolean) => void;
  addListener(event: "podStackerMediaCommand", listener: (event: { playerId?: string | number; command?: string }) => void): { remove(): void };
};

// SDK 1.1.1 declares numeric IDs; its Android implementation currently emits UUID strings.
function mediaIdentity(value: unknown): string | null {
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : null;
  return typeof value === "string" && value.length > 0 ? value : null;
}

/**
 * SDK 54 / expo-audio 1.1.1 adapter. Android source bounds are installed by
 * withPodStackerAudio.cjs and enforced by Media3, independent of JS scheduling.
 */
export const audioFactory: AudioFactory = {
  configure: () => setAudioModeAsync({
    shouldPlayInBackground: true,
    playsInSilentMode: true,
    allowsRecording: false,
    interruptionMode: "doNotMix",
    shouldRouteThroughEarpiece: false,
  }),
  create(uri: string, clip: Clip | null) {
    const player = createAudioPlayer(null, { updateInterval: 500, downloadFirst: false });
    const nativeClip = !!clip && Platform.OS === "android";
    const bridge = player as unknown as NativeMediaCommands;
    const supportsCommands = Platform.OS === "android" && bridge.podStackerMediaCommandsVersion === 1 && typeof bridge.setPodStackerRemoteReady === "function";
    let disposed = false, controlsActive = false, sourceArmed = false, sourceRevision = 0;
    let sourceUri = uri;
    const canReuse = Platform.OS === "android" && !clip;
    let commandCleanup: (() => void) | null = null;
    if (nativeClip && (player as typeof player & { podStackerClipBoundsVersion?: number }).podStackerClipBoundsVersion !== 1) {
      player.remove();
      player.release();
      throw new Error("Pin playback requires the new PodStacker Android APK with native clip support.");
    }
    const offset = clip && !nativeClip ? clip.start : 0;
    const normalize = (status: AudioStatus): PlaybackStatus => ({
      loaded: status.isLoaded,
      playing: status.playing,
      position: Math.max(0, status.currentTime - offset),
      duration: clip ? clip.end - clip.start : status.duration,
      finished: status.didJustFinish,
    });
    const unavailable = (): PlaybackStatus => ({ loaded: false, playing: false, position: 0, duration: clip ? clip.end - clip.start : 0, finished: false });
    const currentStatus = (): PlaybackStatus => !disposed && sourceArmed ? normalize(player.currentStatus) : unavailable();
    const prepareHandoff = () => {
      if (disposed) throw new Error("The audio player has been released.");
      ++sourceRevision; sourceArmed = false;
      if (supportsCommands) bridge.setPodStackerRemoteReady!(false);
      player.pause();
    };
    return {
      prepareHandoff: canReuse ? prepareHandoff : undefined,
      reuseSource: canReuse ? (nextUri: string) => {
        if (disposed || !nextUri) throw new Error("The replacement episode source is unavailable.");
        // Keep this native player and media session. Reset intent before replace, which can otherwise autoplay.
        prepareHandoff();
        sourceUri = nextUri;
      } : undefined,
      load() {
        if (disposed) throw new Error("The audio player has been released.");
        sourceArmed = false;
        if (supportsCommands) bridge.setPodStackerRemoteReady!(false);
        player.replace(nativeClip && clip
          ? { uri: sourceUri, clipStartSeconds: clip.start, clipEndSeconds: clip.end } as { uri: string }
          : { uri: sourceUri });
        // expo-audio 1.1.1 replace runs synchronously on the Android main queue.
        sourceArmed = true;
      },
      subscribe(listener) {
        const revision = sourceRevision;
        let live = true;
        const subscription = player.addListener("playbackStatusUpdate", status => {
          if (!live || disposed || revision !== sourceRevision || !sourceArmed) return;
          // A queued event may describe the outgoing source on this same native player.
          listener(Platform.OS === "android" ? currentStatus() : normalize(status));
        });
        return () => { live = false; subscription.remove(); };
      },
      subscribeCommands(listener) {
        commandCleanup?.();
        if (disposed || !supportsCommands) return () => {};
        let live = true;
        const revision = sourceRevision;
        const subscription = bridge.addListener("podStackerMediaCommand", event => {
          const identity = mediaIdentity(event.playerId);
          if (!live || disposed || revision !== sourceRevision || identity === null || identity !== mediaIdentity(player.id)) return;
          const command = event.command;
          if (command === "play" || command === "pause" || command === "next" || command === "previous") listener(command as MediaCommand);
        });
        const cleanup = () => {
          if (!live) return;
          live = false; subscription.remove();
          if (commandCleanup === cleanup) commandCleanup = null;
        };
        commandCleanup = cleanup;
        return cleanup;
      },
      status: currentStatus,
      play: () => player.play(),
      pause: () => player.pause(),
      async seek(seconds) {
        const revision = sourceRevision;
        await player.seekTo(seconds + offset, 0, 0);
        // Initial resume seek is complete before native remote Play may start this source.
        if (!disposed && sourceArmed && revision === sourceRevision && supportsCommands) bridge.setPodStackerRemoteReady!(true);
      },
      controls(podcast, episode, pin) {
        if (Platform.OS === "web") return;
        const metadata = {
          title: pin?.title || episode.title,
          artist: podcast.title || pin?.podcastTitle || "PodStacker",
          albumTitle: episode.title,
          artworkUrl: podcast.artworkUrl || pin?.podcastArtwork,
        };
        if (canReuse && controlsActive) {
          // Updating metadata preserves the active foreground service; reactivation rebuilds it.
          player.updateLockScreenMetadata(metadata);
        } else {
          player.setActiveForLockScreen(true, metadata, { showSeekBackward: !pin, showSeekForward: !pin });
          controlsActive = true;
        }
      },
      dispose() {
        if (disposed) return;
        disposed = true; sourceArmed = false; controlsActive = false; ++sourceRevision;
        const errors: unknown[] = [];
        // A failing native call must not prevent releasing the remaining resources.
        for (const cleanup of [
          () => commandCleanup?.(),
          () => { if (supportsCommands) bridge.setPodStackerRemoteReady!(false); },
          () => player.pause(),
          () => { if (Platform.OS !== "web") player.clearLockScreenControls(); },
          () => player.remove(),
          () => player.release(),
        ]) {
          try { cleanup(); } catch (error) { errors.push(error); }
        }
        if (errors.length) throw errors[0];
      },
    };
  },
};
