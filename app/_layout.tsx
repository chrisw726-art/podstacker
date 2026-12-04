import 'react-native-gesture-handler';
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { Stack } from "expo-router";
import { AppShell } from "../src/components/AppShell";
import { PlayerProvider } from "../src/state/player";
import { ThemeProvider } from "../src/theme/ThemeProvider";
import { SharePinProvider } from "../src/components/SharePinSheet";
import { EpisodeDeletionProvider } from "../src/components/EpisodeDeletionDialog";
import { PinsProvider } from "../src/state/pins";  // ← ADD THIS LINE

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}><ThemeProvider>
      <PlayerProvider>
        <PinsProvider>
          <EpisodeDeletionProvider><SharePinProvider><AppShell>
            <Stack screenOptions={{ headerShown: false }} />
          </AppShell></SharePinProvider></EpisodeDeletionProvider>
        </PinsProvider>
      </PlayerProvider>
    </ThemeProvider></GestureHandlerRootView>
  );
}
