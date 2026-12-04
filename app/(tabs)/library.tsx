import DraggableFlatList from "react-native-draggable-flatlist";
import { useListPreferences } from "../../src/state/listPreferences";
import { applyListOrder } from "../../src/lib/listOrder";
import { MetalSurface, MetalButton } from "../../src/components/Metal";
import { FlatList, Pressable, Text, View, Image, Animated } from "react-native";
import { useLibrary } from "../../src/state/library";
import { refreshSinglePodcast } from "../../src/state/library";
import { useTheme } from "../../src/theme/ThemeProvider";
import { useRouter } from "expo-router";
import { useState, useEffect, useMemo } from "react";
import Swipeable from 'react-native-gesture-handler/Swipeable';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

export default function LibraryScreen() {
  const theme = useTheme();
  const router = useRouter();

  const { podcasts, refreshLibrary, refreshing, newEpisodes, clearNewForPodcast, reloadLibrary, removePodcast } =
    useLibrary();

  const [refreshingPodcasts, setRefreshingPodcasts] = useState<Set<string>>(new Set());
  const [localNewEpisodes, setLocalNewEpisodes] = useState<Record<string, number>>({});
  const preferences = useListPreferences("library");
  const ordered = applyListOrder(podcasts, preferences.order, item => item.id);

  async function handleRefreshSingle(podcastId: string) {
    setRefreshingPodcasts(prev => new Set(prev).add(podcastId));

    try {
      const newCount = await refreshSinglePodcast(podcastId);
      if (newCount > 0) {
        setLocalNewEpisodes(prev => ({ ...prev, [podcastId]: newCount }));
      }
      await reloadLibrary();
    } finally {
      setRefreshingPodcasts(prev => {
        const next = new Set(prev);
        next.delete(podcastId);
        return next;
      });
    }
  }

  async function handleRefreshAll() {
    const allIds = podcasts.map(p => p.id);
    setRefreshingPodcasts(new Set(allIds));
    
    const newCounts: Record<string, number> = {};
    
    for (let i = 0; i < podcasts.length; i++) {
      const podcast = podcasts[i];
      
      try {
        const newCount = await refreshSinglePodcast(podcast.id);
        console.log(`Podcast ${podcast.title} has ${newCount} new episodes`);
        if (newCount > 0) {
          newCounts[podcast.id] = newCount;
        }
        
        const remaining = allIds.slice(i + 1);
        setRefreshingPodcasts(new Set(remaining));
        
        await reloadLibrary();
        
      } catch (error) {
        console.error(`Failed to refresh ${podcast.id}:`, error);
        
        const remaining = allIds.slice(i + 1);
        setRefreshingPodcasts(new Set(remaining));
      }
    }
    
    console.log('All done refreshing. New counts:', newCounts);
    setRefreshingPodcasts(new Set());
    setLocalNewEpisodes(newCounts);
  }

  const handleDelete = (podcastId: string) => {
    removePodcast(podcastId);
  };

  const renderRightActions = (podcastId: string) => {
    return (
      <Pressable accessibilityRole="button" accessibilityLabel="Remove podcast" onPress={() => handleDelete(podcastId)}
        style={{
          backgroundColor: theme.error || '#ff3b30',
          justifyContent: 'center',
          alignItems: 'flex-end',
          width: 78,
          paddingRight: 14,
          borderRadius: 14,
          marginLeft: 8,
        }}
      >
        <Text style={{ color: '#ffffff', fontWeight: '700', fontSize: 16 }}>
          Delete
        </Text>
      </Pressable>
    );
  };

  return (
    <GestureHandlerRootView style={{ flex: 1, minWidth: 0 }}>
      <View style={{ flex: 1, backgroundColor: theme.appBackground, padding: 12 }}>
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            marginBottom: 12,
          }}
        >
          <Text
            style={{
              color: theme.textPrimary,
              fontSize: 26,
              fontWeight: "800",
              letterSpacing: -0.6,
            }}
          >Library</Text>

          <MetalButton onPress={handleRefreshAll} disabled={refreshing} label={refreshing ? "Refreshing…" : "Refresh all"} icon="refresh-outline" />
        </View>

        <DraggableFlatList
          data={ordered}
          containerStyle={{ flex: 1 }}
          activationDistance={8}
          onDragEnd={({ data, from, to }) => { if (from !== to) void preferences.saveOrder(data.map(item => item.id)).catch(() => {}); }}
          keyExtractor={(p) => p.id}
          contentContainerStyle={{ paddingBottom: 24 }}
          ItemSeparatorComponent={() => <View style={{ height: 10 }} />}
          renderItem={({ item, drag, isActive }) => {
            const isRefreshing = refreshingPodcasts.has(item.id);
            const episodeCount = (newEpisodes?.[item.id] || 0) + (localNewEpisodes[item.id] || 0);
            
            return (
              <Swipeable
                renderRightActions={() => renderRightActions(item.id)}
                enabled={!isActive}
                overshootRight={false}
              >
                <MetalSurface style={{ borderWidth: isActive ? 1 : 0, borderColor: theme.brandPrimary }} contentStyle={{ padding: 0 }}><Pressable
                  onLongPress={preferences.loaded ? drag : undefined}
                  delayLongPress={350}
                  disabled={isActive}
                  onPress={() => {
                    if (isActive) return;
                    clearNewForPodcast(item.id);
                    setLocalNewEpisodes(prev => {
                      const next = { ...prev };
                      delete next[item.id];
                      return next;
                    });
                    router.push({
                      pathname: "/podcast/[podcastId]",
                      params: { podcastId: item.id, origin: "library" },
                    });
                  }}
                  style={{
                    backgroundColor: "transparent",
                    padding: 14,
                    borderRadius: 14,
                    flexDirection: "row",
                    alignItems: "center",
                  }}
                >
                  <View
                    style={{
                      width: 80,
                      height: 80,
                      borderRadius: 14,
                      borderWidth: 1,
                      borderColor: theme.divider,
                      overflow: "hidden",
                      backgroundColor: theme.surfaceVariant,
                      marginRight: 12,
                    }}
                  >
                    {item.artworkUrl ? (
                      <Image
                        source={{ uri: item.artworkUrl }}
                        style={{ width: 80, height: 80 }}
                      />
                    ) : (
                      <View
                        style={{
                          width: 65,
                          height: 65,
                          alignItems: "center",
                          justifyContent: "center",
                        }}
                      >
                        <Text style={{ color: theme.textTertiary, fontWeight: "700" }}>
                          PS
                        </Text>
                      </View>
                    )}
                  </View>

                  <View style={{ flex: 1 }}>
                    <Text
                      style={{
                        color: theme.textPrimary,
                        fontWeight: "700",
                        fontSize: 16,
                      }}
                      numberOfLines={2}
                    >
                      {item.title}
                    </Text>
                    <Text
                      style={{
                        color: theme.textSecondary,
                        marginTop: 4,
                        fontSize: 13,
                      }}
                      numberOfLines={1}
                    >
                      {item.publisher ?? ""}
                    </Text>
                  </View>

                  <View style={{ alignItems: "center", justifyContent: "center", marginLeft: 12 }}>
                    <Pressable
                      onPress={(e) => {
                        e.stopPropagation();
                        handleRefreshSingle(item.id);
                      }}
                      disabled={isRefreshing}
                      accessibilityRole="button"
                      accessibilityLabel={"Refresh " + item.title}
                      style={{ marginBottom: 4, width: 44, height: 44, borderRadius: 14, backgroundColor: theme.surfaceVariant, borderWidth: 1, borderColor: theme.divider, alignItems: "center", justifyContent: "center" }}
                    >
                      <SpinningRefreshIcon 
                        isSpinning={isRefreshing} 
                        color={theme.brandSecondary}
                      />
                    </Pressable>

                    {item.autoDownload && (
                      <View
                        style={{
                          paddingHorizontal: 6,
                          paddingVertical: 2,
                          borderRadius: 8,
                          borderWidth: 1,
                          borderColor: theme.brandPrimary,
                          marginBottom: 4,
                        }}
                      >
                        <Text
                          style={{
                            color: theme.brandPrimary,
                            fontSize: 9,
                            fontWeight: "700",
                            letterSpacing: 0.5,
                          }}
                        >
                          AUTO
                        </Text>
                      </View>
                    )}

                    {episodeCount > 0 && (
                      <View
                        style={{
                          minWidth: 20,
                          paddingHorizontal: 6,
                          paddingVertical: 2,
                          borderRadius: 10,
                          backgroundColor: theme.success,
                          alignItems: "center",
                        }}
                      >
                        <Text
                          style={{
                            color: "#ffffff",
                            fontSize: 10,
                            fontWeight: "700",
                          }}
                        >
                          {episodeCount}
                        </Text>
                      </View>
                    )}
                  </View>
                </Pressable></MetalSurface>
              </Swipeable>
            );
          }}
        />
      </View>
    </GestureHandlerRootView>
  );
}

function SpinningRefreshIcon({ isSpinning, color }: { isSpinning: boolean; color: string }) {
  const [spinValue] = useState(() => new Animated.Value(0));

  useEffect(() => {
    spinValue.setValue(0);
    if (!isSpinning) return;

    const animation = Animated.loop(
      Animated.timing(spinValue, {
        toValue: 1,
        duration: 1000,
        useNativeDriver: true,
      }),
    );
    animation.start();
    return () => animation.stop();
  }, [isSpinning, spinValue]);

  const spin = useMemo(() => spinValue.interpolate({
    inputRange: [0, 1],
    outputRange: ['0deg', '360deg'],
  }), [spinValue]);

  return (
    <Animated.Text
      style={{
        fontSize: 18,
        color: color,
        transform: [{ rotate: spin }],
      }}
    >
      ⟳
    </Animated.Text>
  );
}
