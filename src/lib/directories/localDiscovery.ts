import { fetch as streamFetch } from "expo/fetch";
import { XMLParser } from "fast-xml-parser";
import type { Podcast } from "../../types/podcast";
import { readJson, writeJson } from "../storage";
import { getUSState } from "../usPlaces";
import { normalizeApplePodcast, searchApplePodcasts } from "./apple";

export type LocalDiscoveryOptions = { stateCode: string; city?: string; query?: string; signal?: AbortSignal; refresh?: boolean };
export type LocalDiscoveryScope = { stateCode: string; city: string; query: string; key: string };
export type LocalEvidence = {
  kind: "publisher-reported" | "corroborated" | "possible";
  label: string;
  sourceUrl: string;
  excerpt: string;
  checkedAt: number;
  place: { stateCode: string; city?: string };
  basis: "creator-tag" | "feed-description" | "official-website";
};
export type LocalPodcastResult = { podcast: Podcast; evidence: LocalEvidence };
export type LocalDiscoveryPage = { scope: LocalDiscoveryScope; results: LocalPodcastResult[]; warnings: string[]; fetchedAt: number; indexUpdatedAt?: string };
type IndexRecord = { id: string; title: string; feedUrl: string; artworkUrl?: string; stateCode: string; city?: string; locationName: string };
type Location = { rel: string; name: string; country?: string };
type FeedMetadata = { title?: string; publisher?: string; description?: string; artworkUrl?: string; language?: string; website?: string; locations: Location[]; checkedAt: number; podcastId?: string; feedUrl?: string; source?: Podcast["source"] };
type Entry<T> = { value: T; until: number };
type Running<T> = { controller: AbortController; promise: Promise<T>; waiters: number; settled: boolean };

const RESULT_TTL = 10 * 60_000;
const FEED_TTL = 24 * 60 * 60_000;
const FEED_LIMIT = 96 * 1024;
const FEED_CACHE_LIMIT = 100;
const CANDIDATE_LIMIT = 36;
const MAX_LIVE_FEEDS = 12;
const SEARCH_BUDGET_MS = 14_000;
const RESULT_LIMIT = 100;
const FEED_CACHE_KEY = "podstacker.localDiscovery.feedEvidence.v1";
const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@_" });
const index = require("../../data/localPodcastIndex.json") as { updatedAt?: string; sourceUrl?: string; records: IndexRecord[] };

function aborted() { const error = new Error("Local podcast search was cancelled"); error.name = "AbortError"; return error; }
function check(signal?: AbortSignal) { if (signal?.aborted) throw aborted(); }

// Shared requests are cancelled only after their last interested screen leaves.
class RequestCache<T> {
  private values = new Map<string, Entry<T>>();
  private pending = new Map<string, Running<T>>();
  constructor(private limit: number, private ttl: number) {}
  seed(key: string, value: T, until: number) {
    if (until <= Date.now()) return;
    this.values.delete(key); this.values.set(key, { value, until });
    while (this.values.size > this.limit) this.values.delete(this.values.keys().next().value!);
  }
  entries() { return [...this.values].filter(([, entry]) => entry.until > Date.now()); }
  get(key: string, refresh: boolean, signal: AbortSignal | undefined, load: (signal: AbortSignal) => Promise<T>): Promise<T> {
    check(signal);
    const saved = this.values.get(key);
    if (!refresh && saved && saved.until > Date.now()) return Promise.resolve(saved.value);
    let running = this.pending.get(key);
    // A cancelled request must not capture a new screen which immediately retries.
    if (running?.controller.signal.aborted) running = undefined;
    if (!running) {
      const controller = new AbortController();
      const entry: Running<T> = { controller, promise: undefined as unknown as Promise<T>, waiters: 0, settled: false };
      entry.promise = Promise.resolve().then(() => load(controller.signal)).then(value => {
        check(controller.signal);
        this.seed(key, value, Date.now() + this.ttl);
        return value;
      }).finally(() => { entry.settled = true; if (this.pending.get(key) === entry) this.pending.delete(key); });
      this.pending.set(key, entry); running = entry;
    }
    const entry = running;
    entry.waiters++;
    return new Promise<T>((resolve, reject) => {
      let done = false;
      const finish = () => {
        if (done) return false;
        done = true; signal?.removeEventListener("abort", cancel); entry.waiters--;
        if (!entry.waiters && !entry.settled) entry.controller.abort();
        return true;
      };
      const cancel = () => { if (finish()) reject(aborted()); };
      signal?.addEventListener("abort", cancel, { once: true });
      if (signal?.aborted) cancel();
      entry.promise.then(value => { if (finish()) resolve(value); }, error => { if (finish()) reject(error); });
    });
  }
}
const pages = new RequestCache<LocalDiscoveryPage>(12, RESULT_TTL);
const candidates = new RequestCache<{ podcasts: Podcast[]; warnings: string[] }>(16, RESULT_TTL);
const metadata = new RequestCache<FeedMetadata>(FEED_CACHE_LIMIT, FEED_TTL);
let hydrateTask: Promise<void> | undefined;
let pendingEvidenceWrite: { version: number; entries: Array<[string, Entry<FeedMetadata>]> } | undefined;
let writingEvidence = false;
const appleStarts: number[] = [];

