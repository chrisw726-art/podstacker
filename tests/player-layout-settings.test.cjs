const { test } = require("node:test");
const assert = require("node:assert/strict");
const load = require("./load-typescript.cjs");
const clone = value => JSON.parse(JSON.stringify(value));
const flush = () => new Promise(setImmediate);

test("player layout defaults safely for old/invalid settings without a migration write", async () => {
  for (const saved of [{ skipForwardSeconds: 47 }, { playerLayout: "unknown" }, { playerLayout: null }, { playerLayout: "rightThumb" }]) {
    const writes = [];
    const api = load("src/state/settings.ts", { "../lib/storage": { KEYS: { SETTINGS: "settings" }, readJson: async () => clone(saved), writeJson: async (...args) => writes.push(args) } });
    assert.equal((await api.getSettings()).playerLayout, saved.playerLayout === "rightThumb" ? "rightThumb" : "standard");
    assert.deepEqual(writes, []);
  }
});

test("layout selection persists alongside concurrent settings and preserves existing values", async () => {
  let saved = { skipForwardSeconds: 47, skipBackwardSeconds: 11, autoDeleteListenedDownloads: true, defaultDirectory: "podcastindex", futureSetting: "keep" };
  const storage = { KEYS: { SETTINGS: "settings" }, readJson: async () => clone(saved), writeJson: async (_key, value) => { await flush(); saved = clone(value); } };
  const api = load("src/state/settings.ts", { "../lib/storage": storage });
  const notifications = [];
  const unsubscribe = api.subscribeSettings(value => notifications.push(value));
  await Promise.all([api.setPlayerLayout("rightThumb"), api.setSkipIntervals(60, 20)]);
  assert.equal(saved.playerLayout, "rightThumb");
  assert.equal(saved.skipForwardSeconds, 60);
  assert.equal(saved.skipBackwardSeconds, 20);
  assert.equal(saved.autoDeleteListenedDownloads, true);
  assert.equal(saved.defaultDirectory, "podcastindex");
  assert.equal(saved.futureSetting, "keep");
  assert.equal(notifications.length, 2);
  assert.equal(notifications[0].playerLayout, "rightThumb");
  const reloaded = load("src/state/settings.ts", { "../lib/storage": storage });
  assert.equal((await reloaded.getSettings()).playerLayout, "rightThumb");
  unsubscribe();
  await api.setPlayerLayout("standard");
  assert.equal(saved.playerLayout, "standard");
  assert.equal(notifications.length, 2);
});
