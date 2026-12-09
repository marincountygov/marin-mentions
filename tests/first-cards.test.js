"use strict";

// Run with: npm test
const test = require("node:test");
const assert = require("node:assert/strict");
const { injectFirstCards, FIRST_CARDS } = require("../build/first-cards.js");

const item = (n, over = {}) => ({
  id: `i${n}`, platform: "rss", source: "Marin IJ", sourceId: "marin-ij", sourceType: "news", title: `Story ${n}`, text: `Text ${n}`,
  url: `https://example.com/${n}`, sourceUrl: "https://example.com/", publishedAt: "2026-11-03T18:05:00.000Z", matchedMonitors: ["fire"], ...over,
});
const output = (items) => ({ generatedAt: "2026-11-04T00:00:00.000Z", monitors: [{ id: "fire", name: "Fire" }], items });
const PAGE = '<!-- first-results:start --><marin-results id="results-line" for="#media-feed"><p class="results-line">Loading</p></marin-results><!-- first-results:end --><ul><!-- first-cards:start --><!-- first-cards:end --></ul>';

test("puts the newest News and Video into the page, in order, and leaves Social out of the default list", () => {
  const html = injectFirstCards(PAGE, output([item(1), item(2, { sourceType: "social" }), item(3, { sourceType: "video" }), item(4)]), 2);
  assert.equal((html.match(/<li class="app-card" data-card/g) || []).length, 2);
  assert.ok(html.indexOf("Story 1") < html.indexOf("Story 3"));
  assert.ok(!html.includes("Story 2") && !html.includes("Story 4"));
});

test("the results line says how many are loading, with the count of what the default list holds", () => {
  const html = injectFirstCards(PAGE, output([item(1), item(2), item(3, { sourceType: "social" })]), 1);
  assert.ok(html.includes('shown="1" total="2"'), html);
  assert.ok(html.includes("Showing 1 of 2 results. Loading the rest…"), html);
});

test("the results line says when the list was built, in Pacific time, in place of the loading words", () => {
  const html = injectFirstCards(PAGE, output([item(1)]));
  assert.ok(html.includes('updated="2026-11-04T00:00:00.000Z"'), html);
  assert.ok(html.includes('<p class="results-updated">Last updated: <time datetime="2026-11-04T00:00:00.000Z">Nov 3, 4:00 PM</time></p>'), html);
  assert.ok(!html.includes(">Loading<") && !html.includes("refreshes"));
});

test("a card carries what the page's own card does: the clip box, the title link, the source, the buttons and the Release menu, and no subject buttons", () => {
  const html = injectFirstCards(PAGE, output([item(1)]));
  for (const part of ['data-card-select="i1"', 'aria-label="Clip: Story 1"', '<h3 class="app-card__title"><a href="https://example.com/1"', "</time> — Marin IJ</p>", 'actions="copy share"', 'class="app-card__choice" hidden']) {
    assert.ok(html.includes(part), `missing ${part}`);
  }
  assert.ok(!html.includes(">Fire<"));
});

test("the time is Pacific time, whatever zone the build runs in", () => {
  const html = injectFirstCards(PAGE, output([item(1)]));
  assert.ok(html.includes(">Nov 3, 10:05 AM</time>"), html);
});

test("a card has no photo and no site icon", () => {
  const html = injectFirstCards(PAGE, output([item(1, { image: "https://example.com/p.jpg" })]));
  assert.ok(!html.includes("<img"));
});

test("text that only repeats the headline is left out", () => {
  const card = (over) => injectFirstCards(PAGE, output([item(1, { title: "Road reopens", ...over })]));
  assert.ok(!card({ text: "Road reopens!" }).includes("app-card__text"));
  assert.ok(!card({ text: "Road reopens Patch", sourceMethod: "google-news" }).includes("app-card__text"));
  assert.ok(card({ text: "Road reopens after a week of repairs." }).includes("app-card__text"));
});

test("text from a feed is escaped", () => {
  const html = injectFirstCards(PAGE, output([item(1, { title: "<script>alert(1)</script>" })]));
  assert.ok(!html.includes("<script>alert") && html.includes("&lt;script&gt;"));
});

test("running it again replaces the cards instead of adding to them, and the default is 100", () => {
  const once = injectFirstCards(PAGE, output([item(1), item(2)]));
  const twice = injectFirstCards(once, output([item(3)]));
  assert.ok(!twice.includes("Story 1") && twice.includes("Story 3"));
  assert.equal(FIRST_CARDS, 100);
});

test("only mentions from the past 24 hours, the page's default time range, go into the page", () => {
  const html = injectFirstCards(PAGE, output([item(1), item(2, { publishedAt: "2026-11-02T18:05:00.000Z" })]));
  assert.ok(html.includes("Story 1") && !html.includes("Story 2"));
  assert.ok(html.includes("Showing 1 of 1 result."), html);
});

test("the card has no type badge at the top", () => {
  const html = injectFirstCards(PAGE, output([item(1)]));
  assert.ok(!html.includes("app-badge"));
});

test("a page without the markers is an error, not a silent skip", () => {
  assert.throws(() => injectFirstCards("<ul></ul>", output([item(1)])), /markers/);
});
