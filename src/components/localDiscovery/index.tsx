import { Ionicons } from "@expo/vector-icons";
import { useEffect, useRef, useState } from "react";
import { FlatList, Image, Keyboard, Linking, Modal, Pressable, Text, TextInput, View, useWindowDimensions } from "react-native";
import type { Podcast } from "../../types/podcast";
import { useTheme } from "../../theme/ThemeProvider";
import { getUSState, suggestUSCities, US_STATES } from "../../lib/usPlaces";
import { searchLocalPodcasts, type LocalDiscoveryPage, type LocalPodcastResult } from "../../lib/directories/localDiscovery";
import { getLocalPreferences, saveLocalPreferences } from "../../state/localDiscovery";
import { MetalButton, MetalSurface } from "../Metal";
import { CountryKeyboardViewport, StatusMessage } from "../countryDiscovery/controls";

export default function LocalDiscovery({ onOpenPodcast }: { onOpenPodcast: (podcast: Podcast) => void }) {
  const theme = useTheme();
  const { height } = useWindowDimensions();
  const [stateCode, setStateCode] = useState("");
  const [city, setCity] = useState("");
  const [query, setQuery] = useState("");
  const [pickerOpen, setPickerOpen] = useState(false);
  const [stateQuery, setStateQuery] = useState("");
  const [suggestCities, setSuggestCities] = useState(false);
  const [page, setPage] = useState<LocalDiscoveryPage | null>(null);
  const [limit, setLimit] = useState(24);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searched, setSearched] = useState(false);
  const [scopeLabel, setScopeLabel] = useState("");
  const alive = useRef(true), edited = useRef(false), request = useRef(0);
  const controller = useRef<AbortController | null>(null);
  const state = getUSState(stateCode);
  const suggestions = suggestCities ? suggestUSCities(stateCode, city) : [];
  const filteredStates = US_STATES.filter(item => (item.name + " " + item.code).toLocaleLowerCase("en-US").includes(stateQuery.trim().toLocaleLowerCase("en-US")));

  useEffect(() => {
    alive.current = true;
    void getLocalPreferences().then(saved => {
      if (alive.current && !edited.current) {setStateCode(saved.stateCode); setCity(saved.city); setQuery(saved.query);}
    }).catch(() => {});
    return () => {alive.current = false; ++request.current; controller.current?.abort();};
  }, []);

  function invalidate() {
    edited.current = true;
    ++request.current; controller.current?.abort();
    setLoading(false); setPage(null); setError(null); setSearched(false); setLimit(24);
  }

  async function find(refresh = false) {
    if (!state) {setError("Choose a state first."); return;}
    Keyboard.dismiss(); setSuggestCities(false);
    controller.current?.abort();
    const sequence = ++request.current, nextController = new AbortController();
    controller.current = nextController;
    const fields = { stateCode: state.code, city: city.trim(), query: query.trim() };
    setScopeLabel(fields.city ? fields.city + ", " + state.name : state.name);
    setLoading(true); setError(null); setSearched(true); setPage(null); setLimit(24);
    edited.current = true;
    void saveLocalPreferences(fields).catch(() => {});
    try {
      const result = await searchLocalPodcasts({...fields, refresh, signal: nextController.signal});
      if (alive.current && request.current === sequence && !nextController.signal.aborted) setPage(result);
    } catch (reason) {
      if (alive.current && request.current === sequence && !nextController.signal.aborted) {
        setError(reason instanceof Error ? reason.message : "Could not load local podcasts. Please try again.");
      }
    } finally {
      if (alive.current && request.current === sequence) setLoading(false);
    }
  }

  const labelStyle = {color: theme.textSecondary, fontSize: 12, fontWeight: "700" as const, marginBottom: 6};
  const inputStyle = {color: theme.textPrimary, backgroundColor: theme.surfaceVariant, borderColor: theme.divider, borderWidth: 1, borderRadius: 12, minHeight: 46, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14};
  const header = <View>
    <Text style={{color: theme.textPrimary, fontSize: 22, fontWeight: "800", letterSpacing: -0.4}}>Local Podcasts</Text>
    <Text style={{color: theme.textSecondary, fontSize: 12, lineHeight: 18, marginTop: 4, marginBottom: 14}}>Find shows made in a state or city.</Text>
    <MetalSurface contentStyle={{padding: 14, gap: 12}}>
      <View>
        <Text style={labelStyle}>STATE</Text>
        <Pressable testID="local-state-picker" accessibilityRole="button" accessibilityLabel={state ? "State: " + state.name : "Choose a state"}
          onPress={() => {Keyboard.dismiss(); setStateQuery(""); setPickerOpen(true);}}
          style={[inputStyle, {flexDirection: "row", alignItems: "center", justifyContent: "space-between"}]}>
          <Text style={{color: state ? theme.textPrimary : theme.textTertiary, fontSize: 14}}>{state?.name ?? "Choose a state"}</Text>
          <Ionicons name="chevron-down" size={18} color={theme.brandPrimary}/>
        </Pressable>
      </View>
      <View>
        <Text style={labelStyle}>CITY · OPTIONAL</Text>
        <TextInput testID="local-city" accessibilityLabel="City, optional" value={city} editable={Boolean(state)}
          placeholder={state ? "Leave blank for the entire state" : "Choose a state first"} placeholderTextColor={theme.textTertiary}
          onChangeText={value => {invalidate(); setCity(value); setSuggestCities(true);}}
          onFocus={() => setSuggestCities(true)} maxLength={100} autoCorrect={false} returnKeyType="search"
          onSubmitEditing={() => void find()} style={inputStyle}/>
        {suggestions.map(name => <Pressable key={name} testID={"local-city-suggestion-" + name} accessibilityRole="button"
          accessibilityLabel={"Use city " + name} onPress={() => {invalidate(); setCity(name); setSuggestCities(false); Keyboard.dismiss();}}
          style={{minHeight: 44, justifyContent: "center", borderBottomWidth: 1, borderBottomColor: theme.divider, paddingHorizontal: 10}}>
          <Text style={{color: theme.textPrimary, fontSize: 13}}>{name}</Text>
        </Pressable>)}
      </View>
      <View>
        <Text style={labelStyle}>TOPIC OR KEYWORD · OPTIONAL</Text>
        <TextInput testID="local-keyword" accessibilityLabel="Local podcast topic or keyword, optional" value={query}
          placeholder="Any topic" placeholderTextColor={theme.textTertiary} onChangeText={value => {invalidate(); setQuery(value);}}
          maxLength={120} autoCorrect={false} returnKeyType="search" onSubmitEditing={() => void find()} style={inputStyle}/>
      </View>
      <View style={{height: 46}}><MetalButton testID="local-find" label={loading ? "Finding podcasts…" : "Find Podcasts"}
        icon="search-outline" tone="accent" disabled={!state || loading} onPress={() => void find()}/></View>
    </MetalSurface>
    {searched && <View style={{marginTop: 18, marginBottom: 10, flexDirection: "row", alignItems: "center", gap: 8}}>
      <View style={{flex: 1, minWidth: 0}}>
        <Text testID="local-results-scope" style={{color: theme.textPrimary, fontWeight: "800", fontSize: 18}}>{scopeLabel}</Text>
        {!!page && <Text style={{color: theme.textSecondary, fontSize: 11, marginTop: 3}}>{page.results.length} {page.results.length === 1 ? "match" : "matches"} · Location evidence shown below</Text>}
      </View>
      <View style={{height: 44}}><MetalButton testID="local-refresh" label="Refresh" icon="refresh-outline" disabled={loading} onPress={() => void find(true)}/></View>
    </View>}
    {!!page && page.warnings.map((warning, index) => <Text key={index} style={{color: theme.textSecondary, fontSize: 11, lineHeight: 17, marginBottom: 8}}>{warning}</Text>)}
    {loading && <StatusMessage loading message={"Checking podcast location evidence for " + scopeLabel + "…"}/>}
    {!!error && <StatusMessage error message={error} onRetry={state ? () => void find(true) : undefined}/>}
  </View>;

  return <CountryKeyboardViewport>
    <FlatList testID="local-results" data={page?.results.slice(0, limit) ?? []} keyExtractor={item => item.podcast.id}
      keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={{paddingBottom: 24}}
      ListHeaderComponent={header} ItemSeparatorComponent={() => <View style={{height: 10}}/>}
      renderItem={({item}) => <LocalPodcastCard item={item} onOpen={() => onOpenPodcast(item.podcast)}/>}
      ListEmptyComponent={searched && !loading && !error && page ? <StatusMessage message="No podcasts with matching local-origin evidence were found. Try another city, the whole state, or a different topic."/> : null}
      ListFooterComponent={<View style={{marginTop: 14, gap: 12}}>
        {page && limit < page.results.length && <View style={{height: 46}}><MetalButton testID="local-load-more" label="Load More" icon="add" onPress={() => setLimit(value => value + 24)}/></View>}
        <Text style={{color: theme.textTertiary, fontSize: 10, lineHeight: 15}}>US places: US Census Bureau. Location records: Podcast Index and publisher feeds. Coverage is incomplete; a place mentioned in an episode does not establish where the show is made.</Text>
      </View>}/>
    <Modal visible={pickerOpen} transparent animationType="fade" onRequestClose={() => setPickerOpen(false)}>
      <View style={{flex: 1, justifyContent: "center", padding: 20, backgroundColor: "#00000099"}}>
        <MetalSurface contentStyle={{padding: 16}}>
          <View style={{flexDirection: "row", alignItems: "center", marginBottom: 8}}>
            <Text style={{flex: 1, color: theme.textPrimary, fontSize: 20, fontWeight: "800"}}>Choose a state</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Close state selection" onPress={() => setPickerOpen(false)} style={{height: 44, width: 44, alignItems: "center", justifyContent: "center"}}>
              <Ionicons name="close" size={24} color={theme.textSecondary}/>
            </Pressable>
          </View>
          <TextInput testID="local-state-search" accessibilityLabel="Search states" value={stateQuery} onChangeText={setStateQuery}
            placeholder="Search states" placeholderTextColor={theme.textTertiary} autoCorrect={false} style={inputStyle}/>
          <FlatList testID="local-state-list" style={{maxHeight: Math.max(160, height * 0.45)}} data={filteredStates} keyExtractor={item => item.code}
            keyboardShouldPersistTaps="handled" ListEmptyComponent={<StatusMessage message="No matching states."/>}
            renderItem={({item}) => <Pressable testID={"local-state-" + item.code} accessibilityRole="button" accessibilityLabel={item.name}
              onPress={() => {invalidate(); setStateCode(item.code); setCity(""); setSuggestCities(false); setPickerOpen(false); Keyboard.dismiss();}}
              style={{minHeight: 48, flexDirection: "row", alignItems: "center", borderBottomWidth: 1, borderBottomColor: theme.divider, gap: 10}}>
              <Text style={{color: theme.textPrimary, fontSize: 15, flex: 1}}>{item.name}</Text>
              {stateCode === item.code && <Ionicons name="checkmark" size={20} color={theme.brandPrimary}/>}
            </Pressable>}/>
        </MetalSurface>
      </View>
    </Modal>
  </CountryKeyboardViewport>;
}

