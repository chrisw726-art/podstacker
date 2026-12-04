import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, BackHandler, FlatList, Keyboard, Pressable, StyleSheet, Text, View } from "react-native";
import DraggableFlatList, { ScaleDecorator } from "react-native-draggable-flatlist";
import { COUNTRY_MARKETS, getCountryMarket, type CountryMarket } from "../../lib/countryMarkets";
import { useMyCountries } from "../../state/countries";
import { useTheme } from "../../theme/ThemeProvider";
import type { Podcast } from "../../types/podcast";
import { MetalButton, MetalSurface } from "../Metal";
import CountryHome from "./CountryHome";
import { BackLink, CountryKeyboardViewport, SearchField, StatusMessage } from "./controls";

type Screen =
  | { kind: "countries" }
  | { kind: "add" }
  | { kind: "home"; code: string; categoryId: number | null };

type DiscoveryProps = {
  onOpenPodcast: (podcast: Podcast) => void;
  onNestedChange?: (nested: boolean) => void;
};
type MyCountries = ReturnType<typeof useMyCountries>;

export default function CountryDiscovery({ onOpenPodcast, onNestedChange }: DiscoveryProps) {
  const [screen, setScreen] = useState<Screen>({ kind: "countries" });
  const saved = useMyCountries();
  const nested = screen.kind !== "countries";
  useEffect(() => {
    onNestedChange?.(nested);
    return () => { onNestedChange?.(false); };
  }, [nested, onNestedChange]);

  const goBack = useCallback(() => {
    if (screen.kind === "countries") return false;
    Keyboard.dismiss();
    if (screen.kind === "home" && screen.categoryId !== null) {
      setScreen({ ...screen, categoryId: null });
    } else {
      setScreen({ kind: "countries" });
    }
    return true;
  }, [screen]);

  useFocusEffect(useCallback(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", goBack);
    return () => subscription.remove();
  }, [goBack]));

  const openMarket = (code: string) => setScreen({ kind: "home", code, categoryId: null });

  if (screen.kind === "add") {
    return (
      <CountryKeyboardViewport><AddCountry
        codes={saved.codes}
        onBack={goBack}
        onAdd={async code => {
          Keyboard.dismiss();
          await saved.addCountry(code);
          setScreen(current => current.kind === "add" ? { kind: "home", code, categoryId: null } : current);
        }}
      /></CountryKeyboardViewport>
    );
  }

  if (screen.kind === "home") {
    const market = getCountryMarket(screen.code);
    if (market) {
      return (
        <CountryKeyboardViewport><CountryHome
          key={market.code}
          market={market}
          categoryId={screen.categoryId}
          onSelectCategory={categoryId => setScreen(current => current.kind === "home" ? { ...current, categoryId } : current)}
          onBack={goBack}
          onOpenPodcast={onOpenPodcast}
        /></CountryKeyboardViewport>
      );
    }
  }

  return <MyCountriesList saved={saved} onOpen={openMarket} onAdd={() => setScreen({ kind: "add" })} />;
}

