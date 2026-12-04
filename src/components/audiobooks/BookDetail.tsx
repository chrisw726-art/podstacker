import { useEffect, useState } from "react";
import { ActivityIndicator, Alert, FlatList, Image, Pressable, Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useTheme } from "../../theme/ThemeProvider";
import { usePlayer } from "../../state/player";
import { MetalButton, MetalPlayButton, MetalSurface } from "../Metal";
import { getAudiobook } from "../../lib/librivox";
import { chapterProgress, chooseResumeChapter, formatBookDuration, playAudiobookChapter } from "../../lib/audiobookPlayback";
import { cacheAudiobook, deleteAudiobookAudio, enqueueAudiobookChapters, getCachedAudiobook, pauseAudiobookDownload, useAudiobookDownloads, useAudiobookProgress } from "../../state/audiobookDownloads";
import type { Audiobook, AudiobookChapter } from "../../types/audiobook";

export default function AudiobookDetail() {
  const { bookId: raw } = useLocalSearchParams<{ bookId?: string | string[] }>();
  const bookId = Array.isArray(raw) ? raw[0] : raw;
  const theme = useTheme(), router = useRouter(), player = usePlayer(), downloads = useAudiobookDownloads(), progress = useAudiobookProgress();
  const [book, setBook] = useState<Audiobook>(), [error, setError] = useState<string>(), [loading, setLoading] = useState(true), [retry, setRetry] = useState(0);
  const [detailsExpanded, setDetailsExpanded] = useState(false), [imageFailed, setImageFailed] = useState(false);
  useEffect(() => {
    const abort = new AbortController(); let alive = true;
    setBook(undefined); setError(undefined); setLoading(true); setImageFailed(false); setDetailsExpanded(false);
    (async () => {
      if (!bookId) throw new Error("No book was selected.");
      const cached = await getCachedAudiobook(bookId);
      if (!alive) return;
      if (cached) { setBook(cached); setLoading(false); }
      try {
        const fresh = await getAudiobook(bookId, abort.signal);
        if (!alive) return;
        await cacheAudiobook(fresh);
        if (alive) setBook(fresh);
      } catch (error) {
        if (alive && !abort.signal.aborted) setError(cached ? "Showing saved book details. Connect to refresh the catalog." : error instanceof Error ? error.message : "The book could not be loaded.");
      }
    })().catch(error => { if (alive) setError(error instanceof Error ? error.message : "The book could not be loaded."); }).finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; abort.abort(); };
  }, [bookId, retry]);
  const downloadMap = new Map(downloads.records.map(record => [record.chapter.id, record]));
  async function play(chapter: AudiobookChapter) {
    if (!book) return;
    try { await playAudiobookChapter(player, book, chapter); }
    catch { Alert.alert("Could not play chapter", "Check your connection, or download the chapter to listen offline, then try again."); }
  }
  async function transfer(chapter: AudiobookChapter) {
    if (!book) return;
    const record = downloadMap.get(chapter.id);
    try {
      if (record?.status === "done") {
        Alert.alert("Delete downloaded chapter?", "Remove this chapter's audio from your phone? Its listening position stays saved.", [
          { text: "Cancel", style: "cancel" }, { text: "Delete", style: "destructive", onPress: () => void deleteAudiobookAudio(book.id, chapter.id, ids => player.releaseDownloadedSources(ids)).catch(() => Alert.alert("Could not delete", "Please try again.")) },
        ]);
      } else if (record?.status === "downloading" || record?.status === "queued") await pauseAudiobookDownload(chapter.id);
      else await enqueueAudiobookChapters(book, [chapter]);
    } catch { Alert.alert("Could not update download", "Check your connection and available phone storage, then try again."); }
  }
  function downloadBook() {
    if (!book || !book.chapters.length) return;
    const remaining = book.chapters.filter(chapter => downloadMap.get(chapter.id)?.status !== "done").length;
    const partial = (book.chapterCount ?? book.chapters.length) > book.chapters.length;
    Alert.alert(partial ? "Download available chapters?" : "Download complete audiobook?", remaining + " chapters will be queued. Downloading does not start playback.", [
      { text: "Cancel", style: "cancel" }, { text: "Download", onPress: () => void enqueueAudiobookChapters(book).catch(() => Alert.alert("Could not download book", "Check your connection and available phone storage, then try again.")) },
    ]);
  }
  if (!book) return <View style={{ flex: 1, width: "100%", minWidth: 0, minHeight: 0, alignSelf: "stretch", alignItems: "center", justifyContent: "center", backgroundColor: theme.appBackground, padding: 24, gap: 14 }}>
    {loading ? <ActivityIndicator size="large" color={theme.brandPrimary} /> : <><Ionicons name="book-outline" size={40} color={theme.textTertiary} /><Text style={{ color: theme.textSecondary, textAlign: "center" }}>{error || "This book is unavailable."}</Text><View style={{ height: 44, flexShrink: 0 }}><MetalButton label="Try again" onPress={() => setRetry(value => value + 1)} /></View></>}
  </View>;
  const current = player.episode?.mediaKind === "audiobook" && player.episode.bookId === book.id ? book.chapters.find(chapter => chapter.id === player.episode?.id) : undefined;
  const resume = current && (player.playing || player.positionSeconds < player.durationSeconds - 1) ? current : chooseResumeChapter(book, progress);
  const downloadedCount = book.chapters.filter(chapter => downloadMap.get(chapter.id)?.status === "done").length;
  const duration = formatBookDuration(book.durationSeconds);
  const totalChapters = Math.max(book.chapterCount ?? book.chapters.length, book.chapters.length);
  const partialBook = totalChapters > book.chapters.length;
  return <View style={{ flex: 1, width: "100%", minWidth: 0, minHeight: 0, alignSelf: "stretch", backgroundColor: theme.appBackground }}>
    <FlatList style={{ flex: 1, width: "100%", minWidth: 0, alignSelf: "stretch" }} data={book.chapters} keyExtractor={chapter => chapter.id} contentContainerStyle={{ padding: 12, paddingBottom: 20 }}
      ItemSeparatorComponent={() => <View style={{ height: 8 }} />}
      ListHeaderComponent={<View style={{ marginBottom: 15 }}>
        {/* Give the fill-style MetalButton a finite height inside the scrolling header. */}
        <View style={{ alignSelf: "flex-start", height: 44, flexShrink: 0, marginBottom: 10 }}><MetalButton label="Back" icon="chevron-back" onPress={() => router.back()} /></View>
        <MetalSurface style={{ width: "100%", alignSelf: "stretch" }} contentStyle={{ padding: 14 }}>
          <View style={{ flexDirection: "row", gap: 14 }}>
            <View style={{ width: 85, height: 116, borderRadius: 12, backgroundColor: theme.surfaceVariant, overflow: "hidden", alignItems: "center", justifyContent: "center" }}>
              {book.coverUrl && !imageFailed ? <Image source={{ uri: book.coverUrl }} onError={() => setImageFailed(true)} style={{ width: 85, height: 116 }} resizeMode="cover" /> : <Ionicons name="book-outline" color={theme.brandPrimary} size={40} />}
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={{ color: theme.brandPrimary, fontSize: 9, fontWeight: "800", letterSpacing: 1.5 }}>LIBRIVOX AUDIOBOOK</Text>
              <Text numberOfLines={detailsExpanded ? undefined : 3} style={{ color: theme.textPrimary, fontSize: 21, lineHeight: 26, fontWeight: "800", marginTop: 5 }}>{book.title}</Text>
              <Text numberOfLines={detailsExpanded ? undefined : 2} style={{ color: theme.textSecondary, fontSize: 13, marginTop: 7 }}>{book.authors.join(", ") || "Author not listed"}</Text>
              <Text style={{ color: theme.textTertiary, fontSize: 11, marginTop: 7 }}>{[book.language, duration, partialBook ? book.chapters.length + " of " + totalChapters + " chapters available" : book.chapters.length + " chapters"].filter(Boolean).join(" · ")}</Text>
            </View>
          </View>
          {!!book.narrators.length && <Text numberOfLines={detailsExpanded ? undefined : 2} style={{ color: theme.textSecondary, fontSize: 12, lineHeight: 18, marginTop: 13 }}>Narrated by {book.narrators.join(", ")}</Text>}
          {detailsExpanded && !!book.description && <View style={{ marginTop: 10 }}>
            <Text style={{ color: theme.textSecondary, fontSize: 12, lineHeight: 18 }}>{book.description}</Text>
          </View>}
          <Pressable testID="audiobook-details-toggle" onPress={() => setDetailsExpanded(value => !value)} style={{ minHeight: 36, justifyContent: "center" }} accessibilityRole="button" accessibilityState={{ expanded: detailsExpanded }}>
            <Text style={{ color: theme.brandPrimary, fontSize: 12, fontWeight: "700" }}>{detailsExpanded ? "Hide details" : "Show book details"}</Text>
          </Pressable>
          <View style={{ flexDirection: "row", height: 44, flexShrink: 0, gap: 8, marginTop: 13 }}>
            <View style={{ flex: 1 }}><MetalButton label={current && player.playing ? "Pause book" : Object.keys(progress).some(id => book.chapters.some(chapter => chapter.id === id)) ? "Resume book" : "Play book"} icon={current && player.playing ? "pause" : "play"} tone="accent" disabled={!resume} onPress={() => resume && void play(resume)} testID="audiobook-resume" /></View>
            <View style={{ flex: 1 }}><MetalButton label={downloadedCount === book.chapters.length && book.chapters.length ? partialBook ? "Saved chapters" : "Downloaded" : partialBook ? "Download chapters" : "Download book"} icon="download-outline" disabled={!book.chapters.length || downloadedCount === book.chapters.length} onPress={downloadBook} testID="audiobook-download-all" /></View>
          </View>
          {partialBook && <Text style={{ color: theme.textSecondary, fontSize: 11, lineHeight: 16, marginTop: 10 }}>Only {book.chapters.length} of {totalChapters} chapters are currently available from the source.</Text>}
          <Text style={{ color: theme.textTertiary, fontSize: 10, lineHeight: 15, marginTop: 10 }}>{downloadedCount ? downloadedCount + " of " + book.chapters.length + " chapters downloaded. " : ""}Downloaded chapters play offline; other chapters stream.</Text>
        </MetalSurface>
        {(error || downloads.error) && <Text style={{ color: theme.textSecondary, fontSize: 11, lineHeight: 16, marginTop: 10 }}>{error || downloads.error}</Text>}
        <Text style={{ color: theme.textPrimary, fontSize: 18, fontWeight: "800", marginTop: 18 }}>Chapters</Text>
      </View>}
      ListEmptyComponent={<Text style={{ color: theme.textSecondary, paddingVertical: 16 }}>The source has not supplied playable chapters for this book.</Text>}
      ListFooterComponent={<Text style={{ color: theme.textTertiary, fontSize: 10, lineHeight: 16, marginTop: 18 }}>Source: LibriVox. Recordings are public domain in the USA; copyright rules can differ elsewhere.</Text>}
      renderItem={({ item: chapter }) => {
        const record = downloadMap.get(chapter.id), saved = chapterProgress(chapter, progress, player);
        const playing = !player.pin && player.episode?.id === chapter.id && player.playing;
        const transferLabel = record?.status === "done" ? "Downloaded · offline" : record?.status === "downloading" ? "Downloading " + Math.round(record.progress * 100) + "%" : record?.status === "queued" ? "Queued" : record?.status === "paused" ? "Download paused" : record?.status === "error" ? "Download failed" : "Streaming available";
        return <MetalSurface contentStyle={{ padding: 11 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Pressable style={{ flex: 1, minWidth: 0, minHeight: 48, justifyContent: "center" }} onPress={() => void play(chapter)} accessibilityRole="button" accessibilityLabel={"Play chapter " + (chapter.index + 1) + ": " + chapter.title}>
              <Text style={{ color: theme.textPrimary, fontSize: 13, fontWeight: "700", lineHeight: 18 }} numberOfLines={2}>{chapter.index + 1}. {chapter.title}</Text>
              <Text style={{ color: theme.textTertiary, fontSize: 10, marginTop: 5 }}>{[formatBookDuration(chapter.durationSeconds), transferLabel].filter(Boolean).join(" · ")}</Text>
            </Pressable>
            <MetalPlayButton playing={!!playing} size={46} onPress={() => void play(chapter)} accessibilityLabel={(playing ? "Pause " : "Play ") + chapter.title} />
            <Pressable testID={"audiobook-chapter-download-" + chapter.id} accessibilityRole="button" accessibilityLabel={(record?.status === "done" ? "Delete download " : record?.status === "downloading" || record?.status === "queued" ? "Pause download " : record?.status === "error" ? "Retry download " : "Download ") + chapter.title}
              onPress={() => void transfer(chapter)} style={{ width: 44, height: 46, borderRadius: 12, borderWidth: 1, borderColor: theme.divider, backgroundColor: theme.surfaceVariant, alignItems: "center", justifyContent: "center" }}>
              <Ionicons name={record?.status === "done" ? "trash-outline" : record?.status === "downloading" || record?.status === "queued" ? "pause-outline" : record?.status === "error" ? "refresh-outline" : "download-outline"} size={20} color={record?.status === "done" ? theme.textSecondary : theme.brandPrimary} />
            </Pressable>
          </View>
          {record?.errorMessage && <Text style={{ color: theme.error, fontSize: 11, lineHeight: 15, marginTop: 6 }} numberOfLines={2}>{record.errorMessage}</Text>}
          <View style={{ height: 3, backgroundColor: theme.divider, borderRadius: 2, overflow: "hidden", marginTop: 8 }}><View style={{ height: "100%", width: Math.round(saved.ratio * 100) + "%" as any, backgroundColor: theme.brandPrimary }} /></View>
          {saved.duration > 0 && <Text style={{ color: theme.textTertiary, fontSize: 10, marginTop: 4 }}>{Math.round(saved.ratio * 100)}% listened</Text>}
        </MetalSurface>;
      }}
    />
  </View>;
}
