const { test } = require("node:test");
const assert = require("node:assert/strict");
const load = require("./load-typescript.cjs");
const { getPinPublicationDate } = load("src/lib/pinPresentation.ts");
const pin = { podcastId: "p", episodeId: "e" };
const cached = { id: "e", podcastId: "p", pubDate: "2026-01-20T12:00:00Z" };

test("valid saved date wins without modifying saved pin", () => {
  const saved = { ...pin, pubDate: "2026-01-01T12:00:00Z" };
  const before = JSON.stringify(saved);
  assert.equal(getPinPublicationDate(saved, [cached]), saved.pubDate);
  assert.equal(JSON.stringify(saved), before);
});
test("blank, missing and invalid dates use matching cached publication date", () => {
  for (const pubDate of ["", "  ", undefined, "invalid date"]) {
    assert.equal(getPinPublicationDate({ ...pin, pubDate }, [cached]), cached.pubDate);
  }
});
test("both IDs must match and absent dates are not invented from pin creation", () => {
  assert.equal(getPinPublicationDate({ ...pin, createdAt: Date.now() }, [{ ...cached, podcastId: "other" }]), undefined);
  assert.equal(getPinPublicationDate(pin, [{ ...cached, id: "other" }]), undefined);
  assert.equal(getPinPublicationDate(pin, [{ ...cached, pubDate: "invalid" }]), undefined);
});
