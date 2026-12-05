// The mention card, drawn from one function in two places: the page (assets/app.js, from data.json) and the build
// (build/first-cards.js, which puts the first cards into the deployed page so they show before any script or data has loaded).
// Plain functions that return HTML text, with no access to the page, so both can load this file.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.MentionsCard = factory();
})(typeof self !== "undefined" ? self : this, function () {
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

  function faviconUrl(item) {
    try {
      const hostname = new URL(item.sourceUrl).hostname;
      return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(hostname)}&sz=32`;
    } catch {
      return null;
    }
  }

  function monitorBadges(matchedMonitorIds, monitorName) {
    if (!matchedMonitorIds?.length) return "";
    return `<div class="mm-terms">${matchedMonitorIds
      .map((id) => `<button type="button" class="mm-term mm-term--button" data-button-kind="content" data-filter-monitor="${escapeHtml(id)}">${escapeHtml(monitorName(id) || id)}</button>`)
      .join("")}</div>`;
  }

  /** The shell's card buttons (<marin-actions>): Copy the story and Share its link. assets/app.js gives Copy its words. */
  function copyButtons(item, heading) {
    return `<marin-actions context="card" actions="copy share" copy="text" item="${escapeHtml(heading)}" url="${escapeHtml(item.url)}" data-copy-item="${escapeHtml(item.id)}"></marin-actions>`;
  }

  /** Shown once a card is clipped — attributes it to the official County release it's reporting on. `options` is the
   * <option> list for a clipped item and empty otherwise: every card holding all of the choices made the page too large to use. */
  function releaseDropdown(item, heading, clip, options) {
    return (
      `<div class="mm-card__release"${clip ? "" : " hidden"}>` +
      `<label for="release-${escapeHtml(item.id)}">Release</label>` +
      // A screen reader's "list all form fields" navigation mode would
      // otherwise show many identically-labeled "Release" selects with
      // nothing to tell them apart, so extra context is added — but not via
      // aria-label: aria-label doesn't "supplement" a <label for>, it
      // replaces it outright in the accessible name (that's how a control
      // ends up with two competing label mechanisms — WAVE's "multiple form
      // labels"). aria-describedby is the correct tool here: it adds to the
      // accessible description without touching the name, so "Release"
      // (from the <label>) stays the name and the heading is appended as a
      // description instead.
      `<span class="visually-hidden" id="release-desc-${escapeHtml(item.id)}">for: ${escapeHtml(heading)}</span>` +
      `<select id="release-${escapeHtml(item.id)}" data-release-for="${escapeHtml(item.id)}" aria-describedby="release-desc-${escapeHtml(item.id)}">` +
      `<option value="">None</option>${options}</select>` +
      `</div>`
    );
  }

  /**
   * Returns renderCard(item) for one place to draw cards. What differs between the page and the build comes in as options:
   *   monitorName(id)          the name shown on a monitor's button
   *   clipOf(id)               the clip ({ releaseId }) for an item that is clipped, else undefined
   *   releaseOptionsFor(item, clip)  the <option> list for a clipped item
   *   formatTime(date)         { text, title } for the byline (the page uses the visitor's time zone, the build Pacific time)
   *   showImages()             whether a card draws its photo (not on a phone)
   *   reserveImageSpace        a card whose photo is not drawn keeps the room for it on wide screens (the build sets this)
   */
  function createCardRenderer({ monitorName, clipOf, releaseOptionsFor, formatTime, showImages, reserveImageSpace = false }) {
    return function renderCard(item) {
      const date = new Date(item.publishedAt);
      const heading = item.title || item.text?.slice(0, 120) || item.source;
      const showSeparateSnippet = item.title && item.text;
      const favicon = faviconUrl(item);
      const clip = clipOf(item.id);
      const drawImage = item.image && showImages();
      const time = formatTime(date);

      return (
        `<li class="app-card mm-card${item.image && !drawImage && reserveImageSpace ? " mm-card--image-space" : ""}">` +
        `<span class="mm-card__select">` +
        // Includes the heading, not just "Clip this mention" — the checkbox
        // comes before the heading in reading order, so a generic label
        // would announce identically for every card with no way to tell
        // which story it's for without navigating past it first.
        `<label class="visually-hidden" for="clip-${escapeHtml(item.id)}">Clip: ${escapeHtml(heading)}</label>` +
        `<input type="checkbox" id="clip-${escapeHtml(item.id)}" data-clip-id="${escapeHtml(item.id)}"${clip ? " checked" : ""}>` +
        `</span>` +
        (drawImage ? `<img class="mm-card__image" src="${escapeHtml(item.image)}" alt="" loading="lazy">` : "") +
        `<div class="mm-card__body">` +
        `<h3 class="mm-card__title">` +
        `<a href="${escapeHtml(item.url)}">${escapeHtml(heading)}</a></h3>` +
        `<p class="mm-card__byline">` +
        `<time datetime="${date.toISOString()}" title="${escapeHtml(time.title)}">${escapeHtml(time.text)}</time>` +
        ` — ` +
        (favicon ? `<img class="mm-card__favicon" src="${escapeHtml(favicon)}" alt="" loading="lazy">` : "") +
        `<span class="mm-card__source">${
          item.sourceUrl
            ? `<a href="${escapeHtml(item.sourceUrl)}">${escapeHtml(item.source)}</a>`
            : escapeHtml(item.source)
        }</span>` +
        `</p>` +
        (showSeparateSnippet ? `<p class="mm-card__text">${escapeHtml(truncate(item.text, 220))}</p>` : "") +
        monitorBadges(item.matchedMonitors, monitorName) +
        copyButtons(item, heading) +
        releaseDropdown(item, heading, clip, clip ? releaseOptionsFor(item, clip) : "") +
        `</div>` +
        `</li>`
      );
    };
  }

  return { createCardRenderer, escapeHtml, truncate, faviconUrl };
});
