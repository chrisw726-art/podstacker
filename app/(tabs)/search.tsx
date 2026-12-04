import { Ionicons } from "@expo/vector-icons";
import { MetalSurface, MetalButton } from "../../src/components/Metal";
import { useEffect, useState } from "react";
import { FlatList, Pressable, Text, TextInput, View, ScrollView, Image } from "react-native";
import { useRouter } from "expo-router";
import { searchApplePodcasts } from "../../src/lib/directories/apple";
import { addToLibrary, getLibrary } from "../../src/state/library";
import { useTheme } from "../../src/theme/ThemeProvider";
import { Podcast } from "../../src/types/podcast";
import LocalDiscovery from "../../src/components/localDiscovery";
import CountryDiscovery from "../../src/components/countryDiscovery";
import { rememberPodcastPreview } from "../../src/state/podcastPreview";

type Tab = "category" | "podcast" | "country" | "local";
type ViewMode = "grid" | "results";

interface Category {
  id: string;
  name: string;
  icon: string;
}

const CATEGORIES: Category[] = [
  { id: "science", name: "Science", icon: "🧬" },
  { id: "history", name: "History", icon: "🏛" },
  { id: "technology", name: "Technology", icon: "💻" },
  { id: "health", name: "Health", icon: "🌱" },
  { id: "business", name: "Business", icon: "💼" },
  { id: "education", name: "Education", icon: "📚" },
  { id: "truecrime", name: "True Crime", icon: "🔍" },
  { id: "society", name: "Society", icon: "🌍" },
  { id: "arts", name: "Arts", icon: "🎨" },
  { id: "news", name: "News", icon: "📰" },
  { id: "sports", name: "Sports", icon: "⚽" },
  { id: "fiction", name: "Fiction", icon: "📖" },
  { id: "peptides", name: "Peptides", icon: "💉" },
  { id: "biohacking", name: "Biohacking", icon: "🧪" },
];

const CATEGORY_ICONS = { science: "flask-outline", history: "time-outline", technology: "hardware-chip-outline", health: "fitness-outline", business: "briefcase-outline", education: "school-outline", truecrime: "search-outline", society: "people-outline", arts: "color-palette-outline", news: "newspaper-outline", sports: "trophy-outline", fiction: "book-outline", peptides: "medkit-outline", biohacking: "pulse-outline" } as const;

