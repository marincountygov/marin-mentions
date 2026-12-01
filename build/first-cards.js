"use strict";

// Puts the newest mentions into the deployed index.html. The page used to draw its first cards only after a several-megabyte
// data file had downloaded, which PageSpeed counted as the time to the first content. With the cards in the page they show as soon
// as the page and its styles have loaded, and again without any script. The page replaces them with the full list when data.json
// arrives (assets/app.js), so this is a first view, never a second source of truth.
//
// The cards are drawn by assets/card.js, the same function the page uses.

const { createCardRenderer } = require("../assets/card.js");

const FIRST_CARDS = 100;
const CARDS = /<!-- first-cards:start -->[\s\S]*?<!-- first-cards:end -->/;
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
    showImages: () => false,
    reserveImageSpace: true,
  });
  // The default list is "All", which is News and Video; Social appears only under its own tab.
  const items = output.items.filter((item) => item.sourceType !== "social").slice(0, count);
  const total = output.items.filter((item) => item.sourceType !== "social").length;
  const note = `Showing the newest ${items.length} mentions. Loading all ${total.toLocaleString("en-US")}…`;
  return html
    .replace(CARDS, () => `<!-- first-cards:start -->${items.map(renderCard).join("")}<!-- first-cards:end -->`)
    .replace(NOTE, () => `<!-- first-note:start -->${note}<!-- first-note:end -->`);
}

module.exports = { injectFirstCards, FIRST_CARDS };
