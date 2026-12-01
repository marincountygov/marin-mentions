"use strict";

// data-recent.json: the newest mentions the page shows first, with the monitors, sources and facets the page needs to draw itself.
// data.json is several megabytes, so on a phone the first cards waited for all of it. The page draws this small file at once
// and swaps in data.json when it arrives. It is a preview of the default list (News and Video, newest first), not a second source
// of truth: a person cannot filter, count or chart from it, and the page says so until the full file is in.

const PREVIEW_ITEMS = 100;

/** `output` is the object written to data.json (items already newest first). The preview keeps its other fields as they are. */
function buildRecent(output, count = PREVIEW_ITEMS) {
  // The default list is "All", which is News and Video; Social appears only under its own tab.
  const items = output.items.filter((item) => item.sourceType !== "social").slice(0, count);
  return { ...output, items, preview: true, totalItems: output.items.length };
}

module.exports = { buildRecent, PREVIEW_ITEMS };
