// The mention card, drawn from one function in two places: the page (assets/app.js, from data.json) and the build
// (build/first-cards.js, which puts the first cards into the deployed page so they show before any script or data has loaded).
// Plain functions that return HTML text, with no access to the page, so both can load this file.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.MentionsCard = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const PLATFORM_LABELS = {
    rss: "News",
    "google-news": "News",
    youtube: "YouTube",
    bluesky: "Bluesky",
    reddit: "Reddit",
    nextdoor: "Nextdoor",
  };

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

  function copyButtons(item, heading) {
    return (
      `<div class="mm-card__copy-actions"><div class="action-group" role="group" aria-label="Actions: ${escapeHtml(heading)}">` +
      // data-copy-item (not data-copy-value/data-copy-html) — this button
      // is wired up by its own dedicated listener (assets/app.js), via
      // copyItemContentsToClipboard(), so it can drive its own checkmark and
      // fall back to the manual-copy box. It copies through the shell's
      // marinCopyRich, which keeps the article title's link.
      `<button type="button" class="copy-button" data-copy-item="${escapeHtml(item.id)}" aria-label="Copy article: ${escapeHtml(heading)}">` +
      `<svg class="copy-icon" aria-hidden="true" viewBox="0 0 24 24"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>` +
      `<svg class="copy-check-icon" aria-hidden="true" viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5"/></svg>` +
      `</button>` +
      `<button type="button" class="copy-button" data-copy-value="${escapeHtml(item.url)}" data-copy-announce="Copied link to clipboard." aria-label="Copy link to: ${escapeHtml(heading)}">` +
      `<svg class="copy-icon" aria-hidden="true" viewBox="0 0 24 24"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>` +
      `<svg class="copy-check-icon" aria-hidden="true" viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5"/></svg>` +
      `</button>` +
      `</div></div>`
    );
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
        `<div class="mm-card__meta">` +
        `<span class="app-badge">${escapeHtml(PLATFORM_LABELS[item.platform] || item.platform)}</span>` +
        `</div>` +
        `<h3 class="mm-card__title">` +
        `<a href="${escapeHtml(item.url)}" target="_blank" rel="noreferrer">${escapeHtml(heading)}</a></h3>` +
        `<p class="mm-card__byline">` +
        `<time datetime="${date.toISOString()}" title="${escapeHtml(time.title)}">${escapeHtml(time.text)}</time>` +
        ` — ` +
        (favicon ? `<img class="mm-card__favicon" src="${escapeHtml(favicon)}" alt="" loading="lazy">` : "") +
        `<span class="mm-card__source">${
          item.sourceUrl
            ? `<a href="${escapeHtml(item.sourceUrl)}" target="_blank" rel="noreferrer">${escapeHtml(item.source)}</a>`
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

  return { createCardRenderer, PLATFORM_LABELS, escapeHtml, truncate, faviconUrl };
});
