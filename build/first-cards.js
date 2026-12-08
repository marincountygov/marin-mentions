"use strict";

// Puts the newest mentions into the deployed index.html. The page used to draw its first cards only after a several-megabyte
// data file had downloaded, which PageSpeed counted as the time to the first content. With the cards in the page they show as soon
// as the page and its styles have loaded, and again without any script. The page replaces them with the full list when data.json
// arrives (assets/app.js), so this is a first view, never a second source of truth.
//
// The cards are drawn by assets/card.js, the same function the page uses.

const { createCardRenderer } = require("../assets/card.js");

const FIRST_CARDS = 100;
// The page's default time range (filters.json), so the cards built in are the ones the page shows first.
const DEFAULT_WINDOW_MS = 24 * 60 * 60 * 1000;
const CARDS = /<!-- first-cards:start -->[\s\S]*?<!-- first-cards:end -->/;
const UPDATED = /<!-- first-updated:start -->[\s\S]*?<!-- first-updated:end -->/;
const NOTE = /<!-- first-note:start -->[\s\S]*?<!-- first-note:end -->/;

// The County is in California, and the build runs in UTC: the time on a card is Pacific. The page shows the visitor's own.
const pacific = { timeZone: "America/Los_Angeles" };
const formatTime = (date) => ({
  text: date.toLocaleString("en-US", { ...pacific, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }),
  title: date.toLocaleString("en-US", pacific),
});

/** `output` is the object written to data.json (items already newest first). Returns `html` with the cards and a note put in. */
function injectFirstCards(html, output, count = FIRST_CARDS) {
  if (!CARDS.test(html)) throw new Error("index.html has no first-cards markers");
  const monitors = new Map(output.monitors.map((monitor) => [monitor.id, monitor.name]));
  const renderCard = createCardRenderer({
    monitorName: (id) => monitors.get(id),
    clipOf: () => undefined,
    releaseOptionsFor: () => "",
    formatTime,
  });
  // The default list is the past 24 hours of News and Video; Social appears only when one of its sources is chosen.
  const since = new Date(output.generatedAt || Date.now()).getTime() - DEFAULT_WINDOW_MS;
  const shown = output.items.filter((item) => item.sourceType !== "social" && new Date(item.publishedAt).getTime() >= since);
  const items = shown.slice(0, count);
  const total = shown.length;
  const note = `Showing the newest ${items.length} mentions. Loading all ${total.toLocaleString("en-US")}…`;
  // The same words the page writes when data.json arrives (renderLastUpdated() in assets/app.js), so the line does not grow to two on a
  // phone and push the cards down.
  const built = new Date(output.generatedAt || Date.now());
  const updated = `Last updated: <time datetime="${built.toISOString()}">${formatTime(built).text}</time> (refreshes ~15 minutes)`;
  return html
    .replace(UPDATED, () => `<!-- first-updated:start -->${updated}<!-- first-updated:end -->`)
    .replace(CARDS, () => `<!-- first-cards:start -->${items.map(renderCard).join("")}<!-- first-cards:end -->`)
    .replace(NOTE, () => `<!-- first-note:start -->${note}<!-- first-note:end -->`);
}

module.exports = { injectFirstCards, FIRST_CARDS, DEFAULT_WINDOW_MS };
