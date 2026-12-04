import type { Episode, Pin, Podcast } from "../types/podcast";
import { getAllPins } from "../state/pinStore";
import { KEYS, readJsonStrict } from "./storage";
import { verifySecureShareAudioHead } from "./shareHttpsProbe";
import { buildPinShareUrl, PinShareError, validatePublicRemoteUrl, type ShareablePin } from "./pinSharing";

type DownloadSnapshot = {
  episodeId: string; podcastId: string; audioUrl?: string; episodeTitle?: string;
  episodeUrl?: string; podcastTitle?: string; podcastArtwork?: string; podcastFeedUrl?: string;
};
export type PinShareContext = {
  library: Record<string, Podcast>;
  episodes: Record<string, Episode[]>;
  downloads: Record<string, DownloadSnapshot>;
};
function mapValue<T>(value: unknown): Record<string, T> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, T> : {};
}
function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}
function originalSeconds(value: unknown): number {
  if (typeof value === "number") return value;
  if (typeof value === "string" && /^(?:\d+(?:\.\d+)?|\.\d+)$/.test(value.trim())) return Number(value.trim());
  return NaN;
}
function optionalPublicUrl(value: unknown): string | undefined {
  const candidate = text(value);
  if (!candidate) return undefined;
  try { validatePublicRemoteUrl(candidate); return candidate; } catch { return undefined; }
}

/** Recover only from matching local metadata. No feed refresh, storage write, file read or playback command. */
export function recoverPinShareMetadata(pin: Pin, context: PinShareContext): ShareablePin {
  const cached = mapValue<Episode[]>(context.episodes)[pin.podcastId];
  const episode = (Array.isArray(cached) ? cached : []).find(item => item && item.id === pin.episodeId && item.podcastId === pin.podcastId);
  const record = mapValue<DownloadSnapshot>(context.downloads)[pin.episodeId];
  const download = record?.podcastId === pin.podcastId && record.episodeId === pin.episodeId ? record : undefined;
  const libraryItem = mapValue<Podcast>(context.library)[pin.podcastId];
  const podcast = libraryItem?.id === pin.podcastId ? libraryItem : undefined;
  const feeds = [pin.feedUrl, podcast?.feedUrl, download?.podcastFeedUrl].map(text).filter((value): value is string => !!value);
  const feedUrl = feeds[0];
  // A public snapshot must not mask a private matching recovery source.
  for (const feed of feeds) validatePublicRemoteUrl(feed, { allowHttp: true });
  const candidates = [pin.audioUrl, episode?.audioUrl, download?.audioUrl].map(text).filter((value): value is string => !!value);
  const audioUrl = candidates.find(value => !/^(?:file|content|blob|data):/i.test(value));
  if (!audioUrl) throw new PinShareError("MISSING_AUDIO", "This older Pin has no original publisher audio URL. Its local clip cannot be shared as a web link.");
  validatePublicRemoteUrl(audioUrl, { allowHttp: true });
  const podcastName = text(pin.podcastTitle) ?? text(podcast?.title) ?? text(download?.podcastTitle);
  const episodeName = text(pin.episodeTitle) ?? text(episode?.title) ?? text(download?.episodeTitle);
  if (!podcastName || !episodeName) throw new PinShareError("MISSING_METADATA", "This older Pin is missing its podcast or episode name, and matching cached details are unavailable.");
  // Original timestamps are authoritative. independentAudio starts at zero but is never used here.
  const startSeconds = originalSeconds(pin.positionSeconds);
  const endSeconds = originalSeconds(pin.endSeconds);
  if (typeof startSeconds !== "number" || typeof endSeconds !== "number" || !Number.isFinite(startSeconds) || !Number.isFinite(endSeconds) || startSeconds < 0 || endSeconds <= startSeconds) {
    throw new PinShareError("INVALID_TIMESTAMPS", "This Pin does not have a valid original start and end time. It cannot be shared safely.");
  }
  const artworkUrl = [pin.podcastArtwork, pin.episodeImage, podcast?.artworkUrl, download?.podcastArtwork].map(optionalPublicUrl).find(Boolean);
  const episodeUrl = [pin.episodeUrl, episode?.episodeUrl, download?.episodeUrl].map(optionalPublicUrl).find(Boolean);
  return { title: text(pin.title) ?? "Pinned moment", podcast: podcastName, episode: episodeName, audioUrl, startSeconds, endSeconds,
    ...(artworkUrl ? { artworkUrl } : {}), ...(episodeUrl ? { episodeUrl } : {}), ...(feedUrl ? { feedUrl } : {}) };
}

