import { Ionicons } from "@expo/vector-icons";
import { useEffect, useRef, useState } from "react";
import { FlatList, Image, Keyboard, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { COUNTRY_MARKETS, type CountryMarket } from "../../lib/countryMarkets";
import { COUNTRY_CATEGORIES, distinctCountryPodcasts, fetchCountryDiscovery, type CountryDiscoveryPage } from "../../lib/directories/countryDiscovery";
import { useTheme } from "../../theme/ThemeProvider";
import type { Podcast } from "../../types/podcast";
import { MetalButton, MetalSurface } from "../Metal";
import { BackLink, SearchField, StatusMessage } from "./controls";

type CountryHomeProps = {
  market: CountryMarket;
  categoryId: number | null;
  onSelectCategory: (categoryId: number) => void;
  onBack: () => void;
  onOpenPodcast: (podcast: Podcast) => void;
};

type Feed = {
  scope: string;
  result?: CountryDiscoveryPage;
  page: number;
  loading: boolean;
  refreshing: boolean;
  loadingMore?: boolean;
  error?: string;
};

const categoryIcons: Record<number, keyof typeof Ionicons.glyphMap> = {
  1489: "newspaper-outline",
  1303: "happy-outline",
  1324: "people-outline",
  1487: "time-outline",
  1545: "trophy-outline",
  1533: "flask-outline",
  1321: "briefcase-outline",
  1304: "school-outline",
  1318: "hardware-chip-outline",
  1488: "search-outline",
  1301: "color-palette-outline",
  1512: "fitness-outline",
};

export default function CountryHome({
  market, categoryId, onSelectCategory, onBack, onOpenPodcast,
}: CountryHomeProps) {
  const theme = useTheme();
  const [query, setQuery] = useState("");
  const [language, setLanguage] = useState(market.languages[0]?.code ?? "all");
  const [revision, setRevision] = useState(0);
  const [feed, setFeed] = useState<Feed>();
  const moreRequest = useRef<AbortController | null>(null);
  const refreshScope = useRef<string | null>(null);
  const category = COUNTRY_CATEGORIES.find(item => item.id === categoryId);
  const term = category ? "" : query.trim();
  const scope = JSON.stringify([market.code, categoryId, term, language]);
  const visible = feed?.scope === scope ? feed : undefined;

  useEffect(() => {
    const controller = new AbortController();
    const refresh = refreshScope.current === scope;
    refreshScope.current = null;
    setFeed(previous => ({
      scope,
      result: refresh && previous?.scope === scope ? previous.result : undefined,
      page: 1,
      loading: true,
      refreshing: refresh,
    }));

    const start = setTimeout(() => {
      void fetchCountryDiscovery({
        countryCode: market.code,
        categoryId: categoryId ?? undefined,
        query: term,
        language,
        page: 1,
        refresh,
        signal: controller.signal,
      }).then(result => {
        if (!controller.signal.aborted) setFeed({ scope, result, page: 1, loading: false, refreshing: false });
      }).catch(() => {
        if (controller.signal.aborted) return;
        setFeed(previous => ({
          scope, result: previous?.scope === scope ? previous.result : undefined,
          page: 1, loading: false, refreshing: false, error: "Could not load podcasts for " + market.name + ". Try again.",
        }));
      });
    }, term && !refresh ? 340 : 0);

    return () => {
      clearTimeout(start);
      controller.abort();
      moreRequest.current?.abort();
      moreRequest.current = null;
    };
  }, [market.code, market.name, categoryId, term, language, scope, revision]);

  function refresh() {
    if (visible?.refreshing) return;
    refreshScope.current = scope;
    setRevision(value => value + 1);
  }

  async function loadMore() {
    if (!visible?.result?.hasMore || visible.loading || moreRequest.current) return;
    const controller = new AbortController();
    const nextPage = visible.result.nextPage ?? visible.page + 1;
    moreRequest.current = controller;
    setFeed(current => current?.scope === scope ? { ...current, loadingMore: true, error: undefined } : current);
    try {
      const next = await fetchCountryDiscovery({
        countryCode: market.code,
        categoryId: categoryId ?? undefined,
        query: term,
        language,
        page: nextPage,
        snapshot: visible.result.snapshot,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setFeed(current => {
        if (current?.scope !== scope || !current.result) return current;
        const changed = next.snapshot !== current.result.snapshot;
        const podcasts = changed ? next.podcasts : distinctCountryPodcasts([...current.result.podcasts, ...next.podcasts]);
        return {
          ...current,
          result: { ...next, podcasts },
          page: changed ? 1 : nextPage,
          loadingMore: false,
        };
      });
    } catch {
      if (!controller.signal.aborted) {
        setFeed(current => current?.scope === scope
          ? { ...current, loadingMore: false, error: "Could not load more podcasts. Try again." }
          : current);
      }
    } finally {
      if (moreRequest.current === controller) moreRequest.current = null;
    }
  }

  const results = visible?.result?.podcasts ?? [];
  const isHome = !category && !term;
  const title = category?.name ?? (term ? "Search results" : "Popular in " + market.name);
  const selectedLanguage = market.languages.find(item => item.code === language);
  const empty = selectedLanguage
    ? "No results with confirmed " + selectedLanguage.name + " in these results. " +
      (visible?.result?.hasMore ? "Load more or try All languages." : "Try All languages.")
    : term
      ? "No podcasts found for this search in " + market.name + "."
      : "No podcasts are available for this view in " + market.name + " right now.";

  return (
    <View style={styles.screen} testID={"country-home-" + market.code}>
      <FlatList
        style={styles.screen}
        data={results}
        keyExtractor={podcast => podcast.id}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        refreshing={visible?.refreshing ?? false}
        onRefresh={refresh}
        ItemSeparatorComponent={() => <View style={styles.separator} />}
        ListHeaderComponent={(
          <View style={styles.header}>
            <BackLink label={category ? "Country Home" : "My Countries"} onPress={onBack} />
            <View style={styles.countryHeading}>
              <Text style={styles.flag} importantForAccessibility="no">{market.flag}</Text>
              <Text accessibilityRole="header" style={[styles.countryName, { color: theme.textPrimary }]}>{market.name}</Text>
            </View>
            {!category && (
              <SearchField
                value={query}
                onChange={setQuery}
                placeholder={"Search podcasts in " + market.name + "…"}
                accessibilityLabel={"Search podcasts in " + market.name}
                testID="country-podcast-search"
              />
            )}
            {market.languages.length > 0 && (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled"
                style={styles.languageScroll} contentContainerStyle={styles.languageRow}>
                {[{ code: "all", name: "All languages" }, ...market.languages].map(option => {
                  const active = language === option.code;
                  return (
                    <Pressable
                      key={option.code}
                      testID={"country-language-" + option.code}
                      accessibilityRole="button"
                      accessibilityLabel={option.code === "all" ? option.name : "Language: " + option.name}
                      accessibilityState={{ selected: active }}
                      onPress={() => setLanguage(option.code)}
                      style={[styles.languageChip, {
                        backgroundColor: active ? theme.surfaceVariant : theme.surface,
                        borderColor: active ? theme.brandPrimary : theme.divider,
                      }]}
                    >
                      <Text style={{ color: active ? theme.brandPrimary : theme.textSecondary, fontSize: 12, fontWeight: "700" }}>{option.name}</Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            )}
            {isHome && (
              <View style={styles.categorySection}>
                <Text accessibilityRole="header" style={[styles.sectionHeading, { color: theme.textPrimary }]}>Browse Categories</Text>
                <View style={styles.categoryGrid}>
                  {COUNTRY_CATEGORIES.map(item => (
                    <MetalSurface key={item.id} style={styles.categoryCard}>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={item.name + " in " + market.name}
                        testID={"country-category-" + item.id}
                        onPress={() => { Keyboard.dismiss(); onSelectCategory(item.id); }}
                        style={({ pressed }) => [styles.categoryPress, { opacity: pressed ? 0.68 : 1 }]}
                      >
                        <Ionicons name={categoryIcons[item.id] ?? "grid-outline"} size={20} color={theme.brandPrimary} />
                        <Text style={[styles.categoryName, { color: theme.textPrimary }]}>{item.name}</Text>
                      </Pressable>
                    </MetalSurface>
                  ))}
                </View>
              </View>
            )}
            <View style={styles.resultsHeading}>
              <Text accessibilityRole="header" style={[styles.sectionHeading, { color: theme.textPrimary }]}>{title}</Text>
              <Pressable accessibilityRole="button" accessibilityLabel="Refresh country podcasts"
                disabled={visible?.loading ?? true} onPress={refresh}
                style={({ pressed }) => [styles.refresh, { opacity: (visible?.loading ?? true) || pressed ? 0.5 : 1 }]}>
                <Ionicons name="refresh-outline" size={21} color={theme.brandPrimary} />
              </Pressable>
            </View>
            <Text style={[styles.scope, { color: theme.textSecondary }]}>
              {visible?.result?.scopeLabel ?? ("Apple Podcasts · " + market.name + " market")}
            </Text>
          </View>
        )}
        ListEmptyComponent={
          !visible || visible.loading
            ? <StatusMessage message={"Finding podcasts in " + market.name + "…"} loading />
            : visible.error
              ? <StatusMessage message={visible.error} error onRetry={refresh} />
              : <StatusMessage message={empty} />
        }
        ListFooterComponent={(results.length > 0 || visible?.result?.hasMore) ? (
          <View style={styles.footer}>
            {visible?.error && (
              <Text accessibilityLiveRegion="polite" style={[styles.scope, { color: theme.error }]}>{visible.error}</Text>
            )}
            {visible?.result?.hasMore && (
              <View style={styles.loadButton}>
                <MetalButton label={visible.loadingMore ? "Loading…" : "Load More"} icon="chevron-down" testID="country-load-more"
                  disabled={visible.loadingMore || visible.loading} onPress={() => { void loadMore(); }} />
              </View>
            )}
          </View>
        ) : null}
        renderItem={({ item }) => <PodcastCard podcast={item} onPress={() => { Keyboard.dismiss(); onOpenPodcast(item); }} />}
      />
    </View>
  );
}

function PodcastCard({ podcast, onPress }: { podcast: Podcast; onPress: () => void }) {
  const theme = useTheme();
  const [failedArtwork, setFailedArtwork] = useState<string>();
  const artwork = podcast.artworkUrl;
  const language = podcast.language ? languageName(podcast.language) : undefined;
  return (
    <MetalSurface>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[podcast.title, podcast.publisher, language].filter(Boolean).join(", ")}
        accessibilityHint="Opens podcast details"
        testID={"country-podcast-" + podcast.id}
        onPress={onPress}
        style={({ pressed }) => [styles.podcastCard, { opacity: pressed ? 0.74 : 1 }]}
      >
        <View style={[styles.artwork, { backgroundColor: theme.surfaceVariant }]}>
          {artwork && artwork !== failedArtwork ? (
            <Image source={{ uri: artwork }} resizeMode="cover" style={styles.artworkImage}
              onError={() => setFailedArtwork(artwork)} />
          ) : (
            <Ionicons name="mic-outline" size={25} color={theme.textTertiary} />
          )}
        </View>
        <View style={styles.podcastIdentity}>
          <Text numberOfLines={2} style={[styles.podcastTitle, { color: theme.textPrimary }]}>{podcast.title}</Text>
          {!!podcast.publisher && <Text numberOfLines={1} style={[styles.podcastMeta, { color: theme.textSecondary }]}>{podcast.publisher}</Text>}
          {!!language && <Text numberOfLines={1} style={[styles.podcastMeta, { color: theme.textTertiary }]}>{language}</Text>}
        </View>
        <Ionicons name="chevron-forward" size={17} color={theme.textTertiary} />
      </Pressable>
    </MetalSurface>
  );
}

const languageLabels = new Map(COUNTRY_MARKETS.flatMap(market =>
  market.languages.map(language => [language.code, language.name] as const),
));

function languageName(code: string) {
  const primary = code.toLowerCase().split(/[-_]/)[0];
  const known = languageLabels.get(primary);
  if (known) return known;
  try {
    return new Intl.DisplayNames(["en"], { type: "language" }).of(code) ?? code;
  } catch {
    return code;
  }
}

const styles = StyleSheet.create({
  screen: { flex: 1, minWidth: 0, minHeight: 0 },
  content: { paddingBottom: 18, paddingHorizontal: 1 },
  header: { gap: 8, marginBottom: 10 },
  countryHeading: { flexDirection: "row", alignItems: "center", gap: 9, marginBottom: 2 },
  flag: { fontSize: 28 },
  countryName: { flexShrink: 1, fontSize: 24, fontWeight: "800", letterSpacing: -0.4 },
  languageScroll: { flexGrow: 0, flexShrink: 0, height: 48 },
  languageRow: { gap: 7, alignItems: "center" },
  languageChip: { minHeight: 44, borderWidth: 1, borderRadius: 12, justifyContent: "center", paddingHorizontal: 12, paddingVertical: 7 },
  categorySection: { gap: 8, marginTop: 3 },
  sectionHeading: { flexShrink: 1, fontSize: 17, fontWeight: "800" },
  categoryGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  categoryCard: { flexBasis: "46%", flexGrow: 1 },
  categoryPress: { minHeight: 45, paddingHorizontal: 10, paddingVertical: 8, flexDirection: "row", alignItems: "center", gap: 8 },
  categoryName: { flex: 1, minWidth: 0, fontSize: 13, fontWeight: "700" },
  resultsHeading: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 2, marginBottom: -7 },
  refresh: { minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" },
  scope: { fontSize: 12, lineHeight: 17 },
  separator: { height: 8 },
  podcastCard: { flexDirection: "row", alignItems: "center", gap: 11, padding: 10 },
  artwork: { width: 60, height: 60, borderRadius: 9, overflow: "hidden", alignItems: "center", justifyContent: "center" },
  artworkImage: { width: "100%", height: "100%" },
  podcastIdentity: { flex: 1, minWidth: 0, gap: 3 },
  podcastTitle: { fontSize: 15, fontWeight: "800", lineHeight: 20 },
  podcastMeta: { fontSize: 12, lineHeight: 16 },
  footer: { paddingTop: 12, gap: 8 },
  loadButton: { height: 44 },
});
