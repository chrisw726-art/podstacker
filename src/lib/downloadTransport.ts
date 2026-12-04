/** Keep publisher episode IDs/URLs intact; adjust only the download request. */
export function getDownloadRequestUrl(audioUrl: string): string {
  // These hosts' HTTPS routes preserve the tracker and audio path.
  // Do not upgrade arbitrary hosts or rewrite signed paths/query parameters.
  return audioUrl.replace(/^http:\/\/(dts\.podtrac\.com|feeds\.soundcloud\.com)(?=\/|$)/i, "https://$1");
}

export function validateDownloadResponse(result: {
  uri?: string; status?: number; headers?: Record<string, string>;
} | undefined | null): void {
  if (!result?.uri) throw new Error("Download returned no file.");
  if (typeof result.status === "number" && (result.status < 200 || result.status >= 300)) {
    throw new Error("Audio server returned HTTP " + result.status);
  }
  const type = Object.entries(result.headers ?? {}).find(([key]) => key.toLowerCase() === "content-type")?.[1]?.toLowerCase() ?? "";
  if (type.includes("text/html") || type.includes("application/json") || type.includes("application/problem+json")) {
    throw new Error("INVALID_AUDIO_RESPONSE");
  }
}

export function getDownloadErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const status = message.match(/\bHTTP\s+([1-5]\d{2})\b/i)?.[1];
  if (status) return "Audio server returned HTTP " + status + ". Try again later.";
  if (/cleartext|CLEARTEXT_NOT_PERMITTED/i.test(message)) {
    return "This audio link uses HTTP, which Android blocks. Refresh the podcast or try again later.";
  }
  if (/ENOSPC|no space|disk full|not enough (?:free )?space/i.test(message)) {
    return "Not enough phone storage. Free some space and tap Retry.";
  }
  if (/timed?\s*out|timeout/i.test(message)) return "The audio server took too long to respond. Tap Retry.";
  if (/certificate|SSL|TLS/i.test(message)) return "Could not establish a secure connection to the audio server. Try again later.";
  if (message.includes("INVALID_AUDIO_RESPONSE")) return "The server returned a web page instead of audio. Try again later.";
  return "Download interrupted. Check your connection and tap Retry.";
}
