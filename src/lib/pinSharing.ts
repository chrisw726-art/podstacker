import { compressToEncodedURIComponent } from "lz-string";

/** Pure public-link policy. No network, playback, storage or clipboard side effects. */
export const PIN_SHARE_ENDPOINT = "https://podstacker.app/player";
export const MAX_PIN_SHARE_URL_LENGTH = 16000;
export const MAX_COMPRESSED_PIN_PAYLOAD_LENGTH = 4096;
export const MAX_DECOMPRESSED_PIN_QUERY_LENGTH = 16384;

export type ShareablePin = {
  title: string;
  podcast: string;
  episode: string;
  audioUrl: string;
  startSeconds: number;
  endSeconds: number;
  artworkUrl?: string;
  episodeUrl?: string;
  /** Used only to reject private sources. The feed URL is never shared. */
  feedUrl?: string;
};
export type PinShareErrorCode = "MISSING_AUDIO" | "UNSUPPORTED_URL" | "PRIVATE_SOURCE" | "HTTP_AUDIO" | "INVALID_TIMESTAMPS" | "MISSING_METADATA" | "URL_TOO_LONG";
export class PinShareError extends Error {
  constructor(public readonly code: PinShareErrorCode, message: string) { super(message); this.name = "PinShareError"; }
}
const privateMessage = "This source may contain private access details or a nonpublic address. Use the publisher's public episode source instead.";
const invalidUrlMessage = "This Pin does not have a supported public web audio source. Local files and unsupported links cannot be shared.";
const longUrlMessage = "This Pin creates a link that is too long for reliable sharing. Its source URL has not been shortened or changed.";
const badControls = /[\u0000-\u001f\u007f-\u009f]/;
const hiddenHostCharacters = /[\u00ad\u034f\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/;
const sensitiveKeys = new Set([
  "access", "accesscode", "loginkey", "auth", "authorization", "authentication", "accesstoken", "refreshtoken", "token", "authtoken", "downloadtoken", "rsskey", "feedkey",
  "apikey", "key", "secret", "clientsecret", "password", "passwd", "pass", "pwd", "passcode", "signature", "sig", "hmac", "jwt", "hash",
  "bearer", "passphrase", "authkey", "privatekey", "secretkey", "session", "sessionid", "sid", "credential", "credentials", "policy", "keypairid", "awsaccesskeyid", "hdnts", "hdnea", "expires", "expiry", "expiration",
  "user", "userid", "username", "email", "device", "deviceid", "subscriber", "subscriberid", "listenerid", "clientid", "subscriptionid", "code",
]);
const privateHosts = ["memberful.com", "memberfulcontent.com", "supportingcast.fm", "supercast.com"];
const localSuffixes = ["localhost", "local", "internal", "intranet", "lan", "home", "home.arpa", "test", "invalid", "onion"];
const localAliases = ["localtest.me", "lvh.me", "nip.io", "sslip.io", "xip.io"];
const under = (hostname: string, domain: string) => hostname === domain || hostname.endsWith("." + domain);
function decoded(value: string): string {
  let result = value;
  for (let i = 0; i < 8; i++) {
    try { const next = decodeURIComponent(result); if (next === result) break; result = next; } catch { break; }
  }
  // Never accept a still-decodable payload just because the inspection budget
  // ended: that would let nested encoding conceal credentials or private URLs.
  try { if (decodeURIComponent(result) !== result) throw new PinShareError("PRIVATE_SOURCE", privateMessage); }
  catch (error) { if (error instanceof PinShareError) throw error; }
  return result;
}
/** Bounded RFC4648 decoding without Node Buffer or optional browser atob globals. */
function base64Binary(value: string): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let buffer = 0, bits = 0, result = "";
  for (const character of value.replace(/=+$/, "")) {
    const digit = alphabet.indexOf(character);
    if (digit < 0) throw new Error("Invalid encoded envelope");
    buffer = (buffer << 6) | digit; bits += 6;
    if (bits >= 8) { bits -= 8; result += String.fromCharCode((buffer >> bits) & 255); buffer &= (1 << bits) - 1; }
  }
  return result;
}
function decodeShareBase64Envelope(value: string): string {
  let candidate = value;
  for (let depth = 0; depth < 4; depth++) {
    if (!/^[a-z0-9+/_-]+={0,2}$/i.test(candidate) || candidate.length < 12 || candidate.length % 4 === 1) return value;
    try {
      const normalized = candidate.replace(/-/g, "+").replace(/_/g, "/");
      const binary = base64Binary(normalized);
      try { candidate = decodeURIComponent(Array.from(binary, character => "%" + character.charCodeAt(0).toString(16).padStart(2, "0")).join("")); }
      catch { candidate = binary; }
      if (/^\s*(?:[\[{]|(?:https?|file|content|blob|data|javascript|ftp):|\/\/)/i.test(candidate)) return decoded(candidate);
    } catch { return value; }
  }
  // A still-encoded structured envelope cannot bypass inspection by nesting.
  if (/^[a-z0-9+/_-]+={0,2}$/i.test(candidate) && candidate.length >= 12) throw new PinShareError("PRIVATE_SOURCE", privateMessage);
  return value;
}
function keyName(value: string) { return decoded(value).normalize("NFKC").toLowerCase().replace(/[^a-z0-9]/g, ""); }
function sensitiveKey(value: string) {
  const key = keyName(value);
  return sensitiveKeys.has(key) || /^(?:xamz|xgoog)/.test(key) || /(?:token|password|apikey|signature|secret|credential|subscriberid|deviceid)$/.test(key) || /(?:auth|secret|private|access|rss|feed|download|api|encryption|security)key$/.test(key);
}
function privateAddress(hostname: string): boolean {
  // Expo's URL implementation does not apply every IDNA mapping. Apply the
  // security-relevant width/dot mapping before checking local names/addresses.
  const host = hostname.normalize("NFKC").replace(/[\u3002\uff0e\uff61]/g, ".").toLowerCase().replace(/\.$/, "");
  if (hiddenHostCharacters.test(host) || localSuffixes.some(suffix => under(host, suffix)) || localAliases.some(alias => under(host, alias))) return true;
  if (host.startsWith("[") && host.endsWith("]")) {
    const address = host.slice(1, -1);
    const pieces = address.split("::");
    if (pieces.length > 2) return true;
    const left = pieces[0] ? pieces[0].split(":") : [];
    const right = pieces[1] ? pieces[1].split(":") : [];
    const words = pieces.length === 2 ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right] : left;
    if (words.length !== 8 || words.some(word => !/^[a-f0-9]{1,4}$/.test(word))) return true;
    const first = parseInt(words[0], 16), second = parseInt(words[1], 16);
    // Public unicast only; reject local/mapped/translation/tunnel/documentation ranges.
    return first < 0x2000 || first >= 0x4000 || first === 0x2002 || first === 0x3fff ||
      first === 0x2001 && (second === 0 || second === 2 || second === 0xdb8 || (second & 0xfff0) === 0x10 || (second & 0xfff0) === 0x20);
  }
  // Reparse normalized Unicode width/dots so integer/octal/hex IPv4 spellings
  // receive the same canonicalization on Android and Node.
  let candidate = host;
  try { candidate = new URL("https://" + host + "/").hostname; } catch { return true; }
  if (/^\d+\.\d+\.\d+\.\d+$/.test(candidate)) {
    const [a, b, c] = candidate.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 224 || a === 169 && b === 254 || a === 172 && b >= 16 && b <= 31 ||
      a === 100 && b >= 64 && b <= 127 || a === 192 && (b === 168 || b === 0 && (c === 0 || c === 2) || b === 88 && c === 99) ||
      a === 198 && (b === 18 || b === 19 || b === 51 && c === 100) || a === 203 && b === 0 && c === 113;
  }
  return !host.includes(".") || /^\d+(?:\.\d+)*$/.test(host);
}
function checkRemote(value: string, allowHttp: boolean, depth: number, visited: Set<string>): URL {
  if (typeof value !== "string" || !value || value.trim() !== value || badControls.test(value) || /\\/.test(value) || /%(?![a-f0-9]{2})/i.test(value)) throw new PinShareError("UNSUPPORTED_URL", invalidUrlMessage);
  if (value.length > MAX_PIN_SHARE_URL_LENGTH) throw new PinShareError("URL_TOO_LONG", longUrlMessage);
  let url: URL;
  try { url = new URL(value); } catch { throw new PinShareError("UNSUPPORTED_URL", invalidUrlMessage); }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new PinShareError("UNSUPPORTED_URL", invalidUrlMessage);
  const unescaped = decoded(value);
  if (url.username || url.password || badControls.test(unescaped) || /\\/.test(unescaped) || url.hash || url.port && url.port !== "443" && !(allowHttp && url.protocol === "http:" && url.port === "80") || privateAddress(url.hostname) || privateHosts.some(host => under(url.hostname.normalize("NFKC").replace(/[\u3002\uff0e\uff61]/g, ".").toLowerCase().replace(/\.$/, ""), host))) {
    throw new PinShareError("PRIVATE_SOURCE", privateMessage);
  }
  const path = decoded(url.pathname).normalize("NFKC");
  if (/\/(?:private|premium|members|subscriber|subscribers|authenticated|credentials|auth|token|secret)(?:\/|$)/i.test(path) ||
      /\/(?:access[-_]?token|api[-_]?key|secret|signature|auth|token)[=:_-][^/]{6,}/i.test(path)) throw new PinShareError("PRIVATE_SOURCE", privateMessage);
  if (depth > 4) throw new PinShareError("PRIVATE_SOURCE", privateMessage);
  if (visited.has(value)) return url;
  visited.add(value);
  for (const [key, raw] of url.searchParams) {
    if (sensitiveKey(key)) throw new PinShareError("PRIVATE_SOURCE", privateMessage);
    const nested = decodeShareBase64Envelope(decoded(raw)).normalize("NFKC");
    if (badControls.test(nested) || /(?:^|[^a-z0-9])eyJ[a-z0-9_-]+\.[a-z0-9_-]+\.[a-z0-9_-]+/i.test(nested) ||
        /(?:^|[?&;\s{"'])(?:access[_-]?token|api[_-]?key|auth|password|secret|signature|token)["']?\s*[=:]/i.test(nested)) throw new PinShareError("PRIVATE_SOURCE", privateMessage);
    // Encoded JSON/header-like payloads can hide credentials under an innocuous outer key.
    for (const assignment of nested.matchAll(/([a-z][a-z0-9_-]{0,70})["']?\s*[=:]/gi)) {
      if (sensitiveKey(assignment[1])) throw new PinShareError("PRIVATE_SOURCE", privateMessage);
    }
    if (/^(?:file|content|blob|data|javascript|ftp):/i.test(nested)) throw new PinShareError("UNSUPPORTED_URL", invalidUrlMessage);
    if (nested.startsWith("//")) checkRemote("https:" + nested, true, depth + 1, visited);
    for (const match of nested.matchAll(/https?:\/\/[^\s"'<>]+/gi)) checkRemote(match[0], true, depth + 1, visited);
  }
  // Trackers sometimes encode their destination in the path rather than a query.
  for (const match of path.matchAll(/https?:\/\/[^\s"'<>]+/gi)) checkRemote(match[0], true, depth + 1, visited);
  if (url.hostname.toLowerCase() === "dts.podtrac.com") {
    const destination = /^\/redirect\.[a-z0-9]+\/(.+)$/i.exec(path)?.[1];
    if (destination && !/^https?:\/\//i.test(destination)) checkRemote("https://" + destination, true, depth + 1, visited);
  }
  if (!allowHttp && url.protocol === "http:") throw new PinShareError("HTTP_AUDIO", "This source uses HTTP. Sharing needs a compatible HTTPS source; refresh the episode or use the publisher's public HTTPS link.");
  return url;
}
/** Validates without stripping tracking redirects, credentials, or query fields.
 * Unsafe/private URLs are rejected wholesale. Does not prove DNS/ownership/public licensing.
 */
export function validatePublicRemoteUrl(value: string, options: { allowHttp?: boolean } = {}): URL {
  return checkRemote(value, options.allowHttp === true, 0, new Set());
}
function requiredText(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) throw new PinShareError("MISSING_METADATA", "This older Pin is missing its title, podcast name or episode title. Refresh the original podcast metadata and try again.");
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) throw new PinShareError("MISSING_METADATA", "This Pin's text metadata contains unsupported characters. Edit its title or refresh the original episode and try again.");
  return value.trim();
}
/** Validate before encoding or compression. No private input reaches the codec. */
function createValidatedPinShareQuery(metadata: ShareablePin): URLSearchParams {
  if (!metadata || typeof metadata.audioUrl !== "string" || !metadata.audioUrl.trim()) throw new PinShareError("MISSING_AUDIO", "This Pin has no original publisher audio URL. Refresh its original podcast metadata; a local clip cannot be shared as a public link.");
  validatePublicRemoteUrl(metadata.audioUrl);
  if (metadata.feedUrl) validatePublicRemoteUrl(metadata.feedUrl, { allowHttp: true });
  const start = metadata.startSeconds, end = metadata.endSeconds;
  if (typeof start !== "number" || typeof end !== "number" || !Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) throw new PinShareError("INVALID_TIMESTAMPS", "This Pin needs valid original start and end timestamps, with the end after the start. No listening position was changed.");
  const query = new URLSearchParams();
  query.set("audio", metadata.audioUrl);
  query.set("title", requiredText(metadata.title));
  query.set("podcast", requiredText(metadata.podcast));
  query.set("episode", requiredText(metadata.episode));
  query.set("start", String(Object.is(start, -0) ? 0 : start));
  query.set("end", String(end));
  if (metadata.artworkUrl) { validatePublicRemoteUrl(metadata.artworkUrl); query.set("artwork", metadata.artworkUrl); }
  if (metadata.episodeUrl) { validatePublicRemoteUrl(metadata.episodeUrl); query.set("episodeUrl", metadata.episodeUrl); }
  return query;
}

export type PinShareLinkResult = {
  url: string;
  uncompressedUrl: string;
  compressedUrl?: string;
  format: "compressed" | "uncompressed";
  queryLength: number;
  compressedPayloadLength?: number;
  fallbackReason?: "not-shorter" | "compression-failed" | "compressed-url-encoding-failed" | "compressed-payload-limit" | "decompressed-query-limit";
};

/** Retained original link format, with the original final-URL size limit. */
export function buildUncompressedPinShareUrl(metadata: ShareablePin): string {
  const url = PIN_SHARE_ENDPOINT + "?" + createValidatedPinShareQuery(metadata).toString();
  if (url.length > MAX_PIN_SHARE_URL_LENGTH) throw new PinShareError("URL_TOO_LONG", longUrlMessage);
  return url;
}

/** Compare complete encoded links, never shortened/truncated metadata. The website
 * expects an LZ-string URI-component compressed query string, not JSON.
 */
export function buildPinShareLinks(metadata: ShareablePin): PinShareLinkResult {
  const query = createValidatedPinShareQuery(metadata).toString();
  const uncompressedUrl = PIN_SHARE_ENDPOINT + "?" + query;
  let compressedUrl: string | undefined;
  let compressedPayloadLength: number | undefined;
  let fallbackReason: PinShareLinkResult["fallbackReason"] = "decompressed-query-limit";
  // Bound work and honor the website's decompressed rich-preview limit first.
  if (query.length <= MAX_DECOMPRESSED_PIN_QUERY_LENGTH) {
    try {
      const payload = compressToEncodedURIComponent(query);
      if (typeof payload !== "string" || !payload || !/^[A-Za-z0-9+$-]+$/.test(payload)) {
        fallbackReason = "compression-failed";
      } else {
        compressedPayloadLength = payload.length;
        if (payload.length > MAX_COMPRESSED_PIN_PAYLOAD_LENGTH) fallbackReason = "compressed-payload-limit";
        else {
          try {
            const outer = new URLSearchParams();
            // Supply the raw codec result ONCE: URLSearchParams preserves '+' as
            // %2B. Pre-encoding here would incorrectly double-encode the payload.
            outer.set("p", payload);
            compressedUrl = PIN_SHARE_ENDPOINT + "?" + outer.toString();
            if (compressedUrl.length < uncompressedUrl.length && compressedUrl.length <= MAX_PIN_SHARE_URL_LENGTH) {
              return { url: compressedUrl, uncompressedUrl, compressedUrl, format: "compressed", queryLength: query.length, compressedPayloadLength };
            }
            fallbackReason = "not-shorter";
          } catch {
            // A serializer problem is separate from a compressor failure. Neither
            // exposes the underlying exception or changes the safe original link.
            fallbackReason = "compressed-url-encoding-failed";
          }
        }
      }
    } catch {
      // Compression is optional. Public-source validation has already passed;
      // a codec/runtime failure can only fall back to the complete original link.
      fallbackReason = "compression-failed";
    }
  }
  if (uncompressedUrl.length > MAX_PIN_SHARE_URL_LENGTH) throw new PinShareError("URL_TOO_LONG", longUrlMessage);
  return { url: uncompressedUrl, uncompressedUrl, ...(compressedUrl ? { compressedUrl } : {}), format: "uncompressed", queryLength: query.length,
    ...(compressedPayloadLength !== undefined ? { compressedPayloadLength } : {}), fallbackReason };
}

/** One selected URL is used by the existing sheet, clipboard and native sharing. */
export function buildPinShareUrl(metadata: ShareablePin): string {
  return buildPinShareLinks(metadata).url;
}
