const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { prepare, wrapperProperties, SHA256 } = require("../scripts/prepare-eas-gradle.cjs");
const base = "distributionUrl=https\\://services.gradle.org/distributions/gradle-8.14.3-bin.zip\nnetworkTimeout=10000\n";
test("Gradle fallback pins same version and checksum, preserves other wrapper settings, and is idempotent", () => {
  const archive = path.resolve("gradle-8.14.3-bin.zip");
  const updated = wrapperProperties(base, archive);
  assert.match(updated, /distributionUrl=file/);
  assert.ok(updated.includes(SHA256));
  assert.match(updated, /networkTimeout=10000/);
  assert.equal(wrapperProperties(updated, archive), updated);
  const crlf = wrapperProperties(base.replace(/\n/g, "\r\n"), archive);
  assert.ok(!crlf.replace(/\r\n/g, "").includes("\n"));
  assert.throws(() => wrapperProperties(base.replace("8.14.3", "9.0.0"), archive), /Unexpected/);
});
test("Gradle build hook does nothing outside Android EAS lifecycle", async () => {
  assert.equal(await prepare("nonexistent", undefined), false);
  assert.equal(await prepare("nonexistent", "ios"), false);
});
test("Gradle fallback rejects corrupted download before changing wrapper", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "podstacker-gradle-test-"));
  try {
    const target = path.join(root, "android/gradle/wrapper");
    await fs.mkdir(target, { recursive: true });
    const wrapper = path.join(target, "gradle-wrapper.properties");
    await fs.writeFile(wrapper, base);
    await assert.rejects(prepare(root, "android", archive => fs.writeFile(archive, "invalid ZIP")), /checksum mismatch/);
    assert.equal(await fs.readFile(wrapper, "utf8"), base);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
