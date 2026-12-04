import { fetch as streamFetch } from "expo/fetch";
import type { Podcast } from "../../types/podcast";
import { getCountryMarket } from "../countryMarkets";
import { appleString, normalizeApplePodcast, searchApplePodcasts } from "./apple";

export const COUNTRY_CATEGORIES = [
  { id: 1489, name: "News & Politics" },
  { id: 1303, name: "Comedy" },
  { id: 1324, name: "Society & Culture" },
  { id: 1487, name: "History" },
  { id: 1545, name: "Sports" },
  { id: 1533, name: "Science" },
  { id: 1321, name: "Business" },
  { id: 1304, name: "Education" },
  { id: 1318, name: "Technology" },
  { id: 1488, name: "True Crime" },
  { id: 1301, name: "Arts" },
  { id: 1512, name: "Health & Fitness" },
] as const;

type DiscoveryOptions = {
  countryCode: string;
  categoryId?: number;
  query?: string;
  language?: string;
  page?: number;
  snapshot?: number;
  refresh?: boolean;
  signal?: AbortSignal;
};
export type CountryDiscoveryPage = {
  podcasts: Podcast[];
  scopeLabel: string;
  hasMore: boolean;
  nextPage?: number;
  snapshot?: number;
};
type ChartEntry = { id: string; description?: string };
type Chart = { entries: ChartEntry[]; categoryFallback: boolean };
type FeedMetadata = Pick<Podcast, "language" | "description">;
type LookupResult = { podcast: Podcast; genreIds: string[] };

const PAGE_SIZE = 12;
const CHART_SIZE = 100;
const SEARCH_LIMIT = 60;
const DISCOVERY_TTL = 10 * 60_000;
const METADATA_TTL = 12 * 60 * 60_000;
const FEED_READ_LIMIT = 64 * 1024;
const FEED_CONCURRENCY = 5;

class RequestCache<T> {
  private values = new Map<string, { value: T; until: number }>();
  private pending = new Map<string, Promise<T>>();

  constructor(private limit: number, private ttl: number) {}

  get(key: string, refresh: boolean, loader: () => Promise<T>): Promise<T> {
    const running = this.pending.get(key);
    if (running) return running;
    const saved = this.values.get(key);
    if (!refresh && saved && saved.until > Date.now()) return Promise.resolve(saved.value);
    const task = loader().then(value => {
      this.values.delete(key);
      this.values.set(key, { value, until: Date.now() + this.ttl });
      if (this.values.size > this.limit) {
        const oldest = this.values.keys().next().value;
        if (oldest !== undefined) this.values.delete(oldest);
      }
      return value;
    }).finally(() => this.pending.delete(key));
    this.pending.set(key, task);
    return task;
  }
}
const charts = new RequestCache<Chart>(48, DISCOVERY_TTL);
const searches = new RequestCache<Podcast[]>(40, DISCOVERY_TTL);
const pages = new RequestCache<CountryDiscoveryPage>(100, DISCOVERY_TTL);
const feedMetadata = new RequestCache<FeedMetadata>(360, METADATA_TTL);
const snapshotIds = new WeakMap<object, number>();
let snapshotSequence = 0;

function catalogRevision(catalog: object) {
  const existing = snapshotIds.get(catalog);
  if (existing !== undefined) return existing;
  const id = ++snapshotSequence;
  snapshotIds.set(catalog, id);
  return id;
}

function abortError() {
  const error = new Error("Country discovery request was cancelled");
  error.name = "AbortError";
  return error;
}

// A screen can leave a shared request without cancelling another screen's waiter.
function withCancellation<T>(task: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return task;
  return new Promise((resolve, reject) => {
    const abort = () => reject(abortError());
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
    task.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}

async function withTimeout<T>(timeoutMs: number, load: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await load(controller.signal);
  } finally {
    clearTimeout(timer);
  }
}

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? value as Record<string, unknown> : {};
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : value ? [value] : [];
}

function numericId(value: unknown): string | undefined {
  const id = String(value ?? "");
  return /^\d+$/.test(id) ? id : undefined;
}

function plainText(value: unknown): string | undefined {
  const text = appleString(value);
  if (!text) return undefined;
  return text.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]*>/g, " ")
    .replace(/&(?:amp|lt|gt|quot|apos|#39|nbsp);/g, entity => (
      { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'", "&#39;": "'", "&nbsp;": " " }[entity] ?? entity
    ))
    .replace(/\s+/g, " ").trim().slice(0, 2500) || undefined;
}

function primaryLanguage(value: unknown): string | undefined {
  const text = appleString(value);
  const match = text?.match(/^([a-z]{2,3})(?:[-_][a-z\d]{2,8})*$/i);
  const code = match?.[1].toLowerCase();
  if (!code || ["und", "mul", "zxx"].includes(code)) return undefined;
  try {
    return Intl.getCanonicalLocales(code)[0]?.split("-")[0] ?? code;
  } catch {
    return code;
  }
}