function MyCountriesList({ saved, onOpen, onAdd }: {
  saved: MyCountries;
  onOpen: (code: string) => void;
  onAdd: () => void;
}) {
  const theme = useTheme();
  const [writeError, setWriteError] = useState<string>();
  const [previewOrder, setPreviewOrder] = useState<string[]>();
  const [changing, setChanging] = useState(false);
  const [dragging, setDragging] = useState(false);
  const isChanging = useRef(false);
  const isDragging = useRef(false);
  const suppressTap = useRef(false);

  const markets = useMemo(() => {
    const savedCodes = new Set(saved.codes);
    const preferred = previewOrder?.filter(code => savedCodes.has(code)) ?? [...saved.codes];
    const ordered = new Set([...preferred, ...saved.codes]);
    return [...ordered].flatMap(code => {
      const market = getCountryMarket(code);
      return market ? [market] : [];
    });
  }, [saved.codes, previewOrder]);

  async function persistOrder(codes: string[]) {
    if (isChanging.current) return;
    isChanging.current = true;
    setChanging(true);
    setWriteError(undefined);
    setPreviewOrder(codes);
    try {
      await saved.reorderCountries(codes);
    } catch {
      setWriteError("Could not save the new order. Try dragging again.");
    } finally {
      setPreviewOrder(undefined);
      isChanging.current = false;
      setChanging(false);
    }
  }

  async function remove(code: string) {
    if (isChanging.current || isDragging.current) return;
    isChanging.current = true;
    setChanging(true);
    setWriteError(undefined);
    try {
      await saved.removeCountry(code);
    } catch {
      setWriteError("Could not remove the country. Try again.");
    } finally {
      isChanging.current = false;
      setChanging(false);
    }
  }

  function moveAccessible(code: string, step: -1 | 1) {
    if (isDragging.current) return;
    const order = markets.map(market => market.code);
    const from = order.indexOf(code);
    const to = from + step;
    if (from < 0 || to < 0 || to >= order.length) return;
    [order[from], order[to]] = [order[to], order[from]];
    void persistOrder(order);
  }

  return (
    <View style={styles.screen} testID="my-countries">
      <View style={styles.headingRow}>
        <Text accessibilityRole="header" style={[styles.heading, { color: theme.textPrimary }]}>My Countries</Text>
        <View style={styles.fixedButton}>
          <MetalButton label="Add Country" icon="add" tone="accent" testID="add-country"
            onPress={onAdd} disabled={saved.loading || changing || dragging} />
        </View>
      </View>
      {markets.length > 1 && (
        <Text style={[styles.hint, { color: theme.textSecondary }]}>Hold and drag a country to change its position.</Text>
      )}
      {writeError && (
        <Text accessibilityLiveRegion="polite" style={[styles.hint, { color: theme.error }]}>{writeError}</Text>
      )}
      {saved.loading ? (
        <StatusMessage message="Loading your countries…" loading />
      ) : saved.error ? (
        <StatusMessage message={saved.error} error onRetry={() => { void saved.reload().catch(() => {}); }} />
      ) : (
        <DraggableFlatList
          data={markets}
          keyExtractor={item => item.code}
          containerStyle={styles.list}
          contentContainerStyle={styles.listContent}
          activationDistance={8}
          onDragBegin={() => { isDragging.current = true; setDragging(true); }}
          onDragEnd={({ data, from, to }) => {
            isDragging.current = false;
            setDragging(false);
            if (from !== to) void persistOrder(data.map(item => item.code));
          }}
          ItemSeparatorComponent={() => <View style={styles.separator} />}
          ListEmptyComponent={<StatusMessage message="Add a country to discover podcasts in its local market." />}
          renderItem={({ item, drag, isActive, getIndex }) => {
            const index = getIndex() ?? 0;
            const actions = [
              ...(index > 0 ? [{ name: "moveUp", label: "Move up" }] : []),
              ...(index < markets.length - 1 ? [{ name: "moveDown", label: "Move down" }] : []),
            ];
            const canDrag = !changing && markets.length > 1;
            return (
              <ScaleDecorator activeScale={1.025}>
                <MetalSurface
                  style={isActive ? { borderWidth: 1, borderColor: theme.brandPrimary } : undefined}
                  contentStyle={styles.savedRow}
                >
                  <Pressable
                    testID={"saved-country-" + item.code}
                    accessibilityRole="button"
                    accessibilityLabel={item.name + ", " + item.languages.map(language => language.name).join(", ")}
                    accessibilityHint={canDrag ? "Touch and hold to reorder" : undefined}
                    accessibilityActions={actions}
                    onAccessibilityAction={event => {
                      const action = event.nativeEvent.actionName;
                      if (action === "moveUp") moveAccessible(item.code, -1);
                      if (action === "moveDown") moveAccessible(item.code, 1);
                    }}
                    onPressIn={() => { if (!isDragging.current) suppressTap.current = false; }}
                    onPress={() => { if (!isDragging.current && !suppressTap.current) onOpen(item.code); }}
                    onLongPress={canDrag ? () => {
                      suppressTap.current = true;
                      drag();
                    } : undefined}
                    delayLongPress={350}
                    disabled={isActive || changing}
                    style={({ pressed }) => [styles.countryPress, { opacity: pressed && !isActive ? 0.76 : 1 }]}
                  >
                    {markets.length > 1 && <Ionicons name="reorder-three-outline" size={20} color={theme.textTertiary} />}
                    <CountryIdentity market={item} />
                    <Ionicons name="chevron-forward" size={18} color={theme.textTertiary} />
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={"Remove " + item.name + " from My Countries"}
                    testID={"remove-country-" + item.code}
                    onPress={() => { void remove(item.code); }}
                    disabled={dragging || changing}
                    style={({ pressed }) => [styles.remove, { borderLeftColor: theme.divider, opacity: pressed ? 0.65 : 1 }]}
                  >
                    <Ionicons name="close-circle-outline" size={22} color={theme.textSecondary} />
                  </Pressable>
                </MetalSurface>
              </ScaleDecorator>
            );
          }}
        />
      )}
    </View>
  );
}

