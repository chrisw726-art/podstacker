import { AppState } from "react-native";

export type AppVisibility = {
  getSnapshot(): boolean;
  subscribe(listener: () => void): () => void;
};

/** Presentation visibility only. Never controls the audio session or background jobs. */
export const appVisibility: AppVisibility = {
  getSnapshot: () => AppState.currentState == null || AppState.currentState === "active",
  subscribe(listener) {
    const subscription = AppState.addEventListener("change", listener);
    return () => subscription.remove();
  },
};
