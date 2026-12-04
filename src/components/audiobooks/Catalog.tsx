import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useTheme } from "../../theme/ThemeProvider";
import { MetalButton } from "../Metal";
import BookCard from "./BookCard";
import { searchAudiobooks, browseAudiobooks, getAudiobookCategories, narratorSearchSupported } from "../../lib/librivox";
import type { Audiobook } from "../../types/audiobook";

type SearchBy = "title" | "author" | "narrator";
export default function AudiobookCatalog({ categoryMode = false }: { categoryMode?: boolean }) {
  const theme = useTheme();
  const [query, setQuery] = useState(""), [term, setTerm] = useState(""), [by, setBy] = useState<SearchBy>("title");
  const [categories, setCategories] = useState<Array<{ id: string; name: string }>>([]), [category, setCategory] = useState<string>();
  const [books, setBooks] = useState<Audiobook[]>([]), [loading, setLoading] = useState(!categoryMode), [moreLoading, setMoreLoading] = useState(false), [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState<string>(), [categoryError, setCategoryError] = useState<string>(), [retry, setRetry] = useState(0);
  const page = useRef(1), generation = useRef(0);
  useEffect(() => { const timer = setTimeout(() => setTerm(query.trim()), 500); return () => clearTimeout(timer); }, [query]);
  useEffect(() => {
    if (!categoryMode) return;
    const abort = new AbortController(); setCategoryError(undefined);
    getAudiobookCategories(abort.signal).then(setCategories).catch(error => { if (!abort.signal.aborted) setCategoryError(error instanceof Error ? error.message : "Categories could not be loaded."); });
    return () => abort.abort();
  }, [categoryMode, retry]);
  useEffect(() => {
    const current = ++generation.current, abort = new AbortController(); page.current = 1;
    setBooks([]); setError(undefined); setHasMore(false); setMoreLoading(false);
    if (categoryMode && !category) { setLoading(false); return () => abort.abort(); }
    setLoading(true);
    const request = categoryMode ? browseAudiobooks(category!, 1, abort.signal) : searchAudiobooks(term, by, 1, abort.signal);
    request.then(result => { if (current === generation.current && !abort.signal.aborted) { setBooks(result); setHasMore(result.length > 0); } })
      .catch(error => { if (!abort.signal.aborted && current === generation.current) setError(error instanceof Error ? error.message : "Books could not be loaded."); })
      .finally(() => { if (current === generation.current && !abort.signal.aborted) setLoading(false); });
    return () => { abort.abort(); ++generation.current; };
  }, [term, by, category, categoryMode, retry]);
  async function more() {
    if (moreLoading || loading || !hasMore) return;
    const current = generation.current; setMoreLoading(true);
    try {
      const next = page.current + 1;
      const result = categoryMode ? await browseAudiobooks(category!, next) : await searchAudiobooks(term, by, next);
      if (current !== generation.current) return;
      page.current = next; setHasMore(result.length > 0);
      setBooks(previous => [...previous, ...result.filter(book => !previous.some(existing => existing.id === book.id))]);
    } catch { if (current === generation.current) setError("More books could not be loaded. Please try again."); }
    finally { if (current === generation.current) setMoreLoading(false); }
  }
  const modes: SearchBy[] = narratorSearchSupported ? ["title", "author", "narrator"] : ["title", "author"];
  return <View style={{ flex: 1, width: "100%", minWidth: 0, minHeight: 0, alignSelf: "stretch", backgroundColor: theme.appBackground, paddingHorizontal: 12 }}>
    <FlatList style={{ flex: 1, width: "100%", minWidth: 0, alignSelf: "stretch" }} data={books} keyExtractor={book => book.id} keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ paddingTop: 14, paddingBottom: 18 }} ItemSeparatorComponent={() => <View style={{ height: 9 }} />}
      ListHeaderComponent={<View style={{ marginBottom: 14 }}>
        <Text style={{ color: theme.brandPrimary, fontSize: 10, fontWeight: "800", letterSpacing: 1.6 }}>LIBRIVOX</Text>
        <Text style={{ color: theme.textPrimary, fontSize: 25, fontWeight: "800", marginTop: 4 }}>{categoryMode ? "Find your next chapter" : "A world of free books"}</Text>
        <Text style={{ color: theme.textSecondary, fontSize: 12, lineHeight: 18, marginTop: 5 }}>{categoryMode ? "Browse a selection of real catalog genres." : "Search classic books and public-domain recordings."}</Text>
        {categoryMode ? <View style={{ marginTop: 14 }}>
          {categories.length === 0 && !categoryError && <ActivityIndicator color={theme.brandPrimary} />}
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ width: "100%", height: 50, flexGrow: 0 }} contentContainerStyle={{ gap: 7, paddingBottom: 6 }}>
            {categories.map(item => <Pressable key={item.id} testID={"book-category-" + item.id} onPress={() => setCategory(item.id)} accessibilityRole="button" accessibilityState={{ selected: category === item.id }}
              style={{ minHeight: 44, justifyContent: "center", paddingHorizontal: 14, borderWidth: 1, borderColor: category === item.id ? theme.brandPrimary : theme.divider, borderRadius: 12, backgroundColor: category === item.id ? theme.surfaceVariant : theme.surface }}>
              <Text style={{ color: category === item.id ? theme.brandPrimary : theme.textPrimary, fontSize: 12, fontWeight: "700" }}>{item.name}</Text>
            </Pressable>)}
          </ScrollView>
          {categoryError && <View><Text style={{ color: theme.error, fontSize: 12, marginBottom: 8 }}>{categoryError}</Text><MetalButton label="Retry categories" onPress={() => setRetry(value => value + 1)} /></View>}
        </View> : <View>
          <View style={{ flexDirection: "row", gap: 7, marginTop: 14, marginBottom: 9 }}>
            {modes.map(mode => <Pressable key={mode} onPress={() => setBy(mode)} accessibilityRole="button" accessibilityState={{ selected: by === mode }}
              style={{ minHeight: 40, justifyContent: "center", paddingHorizontal: 14, borderRadius: 11, borderWidth: 1, borderColor: by === mode ? theme.brandPrimary : theme.divider, backgroundColor: theme.surface }}>
              <Text style={{ color: by === mode ? theme.brandPrimary : theme.textSecondary, fontWeight: "700", fontSize: 12 }}>{mode[0].toUpperCase() + mode.slice(1)}</Text>
            </Pressable>)}
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", borderWidth: 1, borderColor: theme.divider, borderRadius: 13, backgroundColor: theme.surface, paddingHorizontal: 13 }}>
            <Ionicons name="search-outline" size={19} color={theme.brandPrimary} />
            <TextInput testID="audiobook-search" value={query} onChangeText={setQuery} autoCorrect={false} placeholder={by === "author" ? "Author’s last name" : by === "title" ? "Start of a book title" : "Narrator name"} placeholderTextColor={theme.textTertiary}
              accessibilityLabel={"Search LibriVox by " + by} returnKeyType="search" onSubmitEditing={() => setTerm(query.trim())} style={{ flex: 1, minHeight: 49, color: theme.textPrimary, paddingHorizontal: 10, fontSize: 15 }} />
          </View>
          {!narratorSearchSupported && <Text style={{ color: theme.textTertiary, fontSize: 10, lineHeight: 15, marginTop: 7 }}>Narrators appear in book details when supplied by LibriVox. This catalog does not support narrator search.</Text>}
        </View>}
      </View>}
      ListEmptyComponent={<View style={{ paddingVertical: 28, alignItems: "center", gap: 11 }}>
        {loading ? <><ActivityIndicator size="large" color={theme.brandPrimary} /><Text style={{ color: theme.textSecondary }}>Finding audiobooks…</Text></> :
          error ? <><Text style={{ color: theme.error, textAlign: "center", lineHeight: 20 }}>{error}</Text><MetalButton label="Try again" onPress={() => setRetry(value => value + 1)} /></> :
          <><Ionicons name="book-outline" size={38} color={theme.textTertiary} /><Text style={{ color: theme.textSecondary, textAlign: "center" }}>{categoryMode && !category ? "Choose a category above to explore its books." : "No books found. Try another search."}</Text></>}
      </View>}
      ListFooterComponent={books.length ? <View style={{ paddingTop: 14, gap: 12 }}>
        {error && <Text style={{ color: theme.error, fontSize: 12 }}>{error}</Text>}
        {hasMore && <MetalButton label={moreLoading ? "Loading…" : "Load more books"} disabled={moreLoading} onPress={() => void more()} />}
        <Text style={{ color: theme.textTertiary, fontSize: 10, textAlign: "center", lineHeight: 15 }}>LibriVox recordings are public domain in the USA. Copyright rules can differ elsewhere.</Text>
      </View> : null}
      renderItem={({ item }) => <BookCard book={item} />}
    />
  </View>;
}
