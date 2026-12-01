"use strict";

// Run with: npm test
const test = require("node:test");
const assert = require("node:assert/strict");
const { buildRecent, PREVIEW_ITEMS } = require("../build/recent.js");

const item = (n, sourceType = "news") => ({ id: `i${n}`, sourceType, publishedAt: `2026-10-${String(30 - (n % 28)).padStart(2, "0")}T17:00:00.000Z` });
const output = (items) => ({ generatedAt: "2026-11-03T00:00:00.000Z", facets: { a: 1 }, monitors: [{ id: "m" }], sources: [{ id: "s" }], items });

test("keeps the newest News and Video, in order, and leaves Social out of the default list", () => {
  const recent = buildRecent(output([item(1), item(2, "social"), item(3, "video"), item(4)]), 2);
  assert.deepEqual(recent.items.map((i) => i.id), ["i1", "i3"]);
});

test("is marked as a preview and says how many mentions the full file holds", () => {
  const recent = buildRecent(output([item(1), item(2), item(3)]), 2);
  assert.equal(recent.preview, true);
  assert.equal(recent.totalItems, 3);
});

test("keeps the monitors, sources, facets and date the page needs to draw itself", () => {
  const recent = buildRecent(output([item(1)]));
  assert.deepEqual(recent.monitors, [{ id: "m" }]);
  assert.deepEqual(recent.sources, [{ id: "s" }]);
  assert.deepEqual(recent.facets, { a: 1 });
  assert.equal(recent.generatedAt, "2026-11-03T00:00:00.000Z");
});

test("a batch is 100 by default and never more than there are", () => {
  assert.equal(PREVIEW_ITEMS, 100);
  assert.equal(buildRecent(output(Array.from({ length: 250 }, (_, n) => item(n)))).items.length, 100);
  assert.equal(buildRecent(output([item(1)])).items.length, 1);
});
