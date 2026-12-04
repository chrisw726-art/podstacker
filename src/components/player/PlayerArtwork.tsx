import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { useEffect, useMemo, useState } from "react";
import { Image, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import type { Episode, Pin, Podcast } from "../../types/podcast";
import { useTheme } from "../../theme/ThemeProvider";
import { getMetalPalette } from "../../theme/themes";

type ArtworkEpisode = Partial<Episode> & { artworkUrl?: string; imageUrl?: string; image?: string; episodeImage?: string };
export type PlayerArtworkProps = {
  episode?: ArtworkEpisode | null; podcast?: Partial<Podcast> | null; pin?: Partial<Pin> | null;
  size: number; radius?: number; testID?: string; style?: StyleProp<ViewStyle>; accessibilityLabel?: string;
};
export function playerArtworkCandidates(episode?: ArtworkEpisode | null, podcast?: Partial<Podcast> | null, pin?: Partial<Pin> | null): string[] {
  return [...new Set([episode?.artworkUrl, episode?.imageUrl, episode?.episodeImage, episode?.image, pin?.episodeImage,
    podcast?.artworkUrl, podcast?.artwork, pin?.podcastArtwork].filter((value): value is string => typeof value === "string" && value.trim().length > 0).map(value => value.trim()))];
}
export default function PlayerArtwork({ episode, podcast, pin, size, radius = 18, testID = "player-artwork", style, accessibilityLabel }: PlayerArtworkProps) {
  const theme = useTheme(), chrome = getMetalPalette(theme);
  const candidates = useMemo(() => playerArtworkCandidates(episode, podcast, pin),
    [episode?.artworkUrl, episode?.imageUrl, episode?.episodeImage, episode?.image, pin?.episodeImage, podcast?.artworkUrl, podcast?.artwork, pin?.podcastArtwork]);
  const key = candidates.join("\n");
  const [failed, setFailed] = useState<ReadonlySet<string>>(() => new Set());
  useEffect(() => { setFailed(new Set()); }, [key]);
  const uri = candidates.find(candidate => !failed.has(candidate));
  const edge = Number.isFinite(size) ? Math.max(24, Math.min(480, size)) : 120;
  const rounded = Math.max(0, Math.min(radius, edge / 3));
  return <LinearGradient testID={testID} colors={chrome.rim} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}
    style={[{ width: edge, height: edge, aspectRatio: 1, borderRadius: rounded, padding: 1.5,
      shadowColor: "#000", shadowOpacity: 0.24, shadowRadius: 10, shadowOffset: { width: 0, height: 5 }, elevation: 4 }, style]}>
    <View style={{ flex: 1, borderRadius: Math.max(0, rounded - 1.5), overflow: "hidden", backgroundColor: theme.appBackground }}>
      {uri ? <Image key={uri} testID={testID + "-image"} source={{ uri }} resizeMode="contain"
        accessibilityLabel={accessibilityLabel ?? (episode?.title || podcast?.title || pin?.podcastTitle || "Podcast") + " artwork"}
        onError={() => setFailed(previous => new Set([...previous, uri]))} style={StyleSheet.absoluteFillObject}/>
      : <LinearGradient colors={chrome.subtleFace} style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: Math.min(8, edge / 16) }}>
        <View style={{ width: edge * 0.56, height: edge * 0.56, borderRadius: edge * 0.28, borderWidth: 1, borderColor: theme.brandPrimary + "66", alignItems: "center", justifyContent: "center" }}>
          <Ionicons name="radio-outline" size={Math.max(18, edge * 0.24)} color={theme.brandPrimary}/>
        </View>
        {edge >= 100 && <Text style={{ color: theme.textSecondary, fontSize: Math.min(11, edge / 13), fontWeight: "800", letterSpacing: 1.5 }}>PODSTACKER</Text>}
      </LinearGradient>}
    </View>
  </LinearGradient>;
}