async function timed<T>(parent: AbortSignal, ms: number, load: (signal: AbortSignal) => Promise<T>) {
  check(parent);
  const controller = new AbortController();
  const cancel = () => controller.abort();
  parent.addEventListener("abort", cancel, { once: true });
  const timer = setTimeout(cancel, ms);
  try { return await load(controller.signal); }
  finally { clearTimeout(timer); parent.removeEventListener("abort", cancel); }
}

export function normalizeLocalText(value: string) {
  return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("en-US").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}
export function getLocalDiscoveryScope(options: Pick<LocalDiscoveryOptions, "stateCode" | "city" | "query">): LocalDiscoveryScope {
  const stateCode = options.stateCode.trim().toUpperCase();
  if (!getUSState(stateCode)) throw new Error("Choose a supported US state first.");
  const city = (options.city ?? "").trim().normalize("NFC").replace(/\s+/g, " ");
  const query = (options.query ?? "").trim().normalize("NFC").replace(/\s+/g, " ");
  if (city.length > 100 || query.length > 120 || /[\u0000-\u001f]/.test(city + query)) throw new Error("Please shorten the city or topic.");
  return { stateCode, city, query, key: JSON.stringify([stateCode, normalizeLocalText(city), normalizeLocalText(query)]) };
}

// We fetch public RSS metadata only, never private-network URLs, credentials, or audio.
export function publicLocalUrl(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 3000) return undefined;
  try {
    const url = new URL(value.trim());
    const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || !host || host === "localhost" || /\.(?:local|localhost|internal)$/.test(host)) return undefined;
    if (/^(?:0\.|10\.|127\.|169\.254\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(host) || !host.includes(".") || host.includes(":")) return undefined;
    url.hash = "";
    return url.toString();
  } catch { return undefined; }
}
export function localFeedIdentity(url: string): string | undefined {
  const safe = publicLocalUrl(url);
  if (!safe) return undefined;
  const parsed = new URL(safe);
  return parsed.host.toLowerCase() + parsed.pathname + parsed.search;
}
export function distinctLocalPodcasts(items: Podcast[]) {
  const seen = new Set<string>();
  return items.filter(item => { const key = localFeedIdentity(item.feedUrl); if (!key || seen.has(key)) return false; seen.add(key); return true; });
}
function text(value: unknown, limit = 2200): string | undefined {
  const raw = typeof value === "object" && value !== null ? (value as Record<string, unknown>)["#text"] : value;
  if (typeof raw !== "string" && typeof raw !== "number") return undefined;
  const result = String(raw).replace(/<[^>]*>/g, " ")
    .replace(/&(?:amp|lt|gt|quot|apos|nbsp|#\d+|#x[\da-f]+);/gi, entity => {
      const known: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'", "&nbsp;": " " };
      if (known[entity]) return known[entity];
      const code = /^&#x/i.test(entity) ? parseInt(entity.slice(3, -1), 16) : parseInt(entity.slice(2, -1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : " ";
    }).replace(/\s+/g, " ").trim().slice(0, limit);
  return result || undefined;
}
function object(value: unknown): Record<string, unknown> { return value && typeof value === "object" ? value as Record<string, unknown> : {}; }
function list(value: unknown): unknown[] { return Array.isArray(value) ? value : value ? [value] : []; }