function feedIdentity(value: string): string | undefined {
  try {
    const url = new URL(value);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return undefined;
    return url.host + url.pathname + url.search;
  } catch {
    return undefined;
  }
}

export function distinctCountryPodcasts(podcasts: Podcast[]): Podcast[] {
  const ids = new Set<string>();
  const feeds = new Set<string>();
  return podcasts.filter(podcast => {
    const feed = feedIdentity(podcast.feedUrl);
    if (!feed || ids.has(podcast.id) || feeds.has(feed)) return false;
    ids.add(podcast.id);
    feeds.add(feed);
    return true;
  });
}

async function json(url: string): Promise<Record<string, unknown>> {
  return withTimeout(12000, async signal => {
    const response = await fetch(url, { signal });
    if (!response.ok) throw new Error("Apple Podcasts returned HTTP " + response.status);
    return object(await response.json());
  });
}

async function loadPopular(country: string): Promise<ChartEntry[]> {
  const url = "https://rss.applemarketingtools.com/api/v2/" + country.toLowerCase() + "/podcasts/top/" + CHART_SIZE + "/podcasts.json";
  const feed = object((await json(url)).feed);
  if (!Array.isArray(feed.results)) throw new Error("Apple Podcasts chart is unavailable");
  const declaredCountry = appleString(feed.country);
  if (declaredCountry && declaredCountry.toUpperCase() !== country) throw new Error("Apple returned a different chart market");
  return feed.results.flatMap(item => {
    const id = numericId(object(item).id);
    return id ? [{ id }] : [];
  });
}

async function loadChart(country: string, categoryId?: number): Promise<Chart> {
  if (categoryId === undefined) return { entries: await loadPopular(country), categoryFallback: false };

  try {
    // Apple's genre-specific RSS chart is a different endpoint from the Search API.
    const url = "https://itunes.apple.com/" + country.toLowerCase() + "/rss/toppodcasts/limit=" + CHART_SIZE + "/genre=" + categoryId + "/json";
    const feed = object((await json(url)).feed);
    if (!feed.entry && !feed.id) throw new Error("Apple Podcasts genre chart is unavailable");
    const entries = list(feed.entry).flatMap(raw => {
      const item = object(raw);
      const id = numericId(object(object(item.id).attributes)["im:id"]);
      return id ? [{ id, description: plainText(object(item.summary).label) }] : [];
    });
    return { entries, categoryFallback: false };
  } catch {
    // Narrow the same market's Top Shows by Apple's catalog genre IDs.
    return { entries: await loadPopular(country), categoryFallback: true };
  }
}

async function lookup(country: string, entries: ChartEntry[]): Promise<LookupResult[]> {
  if (entries.length === 0) return [];
  const url = "https://itunes.apple.com/lookup?country=" + country + "&id=" + entries.map(entry => entry.id).join(",");
  const payload = await json(url);
  if (!Array.isArray(payload.results)) throw new Error("Apple podcast details are unavailable");
  const byId = new Map<string, LookupResult>();
  for (const raw of payload.results) {
    const item = object(raw);
    const podcast = normalizeApplePodcast(item);
    const id = numericId(item.collectionId ?? item.trackId);
    if (!podcast || !id) continue;
    const genreIds = list(item.genreIds).map(String);
    byId.set(id, { podcast, genreIds });
  }
  return entries.flatMap(entry => {
    const row = byId.get(entry.id);
    if (!row) return [];
    return [{ ...row, podcast: { ...row.podcast, description: row.podcast.description ?? entry.description } }];
  });
}

async function readFeedMetadata(feedUrl: string): Promise<FeedMetadata> {
  return withTimeout(4000, async signal => {
    const response = await streamFetch(feedUrl, { signal });
    if (!response.ok || !response.body) return {};
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let xml = "";
    let bytes = 0;
    try {
      while (bytes < FEED_READ_LIMIT) {
        const next = await reader.read();
        if (next.done) break;
        const remaining = FEED_READ_LIMIT - bytes;
        xml += decoder.decode(next.value.subarray(0, remaining), { stream: true });
        bytes += next.value.length;
        if (/<(?:item|entry)(?:\s|>)/i.test(xml)) break;
      }
    } finally {
      // Some feeds are megabytes long. Only the feed header is needed.
      void reader.cancel().catch(() => {});
    }
    const header = xml.split(/<(?:item|entry)(?:\s|>)/i, 1)[0];
    const channelLanguage = header.match(/<language(?:\s[^>]*)?>([\s\S]*?)<\/language>/i)?.[1];
    const rootLanguage = header.match(/<(?:rss|feed)\b[^>]*\bxml:lang\s*=\s*["']([^"']+)["']/i)?.[1];
    const description = header.match(/<(?:description|itunes:summary)(?:\s[^>]*)?>([\s\S]*?)<\/(?:description|itunes:summary)>/i)?.[1];
    return { language: primaryLanguage(plainText(channelLanguage) ?? rootLanguage), description: plainText(description) };
  });
}