function LocalPodcastCard({item, onOpen}: {item: LocalPodcastResult; onOpen: () => void}) {
  const theme = useTheme(), {podcast, evidence} = item;
  return <MetalSurface contentStyle={{padding: 12}}>
    <Pressable testID={"local-podcast-" + podcast.id} accessibilityRole="button" accessibilityLabel={podcast.title + ". " + evidence.label}
      onPress={onOpen} style={({pressed}) => ({flexDirection: "row", gap: 12, opacity: pressed ? 0.7 : 1})}>
      <View style={{width: 68, height: 68, borderRadius: 12, backgroundColor: theme.surfaceVariant, overflow: "hidden", justifyContent: "center", alignItems: "center"}}>
        {podcast.artworkUrl ? <Image source={{uri: podcast.artworkUrl}} style={{width: "100%", height: "100%"}}/> : <Ionicons name="radio-outline" size={28} color={theme.brandPrimary}/>}
      </View>
      <View style={{flex: 1, minWidth: 0}}>
        <Text numberOfLines={2} style={{color: theme.textPrimary, fontSize: 15, fontWeight: "700"}}>{podcast.title}</Text>
        {!!podcast.publisher && <Text numberOfLines={1} style={{color: theme.textSecondary, fontSize: 12, marginTop: 4}}>{podcast.publisher}</Text>}
        <Text style={{color: evidence.kind === "possible" ? theme.textSecondary : theme.brandPrimary, fontSize: 11, fontWeight: "700", marginTop: 6}}>{evidence.label}</Text>
      </View>
      <Ionicons name="chevron-forward" size={18} color={theme.textTertiary}/>
    </Pressable>
    <Text numberOfLines={3} style={{color: theme.textSecondary, fontSize: 11, lineHeight: 17, marginTop: 8}}>{evidence.excerpt}</Text>
    <Pressable testID={"local-evidence-" + podcast.id} accessibilityRole="link" accessibilityLabel={"View location evidence for " + podcast.title}
      onPress={() => {void Linking.openURL(evidence.sourceUrl).catch(() => {});}} style={{minHeight: 36, alignSelf: "flex-start", justifyContent: "center"}}>
      <Text style={{color: theme.brandPrimary, fontSize: 11, fontWeight: "600"}}>View source ↗</Text>
    </Pressable>
  </MetalSurface>;
}