function AddCountry({ codes, onBack, onAdd }: {
  codes: readonly string[];
  onBack: () => void;
  onAdd: (code: string) => Promise<void>;
}) {
  const theme = useTheme();
  const [query, setQuery] = useState("");
  const [pendingCode, setPendingCode] = useState<string>();
  const [error, setError] = useState<string>();
  const adding = useRef(false);
  const savedCodes = useMemo(() => new Set(codes), [codes]);
  const matching = useMemo(() => {
    const term = searchable(query.trim());
    return COUNTRY_MARKETS.filter(country => !term || searchable(country.name).includes(term) || country.code.toLowerCase() === term);
  }, [query]);

  async function select(code: string) {
    if (adding.current || savedCodes.has(code)) return;
    adding.current = true;
    setPendingCode(code);
    setError(undefined);
    try {
      await onAdd(code);
    } catch {
      setError("Could not add the country. Try again.");
    } finally {
      adding.current = false;
      setPendingCode(undefined);
    }
  }

  return (
    <View style={styles.screen} testID="country-picker">
      <BackLink label="My Countries" onPress={onBack} />
      <Text accessibilityRole="header" style={[styles.heading, { color: theme.textPrimary }]}>Add Country</Text>
      <Text style={[styles.hint, { color: theme.textSecondary }]}>Available Apple Podcasts markets</Text>
      <View style={styles.pickerSearch}>
        <SearchField value={query} onChange={setQuery} placeholder="Search country names…"
          accessibilityLabel="Search supported countries" testID="search-countries" />
      </View>
      {error && <Text accessibilityLiveRegion="polite" style={[styles.hint, { color: theme.error }]}>{error}</Text>}
      <FlatList
        data={matching}
        style={styles.list}
        contentContainerStyle={styles.listContent}
        keyExtractor={item => item.code}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        ItemSeparatorComponent={() => <View style={styles.separator} />}
        ListEmptyComponent={<StatusMessage message="No supported countries match your search." />}
        renderItem={({ item }) => {
          const added = savedCodes.has(item.code);
          const disabled = added || pendingCode !== undefined;
          return (
            <MetalSurface>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={added ? item.name + ", already added" : "Add " + item.name}
                accessibilityState={{ disabled, busy: pendingCode === item.code }}
                testID={"add-country-" + item.code}
                disabled={disabled}
                onPress={() => { void select(item.code); }}
                style={({ pressed }) => [styles.countryPress, { opacity: pressed ? 0.75 : 1 }]}
              >
                <CountryIdentity market={item} />
                {pendingCode === item.code ? (
                  <ActivityIndicator color={theme.brandPrimary} />
                ) : added ? (
                  <View style={styles.added}>
                    <Ionicons name="checkmark" size={16} color={theme.success} />
                    <Text style={{ color: theme.textSecondary, fontSize: 12 }}>Added</Text>
                  </View>
                ) : (
                  <Ionicons name="add-circle-outline" size={23} color={theme.brandPrimary} />
                )}
              </Pressable>
            </MetalSurface>
          );
        }}
      />
    </View>
  );
}

function CountryIdentity({ market }: { market: CountryMarket }) {
  const theme = useTheme();
  const languages = market.languages.map(language => language.name).join(" · ");
  return (
    <>
      <Text style={styles.flag} importantForAccessibility="no">{market.flag}</Text>
      <View style={styles.identity}>
        <Text style={[styles.name, { color: theme.textPrimary }]}>{market.name}</Text>
        {!!languages && (
          <Text numberOfLines={2} style={[styles.languages, { color: theme.textSecondary }]}>{languages}</Text>
        )}
      </View>
    </>
  );
}

function searchable(text: string) {
  return text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

const styles = StyleSheet.create({
  screen: { flex: 1, minHeight: 0, minWidth: 0 },
  list: { flex: 1, minHeight: 0 },
  listContent: { paddingBottom: 18, paddingTop: 2 },
  headingRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 9, marginBottom: 11 },
  heading: { fontSize: 22, fontWeight: "800", letterSpacing: -0.4, flexShrink: 1 },
  fixedButton: { height: 44, flexShrink: 0 },
  hint: { marginBottom: 10, marginTop: 3, fontSize: 12, lineHeight: 17 },
  separator: { height: 9 },
  savedRow: { flexDirection: "row", alignItems: "center" },
  countryPress: { flexGrow: 1, flexShrink: 1, minWidth: 0, minHeight: 70, flexDirection: "row", alignItems: "center", gap: 9, paddingHorizontal: 11, paddingVertical: 9 },
  remove: { width: 45, minHeight: 48, alignItems: "center", justifyContent: "center", borderLeftWidth: StyleSheet.hairlineWidth },
  flag: { width: 42, fontSize: 30, textAlign: "center" },
  identity: { flex: 1, minWidth: 0, gap: 3 },
  name: { fontSize: 15, fontWeight: "800" },
  languages: { fontSize: 12, lineHeight: 17 },
  pickerSearch: { marginBottom: 10 },
  added: { flexDirection: "row", alignItems: "center", gap: 3 },
});
