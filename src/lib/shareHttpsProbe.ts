import { fetch as expoFetch } from "expo/fetch";
import { PinShareError, validatePublicRemoteUrl } from "./pinSharing";

export const MAX_SHARE_PROBE_REDIRECTS = 6;
export const SHARE_PROBE_TIMEOUT_MS = 7000;
const redirects = new Set([301, 302, 303, 307, 308]);
const verificationError = () => new PinShareError("HTTP_AUDIO", "The publisher's secure audio link could not be verified. Try again later or refresh the episode's original details.");
const privateTargetError = () => new PinShareError("PRIVATE_SOURCE", "The publisher redirected to a private or unsupported audio address. This source cannot be shared publicly.");

/** Only transport URLs produced by an already validated public publisher may
 * carry temporary CDN signatures. They are never returned, persisted or shared.
 */
function transportUrl(value: string): URL {
  if (!value || /[\u0000-\u001f\u007f-\u009f\\]/.test(value) || /%(?:0[0-9a-f]|1[0-9a-f]|7f|5c)/i.test(value)) throw privateTargetError();
  let url: URL;
  try { url = new URL(value); } catch { throw privateTargetError(); }
  if (url.protocol !== "https:" || url.username || url.password || url.hash) throw privateTargetError();
  // Do not send credentials or probe local/nonstandard/private origins. A CDN's
  // temporary signed query is allowed only in transport after a public redirect.
  validatePublicRemoteUrl(url.origin + "/");
  return url;
}

/** SDK54 expo/fetch uses native manual redirects and CookieJar.NO_COOKIES on
 * Android. Global React Native fetch follows redirects despite `manual`; never
 * substitute it here. HEAD only, with one timeout across the bounded chain.
 */
export async function verifySecureShareAudioHead(candidate: string): Promise<void> {
  validatePublicRemoteUrl(candidate); // Full policy for the original public URL.
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), SHARE_PROBE_TIMEOUT_MS);
  const visited = new Set<string>();
  let current = candidate;
  try {
    for (let hop = 0; hop <= MAX_SHARE_PROBE_REDIRECTS; hop++) {
      const requested = transportUrl(current);
      if (visited.has(requested.href)) throw verificationError();
      visited.add(requested.href);
      const response = await expoFetch(current, {
        method: "HEAD", redirect: "manual", credentials: "omit", signal: controller.signal,
      });
      // Defend against an unsupported transport silently following redirects.
      // No response body is read, buffered in JS, uploaded, or sent to sharing.
      if (response.url && transportUrl(response.url).href !== requested.href) throw verificationError();
      if (response.status === 401 || response.status === 403) throw privateTargetError();
      if (redirects.has(response.status)) {
        if (hop === MAX_SHARE_PROBE_REDIRECTS) throw verificationError();
        const location = response.headers.get("location");
        if (!location || /[\u0000-\u001f\u007f-\u009f\\]/.test(location)) throw privateTargetError();
        let next: URL;
        try { next = new URL(location, requested.href); } catch { throw privateTargetError(); }
        current = transportUrl(next.href).href; // Validate BEFORE the next request.
        continue;
      }
      if (!response.ok) throw verificationError();
      const type = response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
      if (!type || !type.startsWith("audio/") && !["application/octet-stream", "binary/octet-stream", "application/ogg"].includes(type)) throw verificationError();
      return;
    }
    throw verificationError();
  } catch (error) {
    if (error instanceof PinShareError) throw error;
    throw verificationError(); // Never expose raw native errors containing URLs.
  } finally { clearTimeout(timeout); }
}