async function enrichMetadata(podcasts: Podcast[]): Promise<Podcast[]> {
  const results: Podcast[] = [];
  for (let offset = 0; offset < podcasts.length; offset += FEED_CONCURRENCY) {
    const group = podcasts.slice(offset, offset + FEED_CONCURRENCY);
    const enriched = await Promise.all(group.map(async podcast => {
      const knownLanguage = primaryLanguage(podcast.language);
      const metadata: FeedMetadata = knownLanguage && podcast.description ? {} : await feedMetadata
        .get(podcast.feedUrl, false, () => readFeedMetadata(podcast.feedUrl))
        .catch(() => ({}));
      return {
        ...podcast,
        language: knownLanguage ?? metadata.language,
        description: plainText(podcast.description) ?? metadata.description,
      };
    }));
    results.push(...enriched);
  }
  return results;
}

export async function fetchCountryDiscovery(options: DiscoveryOptions): Promise<CountryDiscoveryPage> {
  if (options.signal?.aborted) throw abortError();
  return withCancellation(resolveDiscoveryPage(options), options.signal);
}

async function resolveDiscoveryPage(options: DiscoveryOptions): Promise<CountryDiscoveryPage> {
  const market = getCountryMarket(options.countryCode);
  if (!market) throw new Error("This Apple Podcasts market is unsupported");
  const country = market.code;
  const category = COUNTRY_CATEGORIES.find(item => item.id === options.categoryId);
  if (options.categoryId !== undefined && !category) throw new Error("Unsupported podcast category");
  const language = options.language === "all" ? undefined : primaryLanguage(options.language);
  const query = category ? "" : (options.query ?? "").trim().normalize("NFC");
  const refresh = Boolean(options.refresh);
  let loadCandidates: (offset: number) => Promise<Podcast[]>;
  let candidateCount: number;
  let scopeLabel: string;
  let snapshot: number;

  if (query) {
    const key = JSON.stringify([country, query]);
    const found = await searches.get(key, refresh, () =>
      withTimeout(12000, signal => searchApplePodcasts(query, { country, limit: SEARCH_LIMIT, signal }))
        .then(distinctCountryPodcasts));
    snapshot = catalogRevision(found);
    candidateCount = found.length;
    loadCandidates = async offset => found.slice(offset, offset + PAGE_SIZE);
    scopeLabel = "Apple Podcasts · " + market.name + " storefront";
  } else {
    const key = JSON.stringify([country, category?.id ?? null]);
    const chart = await charts.get(key, refresh, () => loadChart(country, category?.id));
    snapshot = catalogRevision(chart);
    const entries = [...new Map(chart.entries.map(entry => [entry.id, entry])).values()];
    candidateCount = entries.length;
    loadCandidates = async offset => {
      const details = await lookup(country, entries.slice(offset, offset + PAGE_SIZE));
      return details.filter(row => !chart.categoryFallback || row.genreIds.includes(String(category?.id)))
        .map(row => row.podcast);
    };
    scopeLabel = chart.categoryFallback
      ? "Apple Podcasts · " + market.name + " Top Shows filtered by genre"
      : "Apple Podcasts · " + market.name + (category ? " " + category.name + " chart" : " Top Shows");
  }

  const sameSnapshot = options.snapshot === undefined || options.snapshot === snapshot;
  const page = sameSnapshot ? Math.max(1, Math.trunc(options.page ?? 1)) : 1;
  const scope = JSON.stringify([country, category?.id ?? null, language ?? "all", query, snapshot, page]);
  return pages.get(scope, false, async () => {
    let scanPage = page;
    let podcasts: Podcast[] = [];
    for (let attempt = 0; attempt < 3; attempt++) {
      const offset = (scanPage - 1) * PAGE_SIZE;
      const enriched = await enrichMetadata(distinctCountryPodcasts(await loadCandidates(offset)));
      podcasts = language ? enriched.filter(podcast => podcast.language === language) : enriched;
      const hasMore = scanPage * PAGE_SIZE < candidateCount;
      // A local-language filter can leave an entire chart page empty.
      if (podcasts.length || !hasMore || attempt === 2) {
        return { podcasts, scopeLabel, hasMore, snapshot, nextPage: hasMore ? scanPage + 1 : undefined };
      }
      scanPage++;
    }
    return { podcasts, scopeLabel, snapshot, hasMore: false };
  });
}
