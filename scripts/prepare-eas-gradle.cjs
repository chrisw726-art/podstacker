const fs = require("node:fs/promises");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { Readable } = require("node:stream");
const { pipeline } = require("node:stream/promises");
const { pathToFileURL } = require("node:url");

// Exact upstream release and checksum: https://gradle.org/release-checksums/#8.14.3
// Build-only workaround for timeouts on services.gradle.org's GitHub redirect.
const VERSION = "8.14.3";
const SHA256 = "bd71102213493060956ec229d946beee57158dbd89d0e62b91bca0fa2c5f3531";
const ASSET = "https://api.github.com/repos/gradle/gradle-distributions/releases/assets/269969095";
async function hash(file) {
  return createHash("sha256").update(await fs.readFile(file)).digest("hex");
}
function wrapperProperties(input, archive) {
  const eol = input.includes("\r\n") ? "\r\n" : "\n";
  const normalized = input.replace(/\r\n/g, "\n");
  const matches = normalized.match(/^distributionUrl=.*$/gm);
  if (matches?.length !== 1 || !matches[0].includes("gradle-" + VERSION + "-bin.zip")) {
    throw new Error("Unexpected Gradle wrapper version; review the pinned build fallback.");
  }
  let output = normalized.replace(/^distributionUrl=.*$/m, "distributionUrl=" + pathToFileURL(archive).href.replace(/:/g, "\\:"));
  output = output.replace(/^distributionSha256Sum=.*\n?/gm, "");
  output += (output.endsWith("\n") ? "" : "\n") + "distributionSha256Sum=" + SHA256 + "\n";
  return output.replace(/\n/g, eol);
}
async function download(archive) {
  // API's octet-stream endpoint resolves to Gradle's official release asset CDN.
  const response = await fetch(ASSET + "?podstacker=" + Date.now(), {
    headers: { Accept: "application/octet-stream", "User-Agent": "PodStacker-EAS-build" },
    signal: AbortSignal.timeout(180000),
  });
  if (response.status !== 200 || !response.body) throw new Error("Gradle asset download failed: HTTP " + response.status);
  const partial = archive + ".part";
  const { createWriteStream } = require("node:fs");
  try {
    await pipeline(Readable.fromWeb(response.body), createWriteStream(partial));
    if (await hash(partial) !== SHA256) throw new Error("Gradle distribution checksum mismatch.");
    await fs.rename(partial, archive);
  } finally {
    await fs.rm(partial, { force: true });
  }
}
async function prepare(root, platform = process.env.EAS_BUILD_PLATFORM, obtain = download) {
  if (platform !== "android") return false;
  const wrapper = path.join(root, "android/gradle/wrapper/gradle-wrapper.properties");
  const original = await fs.readFile(wrapper, "utf8");
  const archive = path.join(root, ".local-build/build-tools/gradle-" + VERSION + "-bin.zip");
  const updated = wrapperProperties(original, archive); // Reject unknown versions before downloading.
  let valid = false;
  try { valid = await hash(archive) === SHA256; } catch (error) { if (error.code !== "ENOENT") throw error; }
  if (!valid) {
    await fs.mkdir(path.dirname(archive), { recursive: true });
    await obtain(archive);
    if (await hash(archive) !== SHA256) throw new Error("Gradle distribution checksum mismatch.");
  }
  await fs.writeFile(wrapper, updated);
  console.log("Prepared verified Gradle " + VERSION + " for Android build.");
  return true;
}
module.exports = { prepare, wrapperProperties, VERSION, SHA256 };
if (require.main === module) {
  prepare(path.resolve(__dirname, "..")).catch(error => { console.error(error.message); process.exitCode = 1; });
}
