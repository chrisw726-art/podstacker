import { useState } from "react";
import { Image, Pressable, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useTheme } from "../../theme/ThemeProvider";
import { MetalSurface } from "../Metal";
import { formatBookDuration } from "../../lib/audiobookPlayback";
import type { Audiobook } from "../../types/audiobook";

export default function BookCard({ book }: { book: Audiobook }) {
  const theme = useTheme(), router = useRouter(), [imageFailed, setImageFailed] = useState(false);
  const duration = formatBookDuration(book.durationSeconds);
  return <Pressable testID={"audiobook-card-" + book.id} accessibilityRole="button" accessibilityLabel={book.title + " by " + (book.authors.join(", ") || "Unknown author")}
    onPress={() => router.push(("/audiobooks/book/" + encodeURIComponent(book.id)) as any)}>
    <MetalSurface contentStyle={{ padding: 11, flexDirection: "row", alignItems: "center", gap: 12 }}>
      <View style={{ width: 62, height: 84, borderRadius: 9, overflow: "hidden", backgroundColor: theme.surfaceVariant, alignItems: "center", justifyContent: "center" }}>
        {book.coverUrl && !imageFailed ? <Image source={{ uri: book.coverUrl }} onError={() => setImageFailed(true)} resizeMode="cover" style={{ width: 62, height: 84 }} /> : <Ionicons name="book-outline" size={29} color={theme.brandPrimary} />}
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ color: theme.textPrimary, fontSize: 15, fontWeight: "800", lineHeight: 20 }} numberOfLines={2}>{book.title}</Text>
        <Text style={{ color: theme.textSecondary, fontSize: 12, marginTop: 5 }} numberOfLines={2}>{book.authors.join(", ") || "Author not listed"}</Text>
        <Text style={{ color: theme.textTertiary, fontSize: 10, marginTop: 6 }} numberOfLines={1}>{[book.language, duration, book.chapterCount ? book.chapterCount + " chapters" : undefined].filter(Boolean).join(" · ") || "LibriVox audiobook"}</Text>
      </View>
      <Ionicons name="chevron-forward" size={18} color={theme.brandPrimary} />
    </MetalSurface>
  </Pressable>;
}