/** Parse only show-level fields. An episode's location or text cannot establish show origin. */
export function parseLocalFeedHeader(xml: string): FeedMetadata {
  const empty: FeedMetadata = { locations: [], checkedAt: Date.now() };
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) return empty;
  const prefix = xml.slice(0, FEED_LIMIT).split(/<(?:item|entry)(?:\s|>)/i)[0];
  try {
    const rss = /<rss\b/i.test(prefix);
    const parsed = parser.parse(prefix + (rss && !/<\/rss>/i.test(prefix) ? "</channel></rss>" : !rss && /<feed\b/i.test(prefix) && !/<\/feed>/i.test(prefix) ? "</feed>" : ""));
    const channel = object(object(parsed.rss).channel ?? parsed.feed);
    const links = list(channel.link);
    const website = links.map(link => publicLocalUrl(typeof link === "string" ? link : object(link)["@_href"])) .find(Boolean);
    return {
      title: text(channel.title, 350), publisher: text(channel["itunes:author"] ?? object(channel.author).name, 350),
      description: text(channel.description ?? channel["itunes:summary"] ?? channel.subtitle),
      language: text(channel.language ?? object(parsed.feed)["@_xml:lang"], 40), website,
      artworkUrl: publicLocalUrl(object(channel["itunes:image"])["@_href"] ?? object(channel.image).url),
      locations: list(channel["podcast:location"]).slice(0, 8).flatMap(raw => {
        const item = object(raw); const name = text(raw, 180);
        return name ? [{ name, rel: String(item["@_rel"] ?? "subject").toLowerCase(), country: text(item["@_country"], 4)?.toUpperCase() }] : [];
      }), checkedAt: Date.now(),
    };
  } catch { return empty; }
}
function escaped(value: string) { return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }
function phrase(value: string, needle: string) { return (" " + normalizeLocalText(value) + " ").includes(" " + normalizeLocalText(needle) + " "); }
function stateMention(value: string, stateCode: string) {
  const state = getUSState(stateCode)!;
  // Abbreviations require address punctuation/capitalization; 'in' is not Indiana.
  return phrase(value, state.name) || new RegExp("(?:,\\s*|\\s+)" + escaped(stateCode) + "(?:\\s+(?:\\d{5}|USA?|United States)|[,.]|$)").test(value);
}
function placeMention(value: string, scope: LocalDiscoveryScope) {
  if (!stateMention(value, scope.stateCode)) return false;
  return !scope.city || phrase(value, scope.city);
}
function evidence(podcast: Podcast, scope: LocalDiscoveryScope, feed: FeedMetadata, kind: LocalEvidence["kind"], basis: LocalEvidence["basis"], excerpt: string): LocalEvidence {
  const state = getUSState(scope.stateCode)!;
  const place = scope.city ? scope.city + ", " + scope.stateCode : state.name;
  return { kind, basis, label: kind === "possible" ? "Possible local connection · " + place : "Publisher-reported · " + place,
    sourceUrl: podcast.feedUrl, excerpt: excerpt.slice(0, 650), checkedAt: feed.checkedAt,
    place: { stateCode: scope.stateCode, ...(scope.city ? { city: scope.city } : {}) } };
}

