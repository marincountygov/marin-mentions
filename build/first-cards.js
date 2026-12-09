"use strict";

// Puts the newest mentions into the deployed index.html. The page used to draw its first cards only after a several-megabyte
// data file had downloaded, which PageSpeed counted as the time to the first content. With the cards in the page they show as soon
// as the page and its styles have loaded, and again without any script. The page replaces them with the full list when data.json
// arrives (assets/app.js), so this is a first view, never a second source of truth.
//
// assets/card.js, which the page uses too, says what is on each card.

const { createCardRenderer } = require("../assets/card.js");

const FIRST_CARDS = 100;
// The page's default time range (filters.json), so the cards built in are the ones the page shows first.
const DEFAULT_WINDOW_MS = 24 * 60 * 60 * 1000;
const CARDS = /<!-- first-cards:start -->[\s\S]*?<!-- first-cards:end -->/;
const RESULTS = /<!-- first-results:start -->[\s\S]*?<!-- first-results:end -->/;

// The County is in California, and the build runs in UTC: the time on a card is Pacific. The page shows the visitor's own.
const pacific = { timeZone: "America/Los_Angeles" };
const formatTime = (date) => ({
  text: date.toLocaleString("en-US", { ...pacific, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }),
  title: date.toLocaleString("en-US", pacific),
});

/** `output` is the object written to data.json (items already newest first). Returns `html` with the cards and the results line put in. */
function injectFirstCards(html, output, count = FIRST_CARDS) {
  if (!CARDS.test(html)) throw new Error("index.html has no first-cards markers");
  const renderCard = createCardRenderer({
    clipOf: () => undefined,
    releasesFor: () => [],
    formatTime,
  });
  // The default list is the past 24 hours of News and Video; Social appears only when one of its sources is chosen.
  const since = new Date(output.generatedAt || Date.now()).getTime() - DEFAULT_WINDOW_MS;
  const shown = output.items.filter((item) => item.sourceType !== "social" && new Date(item.publishedAt).getTime() >= since);
  const items = shown.slice(0, count);
  const total = shown.length;
  // The shell's <marin-results> with the time and the first batch, and the same words it draws from them, so the line shows with the
  // page and does not change height when the shell draws it.
  const built = new Date(output.generatedAt || Date.now());
  const results = `<marin-results id="results-line" for="#media-feed" updated="${built.toISOString()}" shown="${items.length}" total="${total}">`
    // audit-results: allow (the built page's copy of what <marin-results> draws, so it shows before any script)
    + `<p class="results-updated">Last updated: <time datetime="${built.toISOString()}">${formatTime(built).text}</time></p>`
    + `<p class="results-line" tabindex="-1">Showing ${items.length.toLocaleString("en-US")} of ${total.toLocaleString("en-US")} ${total === 1 ? "result" : "results"}. Loading the rest…</p>`
    + "</marin-results>";
  return html
    .replace(RESULTS, () => `<!-- first-results:start -->${results}<!-- first-results:end -->`)
    .replace(CARDS, () => `<!-- first-cards:start -->${items.map(renderCard).join("")}<!-- first-cards:end -->`);
}

module.exports = { injectFirstCards, FIRST_CARDS, DEFAULT_WINDOW_MS };
