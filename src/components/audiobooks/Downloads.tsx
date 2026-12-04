import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Alert, FlatList, Image, Pressable, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useTheme } from "../../theme/ThemeProvider";
import { usePlayer } from "../../state/player";
import { MetalButton, MetalPlayButton, MetalSurface } from "../Metal";
import { deleteAudiobookAudio, enqueueAudiobookChapters, getCachedAudiobook, pauseAudiobookDownload, useAudiobookDownloads, useAudiobookProgress, type ChapterDownload } from "../../state/audiobookDownloads";
import { chapterProgress, chooseResumeChapter, formatBookDuration, playAudiobookChapter } from "../../lib/audiobookPlayback";
import type { Audiobook } from "../../types/audiobook";

export default function AudiobookDownloads() {
  const theme = useTheme(), router = useRouter(), player = usePlayer();
  const { records, ready, error } = useAudiobookDownloads(), progress = useAudiobookProgress();
  const [books, setBooks] = useState<Record<string, Audiobook>>({}), [open, setOpen] = useState<Record<string, boolean>>({});
  const [coverErrors, setCoverErrors] = useState<Record<string, boolean>>({});
  const bookIds = [...new Set(records.map(record => record.bookId))].sort().join("|");
  useEffect(() => {
    let alive = true;
    Promise.all(bookIds.split("|").filter(Boolean).map(async id => [id, await getCachedAudiobook(id)] as const))
      .then(values => { if (alive) setBooks(Object.fromEntries(values.filter((entry): entry is readonly [string, Audiobook] => !!entry[1]))); }).catch(() => {});
    return () => { alive = false; };
  }, [bookIds]);
  const groups = useMemo(() => {
    const map = new Map<string, ChapterDownload[]>();
    for (const record of records) { if (!map.has(record.bookId)) map.set(record.bookId, []); map.get(record.bookId)!.push(record); }
    return [...map].map(([id, chapters]) => ({ id, chapters: chapters.sort((a,b) => a.chapter.index - b.chapter.index) }));
  }, [records]);
  function remove(bookId: string, chapterId?: string) {
    Alert.alert(chapterId ? "Delete downloaded chapter?" : "Delete audiobook downloads?", "Remove this audiobook audio from your phone? Saved listening positions and podcast downloads stay saved.", [
      { text: "Cancel", style: "cancel" },
      { text: "Delete", style: "destructive", onPress: () => void deleteAudiobookAudio(bookId, chapterId, ids => player.releaseDownloadedSources(ids)).catch(() => Alert.alert("Could not delete", "Please try again.")) },
    ]);
  }
  async function play(record: ChapterDownload) {
    const book = books[record.bookId];
    if (!book) { Alert.alert("Book details unavailable", "Open this book once while connected to restore its chapter details."); return; }
    try { await playAudiobookChapter(player, book, record.chapter); }
    catch { Alert.alert("Could not play chapter", "Please check that the downloaded audio is still available, then try again."); }
  }
  async function resume(bookId: string, chapters: ChapterDownload[]) {
    if (player.episode?.mediaKind === "audiobook" && player.episode.bookId === bookId && player.playing) {
      try { await player.pause(); } catch { Alert.alert("Could not pause", "Please try again."); }
      return;
    }
    const book = books[bookId]; if (!book) return;
    const ids = new Set(chapters.filter(record => record.status === "done").map(record => record.chapter.id));
    const current = chapters.find(record => ids.has(record.chapter.id) && record.chapter.id === player.episode?.id && player.episode.mediaKind === "audiobook");
    const chapter = current?.chapter || chooseResumeChapter(book, progress, ids);
    if (chapter) await play({ ...chapters[0], chapter });
  }
  async function transfer(record: ChapterDownload) {
    try {
      if (record.status === "queued" || record.status === "downloading") await pauseAudiobookDownload(record.chapter.id);
      else {
        const book = books[record.bookId] || await getCachedAudiobook(record.bookId);
        if (!book) throw new Error("Book metadata is missing.");
        await enqueueAudiobookChapters(book, [record.chapter]);
      }
    } catch { Alert.alert("Could not update download", "Check your connection and available phone storage, then try again."); }
  }
  return <View style={{ flex: 1, width: "100%", minWidth: 0, minHeight: 0, alignSelf: "stretch", backgroundColor: theme.appBackground }}>
    <FlatList style={{ flex: 1, width: "100%", minWidth: 0, alignSelf: "stretch" }} data={groups} keyExtractor={group => group.id} contentContainerStyle={{ padding: 12, paddingBottom: 20 }}
      ItemSeparatorComponent={() => <View style={{ height: 12 }} />}
      ListHeaderComponent={<View style={{ marginBottom: 15 }}>
        <Text style={{ color: theme.brandPrimary, fontSize: 10, letterSpacing: 1.4, fontWeight: "800" }}>YOUR AUDIOBOOK SHELF</Text>
        <Text style={{ color: theme.textPrimary, fontSize: 24, fontWeight: "800", marginTop: 5 }}>Ready for offline listening</Text>
        <Text style={{ color: theme.textSecondary, fontSize: 12, lineHeight: 18, marginTop: 6 }}>Book downloads are separate from your podcasts.</Text>
        {error && <Text style={{ color: theme.error, fontSize: 12, marginTop: 9 }}>{error}</Text>}
      </View>}
      ListEmptyComponent={<View style={{ paddingVertical: 30, alignItems: "center", gap: 14 }}>
        {!ready && !error ? <ActivityIndicator color={theme.brandPrimary} size="large" /> : <><Ionicons name="book-outline" size={42} color={theme.textTertiary} /><Text style={{ color: theme.textSecondary, textAlign: "center" }}>No audiobook chapters downloaded yet.</Text><MetalButton label="Explore audiobooks" icon="search-outline" onPress={() => router.push("/audiobooks" as any)} /></>}
      </View>}
      renderItem={({ item: group }) => {
        const first = group.chapters[0], book = books[group.id], done = group.chapters.filter(record => record.status === "done"), pending = group.chapters.length - done.length;
        const active = player.episode?.mediaKind === "audiobook" && player.episode.bookId === group.id && player.playing;
        return <MetalSurface contentStyle={{ padding: 12 }}>
          <Pressable onPress={() => router.push(("/audiobooks/book/" + encodeURIComponent(group.id)) as any)} accessibilityRole="button" accessibilityLabel={"Open " + first.bookTitle}
            style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
            <View style={{ width: 62, height: 82, backgroundColor: theme.surfaceVariant, borderRadius: 9, overflow: "hidden", alignItems: "center", justifyContent: "center" }}>
              {first.coverUrl && !coverErrors[group.id] ? <Image source={{ uri: first.coverUrl }} onError={() => setCoverErrors(value => ({ ...value, [group.id]: true }))} style={{ width: 62, height: 82 }} resizeMode="cover" /> : <Ionicons name="book-outline" size={29} color={theme.brandPrimary} />}
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={{ color: theme.textPrimary, fontSize: 16, fontWeight: "800" }} numberOfLines={2}>{first.bookTitle}</Text>
              <Text style={{ color: theme.textSecondary, fontSize: 11, marginTop: 5 }} numberOfLines={1}>{first.authors.join(", ")}</Text>
              <Text style={{ color: theme.textTertiary, fontSize: 10, marginTop: 5 }}>{done.length} downloaded{pending ? " · " + pending + " pending" : ""}{book?.durationSeconds ? " · " + formatBookDuration(book.durationSeconds) : ""}</Text>
            </View><Ionicons name="chevron-forward" color={theme.brandPrimary} size={18} />
          </Pressable>
          <View style={{ flexDirection: "row", gap: 8, marginTop: 12 }}>
            <View style={{ flex: 1 }}><MetalButton label={active ? "Pause" : "Resume"} icon={active ? "pause" : "play"} tone="accent" disabled={!active && (!done.length || !book)} onPress={() => void resume(group.id, group.chapters)} /></View>
            <View style={{ flex: 1 }}><MetalButton label={open[group.id] ? "Hide chapters" : "Chapters"} icon={open[group.id] ? "chevron-up" : "chevron-down"} onPress={() => setOpen(value => ({ ...value, [group.id]: !value[group.id] }))} /></View>
            <Pressable onPress={() => remove(group.id)} accessibilityRole="button" accessibilityLabel={"Delete downloads for " + first.bookTitle} style={{ width: 44, minHeight: 44, borderRadius: 11, borderWidth: 1, borderColor: theme.divider, alignItems: "center", justifyContent: "center" }}><Ionicons name="trash-outline" size={20} color={theme.error} /></Pressable>
          </View>
          {open[group.id] && <View style={{ marginTop: 10, borderTopWidth: 1, borderTopColor: theme.divider }}>
            {group.chapters.map(record => {
              const saved = chapterProgress(record.chapter, progress, player), isPlaying = player.episode?.id === record.chapter.id && player.playing;
              const status = record.status === "done" ? "Downloaded · " + Math.round(saved.ratio * 100) + "% listened" : record.status === "downloading" ? "Downloading " + Math.round(record.progress * 100) + "%" : record.status === "queued" ? "Queued" : record.status === "paused" ? "Download paused" : "Download failed";
              return <View key={record.chapter.id} style={{ paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: theme.divider }}>
                <View style={{ flexDirection: "row", gap: 9, alignItems: "center" }}>
                  <Pressable disabled={record.status !== "done"} onPress={() => void play(record)} style={{ flex: 1, minWidth: 0, minHeight: 44, justifyContent: "center" }} accessibilityRole="button" accessibilityLabel={"Play " + record.chapter.title}>
                    <Text style={{ color: theme.textPrimary, fontSize: 12, fontWeight: "700" }} numberOfLines={2}>{record.chapter.index + 1}. {record.chapter.title}</Text>
                    <Text style={{ color: theme.textTertiary, fontSize: 10, marginTop: 5 }}>{status}</Text>
                  </Pressable>
                  {record.status === "done" ? <><MetalPlayButton playing={!!isPlaying} size={44} onPress={() => void play(record)} /><Pressable onPress={() => remove(group.id, record.chapter.id)} style={{ width: 40, height: 44, alignItems: "center", justifyContent: "center" }} accessibilityRole="button" accessibilityLabel={"Delete " + record.chapter.title}><Ionicons name="trash-outline" color={theme.textSecondary} size={18} /></Pressable></> :
                    <MetalButton label={record.status === "downloading" || record.status === "queued" ? "Pause" : record.status === "paused" ? "Resume" : "Retry"} onPress={() => void transfer(record)} />}
                </View>
                {record.errorMessage && <Text style={{ color: theme.error, fontSize: 11, lineHeight: 15, marginTop: 5 }}>{record.errorMessage}</Text>}
                <View style={{ height: 3, backgroundColor: theme.divider, borderRadius: 2, overflow: "hidden", marginTop: 7 }}><View style={{ height: "100%", backgroundColor: theme.brandPrimary, width: Math.round((record.status === "done" ? saved.ratio : record.progress) * 100) + "%" as any }} /></View>
              </View>;
            })}
          </View>}
        </MetalSurface>;
      }}
    />
  </View>;
}
