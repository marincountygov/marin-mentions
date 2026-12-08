"use strict";

// Run with: npm test
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { buildFeeds } = require("../build/feeds.js");

test("the main feed matches Latest (no Social), and the Social feed still has Social", () => {
  const item = (id, sourceType) => ({ id, sourceType, sourceId: "s", source: "S", title: id, text: "", url: `https://example.com/${id}`, publishedAt: "2026-12-08T12:00:00.000Z", matchedMonitors: [] });
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "feeds-"));
  buildFeeds({ items: [item("story-a", "news"), item("clip-b", "video"), item("post-c", "social")], monitors: [], officialSourceIds: new Set(), outDir });
  const read = (name) => fs.readFileSync(path.join(outDir, name), "utf8");
  const all = read("all.xml");
  assert.ok(all.includes("story-a") && all.includes("clip-b") && !all.includes("post-c"));
  assert.ok(read("type-social.xml").includes("post-c"));
});
