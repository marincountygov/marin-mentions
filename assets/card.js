// What is on a mention's card, for the two places that draw one: the page (assets/app.js, from data.json) and the build
// (build/first-cards.js, which puts the first cards into the deployed page so they show before any script or data has loaded).
// The shell's marinCard draws it. Nothing here touches the page, so both can load this file.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("../vendor/marinos/card.js").marinCard);
  else root.MentionsCard = factory(root.marinCard);
})(typeof self !== "undefined" ? self : this, function (marinCard) {
  "use strict";

  function escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function truncate(text, max) {
    if (!text || text.length <= max) return text || "";
    return `${text.slice(0, max).trim()}…`;
  }

  /** Whether a story's text only says its headline again: the same words, or (Google News) the headline and the publisher's name. */
  function repeatsTitle(item) {
    const words = (value) => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
    const title = words(item.title);
    const text = words(item.text);
    return text === title || (item.sourceMethod === "google-news" && text.startsWith(title));
  }

  /**
   * Returns renderCard(item) for one place to draw cards. What differs between the page and the build comes in as options:
   *   clipOf(id)               the clip ({ releaseId }) for an item that is clipped, else undefined
   *   releasesFor(item, clip)  the choices ({ value, label, selected }) of a clipped item's Release menu. The menu of an item that is
   *                            not clipped is empty: every card holding all of the choices made the page too large to use.
   *   formatTime(date)         { text, title } for the small line (the page uses the visitor's time zone, the build Pacific time)
   */
  function createCardRenderer({ clipOf, releasesFor, formatTime }) {
    return function renderCard(item) {
      const date = new Date(item.publishedAt);
      const clip = clipOf(item.id);
      return marinCard({
        id: item.id,
        name: item.title || item.text?.slice(0, 120) || item.source,
        href: item.url,
        date: { datetime: date.toISOString(), ...formatTime(date) },
        detail: item.source,
        text: item.title && item.text && !repeatsTitle(item) ? truncate(item.text, 220) : "",
        select: { label: "Clip", checked: Boolean(clip) },
        choice: { label: "Release", hidden: !clip, options: [{ value: "", label: "None" }, ...(clip ? releasesFor(item, clip) : [])] },
      });
    };
  }

  return { createCardRenderer, escapeHtml, truncate };
});