export default function SearchScreen() {
  const theme = useTheme();
  const router = useRouter();
  
  // Tab state
  const [activeTab, setActiveTab] = useState<Tab>("category");
  const [countryNested, setCountryNested] = useState(false);
  
  // Category view mode
  const [categoryViewMode, setCategoryViewMode] = useState<ViewMode>("grid");
  
  // Selected category
  const [selectedCategory, setSelectedCategory] = useState<Category | null>(null);
  
  // Search state (for Podcast tab)
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Podcast[]>([]);
  const [libraryIds, setLibraryIds] = useState<Set<string>>(new Set());
  
  // Pinned podcast (for "Find Similar")
  const [pinnedPodcast, setPinnedPodcast] = useState<Podcast | null>(null);

  /* -----------------------------
     Load library IDs
  -------------------------------- */
  useEffect(() => {
    refreshLibraryIds();
  }, []);

  async function refreshLibraryIds() {
    const lib = await getLibrary();
    setLibraryIds(new Set(Object.keys(lib)));
  }

  /* -----------------------------
     Live search for Podcast tab
  -------------------------------- */
  useEffect(() => {
    if (activeTab === "podcast" && query.trim()) {
      const timer = setTimeout(() => {
        performSearch(query);
      }, 300);
      return () => clearTimeout(timer);
    } else if (activeTab === "podcast" && !query.trim()) {
      setResults([]);
    }
  }, [query, activeTab]);

  async function performSearch(searchTerm: string) {
    if (!searchTerm.trim()) return;
    
    try {
      const results = await searchApplePodcasts(searchTerm);
      setResults(results);
    } catch (error) {
      console.error("Search error:", error);
      setResults([]);
    }
  }

  async function add(podcast: Podcast) {
    await addToLibrary(podcast);
    await refreshLibraryIds();
  }

  function inLibrary(id: string) {
    return libraryIds.has(id);
  }

  async function goToPodcastDetail(podcast: Podcast) {
    // Add to library first if not already there
    if (!inLibrary(podcast.id)) {
      await add(podcast);
    }
    
    // Then navigate
    router.push({
      pathname: "/podcast/[podcastId]",
      params: { podcastId: encodeURIComponent(podcast.id) },
    });
  }

  function openDiscoveryPodcast(podcast: Podcast, discovery: "country" | "local") {
    rememberPodcastPreview(podcast);
    router.push({
      pathname: "/podcast/[podcastId]",
      params: { podcastId: encodeURIComponent(podcast.id), discovery },
    });
  }

  /* -----------------------------
     Category actions
  -------------------------------- */
  async function selectCategory(category: Category) {
    setSelectedCategory(category);
    setCategoryViewMode("results");
    setPinnedPodcast(null);
    
    try {
      const results = await searchApplePodcasts(category.id);
      setResults(results);
    } catch (error) {
      console.error("Category search error:", error);
      setResults([]);
    }
  }

  function backToCategoryGrid() {
    setCategoryViewMode("grid");
    setSelectedCategory(null);
    setPinnedPodcast(null);
    setResults([]);
  }

  /* -----------------------------
     Find Similar
  -------------------------------- */
  async function findSimilar(podcast: Podcast) {
    setPinnedPodcast(podcast);
    
    try {
      const results = await searchApplePodcasts(podcast.title);
      setResults(results.filter((p) => p.id !== podcast.id));
    } catch (error) {
      console.error("Find similar error:", error);
    }
  }

  /* -----------------------------
     Render folder tabs
  -------------------------------- */
  function renderFolderTabs() {
    const tabs: { key: Tab; label: string }[] = [
      { key: "category", label: "Category" },
      { key: "podcast", label: "Podcast" },
      { key: "country", label: "Countries" },
      { key: "local", label: "Local" },
    ];

    return (
      <MetalSurface style={{ marginBottom: 16 }} contentStyle={{ flexDirection: "row", padding: 4, gap: 4 }}>
        {tabs.map((tab) => {
          const isActive = activeTab === tab.key;
          return (
            <Pressable
              key={tab.key}
              onPress={() => setActiveTab(tab.key)}
              accessibilityRole="tab"
              accessibilityLabel={tab.key === "local" ? "Local Podcasts" : tab.label}
              testID={"search-folder-" + tab.key}
              accessibilityState={{ selected: isActive }}
              style={{
  flex: 1,
  minHeight: 44,
  paddingVertical: 11,
  paddingHorizontal: 4,
  borderRadius: 12,
  borderWidth: 1,
  borderColor: isActive ? theme.brandPrimary + "66" : "transparent",
  backgroundColor: isActive ? theme.brandPrimary + "18" : "transparent",
  
  alignItems: "center",
}}

            >
              <Text
                style={{
color: isActive ? theme.brandPrimary : theme.textPrimary,
                  fontWeight: isActive ? "700" : "500",
                  fontSize: 12,
                }}
              >
                {tab.label}
              </Text>
            </Pressable>
          );
        })}
      </MetalSurface>
    );
  }

  /* -----------------------------
     Render back button + header
  -------------------------------- */
  function renderResultsHeader(
    icon: string,
    name: string,
    onBack: () => void
  ) {
    return (
      <View style={{ marginBottom: 16 }}>
        <View style={{ alignSelf: "flex-start", marginBottom: 12 }}><MetalButton onPress={onBack}  label="Back" icon="chevron-back" /></View>

        <MetalSurface  contentStyle={{
            padding: 16,
            borderRadius: 12,
            flexDirection: "row",
            alignItems: "center",
            gap: 12,
          }}>
          <Text style={{ fontSize: 28 }}>{icon}</Text>
          <Text style={{ color: theme.textPrimary, fontSize: 18, fontWeight: "700" }}>
            {name}
          </Text>
        </MetalSurface>
      </View>
    );
  }

  /* -----------------------------
     Render pinned podcast
  -------------------------------- */
  function renderPinnedPodcast() {
    if (!pinnedPodcast) return null;

    const already = inLibrary(pinnedPodcast.id);

    return (
      <View style={{ marginBottom: 16 }}>
        <Text
          style={{
            color: theme.brandPrimary,
            fontSize: 13,
            fontWeight: "700",
            marginBottom: 8,
          }}
        >
          🔍 Finding Similar
        </Text>

        <MetalSurface style={{ borderColor: theme.brandPrimary, borderWidth: 1, borderRadius: 20 }} contentStyle={{ padding: 14, flexDirection: "row", gap: 12 }}>
          {/* Thumbnail */}
          {pinnedPodcast.artworkUrl ? (
            <Image
              source={{ uri: pinnedPodcast.artworkUrl }}
              style={{ width: 64, height: 64, borderRadius: 12 }}
            />
          ) : (
            <View
              style={{
                width: 60,
                height: 60,
                borderRadius: 8,
                backgroundColor: theme.surface,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Text style={{ color: theme.textSecondary, fontWeight: "700" }}>PS</Text>
            </View>
          )}

          {/* Content */}
          <View style={{ flex: 1, minWidth: 0, justifyContent: "center" }}>
            <Pressable onPress={() => goToPodcastDetail(pinnedPodcast)}>
              <Text style={{ color: theme.textPrimary, fontWeight: "700", fontSize: 15 }}>
                {pinnedPodcast.title}
              </Text>
            </Pressable>
            <Text style={{ color: theme.textSecondary, marginTop: 4, fontSize: 13 }}>
              {pinnedPodcast.publisher}
            </Text>
          </View>

          {/* Button */}
          {!already && (
            <MetalButton onPress={() => add(pinnedPodcast)}  label="Add" icon="add" />
          )}
        </MetalSurface>
      </View>
    );
  }

  /* -----------------------------
     Render podcast list
  -------------------------------- */
  function renderPodcastList() {
    return (
      <FlatList
        data={results}
        keyExtractor={(item) => item.id}
        ItemSeparatorComponent={() => <View style={{ height: 10 }} />}
        ListEmptyComponent={
          <Text
            style={{
              color: theme.textSecondary,
              textAlign: "center",
              marginTop: 40,
            }}
          >
            No podcasts found
          </Text>
        }
        renderItem={({ item }) => {
          const already = inLibrary(item.id);
          return (
            <MetalSurface  contentStyle={{
                padding: 12,
                borderRadius: 12,
                flexDirection: "row",
                gap: 12,
              }}>
              {/* Thumbnail */}
              {item.artworkUrl ? (
                <Image
                  source={{ uri: item.artworkUrl }}
                  style={{ width: 60, height: 60, borderRadius: 8 }}
                />
              ) : (
                <View
                  style={{
                    width: 60,
                    height: 60,
                    borderRadius: 8,
                    backgroundColor: theme.appBackground,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Text style={{ color: theme.textSecondary, fontWeight: "700" }}>PS</Text>
                </View>
              )}

              {/* Content */}
              <View style={{ flex: 1, justifyContent: "center" }}>
                <Pressable onPress={() => goToPodcastDetail(item)}>
                  <Text style={{ color: theme.textPrimary, fontWeight: "700" }}>
                    {item.title}
                  </Text>
                </Pressable>
                <Text style={{ color: theme.textSecondary, marginTop: 4, fontSize: 13 }}>
                  {item.publisher}
                </Text>
              </View>

              {/* Buttons stacked */}
              <View style={{ justifyContent: "center", gap: 4 }}>
                {!already && (
                  <MetalButton onPress={() => add(item)}  label="Add" icon="add" />
                )}
                
                <MetalButton onPress={() => findSimilar(item)}  label="Similar" icon="sparkles-outline" />

                {already && (
                  <Text style={{ color: theme.textSecondary, fontSize: 11, textAlign: "center" }}>
                    In Library
                  </Text>
                )}
              </View>
            </MetalSurface>
          );
        }}
      />
    );
  }

  /* -----------------------------
     Render category grid
  -------------------------------- */
  function renderCategoryGrid() {
    return (
      <ScrollView contentContainerStyle={{ paddingBottom: 20 }}>
        <View
          style={{
            flexDirection: "row",
            flexWrap: "wrap",
            gap: 12,
          }}
        >
          {CATEGORIES.map((cat) => (
            <MetalSurface key={cat.id} style={{ width: "47%", flexGrow: 1 }} contentStyle={{ padding: 0 }}><Pressable
              key={cat.id}
              onPress={() => selectCategory(cat)}
              style={{
                width: "100%",
                minHeight: 124,
                backgroundColor: "transparent",
                padding: 18,
                borderRadius: 12,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <View style={{ width: 54, height: 54, borderRadius: 17, backgroundColor: theme.surfaceVariant, borderWidth: 1, borderColor: theme.divider, alignItems: "center", justifyContent: "center", marginBottom: 12 }}><Ionicons name={CATEGORY_ICONS[cat.id as keyof typeof CATEGORY_ICONS]} size={28} color={theme.brandPrimary} /></View>
              <Text
                style={{
                  color: theme.textSecondary,
                  fontWeight: "600",
                  fontSize: 14,
                }}
              >
                {cat.name}
              </Text>
            </Pressable></MetalSurface>
          ))}
        </View>
      </ScrollView>
    );
  }

  /* -----------------------------
     Render Category tab content
  -------------------------------- */
  function renderCategoryTab() {
    if (categoryViewMode === "grid") {
      return renderCategoryGrid();
    }

    return (
      <View style={{ flex: 1 }}>
        {selectedCategory && renderResultsHeader(
          selectedCategory.icon,
          selectedCategory.name,
          backToCategoryGrid
        )}
        {renderPinnedPodcast()}
        {renderPodcastList()}
      </View>
    );
  }

  /* -----------------------------
     Render Podcast tab (direct search)
  -------------------------------- */
  function renderPodcastTab() {
    return (
      <View style={{ flex: 1 }}>
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Search podcasts..."
          accessibilityLabel="Search podcasts"
          placeholderTextColor={theme.textSecondary}
          style={{
            backgroundColor: theme.surfaceVariant,
            borderWidth: 1,
            borderColor: theme.divider,
            color: theme.textPrimary,
            padding: 14,
            borderRadius: 12,
            marginBottom: 16,
            fontSize: 15,
          }}
        />
        
        <FlatList
          data={results}
          keyExtractor={(item) => item.id}
          ItemSeparatorComponent={() => <View style={{ height: 10 }} />}
          ListEmptyComponent={
            <Text
              style={{
                color: theme.textSecondary,
                textAlign: "center",
                marginTop: 40,
              }}
            >
              {query.trim() ? "No results found" : "Start typing to search"}
            </Text>
          }
          renderItem={({ item }) => {
            const already = inLibrary(item.id);
            return (
              <MetalSurface  contentStyle={{
                  padding: 12,
                  borderRadius: 12,
                  flexDirection: "row",
                  gap: 12,
                }}>
                {/* Thumbnail */}
                {item.artworkUrl ? (
                  <Image
                    source={{ uri: item.artworkUrl }}
                    style={{ width: 60, height: 60, borderRadius: 8 }}
                  />
                ) : (
                  <View
                    style={{
                      width: 60,
                      height: 60,
                      borderRadius: 8,
                      backgroundColor: theme.appBackground,
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Text style={{ color: theme.textSecondary, fontWeight: "700" }}>PS</Text>
                  </View>
                )}

                {/* Content */}
                <View style={{ flex: 1, justifyContent: "center" }}>
                  <Pressable onPress={() => goToPodcastDetail(item)}>
                    <Text style={{ color: theme.textPrimary, fontWeight: "700" }}>
                      {item.title}
                    </Text>
                  </Pressable>
                  <Text style={{ color: theme.textSecondary, marginTop: 4, fontSize: 13 }}>
                    {item.publisher}
                  </Text>
                </View>

                {/* Add button */}
                {!already ? (
                  <MetalButton onPress={() => add(item)}  label="Add" icon="add" />
                ) : (
                  <Text style={{ color: theme.textSecondary, fontSize: 12, alignSelf: "center" }}>
                    In Library
                  </Text>
                )}
              </MetalSurface>
            );
          }}
        />
      </View>
    );
  }

  /* -----------------------------
     Main render
  -------------------------------- */
  return (
    <View style={{ flex: 1, backgroundColor: theme.appBackground, padding: 12 }}>
      {(activeTab !== "country" || !countryNested) && <>
        <Text style={{ color: theme.textPrimary, fontSize: 26, fontWeight: "800", letterSpacing: -0.6, marginBottom: 14 }}>Discover</Text>
        {renderFolderTabs()}
      </>}

      {/* Content container with rounded top */}
      <View
        style={{
          flex: 1,
          backgroundColor: "transparent",
          padding: 0,
        }}
      >
        {/* Content based on active tab */}
        {activeTab === "category" && renderCategoryTab()}
        {activeTab === "podcast" && renderPodcastTab()}
        {activeTab === "local" && <LocalDiscovery onOpenPodcast={podcast => openDiscoveryPodcast(podcast, "local")} />}
        {activeTab === "country" && <CountryDiscovery onOpenPodcast={podcast => openDiscoveryPodcast(podcast, "country")} onNestedChange={setCountryNested} />}
      </View>
    </View>
  );
}
