import type { Audiobook, AudiobookChapter } from "../types/audiobook";

const API = "https://librivox.org/api/feed/audiobooks/";
const PAGE_SIZE = 20;
const CACHE_MS = 10 * 60 * 1000;
const responseCache = new Map<string, { at: number; rows: unknown[] }>();
const bookCache = new Map<string, { at: number; book: Audiobook }>();
export const narratorSearchSupported = false;
export const catalogNote = "LibriVox supports title-prefix and author-surname searches. Narrators are shown in chapter details; its public API does not offer narrator search.";
export const categoryNote = "A selection of real genres from the LibriVox catalog. This selection is not an exhaustive genre index.";
export const publicDomainNote = "LibriVox recordings are public domain in the United States. Copyright status can differ in other countries.";

type SourceRow = Record<string, any>;
function object(value: unknown): SourceRow {
  return value && typeof value === "object" && !Array.isArray(value) ? value as SourceRow : {};
}
function list(value: unknown): SourceRow[] {
  return Array.isArray(value) ? value.map(object) : value && typeof value === "object" ? [object(value)] : [];
}
function plain(value: unknown): string {
  if (typeof value !== "string" && typeof value !== "number") return "";
  return String(value).replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "").replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "")
    .replace(/<[^>]+>/g, " ").replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (_all, entity: string) => {
      const names: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
      if (names[entity.toLowerCase()]) return names[entity.toLowerCase()];
      const n = entity.toLowerCase().startsWith("#x") ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);
      return Number.isFinite(n) && n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "";
    }).replace(/\s+/g, " ").trim();
}
/** No arbitrary HTTP upgrades. Official LibriVox/Archive hosts support HTTPS. */
export function secureCatalogUrl(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const url = value.trim();
  if (/[\u0000-\u0020]/.test(url)) return undefined;
  const match = /^(https?):\/\/([a-z0-9.-]+)(?=\/|$)(.*)$/i.exec(url);
  if (!match) return undefined;
  const host = match[2].toLowerCase();
  if (match[1].toLowerCase() === "https") return url;
  if (host === "archive.org" || host.endsWith(".archive.org") || host === "librivox.org" || host.endsWith(".librivox.org")) {
    return "https://" + match[2] + match[3];
  }
  return undefined;
}
function seconds(value: unknown): number | undefined {
  if (typeof value === "number") return Number.isFinite(value) && value > 0 ? value : undefined;
  if (typeof value !== "string" || !value.trim()) return undefined;
  const parts = value.trim().split(":");
  if (parts.length === 1) {
    const n = Number(parts[0]); return Number.isFinite(n) && n > 0 ? n : undefined;
  }
  if (parts.length > 3 || parts.some(part => !/^\d+(?:\.\d+)?$/.test(part))) return undefined;
  const n = parts.reduce((total, part) => total * 60 + Number(part), 0);
  return n > 0 && Number.isFinite(n) ? n : undefined;
}
function unique(values: string[]): string[] { return [...new Set(values.filter(Boolean))]; }
function genres(raw: SourceRow): Array<{ id: string; name: string }> {
  return list(raw.genres).map(row => ({ id: plain(row.id), name: plain(row.name) })).filter(row => row.name);
}
function archiveId(raw: SourceRow): string | undefined {
  const value = [raw.url_iarchive, raw.url_zip_file].find(url => typeof url === "string" && /archive\.org\/(?:details|download)\//i.test(url));
  if (!value) return undefined;
  const id = /archive\.org\/(?:details|download)\/([^/?#]+)/i.exec(value)?.[1];
  if (!id) return undefined;
  try { return decodeURIComponent(id); } catch { return undefined; }
}
export function normalizeAudiobook(value: unknown): Audiobook | undefined {
  const raw = object(value), id = plain(raw.id), url = secureCatalogUrl(raw.url_librivox);
  // The upstream API also exposes unfinished projects. A catalog page is required.
  if (!id || !url || !plain(raw.title)) return undefined;
  const ordered = list(raw.sections).map((row, sourceIndex) => ({ row, sourceIndex })).sort((a, b) => {
    const x = Number(a.row.section_number), y = Number(b.row.section_number);
    return Number.isFinite(x) && Number.isFinite(y) && x !== y ? x - y : a.sourceIndex - b.sourceIndex;
  });
  const zeroBasedSections = ordered.some(({ row }) => String(row.section_number).trim() === "0");
  const chapters: AudiobookChapter[] = [];
  const narrators: string[] = [];
  const usedIds = new Set<string>();
  for (const { row, sourceIndex } of ordered) {
    const audioUrl = secureCatalogUrl(row.listen_url);
    const sourceId = plain(row.id) || plain(row.file_name);
    if (!audioUrl || !sourceId || usedIds.has(sourceId)) continue;
    usedIds.add(sourceId);
    const sectionNumber = Number(row.section_number);
    const sourceIndexValue = Number.isInteger(sectionNumber) && sectionNumber >= (zeroBasedSections ? 0 : 1)
      ? sectionNumber - (zeroBasedSections ? 0 : 1) : sourceIndex;
    const readers = unique(list(row.readers).map(reader => plain(reader.display_name)));
    narrators.push(...readers);
    chapters.push({
      id: "librivox:book:" + id + ":chapter:" + encodeURIComponent(sourceId),
      bookId: id, index: sourceIndexValue,
      title: plain(row.title) || "Chapter " + (sourceIndexValue + 1),
      audioUrl, durationSeconds: seconds(row.playtime), narrator: readers.length ? readers.join(", ") : undefined,
    });
  }
  // Do not show unfinished or otherwise unplayable projects as available books.
  if (!chapters.length) return undefined;
  const count = Number(raw.num_sections);
  const allSectionsAvailable = chapters.length === ordered.length && (!Number.isInteger(count) || count <= 0 || chapters.length >= count);
  const total = seconds(raw.totaltimesecs) ?? seconds(raw.totaltime) ??
    (allSectionsAvailable && chapters.every(chapter => chapter.durationSeconds !== undefined) ? chapters.reduce((sum, chapter) => sum + chapter.durationSeconds!, 0) : undefined);
  return {
    id, source: "librivox", title: plain(raw.title),
    authors: unique(list(raw.authors).map(author => [plain(author.first_name), plain(author.last_name)].filter(Boolean).join(" "))),
    narrators: unique(narrators), description: plain(raw.description) || undefined, language: plain(raw.language) || undefined,
    coverUrl: secureCatalogUrl(raw.coverart_jpg) ?? secureCatalogUrl(raw.coverart_thumbnail),
    durationSeconds: total, chapterCount: Math.max(Number.isInteger(count) && count > 0 ? count : 0, ordered.length),
    chapters, genres: genres(raw), url, rssUrl: secureCatalogUrl(raw.url_rss), archiveId: archiveId(raw),
  };
}
function abortError(): Error { const error = new Error("Catalog request cancelled."); error.name = "AbortError"; return error; }
async function request(params: Record<string, string>, signal?: AbortSignal): Promise<unknown[]> {
  if (signal?.aborted) throw abortError();
  const query = Object.entries({ format: "json", ...params }).map(([key, value]) => encodeURIComponent(key) + "=" + encodeURIComponent(value)).join("&");
  const cached = responseCache.get(query);
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.rows;
  const controller = new AbortController();
  const stop = () => controller.abort();
  signal?.addEventListener("abort", stop, { once: true });
  const timer = setTimeout(stop, 25000);
  try {
    const response = await fetch(API + "?" + query, { signal: controller.signal, headers: { Accept: "application/json" } });
    if (signal?.aborted) throw abortError();
    // Official API uses 404 for searches with no matching records.
    if (response.status === 404) return [];
    if (response.status === 429) throw new Error("LibriVox is receiving too many requests. Please wait a moment and try again.");
    if (!response.ok) throw new Error("LibriVox is unavailable (HTTP " + response.status + "). Please try again.");
    let data: unknown;
    try { data = await response.json(); } catch { throw new Error("LibriVox returned an unexpected response. Please try again."); }
    if (signal?.aborted) throw abortError();
    const payload = object(data);
    if (payload.error) throw new Error("The LibriVox catalog could not complete this request. Please try again.");
    const rows: unknown[] = Array.isArray(payload.books) ? payload.books : payload.books && typeof payload.books === "object" ? [payload.books] : [];
    if (responseCache.size >= 30) responseCache.delete(responseCache.keys().next().value!);
    responseCache.set(query, { at: Date.now(), rows });
    return rows;
  } catch (error) {
    if (signal?.aborted) throw abortError();
    if (controller.signal.aborted) throw new Error("LibriVox took too long to respond. Please try again.");
    throw error;
  } finally {
    clearTimeout(timer); signal?.removeEventListener("abort", stop);
  }
}
function remember(rows: unknown[]): Audiobook[] {
  const books = rows.map(normalizeAudiobook).filter((book): book is Audiobook => !!book);
  for (const book of books) {
    if (bookCache.size >= 80) bookCache.delete(bookCache.keys().next().value!);
    bookCache.set(book.id, { at: Date.now(), book });
  }
  return books;
}
function pageParams(page: number): Record<string, string> {
  const current = Number.isFinite(page) ? Math.max(1, Math.floor(page)) : 1;
  return { limit: String(PAGE_SIZE), offset: String((current - 1) * PAGE_SIZE), sort_order: "asc", extended: "1", coverart: "1" };
}
export async function searchAudiobooks(query: string, by: "title" | "author" | "narrator" = "title", page = 1, signal?: AbortSignal): Promise<Audiobook[]> {
  const term = query.trim();
  if (by === "narrator") throw new Error("LibriVox's public API does not support narrator search. Search by title or author instead.");
  const params = pageParams(page);
  if (term) params[by] = by === "title" ? "^" + term.replace(/^\^/, "") : term;
  let rows = await request(params, signal);
  // The supported author filter uses a surname; also accept a supplied full name.
  if (!rows.length && by === "author" && /\s/.test(term)) {
    rows = await request({ ...params, author: term.split(/\s+/).at(-1)! }, signal);
  }
  return remember(rows);
}
export async function getAudiobook(id: string, signal?: AbortSignal): Promise<Audiobook> {
  if (signal?.aborted) throw abortError();
  const cached = bookCache.get(id);
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.book;
  const books = remember(await request({ id, extended: "1", coverart: "1", limit: "1" }, signal));
  const book = books.find(item => item.id === id);
  if (!book) throw new Error("This recording is unavailable or has no playable chapters in the LibriVox catalog.");
  return book;
}
export async function getAudiobookCategories(signal?: AbortSignal): Promise<Array<{ id: string; name: string }>> {
  const rows = await request({ limit: "100", sort_order: "asc", extended: "1", fields: "{id,title,genres,url_librivox}" }, signal);
  const values = new Map<string, { id: string; name: string }>();
  for (const value of rows) {
    const row = object(value);
    if (!secureCatalogUrl(row.url_librivox)) continue;
    for (const genre of genres(row)) {
      // The public filter accepts genre names, not numeric genre IDs.
      values.set(genre.name.toLowerCase(), { id: genre.name, name: genre.name });
    }
  }
  const priority = ["general fiction", "detective fiction", "history", "science", "biography", "philosophy", "action"];
  const rank = (name: string) => { const index = priority.findIndex(prefix => name.toLowerCase().startsWith(prefix)); return index < 0 ? priority.length : index; };
  return [...values.values()].sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name));
}
export async function browseAudiobooks(categoryId: string, page = 1, signal?: AbortSignal): Promise<Audiobook[]> {
  if (!categoryId.trim()) return searchAudiobooks("", "title", page, signal);
  return remember(await request({ ...pageParams(page), genre: categoryId.trim() }, signal));
}