const secureAudioCache = new Map<string, { url: string; expiresAt: number }>();
const verifiedTrackerHosts = new Set(["dts.podtrac.com", "feeds.soundcloud.com"]);
/** Validate tracker-embedded targets as URLs, not just query parameters. */
function validatePodtracTarget(url: URL) {
  if (url.hostname.toLowerCase() !== "dts.podtrac.com") return;
  if (!url.pathname.startsWith("/redirect.mp3/")) throw new PinShareError("HTTP_AUDIO", "A compatible secure publisher link could not be established for this Pin.");
  const target = url.pathname.slice("/redirect.mp3/".length);
  // Podtrac accepts either a complete URL or a hostname/path. Never bypass the tracker.
  const decoded = (() => { try { return decodeURIComponent(target); } catch { return ""; } })();
  if (!decoded || !decoded.includes(".")) throw new PinShareError("HTTP_AUDIO", "This publisher redirect cannot be verified for secure web sharing.");
  validatePublicRemoteUrl(/^https?:\/\//i.test(decoded) ? decoded : "https://" + decoded, { allowHttp: true });
}
export async function resolveSecureShareAudioUrl(audioUrl: string): Promise<string> {
  const parsed = validatePublicRemoteUrl(audioUrl, { allowHttp: true });
  if (parsed.protocol === "https:") return audioUrl;
  const cached = secureAudioCache.get(audioUrl);
  if (cached && cached.expiresAt > Date.now()) return cached.url;
  if (!verifiedTrackerHosts.has(parsed.hostname.toLowerCase()) || parsed.port) {
    throw new PinShareError("HTTP_AUDIO", "This publisher uses an HTTP audio link. The web player needs a verified HTTPS source; PodStacker will not rewrite an unverified publisher link.");
  }
  validatePodtracTarget(parsed);
  const candidate = audioUrl.replace(/^http:/i, "https:");
  validatePublicRemoteUrl(candidate);
  // The SDK54 native fetch helper enforces manual per-hop redirects. Global
  // React Native fetch cannot safely perform this validation on Android.
  await verifySecureShareAudioHead(candidate);
  secureAudioCache.set(audioUrl, { url: candidate, expiresAt: Date.now() + 10 * 60 * 1000 });
  if (secureAudioCache.size > 50) secureAudioCache.delete(secureAudioCache.keys().next().value!);
  return candidate;
}

export async function preparePinShare(selected: Pin): Promise<ShareablePin> {
  let pin: Pin, context: PinShareContext;
  try {
    const saved = (await getAllPins())[selected.podcastId]?.find(item => item.id === selected.id && item.episodeId === selected.episodeId);
    if (!saved) throw new PinShareError("MISSING_METADATA", "This Pin is no longer saved. Close this panel and select another Pin.");
    pin = saved;
    // Corrupt unrelated caches are not rewritten. A complete self-describing Pin can still share.
    const results = await Promise.allSettled([
      readJsonStrict<Record<string, Podcast>>(KEYS.LIBRARY, {}),
      readJsonStrict<Record<string, Episode[]>>(KEYS.EPISODES, {}),
      readJsonStrict<Record<string, DownloadSnapshot>>(KEYS.DOWNLOADS, {}),
    ]);
    context = { library: results[0].status === "fulfilled" ? results[0].value : {}, episodes: results[1].status === "fulfilled" ? results[1].value : {}, downloads: results[2].status === "fulfilled" ? results[2].value : {} };
  } catch (error) {
    if (error instanceof PinShareError) throw error;
    throw new PinShareError("MISSING_METADATA", "Saved Pin details could not be read safely. Nothing has been changed.");
  }
  const metadata = recoverPinShareMetadata(pin, context);
  const prepared = { ...metadata, audioUrl: await resolveSecureShareAudioUrl(metadata.audioUrl) };
  buildPinShareUrl(prepared); // Validate the complete public payload before preview/native sharing.
  return prepared;
}
