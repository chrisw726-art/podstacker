import React, { createContext, useContext, useMemo, useState, useSyncExternalStore } from "react";
import type { PlaybackController, PlayerState } from "./playbackController";
import { getPlayerRuntime } from "./playerRuntime";

type PlayerContextType = PlayerState & Pick<PlaybackController,
  "play" | "playPin" | "playAudiobook" | "nextChapter" | "setPinQueue" | "nextPin" | "pause" | "resume" |
  "seekTo" | "skipForward" | "skipBackward" | "nextMedia" | "previousMedia" | "previousEpisode" | "release" | "releaseDownloadedSources"
>;

export const PlayerContext = createContext<PlayerContextType | null>(null);

export function PlayerProvider({ children }: { children: React.ReactNode }) {
  const [{ controller, presentation }] = useState(getPlayerRuntime);
  const state = useSyncExternalStore(presentation.subscribe, presentation.getSnapshot, presentation.getSnapshot);
  const value = useMemo(() => ({
    ...state,
    play: controller.play,
    playPin: controller.playPin,
    playAudiobook: controller.playAudiobook,
    nextChapter: controller.nextChapter,
    nextMedia: controller.nextMedia,
    previousMedia: controller.previousMedia,
    previousEpisode: controller.previousEpisode,
    setPinQueue: controller.setPinQueue,
    nextPin: controller.nextPin,
    pause: controller.pause,
    resume: controller.resume,
    seekTo: controller.seekTo,
    skipForward: controller.skipForward,
    skipBackward: controller.skipBackward,
    release: controller.release,
    releaseDownloadedSources: controller.releaseDownloadedSources,
  }), [state, controller]);

  // The runtime owns playback. Rebuilding this UI must never dispose its player.
  return <PlayerContext.Provider value={value}>{children}</PlayerContext.Provider>;
}

export function usePlayer() {
  const context = useContext(PlayerContext);
  if (!context) throw new Error("usePlayer must be used inside PlayerProvider");
  return context;
}