/** A match in a directory title, surname, or episode is intentionally insufficient. */
function creatorPlaceMatches(name: string, scope: LocalDiscoveryScope) {
  const state = getUSState(scope.stateCode)!;
  let suffix = normalizeLocalText(name);
  for (let n = 0; n < 2; n++) suffix = suffix.replace(/ (?:united states of america|united states|usa|us)$/, "").replace(/ \d{5}(?: \d{4})?$/, "");
  const stateName = normalizeLocalText(state.name), code = scope.stateCode.toLowerCase();
  const stateTail = suffix === stateName || suffix === code || suffix.endsWith(" " + stateName) || suffix.endsWith(" " + code);
  if (!stateTail) return false;
  if (!scope.city) return true;
  const city = normalizeLocalText(scope.city);
  const parts = name.split(/[,;]/).map(normalizeLocalText);
  // New York/Washington alone may identify a state rather than its namesake city.
  if (city === stateName && parts.filter(part => part === city).length < 2 && !parts.includes(code)) return false;
  if (parts.some(part => part === city || part === "city of " + city)) return true;
  const cityState = new RegExp("(?:^| )" + escaped(city) + " (?:" + escaped(stateName) + "|" + escaped(code) + ")$");
  return cityState.test(suffix);
}
function originAddressPattern(scope: LocalDiscoveryScope) {
  const state = getUSState(scope.stateCode)!;
  const stateName = escaped(normalizeLocalText(state.name)), stateCode = scope.stateCode.toLowerCase();
  return (scope.city ? escaped(normalizeLocalText(scope.city)) + " (?:" + stateName + "|" + stateCode + ")" : "(?:" + stateName + "|" + stateCode + ")") + "(?: |$)";
}
function addressFromClause(value: string) {
  return value.split(/\b(?:and|but|where|which|that|we|our|this|discuss(?:es|ing)?|cover(?:s|ing)?|about|featuring|bringing|offering|sharing|delivering|serving|with)\b/i)[0]
    .replace(/^(?:(?:the|beautiful|historic|city|town|village|of|downtown|greater|area|region|heart|northern|southern|eastern|western|central|county|state|south|north|east|west)\s+){0,7}/i, "").trim().replace(/[,\s]+$/, "");
}
function cueMatchesPlace(description: string, cue: RegExp, scope: LocalDiscoveryScope) {
  for (const match of description.matchAll(cue)) {
    const address = addressFromClause(match[1] ?? "");
    if (creatorPlaceMatches(address, scope)) return true;
  }
  return false;
}
export function matchLocalFeedEvidence(podcast: Podcast, feed: FeedMetadata, scope: LocalDiscoveryScope): LocalEvidence | undefined {
  const creators = feed.locations.filter(item => item.rel === "creator");
  const creator = creators.find(item => (!item.country || item.country === "US") && creatorPlaceMatches(item.name, scope));
  if (creator) {
    if (scope.stateCode === "GA" && !creator.country && !/USA|United States/i.test(creator.name) && !scope.city) return undefined;
    return evidence(podcast, scope, feed, "publisher-reported", "creator-tag", creator.name);
  }
  if (creators.length) return undefined;
  const description = feed.description ?? "";
  if (!placeMention(description, scope)) return undefined;
  if (scope.stateCode === "GA" && !scope.city && !/USA|United States|Georgia,? GA/.test(description)) return undefined;
  const origin = /\b(?:based\s+(?:in|out of)|(?:recorded|produced|broadcasting|broadcast)\s+(?:in|from)|(?:we(?:'re| are)|our\s+(?:show|podcast|church|station|business|organization|team)(?:\s+(?:is|are))?)\s+(?:located\s+|based\s+)?in)\s+([^.!?;\r\n]{1,180})/gi;
  const faith = /\b(?:sermons|teachings|messages|services)\b[^.!?;\r\n]{0,180}\b(?:from|at|by)\b[^.!?;\r\n]{0,140}\bchurch\s+(?:located\s+)?in\s+([^.!?;\r\n]{1,160})/gi;
  const publisher = feed.publisher ?? podcast.publisher ?? "";
  const publisherCity = scope.city
    ? (phrase(publisher, scope.city) ? scope.city : undefined)
    : publisher.match(/^(?:City of\s+)?(.+?)\s+(?:public access|community radio|local radio)\b/i)?.[1]?.trim();
  const topicPattern = /\b(?:episode|interviews?|travel(?:ling|ing)?|trip|tourism|vacation|visiting|visit|history of|stories about|discusses|discussing|featuring)\b/i;
  const topicOnly = topicPattern.test(description);
  // The production statement itself must connect a city-named publisher and the
  // selected place. A separate episode topic or 'visit our website' sentence is not origin evidence.
  const producedByLocalPublisher = Boolean(publisherCity) && /\b(?:public access|city of|church|community|local radio)\b/i.test(publisher)
    && description.split(/[.!?;\r\n]+/).some(statement => !topicPattern.test(statement)
      && new RegExp("produced by " + escaped(normalizeLocalText(publisher))).test(normalizeLocalText(statement))
      && new RegExp("(?:^| )" + originAddressPattern({ ...scope, city: publisherCity! })).test(normalizeLocalText(statement)));
  const hasOrigin = cueMatchesPlace(description, origin, scope) || cueMatchesPlace(description, faith, scope) || producedByLocalPublisher;
  if (hasOrigin) return evidence(podcast, scope, feed, "publisher-reported", "feed-description", description);
  const differentOrigin = /\b(?:based (?:in|out of)|(?:recorded|produced|broadcasting|broadcast) (?:in|from))\b/i.test(description);
  if (topicOnly || differentOrigin) return undefined;
  const community = /\b(?:for|serving|from|in|of)\s+(?:the\s+)?(?:(?:residents|community|people|city|town|churches)\s+(?:of|in)\s+)?([^.!?;\r\n]{1,160})/gi;
  if (/\b(?:local|community|church|municipal|city government|public access|chamber of commerce)\b/i.test(description) && cueMatchesPlace(description, community, scope)) {
    return evidence(podcast, scope, feed, "possible", "feed-description", description);
  }
  return undefined;
}

async function hydrate() {
  if (!hydrateTask) hydrateTask = (async () => {
    const saved = await readJson<{ version: number; entries: Array<[string, Entry<FeedMetadata>]> } | undefined>(FEED_CACHE_KEY, undefined);
    if (saved?.version !== 1 || !Array.isArray(saved.entries)) return;
    for (const pair of saved.entries.slice(-FEED_CACHE_LIMIT)) {
      if (!Array.isArray(pair) || typeof pair[0] !== "string") continue;
      const item = pair[1]; const feed = item?.value;
      if (!feed || !Array.isArray(feed.locations) || !Number.isFinite(feed.checkedAt) || !Number.isFinite(item.until) || feed.checkedAt > Date.now() + 300_000 || item.until > Date.now() + FEED_TTL) continue;
      const savedUrl = publicLocalUrl(feed.feedUrl);
      if (feed.feedUrl && (!savedUrl || localFeedIdentity(savedUrl) !== pair[0])) continue;
      // Reparse only our small show-header metadata shape, never arbitrary XML from storage.
      metadata.seed(pair[0], { title: text(feed.title, 350), publisher: text(feed.publisher, 350), description: text(feed.description), language: text(feed.language, 40),
        website: publicLocalUrl(feed.website), artworkUrl: publicLocalUrl(feed.artworkUrl), checkedAt: feed.checkedAt,
        podcastId: typeof feed.podcastId === "string" && feed.podcastId.length <= 500 && !/[\u0000-\u001f]/.test(feed.podcastId) ? feed.podcastId : undefined,
        feedUrl: publicLocalUrl(feed.feedUrl), source: feed.source === "apple" || feed.source === "podcastindex" ? feed.source : undefined,
        locations: feed.locations.slice(0, 8).flatMap(raw => { const item = object(raw); const name = text(item.name, 180); return name ? [{ name, rel: text(item.rel, 15) ?? "subject", country: text(item.country, 4) }] : []; }) }, item.until);
    }
  })().catch(() => {});
  await hydrateTask;
}
function persistEvidence() {
  pendingEvidenceWrite = { version: 1, entries: metadata.entries() };
  if (writingEvidence) return;
  writingEvidence = true;
  void (async () => {
    try {
      while (pendingEvidenceWrite) {
        const snapshot = pendingEvidenceWrite; pendingEvidenceWrite = undefined;
        try { await writeJson(FEED_CACHE_KEY, snapshot); } catch { /* A cache failure cannot block discovery or affect user data. */ }
      }
    } finally { writingEvidence = false; }
  })();
}

let activeFeeds = 0;
const waitingFeeds: Array<{ start: () => void; cancel: () => void }> = [];
function feedSlot(signal: AbortSignal): Promise<() => void> {
  check(signal);
  return new Promise((resolve, reject) => {
    let released = false;
    const release = () => { if (released) return; released = true; activeFeeds--; waitingFeeds.shift()?.start(); };
    const job = {
      start: () => { signal.removeEventListener("abort", job.cancel); if (signal.aborted) { reject(aborted()); waitingFeeds.shift()?.start(); return; } activeFeeds++; resolve(release); },
      cancel: () => { const position = waitingFeeds.indexOf(job); if (position >= 0) waitingFeeds.splice(position, 1); reject(aborted()); },
    };
    if (activeFeeds < 3) job.start();
    else { waitingFeeds.push(job); signal.addEventListener("abort", job.cancel, { once: true }); if (signal.aborted) job.cancel(); }
  });
}

async function readFeed(feedUrl: string, signal: AbortSignal): Promise<FeedMetadata> {
  const safe = publicLocalUrl(feedUrl);
  if (!safe) return { locations: [], checkedAt: Date.now() };
  const release = await feedSlot(signal);
  try { return await timed(signal, 3000, async child => {
    const response = await streamFetch(safe, { signal: child });
    if (!response.ok || !response.body) throw new Error("Feed metadata is unavailable");
    if (response.url && !publicLocalUrl(response.url)) throw new Error("Feed redirected to an unsupported location");
    const reader = response.body.getReader(); const decoder = new TextDecoder(); let bytes = 0; let xml = "";
    try {
      while (bytes < FEED_LIMIT) {
        check(child);
        const next = await reader.read(); if (next.done) break;
        xml += decoder.decode(next.value.subarray(0, FEED_LIMIT - bytes), { stream: true }); bytes += next.value.length;
        if (/<(?:item|entry)(?:\s|>)/i.test(xml)) break;
      }
    } finally { void reader.cancel().catch(() => {}); }
    return parseLocalFeedHeader(xml);
  }); } finally { release(); }
}
async function feedFor(podcast: Podcast, signal: AbortSignal, refresh: boolean) {
  const identity = localFeedIdentity(podcast.feedUrl);
  if (!identity) return undefined;
  try {
    let feed = await metadata.get(identity, refresh, signal, async inner => ({
      ...await readFeed(podcast.feedUrl, inner),
      // This is only the minimum stable identity needed to reuse independently
      // fetched RSS evidence; no directory response payload is persisted.
      podcastId: podcast.id, feedUrl: publicLocalUrl(podcast.feedUrl), source: podcast.source,
    }));
    if (!feed.feedUrl || !feed.podcastId || !feed.source) {
      feed = { ...feed, podcastId: podcast.id, feedUrl: publicLocalUrl(podcast.feedUrl), source: podcast.source };
      metadata.seed(identity, feed, feed.checkedAt + FEED_TTL);
    }
    persistEvidence(); return feed;
  } catch (error) { check(signal); return undefined; }
}

function normalizedIndexRecord(record: IndexRecord): Podcast | undefined {
  const feedUrl = publicLocalUrl(record.feedUrl);
  if (!feedUrl || !record.id || !record.title) return undefined;
  return { id: "podcastindex:" + record.id, title: record.title, feedUrl, artworkUrl: publicLocalUrl(record.artworkUrl), source: "podcastindex", addedAt: Date.now() };
}
function bundledMatches(scope: LocalDiscoveryScope): LocalPodcastResult[] {
  const checkedAt = Date.parse(index.updatedAt ?? "") || 0;
  return index.records.filter(record => record.stateCode === scope.stateCode && (!scope.city || normalizeLocalText(record.city ?? "") === normalizeLocalText(scope.city)))
    .flatMap(record => {
      const podcast = normalizedIndexRecord(record); if (!podcast) return [];
      const location = record.city ? record.city + ", " + record.stateCode : getUSState(scope.stateCode)!.name;
      const evidence: LocalEvidence = { kind: "publisher-reported", basis: "creator-tag", label: "Publisher-reported · " + location,
        sourceUrl: podcast.feedUrl, excerpt: record.locationName, checkedAt, place: { stateCode: record.stateCode, ...(record.city ? { city: record.city } : {}) } };
      return [{ podcast, evidence }];
    });
}
function score(podcast: Podcast, scope: LocalDiscoveryScope) {
  const city = scope.city; const title = podcast.title; const publisher = podcast.publisher ?? "";
  return (city && phrase(title, city) ? 50 : 0) + (city && phrase(publisher, city) ? 15 : 0) + (stateMention(title, scope.stateCode) ? 20 : 0) + (stateMention(podcast.description ?? "", scope.stateCode) ? 5 : 0);
}
async function loadCandidates(scope: LocalDiscoveryScope, refresh: boolean, signal: AbortSignal) {
  return candidates.get(scope.key, refresh, signal, async inner => {
    const area = scope.city || getUSState(scope.stateCode)!.name;
    const term = (area + " " + scope.query).trim();
    const warnings: string[] = [];
    const found = await Promise.allSettled([
      timed(inner, 7000, async child => {
        const now = Date.now(); while (appleStarts[0] <= now - 60_000) appleStarts.shift();
        // Leave headroom below Apple's approximate 20/minute limit. Cached searches
        // never consume a slot; another provider and the bundled index remain usable.
        if (appleStarts.length >= 18) throw new Error("Apple local discovery request limit reached");
        appleStarts.push(now);
        return searchApplePodcasts(term, { country: "US", limit: 60, signal: child });
      }),
      timed(inner, 7000, async child => {
        const response = await fetch("https://api.podcastindex.org/search?term=" + encodeURIComponent(term), { signal: child, headers: { "User-Agent": "PodStacker/1.0 LocalDiscovery" } });
        if (!response.ok) throw new Error("Podcast Index search is unavailable");
        const payload = await response.json();
        return (Array.isArray(payload?.results) ? payload.results.slice(0, 100) : []).flatMap((raw: unknown) => { const podcast = normalizeApplePodcast(raw); return podcast ? [{ ...podcast, id: "podcastindex:search:" + podcast.id.slice("apple:".length), source: "podcastindex" as const }] : []; });
      }),
    ]);
    check(inner);
    const podcasts: Podcast[] = [];
    found.forEach((result, position) => { if (result.status === "fulfilled") podcasts.push(...result.value); else warnings.push((position ? "Podcast Index" : "Apple Podcasts") + " search is temporarily unavailable. Other available sources are shown."); });
    return { podcasts: distinctLocalPodcasts(podcasts).sort((a, b) => score(b, scope) - score(a, scope)).slice(0, CANDIDATE_LIMIT), warnings };
  });
}
function keywordMatch(podcast: Podcast, query: string) {
  if (!query) return true;
  const haystack = normalizeLocalText([podcast.title, podcast.publisher, podcast.description].filter(Boolean).join(" "));
  return normalizeLocalText(query).split(" ").filter(Boolean).every(word => haystack.includes(word));
}
function mergeFeed(podcast: Podcast, feed: FeedMetadata): Podcast {
  return { ...podcast, title: feed.title ?? podcast.title, publisher: feed.publisher ?? podcast.publisher, description: feed.description ?? podcast.description,
    artworkUrl: feed.artworkUrl ?? podcast.artworkUrl, language: feed.language ?? podcast.language };
}

function rememberedLocalMatches(scope: LocalDiscoveryScope): LocalPodcastResult[] {
  return metadata.entries().flatMap(([, entry]) => {
    const feed = entry.value;
    if (!feed.feedUrl || !feed.podcastId || !feed.source || !feed.title || !publicLocalUrl(feed.feedUrl)) return [];
    const podcast: Podcast = { id: feed.podcastId, feedUrl: feed.feedUrl, source: feed.source, addedAt: feed.checkedAt,
      title: feed.title, publisher: feed.publisher, description: feed.description, artworkUrl: feed.artworkUrl, language: feed.language };
    const proof = matchLocalFeedEvidence(podcast, feed, scope);
    return proof && keywordMatch(podcast, scope.query) ? [{ podcast, evidence: proof }] : [];
  });
}
function mergeLocalMatches(scope: LocalDiscoveryScope, rows: LocalPodcastResult[], remembered = rememberedLocalMatches(scope)) {
  const current = new Map(metadata.entries());
  const byFeed = new Map<string, LocalPodcastResult>();
  for (const row of [...rows, ...remembered]) {
    const key = localFeedIdentity(row.podcast.feedUrl);
    if (!key) continue;
    const feed = current.get(key)?.value;
    if (feed?.locations.some(item => item.rel === "creator") && !matchLocalFeedEvidence(row.podcast, feed, scope)) continue;
    if (!keywordMatch(row.podcast, scope.query)) continue;
    const previous = byFeed.get(key);
    byFeed.set(key, previous ? {
      podcast: { ...previous.podcast, title: row.podcast.title || previous.podcast.title, publisher: row.podcast.publisher ?? previous.podcast.publisher,
        description: row.podcast.description ?? previous.podcast.description, artworkUrl: row.podcast.artworkUrl ?? previous.podcast.artworkUrl,
        language: row.podcast.language ?? previous.podcast.language }, evidence: row.evidence,
    } : row);
  }
  return [...byFeed.values()].sort((a, b) => Number(a.evidence.kind === "possible") - Number(b.evidence.kind === "possible") || a.podcast.title.localeCompare(b.podcast.title)).slice(0, RESULT_LIMIT);
}
function sameLocalMatches(a: LocalPodcastResult[], b: LocalPodcastResult[]) {
  if (a.length !== b.length) return false;
  // Ignore addedAt, which is merely a temporary preview insertion timestamp.
  return a.every((row, n) => {
    const other = b[n];
    return row.podcast.id === other.podcast.id && row.podcast.feedUrl === other.podcast.feedUrl
      && row.podcast.title === other.podcast.title && row.podcast.publisher === other.podcast.publisher
      && row.podcast.description === other.podcast.description && row.podcast.artworkUrl === other.podcast.artworkUrl
      && row.podcast.language === other.podcast.language && JSON.stringify(row.evidence) === JSON.stringify(other.evidence);
  });
}

export async function searchLocalPodcasts(options: LocalDiscoveryOptions): Promise<LocalDiscoveryPage> {
  check(options.signal);
  const scope = getLocalDiscoveryScope(options);
  await hydrate(); check(options.signal);
  const page = await pages.get(scope.key, Boolean(options.refresh), options.signal, async signal => {
    const deadline = Date.now() + SEARCH_BUDGET_MS;
    const local = mergeLocalMatches(scope, bundledMatches(scope));
    // Indexed matches can be shown without downloading the worldwide dataset. Only
    // the selected place's first bounded batch needs live feed enrichment.
    const catalog = await loadCandidates(scope, Boolean(options.refresh), signal);
    const indexByFeed = new Map(local.map(row => [localFeedIdentity(row.podcast.feedUrl)!, row]));
    const indexCandidates = local.filter(row => keywordMatch(row.podcast, scope.query));
    const toCheck = distinctLocalPodcasts([...catalog.podcasts, ...indexCandidates.map(row => row.podcast)]);
    const checkedRows: LocalPodcastResult[] = [];
    const inspected = new Set<string>();
    let failedFeeds = 0;
    let budgetLimited = false;
    for (let offset = 0; offset < Math.min(toCheck.length, MAX_LIVE_FEEDS); offset += 3) {
      check(signal);
      if (deadline - Date.now() < 250) { budgetLimited = true; break; }
      const group = await Promise.all(toCheck.slice(offset, Math.min(offset + 3, MAX_LIVE_FEEDS)).map(async podcast => {
        const id = localFeedIdentity(podcast.feedUrl)!; inspected.add(id);
        let feed: FeedMetadata | undefined;
        try { feed = await timed(signal, Math.max(100, Math.min(3000, deadline - Date.now())), inner => feedFor(podcast, inner, Boolean(options.refresh))); }
        catch { check(signal); budgetLimited = true; }
        if (!feed) { failedFeeds++; return indexByFeed.get(id); }
        const enriched = mergeFeed(podcast, feed);
        const current = matchLocalFeedEvidence(enriched, feed, scope);
        // A current creator tag explicitly naming somewhere else supersedes the
        // old bundled assertion. Otherwise retain the dated source assertion.
        const hasCurrentCreator = feed.locations.some(item => item.rel === "creator");
        const saved = !hasCurrentCreator ? indexByFeed.get(id) : undefined;
        const proof = current ?? saved?.evidence;
        return proof && keywordMatch(enriched, scope.query) ? { podcast: enriched, evidence: proof } : undefined;
      }));
      checkedRows.push(...group.filter((row): row is LocalPodcastResult => Boolean(row)));
    }
    check(signal);
    const uninspected = indexCandidates.filter(row => !inspected.has(localFeedIdentity(row.podcast.feedUrl)!));
    const seen = new Set<string>();
    const results = [...checkedRows, ...uninspected].filter(row => {
      const key = localFeedIdentity(row.podcast.feedUrl)!;
      if (seen.has(key) || !keywordMatch(row.podcast, scope.query)) return false;
      seen.add(key); return true;
    }).sort((a, b) => Number(a.evidence.kind === "possible") - Number(b.evidence.kind === "possible") || a.podcast.title.localeCompare(b.podcast.title)).slice(0, RESULT_LIMIT);
    const warnings = [...catalog.warnings];
    if (toCheck.length > MAX_LIVE_FEEDS || budgetLimited) warnings.push("Live checks are limited to 12 candidate feeds per search. Coverage is incomplete; a more specific city or topic can find different matches.");
    if (failedFeeds) warnings.push("Some live feeds could not be checked. Dated publisher-location records may still be shown.");
    if (index.updatedAt && Date.now() - Date.parse(index.updatedAt) > 30 * 24 * 60 * 60_000) warnings.push("The bundled publisher-location snapshot is older than 30 days. Live directory searches supplement it; coverage is incomplete.");
    if (results.length === RESULT_LIMIT) warnings.push("Showing the first 100 matches. Add a city or topic to narrow the list.");
    return { scope, results, warnings, fetchedAt: Date.now(), indexUpdatedAt: index.updatedAt };
  });
  check(options.signal);
  const combined = mergeLocalMatches(scope, page.results);
  return sameLocalMatches(page.results, combined) ? page : { ...page, results: combined };
}
