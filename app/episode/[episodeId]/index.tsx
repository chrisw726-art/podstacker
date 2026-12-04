import { MetalSurface, MetalPlayButton, MetalButton } from "../../../src/components/Metal";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useTheme } from "../../../src/theme/ThemeProvider";
import { Episode, Podcast } from "../../../src/types/podcast";
import { getEpisodesForPodcast, getLibrary } from "../../../src/state/library";
import { usePlayer } from "../../../src/state/player";
import { getPlaybackUri } from "../../../src/state/downloads";

export default function EpisodeScreen() {
  const { episodeId } = useLocalSearchParams<{ episodeId: string }>();
  const router = useRouter();
  const theme = useTheme();
  const player = usePlayer();

  const [episode, setEpisode] = useState<Episode | null>(null);
  const [podcast, setPodcast] = useState<Podcast | null>(null);

  useEffect(() => {
    async function load() {
      if (!episodeId) return;

      const lib = await getLibrary();
      
      for (const pod of Object.values(lib)) {
        const episodes = await getEpisodesForPodcast(pod.id);
        const found = episodes.find((ep) => ep.id === episodeId);
        
        if (found) {
          setEpisode(found);
          setPodcast(pod);
          return;
        }
      }
    }

    load();
  }, [episodeId]);

  if (!episode || !podcast) {
    return (
      <View
        style={{
          flex: 1,
          backgroundColor: theme.appBackground,
          justifyContent: "center",
          alignItems: "center",
        }}
      >
        <Text style={{ color: theme.textSecondary }}>Loading...</Text>
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: theme.appBackground }}>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 16 }}>
        <View style={{ alignSelf: "flex-start", marginBottom: 16 }}><MetalButton onPress={() => router.back()}  label="Back" icon="chevron-back" /></View>

        <MetalSurface contentStyle={{ padding: 20 }}>
        <Text style={{ color: theme.brandPrimary, fontSize: 12, fontWeight: "700", marginBottom: 10 }}>
          {podcast.title}
        </Text>

        <Text
          style={{
            color: theme.textPrimary,
            fontSize: 26,
            fontWeight: "800",
            marginBottom: 16,
          }}
        >
          {episode.title}
        </Text>

        {episode.description && (
          <Text
            style={{
              color: theme.textSecondary,
              fontSize: 15,
              lineHeight: 24,
              marginBottom: 24,
            }}
          >
            {episode.description}
          </Text>
        )}

        <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }}><MetalPlayButton playing={false} size={64} accessibilityLabel="Play episode" onPress={() => {
            if (episode.audioUrl) {
              const playbackUri = getPlaybackUri(episode.id, episode.audioUrl);
              player.play(podcast, episode, playbackUri);
            }
          }} /><Text style={{ color: theme.textPrimary, fontSize: 16, fontWeight: "700" }}>Play episode</Text></View>
        </MetalSurface>
      </ScrollView>
    </View>
  );
}
