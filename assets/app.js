// App-specific behavior only. Standard menu, dialog, and navigation behavior
// already come from vendor/marinos/marinos.js — do not reimplement them here.

document.addEventListener("DOMContentLoaded", () => {
  const DEFAULT_TIME = "24h"; // the default in filters.json
  const state = {
    data: null,
    search: "",
    selectedMonitors: new Set(),
    // Individual sources selected in the Console's own sidebar filter
    // (distinct from selectedSources below, which filters the /sources
    // admin table).
    selectedFeedSources: new Set(),
    // Stats view: the Stats tab swaps the mention list for the charts in place.
    statsView: false,
    // Reports view: the report builder, the Reports tab. Like Stats it
    // replaces the mention list in place, and the sidebar filters choose its coverage.
    reportsView: false,
    focusReports: false,
    // True while only the newest mentions built into the page are on screen and data.json is still on its way.
    preview: false,
    time: DEFAULT_TIME,
    selectedSources: new Set(),
    sourceSortKey: "name",
    sourceSortDirection: "ascending",
    // The list is drawn a batch at a time (PAGE); shownFor is the choice of filters the count belongs to.
    shown: 0,
    shownFor: "",
    // Clippings: itemId -> { releaseId: string | null }. Session-only, like
    // every other piece of state here — resets on reload.
    clippedItems: new Map(),
    // How Copy orders the list: "news" (News + releases) or "releases" (Releases + news).
    copyOrder: "news",
    // Source ids with official: true in sources.yaml (the County's own
    // first-party channels) — derived from data.json each load, not
    // hardcoded. See computeOfficialSourceIds().
    officialSourceIds: new Set(),
    // Items from the County's own first-party sources within the past 60
    // days — the Release dropdown's options. Computed once when data
    // loads, not per-render.
    releases: [],
    // Stats charts, kept around so a filter change/data refresh updates
    // them in place instead of stacking a new chart on the canvas.
    statsCharts: { timeline: null, sources: null, monitors: null, authors: null, socialAccounts: null, places: null },
  };

  const elements = {
    tabRows: document.querySelectorAll(".mm-tabs"),
    sort: document.querySelector("#list-sort"),
    reportsPanel: document.querySelector("#reports-panel"),
    statsGrid: document.querySelector("#stats-grid"),
    statsKpis: document.querySelector("#stats-kpis"),
    statsKpiArticles: document.querySelector("#stats-kpi-articles"),
    statsKpiSources: document.querySelector("#stats-kpi-sources"),
    statsKpiSocial: document.querySelector("#stats-kpi-social"),
    statsTrendingWrap: document.querySelector("#stats-trending-wrap"),
    filtersForm: document.querySelector("#filters"),
    // The two filter columns are drawn by the shell from filters.json and filters-sources.json.
    column: document.querySelector('[data-filter-column][data-filter-name="latest"]'),
    sourcesColumn: document.querySelector('[data-filter-column][data-filter-name="sources"]'),
    lastUpdated: document.querySelector("#last-updated"),
    activeFilters: document.querySelector("#active-filters"),
    feed: document.querySelector("#media-feed"),
    selectAllCheckbox: document.querySelector("#select-all-checkbox"),
    selectAllField: document.querySelector("#select-all-field"),
    copySettings: document.querySelector("#copy-settings"),
    moreRow: document.querySelector("#more-row"),
    moreButton: document.querySelector("#more-button"),
    moreLabel: document.querySelector("#more-label"), // the words only: writing the button's text would remove its icon
    statusMessage: document.querySelector("#app-status-message"),
    sourcesWrap: document.querySelector("#sources-table-wrap"),
    monitorsList: document.querySelector("#monitors-list"),
    statsTimelineCanvas: document.querySelector("#stats-timeline-chart"),
    statsSourcesCanvas: document.querySelector("#stats-sources-chart"),
    statsMonitorsCanvas: document.querySelector("#stats-monitors-chart"),
    statsAuthorsCanvas: document.querySelector("#stats-authors-chart"),
    statsSocialCanvas: document.querySelector("#stats-social-chart"),
    statsPlacesCanvas: document.querySelector("#stats-places-chart"),
  };

  const TIME_WINDOWS_MS = {
    "1h": 60 * 60 * 1000,
    "24h": 24 * 60 * 60 * 1000,
    "3d": 3 * 24 * 60 * 60 * 1000,
    "7d": 7 * 24 * 60 * 60 * 1000,
    "30d": 30 * 24 * 60 * 60 * 1000,
    "60d": 60 * 24 * 60 * 60 * 1000,
    all: null,
  };

  const { escapeHtml, truncate } = window.MentionsCard; // the card and its small helpers are shared with the build (assets/card.js)

  const SOURCE_TYPE_LABELS = {
    rss: "RSS",
    "google-news": "Google News",
    youtube: "YouTube (search)",
    "youtube-rss": "YouTube (channel)",
    bluesky: "Bluesky",
    "bluesky-author": "Bluesky (official account)",
    nextdoor: "Nextdoor",
  };

  // Maps a source's connector type (config-level) to the same News/Video/
  // Social buckets a matched item's own sourceType ends up in (see
  // build/normalize.js's SOURCE_TYPE_BY_METHOD) — used to group the
  // Console's source-filter sidebar by content type.
  const CONTENT_TYPE_BY_CONNECTOR_TYPE = {
    rss: "news",
    "google-news": "news",
    youtube: "video",
    "youtube-rss": "video",
    bluesky: "social",
    "bluesky-author": "social",
    nextdoor: "social",
  };
  const CONTENT_TYPE_GROUP_LABELS = { news: "News", video: "Video", social: "Social", official: "Official" };
  const CONTENT_TYPE_GROUP_ORDER = ["news", "video", "social", "official"];

  function announce(message) {
    if (elements.statusMessage) elements.statusMessage.textContent = message;
  }

  // Chart.js and the report builder are used only on Stats and Reports, so they are fetched when one of
  // those first opens, not with the page: on a slow phone their 95 KB held back data.json.
  const scriptLoads = new Map();
  function loadScript(src) {
    if (!scriptLoads.has(src)) {
      scriptLoads.set(src, new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = src;
        script.onload = resolve;
        script.onerror = () => { scriptLoads.delete(src); reject(new Error(`${src} did not load.`)); };
        document.head.append(script);
      }));
    }
    return scriptLoads.get(src);
  }

  function loadViewLibraries() {
    if (state.statsView && typeof Chart === "undefined") {
      loadScript("vendor/chart.min.js")
        .then(() => { if (state.data) renderStats(state.data.items.filter((item) => passesFilters(item, { includeSocial: true }))); })
        .catch(() => announce("The charts did not load. Try refreshing the page."));
    }
    if (state.reportsView && !window.ReportsUI) {
      // ui.js needs core.js and render.js when it runs, so they load in order.
      ["assets/reports/core.js", "assets/reports/render.js", "assets/reports/ui.js"]
        .reduce((ready, src) => ready.then(() => loadScript(src)), Promise.resolve())
        .then(() => {
          if (!state.data) return; // loadData() starts the builder once the data is in
          window.ReportsUI?.init(reportsHost);
          window.ReportsUI?.refresh();
          if (state.focusReports) window.ReportsUI?.focusStart();
          state.focusReports = false;
        })
        .catch(() => announce("The report builder did not load. Try refreshing the page."));
    }
  }

  // Shareable filtered views: current filter state lives in the query
  // string (independent of the #latest/#sources/#monitors hash routing),
  // so copying the address bar reproduces the same view for whoever opens
  // it. Only include a param when it differs from the default, so a link
  // with nothing special selected has no query string at all.
  function syncUrlFromState() {
    // The search, monitors, sources and time belong to the filter column, which keeps them in the address itself.
    // The app keeps the view, and leaves every other parameter as it found it.
    const params = new URLSearchParams(window.location.search);
    params.delete("view");
    if (state.statsView) params.set("view", "stats");
    if (state.reportsView) params.set("view", "reports");

    const query = params.toString();
    const url = `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`;
    window.history.replaceState(null, "", url);

    updateRssFeedLink();
  }

  /** RSS feeds are static files built at fetch time (build/feeds.js) —
   * time isn't one of the axes they're built for, since "past 24 hours"
   * has no fixed meaning to a feed a reader polls later, so it's ignored
   * here on purpose, not an oversight. Exactly one monitor selected, with
   * no other narrowing filter, maps to that monitor's feed; nothing selected
   * maps to the combined feed. Anything else (search text, a source filter,
   * or more than one monitor) has no matching file, so the link is left out rather than
   * pointing at a feed that doesn't actually match what's on screen. */
  function updateRssFeedLink() {
    const monitorCount = state.selectedMonitors.size;
    let href = "";
    if (state.search || state.selectedFeedSources.size > 0 || monitorCount > 1) {
      href = "";
    } else if (monitorCount === 1) {
      href = `feeds/monitor-${encodeURIComponent(Array.from(state.selectedMonitors)[0])}.xml`;
    } else {
      href = "feeds/all.xml";
    }
    state.rssHref = href;
    updateActions();
  }

  /** Copy, Download, Share, Bookmark, Print and RSS are the shell's buttons (<marin-actions id="list-actions">). This gives them
   * what they hold for the view that is open; the shell says what happened. */
  function updateActions() {
    const group = document.getElementById("list-actions");
    if (!group) return;
    if (!window.marinActions) { document.addEventListener("DOMContentLoaded", updateActions, { once: true }); return; }
    if (state.statsView) {
      window.marinActions(group, { actions: ["copy", "share", "bookmark", "print"], copy: ["text"], feed: "",
        formats: { text: () => buildStatsSummaryText(), html: () => buildStatsSummaryHtml() } });
    } else if (state.reportsView) {
      window.marinActions(group, { actions: ["share", "bookmark", "print"], feed: "" });
    } else {
      window.marinActions(group, { actions: ["copy", "download", "share", "bookmark", "print", "rss"], copy: ["text", "html", "markdown"],
        download: ["csv"], feed: state.rssHref || "", fileName: `Marin Mentions - ${filenameDate()}`, formats: LIST_FORMATS });
    }
  }



  // Runs once, right after data.json loads (needs state.data.monitors/
  // sources to validate IDs against) and before the first render — so
  // opening a shared link reproduces its filters immediately, not after
  // an extra click.
  function applyStateFromUrl() {
    const params = new URLSearchParams(window.location.search);

    if (params.get("view") === "stats") state.statsView = true;
    if (params.get("view") === "reports") state.reportsView = true;
  }

  // What the Reports builder (assets/reports/ui.js) may ask of this app. It never touches
  // `state` directly, so the two stay separate.
  const reportsHost = {
    announce,
    filterSummary: () => describeReportFilters(),
    // The Stats tab's numbers for the report dates and the sidebar filters (not the Time filter).
    stats: (period) => {
      const Core = window.ReportsCore;
      const items = (state.data?.items || [])
        .filter((item) => passesFilters(item, { includeSocial: true, skipTime: true }))
        .filter((item) => Core.inPeriod(Core.pacificDate(item.publishedAt), period));
      const named = (entries) => entries.map(([key, value]) => [key, value]);
      const days = [];
      for (let day = period.start; day <= period.end && days.length < 400; day = Core.addDays(day, 1)) days.push(day);
      const weekly = days.length > 14;
      const buckets = new Map();
      days.forEach((day, i) => buckets.set(weekly ? days[i - (i % 7)] : day, 0));
      items.forEach((item) => {
        const index = days.indexOf(Core.pacificDate(item.publishedAt));
        if (index < 0) return;
        const key = weekly ? days[index - (index % 7)] : days[index];
        buckets.set(key, (buckets.get(key) || 0) + 1);
      });
      const placeIds = new Set((state.data?.monitors || []).filter((m) => m.place).map((m) => m.id));
      const authors = (type) => topCounts(items.filter((i) => i.sourceType === type && i.author && i.author.trim()).map((i) => i.author));
      return {
        basis: `Mentions from ${Core.formatDate(period.start)} to ${Core.formatDate(period.end)} · ${describeReportFilters()}`,
        totals: {
          mentions: items.length,
          sources: new Set(items.map((i) => i.sourceId)).size,
          social: items.filter((i) => i.sourceType === "social").length,
        },
        tables: {
          timeline: [...buckets.entries()].map(([day, n]) => [(weekly ? "Week of " : "") + Core.formatDate(day), n]),
          monitors: named(topCounts(items.flatMap(relevantMonitorIdsFor))).map(([id, n]) => [monitorNameFor(id), n]),
          sources: topCounts(items.filter((i) => i.sourceType === "news" && !state.officialSourceIds.has(i.sourceId)).map((i) => i.source)),
          authors: authors("news"),
          social: authors("social"),
          places: topCounts(items.flatMap((i) => i.matchedMonitors.filter((id) => placeIds.has(id)))).map(([id, n]) => [monitorNameFor(id), n]),
        },
      };
    },
    monitorNames: () => Object.fromEntries((state.data?.monitors || []).map((m) => [m.id, m.name])),
    // Items that pass the sidebar filters (monitors, sources, search), ignoring the Time filter
    // and the content type, and whose Pacific-time day falls in the report period.
    // County's own items are listed separately as releases.
    candidates: (period, type = "news-video") =>
      (state.data?.items || [])
        .filter((item) => !state.officialSourceIds.has(item.sourceId))
        .filter((item) => (type === "all" ? true : type === "news-video" ? item.sourceType !== "social" : item.sourceType === type))
        .filter((item) => passesFilters(item, { includeSocial: true, skipTime: true }))
        .filter((item) => window.ReportsCore.inPeriod(window.ReportsCore.pacificDate(item.publishedAt), period))
        .sort((a, b) => new Date(b.publishedAt) - new Date(a.publishedAt)),
    releases: (period) =>
      (state.data?.items || [])
        .filter((item) => state.officialSourceIds.has(item.sourceId) && item.sourceType === "news")
        .filter((item) => window.ReportsCore.inPeriod(window.ReportsCore.pacificDate(item.publishedAt), period))
        .sort((a, b) => new Date(b.publishedAt) - new Date(a.publishedAt)),
    // The items selected with the checkboxes in the list, with the release each was matched to.
    clipped: () =>
      Array.from(state.clippedItems.entries())
        .map(([id, clip]) => ({
          item: state.data.items.find((item) => item.id === id),
          release: clip.releaseId ? state.data.items.find((item) => item.id === clip.releaseId) || null : null,
        }))
        .filter((entry) => entry.item),
  };

  // The deployed page already holds the newest 100 mentions (build/first-cards.js writes them into #media-feed), so the first
  // screen shows before any script or data has loaded. They are the default list: a link with filters or another tab cannot use
  // them and clears them at once. Until data.json is in, what needs every mention (filters, counts, Select all, Copy, tabs,
  // charts) waits, dimmed and not reachable, so nothing can be answered from part of the data.
  function canKeepFirstCards() {
    return !window.location.search && (!window.location.hash || window.location.hash === "#latest");
  }

  const PREVIEW_HOLD = "#filters .search-side, .mm-tabs, #results-toolbar, #select-all-field";
  let previewDimmer = null;
  function holdForPreview(on) {
    state.preview = on;
    clearTimeout(previewDimmer);
    document.querySelectorAll(PREVIEW_HOLD).forEach((node) => {
      node.inert = on;
      if (!on) node.classList.remove("mm-preview-held");
    });
    // Dimmed only if the full file takes a moment, so a fast connection does not flicker.
    if (on) previewDimmer = setTimeout(() => document.querySelectorAll(PREVIEW_HOLD).forEach((node) => node.classList.add("mm-preview-held")), 400);
  }

  function holdFirstCards() {
    if (!elements.feed?.querySelector("li")) return; // the page was not built with them (npm run dev)
    if (canKeepFirstCards()) {
      holdForPreview(true);
      updateRssFeedLink(); // every toolbar button now, held: three more when data.json arrives wrap the row on a phone and push the cards down
    } else elements.feed.replaceChildren();
  }

  async function loadData({ isRefresh = false } = {}) {
    announce(isRefresh ? "Refreshing…" : "Loading Marin Mentions…");
    try {
      const response = await fetch(`data.json?t=${Date.now()}`);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      state.data = await response.json();
      state.officialSourceIds = computeOfficialSourceIds();
      state.releases = computeReleases();
      if (!isRefresh) applyStateFromUrl();
      updateRssFeedLink();
      await renderAll();
      holdForPreview(false);
      window.ReportsUI?.init(reportsHost);
      window.ReportsUI?.refresh();
      announce(isRefresh ? "Refreshed." : "Loaded.");
    } catch (error) {
      console.error(error);
      announce("Could not load media monitor data. Try refreshing the page.");
      if (elements.feed) {
        elements.feed.innerHTML = `<li class="app-card"><p class="app-error">Could not load data.json (${escapeHtml(error.message)}).</p><p class="app-help-text">If you're developing locally, run <code>npm run dev</code> and serve this folder — don't open index.html directly.</p></li>`;
      }
    }
  }

  /** Lets the browser answer a tap or scroll before the next piece of work. */
  const pause = () => new Promise((resolve) => setTimeout(resolve));

  // Drawn in steps with a pause between: in one go it blocks a slow phone for half a second.
  async function renderAll() {
    await pause(); // after data.json is read, itself a long piece of work
    renderLastUpdated();
    // The filter column is drawn once its own file has loaded, which can be before or after data.json arrives.
    if (elements.column?.setOptions) offerFilterOptions();
    else whenReady(elements.column, () => { offerFilterOptions(); renderFeed(); });
    await pause();
    renderFeed(); // also renders Stats when it is open, from the same filtered item list
    undrawnTabs.add("sources").add("monitors");
    drawOpenTab();
  }

  // The Sources and Subjects tabs are over half of the page's elements, so each is drawn when it is open, not with the list.
  const undrawnTabs = new Set();
  function drawOpenTab() {
    const tab = window.location.hash.slice(1);
    if (!state.data || !undrawnTabs.delete(tab)) return;
    if (tab === "sources") renderSourcesTable();
    else renderMonitorsList();
  }

  function renderLastUpdated() {
    if (!state.data || !elements.lastUpdated) return;
    const date = new Date(state.data.generatedAt);
    elements.lastUpdated.innerHTML =
      `Last updated: <time datetime="${date.toISOString()}">${escapeHtml(
        date.toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })
      )}</time>` + ` (refreshes ~15 minutes)`;
  }

  /** Group a list by a key function, preserving first-seen group order. */
  function groupBy(list, keyFn) {
    const groups = new Map();
    list.forEach((item) => {
      const key = keyFn(item);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(item);
    });
    return groups;
  }

  function byName(a, b) {
    return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
  }

  /** groupBy()'s Map, as [groupKey, groupLabel, items] entries — items
   * within each group always sorted alphabetically by name. Groups sort by
   * `order` (an array of raw keys, not labels) when given; any group not
   * listed in it falls back to alphabetical-by-label and sorts after every
   * explicitly ordered one. With no `order`, every group sorts
   * alphabetically by label, same as before. */
  function sortedGroupEntries(groups, labelFn = (key) => key, order = null) {
    const entries = Array.from(groups.entries()).map(([key, items]) => [key, labelFn(key), [...items].sort(byName)]);
    if (!order) {
      return entries.sort((a, b) => a[1].localeCompare(b[1], undefined, { numeric: true, sensitivity: "base" }));
    }
    return entries.sort((a, b) => {
      const indexA = order.indexOf(a[0]);
      const indexB = order.indexOf(b[0]);
      if (indexA === -1 && indexB === -1) return a[1].localeCompare(b[1], undefined, { numeric: true, sensitivity: "base" });
      if (indexA === -1) return 1;
      if (indexB === -1) return -1;
      return indexA - indexB;
    });
  }

  /** The facets the filter shows, in order (Place, Organization, Person ...), each with its monitors. A facet is the
   * schema type a monitor is about; marin-data names them and the build passes them in data.json. A monitor with no
   * facet goes under "Other". */
  function monitorFacets() {
    const monitors = state.data.monitors || [];
    const facets = (state.data.facets || []).map((facet) => ({ ...facet }));
    const known = new Set(facets.map((facet) => facet.key));
    if (monitors.some((m) => !known.has(m.facet))) facets.push({ key: "other", label: "Other", groups: [] });
    const keyOf = (m) => (known.has(m.facet) ? m.facet : "other");
    return facets.map((facet) => ({ ...facet, members: monitors.filter((m) => keyOf(m) === facet.key) })).filter((facet) => facet.members.length);
  }

  /** A facet's groups (Districts, Cities and towns ...) in marin-data's order, each with the monitors listed under
   * it. A monitor that has a parent (a division) is listed under its parent, so its own group stays empty. */
  function facetGroups(facet) {
    const ids = new Set(facet.members.map((m) => m.id));
    const children = new Map();
    facet.members.forEach((m) => {
      if (m.parent && ids.has(m.parent)) {
        if (!children.has(m.parent)) children.set(m.parent, []);
        children.get(m.parent).push(m);
      }
    });
    children.forEach((list) => list.sort(byName));
    const top = facet.members.filter((m) => !(m.parent && ids.has(m.parent)));
    const byGroup = groupBy(top, (m) => m.group || "General");
    const names = [...facet.groups.filter((g) => byGroup.has(g)), ...[...byGroup.keys()].filter((g) => !facet.groups.includes(g)).sort()];
    const withKids = (m) => [m, ...(children.get(m.id) || [])];
    return {
      children,
      groups: names.map((name) => ({ name, monitors: [...byGroup.get(name)].sort(byName), ids: byGroup.get(name).flatMap(withKids).map((m) => m.id) })),
    };
  }

  // skipMonitor/skipPlatform let the facet-count logic ask "how many items
  // would match if every OTHER filter stayed as-is" for a given dimension,
  // instead of collapsing to whatever's currently selected in that facet.
  function passesFilters(
    item,
    { skipMonitor = false, skipFeedSource = false, includeSocial = false, skipTime = false, timeRange = null } = {}
  ) {
    // The search, Subjects and Sources belong to the filter column: filters.json names the item fields they look at
    // (title and text, matchedMonitors, sourceId). The time range, and leaving out Social, are this app's own, below.
    const leaveOut = [...(skipMonitor ? ["monitor"] : []), ...(skipFeedSource ? ["source"] : [])];
    if (elements.column?.matchesRecord && !elements.column.matchesRecord(item, { skip: leaveOut })) return false;
    return passesAppFilters(item, { includeSocial, skipTime, timeRange });
  }

  /** The filters this app applies itself, beside the column's: the time range, and Social only when asked for. */
  function passesAppFilters(item, { includeSocial = false, skipTime = false, timeRange = null } = {}) {
    // The list is News and Video. A Social mention (Bluesky, Nextdoor) shows only when its own source is chosen in the filter
    // column. Stats and Reports count every kind (includeSocial).
    if (!includeSocial && item.sourceType === "social" && !state.selectedFeedSources.has(item.sourceId)) return false;
    // timeRange overrides state.time entirely with an explicit [start, end]
    // window — used by Trending Topics to look at the period immediately
    // before the current one, which state.time's own "within the last N"
    // check (relative to right now) can't express.
    if (timeRange) {
      const publishedMs = new Date(item.publishedAt).getTime();
      if (publishedMs < timeRange.start || publishedMs > timeRange.end) return false;
    } else if (!skipTime && state.time !== "all") {
      const windowMs = TIME_WINDOWS_MS[state.time];
      if (Date.now() - new Date(item.publishedAt).getTime() > windowMs) return false;
    }
    return true;
  }

  function matchesFilters(item) {
    return passesFilters(item);
  }

  /** The choices the filter column offers for Subjects: each facet (Place, Organization, Person ...) is a group; a facet
   * with more than one group (Place: Districts, Cities and towns ...) nests them; a division is listed under its
   * department. The order is the data's own (facets, then marin-data's group order, then by name). */
  function monitorOptions() {
    const options = [];
    monitorFacets().forEach((facet) => {
      const { children, groups } = facetGroups(facet);
      groups.forEach((group) => {
        const path = groups.length === 1 ? [facet.label] : [facet.label, group.name];
        const add = (monitor, parent) => {
          options.push({ value: monitor.id, label: monitor.name, path, parent });
          (children.get(monitor.id) || []).forEach((kid) => add(kid, monitor.id));
        };
        group.monitors.forEach((monitor) => add(monitor, ""));
      });
    });
    return options;
  }

  /** The group a source is listed under in Sources: the County's own channels under Official, the rest by content type. */
  function sourceGroup(source) {
    return source.official ? "official" : CONTENT_TYPE_BY_CONNECTOR_TYPE[source.type] || "news";
  }

  /** The choices for Sources: News, Video, Social and Official, in this app's order. A source that
   * is switched off is still listed, and says so, so it stays reachable by keyboard like every other choice. */
  function feedSourceOptions() {
    const groups = groupBy(state.data.sources || [], sourceGroup);
    return sortedGroupEntries(groups, (key) => CONTENT_TYPE_GROUP_LABELS[key] || key, CONTENT_TYPE_GROUP_ORDER).flatMap(([, label, sources]) =>
      sources.map((source) => ({ value: source.id, label: source.enabled ? source.name : `${source.name} (disabled)`, path: [label] }))
    );
  }

  /** Hand the column its choices, then take back what the address already chose. Runs each time data.json loads. */
  function offerFilterOptions() {
    elements.column.setOptions("monitor", monitorOptions());
    elements.column.setOptions("source", feedSourceOptions());
    readColumn();
  }

  /** What the column holds becomes the app's own filter state. A "report" time range is only what the select shows
   * while the report builder is open; it is not a filter. */
  function readColumn() {
    const chosen = elements.column?.filterState;
    if (!chosen) return;
    state.search = chosen.search.trim();
    state.selectedMonitors = new Set(chosen.groups.monitor);
    state.selectedFeedSources = new Set(chosen.groups.source);
    if (chosen.groups.time !== "report") state.time = chosen.groups.time;
    updateRssFeedLink(); // the feed follows the filters, also the ones a link opens with
  }

  /** Runs once the column has been drawn: right away if it has, otherwise when it says it is ready. */
  function whenReady(column, callback) {
    if (!column) return;
    if (column.setOptions) callback();
    else column.addEventListener("marin-filter-ready", callback, { once: true });
  }

  /** The words for the Time choice now showing, for the line above the list. */
  function timeLabel() {
    const select = document.getElementById("latest-filter-panel-time");
    return Array.from(select?.options || []).find((option) => option.value === state.time)?.text;
  }

  function updateFacetCounts() {
    if (!state.data || !elements.column?.updateCounts) return;
    // The column counts each choice and each group's total: the items that would match, leaving out the choice's own
    // group. A subject's count is not limited to the sources checked right now (so unchecking a source never makes a
    // subject look like it has fewer matches than it does), hence skip. The time range and leaving out
    // Social are this app's own and apply to every count (extra).
    elements.column.updateCounts(state.data.items, {
      extra: (item) => passesAppFilters(item),
      skip: { monitor: ["source"] },
    });
    // Choosing a Social source is what shows its mentions, so the Sources counts include Social.
    const counts = {};
    const totals = {};
    const labels = new Map(state.data.sources.map((source) => [source.id, CONTENT_TYPE_GROUP_LABELS[sourceGroup(source)]]));
    labels.forEach((label) => { totals[label] = 0; });
    state.data.items.forEach((item) => {
      if (!passesFilters(item, { skipFeedSource: true, includeSocial: true })) return;
      counts[item.sourceId] = (counts[item.sourceId] || 0) + 1;
      if (labels.has(item.sourceId)) totals[labels.get(item.sourceId)] += 1;
    });
    elements.column.setCounts("source", counts);
    elements.column.setGroupCounts("source", totals);
  }

  // Derived from data.json's sources (official: true in sources.yaml) each
  // time data loads, not hardcoded — so a future change to which sources
  // are official (in config, not here) doesn't silently drift out of sync
  // with the code. Used by both computeReleases() (release attribution)
  // and renderStats() (excluding the County's own volume from Top Sources).
  function computeOfficialSourceIds() {
    if (!state.data) return new Set();
    return new Set(state.data.sources.filter((source) => source.official).map((source) => source.id));
  }

  // Attributable releases: the County's own first-party items (official:
  // true in sources.yaml), not third-party coverage of them. Computed once
  // per data load, not per-card — the list only changes when data.json does.
  function computeReleases() {
    if (!state.data) return [];
    const cutoff = Date.now() - TIME_WINDOWS_MS["60d"];
    return state.data.items
      .filter((it) => state.officialSourceIds.has(it.sourceId) && new Date(it.publishedAt).getTime() >= cutoff)
      .sort((a, b) => new Date(b.publishedAt) - new Date(a.publishedAt));
  }

  function formatReleaseDate(publishedAt) {
    return new Date(publishedAt).toLocaleDateString("en-US", { month: "2-digit", day: "2-digit", year: "numeric" });
  }

  function releaseOptions(itemId, releaseId) {
    return state.releases
      .filter((release) => release.id !== itemId) // don't let a release attribute to itself
      .map((release) => {
        const selected = releaseId === release.id ? " selected" : "";
        const label = `${formatReleaseDate(release.publishedAt)} - ${release.title}`;
        return `<option value="${escapeHtml(release.id)}"${selected}>${escapeHtml(label)}</option>`;
      })
      .join("");
  }

  // One function draws a card here and in the build, which puts the first cards into the deployed page (assets/card.js).
  const renderCard = window.MentionsCard.createCardRenderer({
    monitorName: (id) => state.data.monitors.find((m) => m.id === id)?.name,
    clipOf: (id) => state.clippedItems.get(id),
    releaseOptionsFor: (item, clip) => releaseOptions(item.id, clip.releaseId),
    formatTime: (date) => ({
      text: date.toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }),
      title: date.toLocaleString(),
    }),
  });


  /** The choices that narrow the list beyond how the page opens, for the line above it: "32 mentions / Past week / Novato". */
  function narrowingChoices() {
    const { values } = window.marinResultsLine;
    const named = (list, chosen) => values(list.filter((one) => chosen.has(one.id)).map((one) => one.name).sort((a, b) => a.localeCompare(b)));
    return [
      state.time !== DEFAULT_TIME && (timeLabel() || state.time),
      named(state.data.monitors || [], state.selectedMonitors),
      named(state.data.sources || [], state.selectedFeedSources),
      state.search && `“${state.search}”`,
    ];
  }

  /** The filters a report is made with. Reports uses its own dates, so Time is left out. */
  function describeReportFilters() {
    const parts = [];

    if (state.selectedMonitors.size > 0) {
      // Named for the facet each choice belongs to: "Place: District 3, Novato · Organization: Sheriff".
      monitorFacets().forEach((facet) => {
        const names = facet.members.filter((m) => state.selectedMonitors.has(m.id)).map((m) => m.name);
        if (names.length) parts.push(`${facet.label}: ${names.join(", ")}`);
      });
    } else {
      parts.push("All subjects");
    }

    if (state.selectedFeedSources.size > 0) {
      const names = state.data.sources
        .filter((s) => state.selectedFeedSources.has(s.id))
        .map((s) => s.name);
      parts.push(names.join(", "));
    } else {
      parts.push("All sources");
    }

    if (state.search) parts.push(`matching "${state.search}"`);

    return parts.join(" · ");
  }

  /** Reflects whether all/some/none of the currently filtered items are
   * clipped — the standard tri-state "select all" checkbox behavior. */
  function syncSelectAllCheckbox(items) {
    if (!elements.selectAllCheckbox) return;
    const clippedCount = items.filter((item) => state.clippedItems.has(item.id)).length;
    elements.selectAllCheckbox.disabled = items.length === 0;
    elements.selectAllCheckbox.checked = items.length > 0 && clippedCount === items.length;
    elements.selectAllCheckbox.indeterminate = clippedCount > 0 && clippedCount < items.length;
  }

  const PAGE = 100;

  function renderMoreButton(total) {
    const left = total - state.shown;
    if (elements.moreRow) elements.moreRow.hidden = left <= 0 || state.statsView || state.reportsView;
    if (left > 0 && elements.moreLabel) {
      elements.moreLabel.textContent = `Show more (${Math.min(PAGE, left)} of ${left.toLocaleString("en-US")} left)`;
    }
  }

  /** Adds the next batch under what is there, so nothing already on screen moves or loses its place. */
  function showMore() {
    const items = state.lastFilteredItems || [];
    const from = state.shown;
    state.shown += PAGE;
    elements.feed.insertAdjacentHTML("beforeend", items.slice(from, state.shown).map(renderCard).join(""));
    wireCardCopy();
    renderMoreButton(items.length);
    // The button goes away with the last batch: move on to the first new story, not back to the top of the page.
    if (elements.moreRow?.hidden) elements.feed.children[from]?.querySelector(".mm-card__title a")?.focus();
  }

  /** Draws the cards, keeping the ones already on the page that are the same. The first cards are written into the page
   * when it is built; drawing them again when the full data arrives would count as a new largest paint, seconds later. */
  function setFeedCards(cards) {
    const feed = elements.feed;
    const template = document.createElement("template");
    const existing = Array.from(feed.children);
    let keep = 0;
    while (keep < existing.length && keep < cards.length) {
      template.innerHTML = cards[keep];
      // The shell adds attributes to a card's icons once the page is up, so compare what a reader sees: the words and the story's link.
      const next = template.content.firstElementChild;
      const link = (card) => card?.querySelector(".mm-card__title a")?.getAttribute("href");
      const picked = (card, live) => { const box = card?.querySelector("input[data-clip-id]"); return live ? box?.checked : box?.hasAttribute("checked"); };
      // The built cards give the time in Pacific time and the page gives it in the visitor's, so the time is set apart.
      const time = (card) => card?.querySelector("time");
      // The shell's link context adds words to a kept card's links (App Shell 2.20.0): "(external site)", a file's type. Leave them out.
      const words = (card) => {
        const copy = card.cloneNode(true);
        copy.querySelectorAll("time, marin-actions, .link-context-type, .visually-hidden[data-link-context-part]").forEach((node) => node.remove());
        return copy.textContent;
      };
      if (!next || words(next) !== words(existing[keep]) || link(next) !== link(existing[keep])
        || picked(next, false) !== picked(existing[keep], true)) break;
      // Same story: show the time in the visitor's own zone.
      const kept = time(existing[keep]);
      if (kept) {
        kept.textContent = time(next).textContent;
        kept.title = time(next).title;
      }
      keep += 1;
    }
    existing.slice(keep).forEach((node) => node.remove());
    feed.insertAdjacentHTML("beforeend", cards.slice(keep).join(""));
    wireCardCopy();
  }

  /** Gives each card's Copy button the story's words, as rich text with a plain-text copy. */
  function wireCardCopy() {
    if (!window.marinActions) { document.addEventListener("DOMContentLoaded", wireCardCopy, { once: true }); return; }
    elements.feed?.querySelectorAll("marin-actions[data-copy-item]:not([data-wired])").forEach((group) => {
      const item = state.data?.items.find((i) => i.id === group.dataset.copyItem);
      if (!item) return;
      group.dataset.wired = "";
      window.marinActions(group, { formats: { text: () => buildItemTextBlock(item), html: () => buildItemHtmlBlock(item) } });
    });
  }

  function renderFeed() {
    if (!state.data || !elements.feed) return;
    // data.json lists the newest first. Copy and CSV give the list in the order on screen.
    const items = state.data.items.filter(matchesFilters);
    if (elements.sort?.value === "oldest") items.reverse();
    state.lastFilteredItems = items;

    if (elements.activeFilters) {
      const line = window.marinResultsLine;
      const node = line({ count: line.count(items.length, "mention", "mentions"), filters: narrowingChoices() });
      // The one count on the page: the column announces it.
      if (elements.column?.setResults) elements.column.setResults(items.length, node);
      else elements.activeFilters.replaceChildren(node);
    }

    // A new choice of filters starts again at the first batch; clipping or refreshing keeps what is open.
    // The count, Select all, Copy and CSV work on every match, drawn or not.
    const chosen = JSON.stringify([elements.column?.filterState, state.time, elements.sort?.value]);
    if (chosen !== state.shownFor) {
      state.shownFor = chosen;
      state.shown = PAGE;
    }
    if (items.length) setFeedCards(items.slice(0, state.shown).map(renderCard));
    else elements.feed.innerHTML = '<li class="app-empty">No mentions match the current filters.</li>';
    renderMoreButton(items.length);

    syncSelectAllCheckbox(items);
    updateFacetCounts();
    // Sync visibility first: Chart.js sizes a canvas at creation time, so
    // if a shared link opens straight into Stats (view=stats), the grid
    // needs to already be visible before renderStats() creates the charts
    // in it, or they'd size themselves against a hidden (0-width) canvas.
    syncStatsView();
    // Stats gets its own filter pass: it counts Social too. Only while it is open; openView() draws it when it opens.
    if (state.statsView) renderStats(state.data.items.filter((item) => passesFilters(item, { includeSocial: true })));
  }

  /** Shows the charts in place of the mention list, or vice versa, per
   * state.statsView. This only flips which one is hidden; renderFeed() draws the charts while they are open. */
  function syncStatsView() {
    // Stats and Reports each replace the mention list in place. Only one is on at a time.
    const replacesList = state.statsView || state.reportsView;
    if (elements.feed) elements.feed.hidden = replacesList;
    if (elements.selectAllField) elements.selectAllField.hidden = replacesList;
    if (elements.sort) elements.sort.hidden = replacesList;
    if (elements.copySettings) elements.copySettings.hidden = replacesList; // it orders the list's Copy only
    renderMoreButton((state.lastFilteredItems || []).length);
    if (elements.statsGrid) elements.statsGrid.hidden = !state.statsView;
    if (elements.statsKpis) elements.statsKpis.hidden = !state.statsView;
    if (elements.reportsPanel) elements.reportsPanel.hidden = !state.reportsView;
    syncTabs();
    // Reports builds its own date range, so the sidebar's Time filter does not apply there.
    // The select shows "Report dates" instead of a stale "Past 24 hours".
    if (elements.column?.setValue) {
      elements.column.setDisabled("time", state.reportsView);
      const shown = state.reportsView ? "report" : state.time;
      if (elements.column.filterState.groups.time !== shown) elements.column.setValue("time", shown);
    }
    // The line above the list describes it, so it steps aside while the report builder is open. The page's buttons
    // stay (Share, Bookmark and Print there).
    document.querySelectorAll(".mm-results-summary, #rss-feed-status").forEach((node) => {
      node.hidden = state.reportsView;
    });
    loadViewLibraries();
    updateActions();
    // Keep the report's coverage list in step with the sidebar filters.
    window.ReportsUI?.refresh();
  }

  function statusInfo(source) {
    if (!source.enabled) return { text: "Disabled", status: null };
    if (source.status === "error") return { text: "Temporarily unavailable", status: "error" };
    if (source.cached) return { text: "Connected (cached)", status: "success" };
    return { text: "Connected", status: "success" };
  }

  // Two-level filter, same pattern as the Monitors sidebar: a collapsed-by-
  // default group per source type, expanding to individual source
  // checkboxes — so you can narrow to one or more specific sources, not
  // just a whole type at once.
  function renderSourceFilter(sources) {
    whenReady(elements.sourcesColumn, () => {
      const groups = sortedGroupEntries(groupBy(sources, (s) => s.type), (type) => SOURCE_TYPE_LABELS[type] || type);
      elements.sourcesColumn.setOptions(
        "admin-source",
        groups.flatMap(([, label, list]) => list.map((source) => ({ value: source.id, label: source.name, count: source.itemCount || 0, path: [label] })))
      );
      elements.sourcesColumn.setGroupCounts("admin-source", Object.fromEntries(groups.map(([, label, list]) => [label, list.length])));
      state.selectedSources = new Set(elements.sourcesColumn.filterState.groups["admin-source"]);
      renderSourceTableRows();
    });
  }

  // Only the table is drawn again when a choice changes, so a group the person opened stays open.
  elements.sourcesColumn?.addEventListener("marin-filter-change", (event) => {
    state.selectedSources = new Set(event.detail.state.groups["admin-source"]);
    renderSourceTableRows();
  });

  /** "san-francisco" in config/sources.yaml reads "San Francisco". */
  function regionName(region) {
    return (region || "").split("-").map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(" ");
  }

  function renderSourceTableRows() {
    if (!state.data || !elements.sourcesWrap) return;
    const sources = state.data.sources || [];
    const visible = sortedSources(
      state.selectedSources.size === 0 ? sources : sources.filter((s) => state.selectedSources.has(s.id)));
    const sorted = (key) => `aria-sort="${state.sourceSortKey === key ? state.sourceSortDirection : "none"}"`;

    elements.sourcesWrap.innerHTML = `
      <table>
        <thead>
          <tr>
            <th ${sorted("name")}><button type="button" class="sort-button" data-sort-key="name">Source</button></th>
            <th ${sorted("region")}><button type="button" class="sort-button" data-sort-key="region">Geography</button></th>
            <th ${sorted("method")}><button type="button" class="sort-button" data-sort-key="method">Ingestion</button></th>
            <th ${sorted("status")}><button type="button" class="sort-button" data-sort-key="status">Status</button></th>
            <th ${sorted("lastchecked")}><button type="button" class="sort-button" data-sort-key="lastchecked">Last checked</button></th>
            <th ${sorted("items")}><button type="button" class="sort-button" data-sort-key="items">Items</button></th>
            <th>Filter</th>
          </tr>
        </thead>
        <tbody>
          ${visible
            .map((source) => {
              const { text: statusText, status } = statusInfo(source);
              const statusMarkup = status
                ? `<span class="app-status" data-status="${status}">${escapeHtml(statusText)}</span>`
                : `<span class="app-badge">${escapeHtml(statusText)}</span>`;
              const lastChecked = source.lastFetchedAt ? new Date(source.lastFetchedAt).toLocaleString() : "Never";
              const nameMarkup = source.link
                ? `<a href="${escapeHtml(source.link)}">${escapeHtml(source.name)}</a>`
                : escapeHtml(source.name);
              return `<tr
                data-sort-name="${escapeHtml(source.name)}"
                data-sort-region="${escapeHtml(source.region || "")}"
                data-sort-method="${escapeHtml(source.type)}"
                data-sort-status="${escapeHtml(statusText)}"
                data-sort-lastchecked="${escapeHtml(source.lastFetchedAt || "")}"
                data-sort-items="${source.itemCount || 0}"
              >
                <td>${nameMarkup}</td>
                <td>${escapeHtml(regionName(source.region) || "—")}</td>
                <td>${escapeHtml(SOURCE_TYPE_LABELS[source.type] || source.type)}</td>
                <td>${statusMarkup}${source.statusDetail ? ` <span class="app-help-text">(${escapeHtml(source.statusDetail)})</span>` : ""}</td>
                <td>${escapeHtml(lastChecked)}</td>
                <td>${source.itemCount || 0}</td>
                <td><button type="button" class="action-button" data-goto-feed-source="${escapeHtml(source.id)}" aria-label="Filter by ${escapeHtml(source.name)}" title="Filter"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 20a1 1 0 0 0 .553.895l2 1A1 1 0 0 0 14 21v-7a2 2 0 0 1 .517-1.341L21.74 4.67A1 1 0 0 0 21 3H3a1 1 0 0 0-.742 1.67l7.225 7.989A2 2 0 0 1 10 14z"/></svg></button></td>
              </tr>`;
            })
            .join("")}
        </tbody>
      </table>`;

    wireSourceTableSort(elements.sourcesWrap.querySelector("table"));
  }

  function renderSourcesTable() {
    if (!state.data) return;
    renderSourceFilter(state.data.sources || []);
    renderSourceTableRows();
  }

  // The shell sorts the table (marinSortTable). Its order is kept on state, so the rows are drawn in that order again when
  // a source filter redraws the table.
  function sourceSortValues(source) {
    return {
      name: source.name, region: source.region || "", method: source.type, status: statusInfo(source).text,
      lastchecked: source.lastFetchedAt || "", items: String(source.itemCount || 0),
    };
  }

  function sortedSources(sources) {
    const key = state.sourceSortKey;
    if (!key) return sources;
    const sign = state.sourceSortDirection === "ascending" ? 1 : -1;
    return [...sources].sort((a, b) => sign * sourceSortValues(a)[key].localeCompare(sourceSortValues(b)[key], undefined, { numeric: true, sensitivity: "base" }));
  }

  function wireSourceTableSort(table) {
    if (!table || !window.marinSortTable) return;
    window.marinSortTable(table);
    table.addEventListener("marin-sort", (event) => {
      state.sourceSortKey = event.detail.key;
      state.sourceSortDirection = event.detail.direction;
    });
  }

  // An include/exclude entry is normally a single phrase, but can be a list
  // of phrases meaning ALL of them must appear together (see
  // config/monitors.yaml's header comment and build/match.js).
  // "word:MCA" (see build/match.js) means "match as a whole word" — strip
  // the prefix for display, same as the build pipeline does for
  // matchedTerms.
  function stripWordPrefix(term) {
    return typeof term === "string" && term.startsWith("word:") ? term.slice(5) : term;
  }

  function entryLabel(entry) {
    return Array.isArray(entry) ? entry.map(stripWordPrefix).join(" AND ") : stripWordPrefix(entry);
  }

  function renderTermList(entries) {
    return `<div class="mm-terms">${entries.map((entry) => `<span class="mm-term">${escapeHtml(entryLabel(entry))}</span>`).join("")}</div>`;
  }

  /** A card's matched-monitor badges — each one a button that jumps the
   * sidebar filter to just that monitor, so clicking "Marin County
   * Sheriff" on a card shows every other mention that monitor caught. */

  /** Set the sidebar filter to exactly one monitor (replacing whatever was
   * selected), used by clicking a monitor badge on a card. Syncs the
   * sidebar's own checkboxes/open state so the UI doesn't show a filter
   * that's out of sync with what's actually applied. */
  function selectOnlyMonitor(monitorId) {
    elements.column?.setValue("monitor", [monitorId]);
    readColumn();
    syncUrlFromState();
    renderFeed();
  }

  /** Same as selectOnlyMonitor, for the Console's feed-source filter —
   * used by the Sources page's "Filter" button. */
  function selectOnlyFeedSource(sourceId) {
    elements.column?.setValue("source", [sourceId]);
    readColumn();
    syncUrlFromState();
    renderFeed();
  }

  /** The Monitors and Sources pages' "Filter" buttons — and Trending
   * Topics' per-row links — jump to the Latest tab with that one monitor/
   * source applied, showing the actual filtered list rather than leaving
   * Stats' charts up (which otherwise stay visible since Stats is a view
   * within Latest, not a separate tab switching the hash alone would
   * leave). Switches the hash first so App Shell's tab-section logic shows
   * #latest before the filter panel's own open/checked state gets updated
   * underneath it. */
  function goToLatestFilteredBy(applyFilter) {
    window.location.hash = "latest";
    if (state.statsView || state.reportsView) {
      state.statsView = false;
      state.reportsView = false;
      syncStatsView();
    }
    applyFilter();
  }

  function renderMonitorsList() {
    if (!state.data || !elements.monitorsList) return;
    const monitors = state.data.monitors || [];
    const entries = monitorFacets().flatMap((facet) => {
      const byGroup = groupBy(facet.members, (m) => m.group || "General");
      const names = [...facet.groups.filter((g) => byGroup.has(g)), ...[...byGroup.keys()].filter((g) => !facet.groups.includes(g)).sort()];
      return names.map((name) => [name, null, [...byGroup.get(name)].sort(byName)]);
    });

    elements.monitorsList.innerHTML = entries
      .map(
        ([groupName, , groupMonitors]) => `
      <section class="mm-monitor-group">
        <h3>${escapeHtml(groupName)}</h3>
        ${groupMonitors
          .map(
            (monitor) => `
          <article class="app-card">
            <h4><button type="button" class="mm-monitor-name" data-button-kind="content" data-goto-monitor="${escapeHtml(monitor.id)}">${escapeHtml(monitor.name)}</button></h4>
            ${monitor.person && (monitor.person.role || monitor.person.district) ? `<p class="app-help-text">${escapeHtml([monitor.person.role, monitor.person.district].filter(Boolean).join(", "))}</p>` : ""}
            <p class="app-help-text">Include</p>
            ${renderTermList(monitor.include)}
            ${monitor.exclude.length ? `<p class="app-help-text">Exclude</p>${renderTermList(monitor.exclude)}` : ""}
          </article>`
          )
          .join("")}
      </section>`
      )
      .join("");
  }

  /** Count occurrences of each key across entries, most-frequent first. */
  function topCounts(entries, limit = 10) {
    const counts = new Map();
    entries.forEach((key) => counts.set(key, (counts.get(key) || 0) + 1));
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit);
  }

  /** Round a date down to the start of its hour or day, as a timestamp —
   * the bucket a mention at that instant belongs to. */
  function bucketStart(date, granularity) {
    return granularity === "hour"
      ? new Date(date.getFullYear(), date.getMonth(), date.getDate(), date.getHours()).getTime()
      : new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  }

  /** One point per bucket across the whole selected time window — including
   * empty buckets — so the line reflects actual gaps instead of compressing
   * them away. Sub-day windows (1h/24h) bucket by hour; everything longer
   * (3d and up, including "all") buckets by day, matching the granularity
   * the time filter's own labels already use ("Past 24 hours" vs "Past 7
   * days"). "all" has no fixed window, so its range comes from the oldest/
   * newest item actually present — same approach digestRangeLabel() uses. */
  function buildTimeline(items) {
    const granularity = state.time === "1h" || state.time === "24h" ? "hour" : "day";
    const bucketMs = granularity === "hour" ? 60 * 60 * 1000 : 24 * 60 * 60 * 1000;

    let start;
    let end;
    if (state.time === "all") {
      if (!items.length) return { granularity, buckets: [] };
      const times = items.map((item) => new Date(item.publishedAt).getTime());
      start = bucketStart(new Date(Math.min(...times)), granularity);
      end = bucketStart(new Date(Math.max(...times)), granularity);
    } else {
      end = bucketStart(new Date(), granularity);
      start = bucketStart(new Date(Date.now() - TIME_WINDOWS_MS[state.time]), granularity);
    }

    const counts = new Map();
    items.forEach((item) => {
      const key = bucketStart(new Date(item.publishedAt), granularity);
      counts.set(key, (counts.get(key) || 0) + 1);
    });

    const buckets = [];
    for (let t = start; t <= end; t += bucketMs) buckets.push([t, counts.get(t) || 0]);
    return { granularity, buckets };
  }

  /** Stats view: the Stats tab swaps the mention list for a timeline of
   * mentions over the selected time period, top sources (excluding every
   * official source — the County's own releases/channels, not third-party
   * coverage volume), and top monitors — see syncStatsView(). All three
   * are scoped to `items` (the currently filtered list — same one
   * renderFeed() just drew cards from), not the whole dataset, and stay
   * current even while hidden, since this runs on every renderFeed() call
   * regardless of which view is showing. */
  function monitorNameFor(id) {
    return state.data.monitors.find((m) => m.id === id)?.name || id;
  }

  /** An item matches a monitor if ANY of its include terms are found — so
   * filtering to a handful of Events monitors (say) still returns
   * items whose matchedMonitors also includes unrelated ones that happened
   * to match the same text (the County-wide "General" catch-all, a town,
   * etc.). Top Monitors/Trending Topics are about breaking down coverage
   * *among the monitors you picked*, not surfacing whatever else tagged
   * along — confirmed directly as a real point of confusion (a filtered
   * Events view surfacing Districts, cities and communities having nothing to do
   * with the selected monitors). With no monitor filter active, there's
   * nothing to scope to, so every matched monitor still counts, same as
   * before. */
  function relevantMonitorIdsFor(item) {
    if (state.selectedMonitors.size === 0) return item.matchedMonitors;
    return item.matchedMonitors.filter((id) => state.selectedMonitors.has(id));
  }

  /** The period immediately before the current time filter's window, same
   * length — e.g. "Past 7 days" compares against the 7 days before that.
   * null for "all" (no fixed-length window to shift back by) and for a
   * bounded window with no previous period actually reachable (nothing to
   * divide by zero against; topCounts on an empty list just renders empty,
   * handled naturally by renderTrendingTopics below). */
  function previousPeriodRange() {
    if (state.time === "all") return null;
    const windowMs = TIME_WINDOWS_MS[state.time];
    const end = Date.now() - windowMs;
    return { start: end - windowMs, end };
  }

  function renderStatsKpis(items) {
    if (!elements.statsKpiArticles) return;
    const uniqueSources = new Set(items.map((item) => item.sourceId)).size;
    // A count of mentions, not an engagement sum: a plain count of sourceType
    // "social" items (see SOURCE_TYPE_BY_METHOD in build/normalize.js), the
    // same way "Articles" treats every news item the same way.
    const socialCount = items.filter((item) => item.sourceType === "social").length;
    elements.statsKpiArticles.textContent = items.length.toLocaleString();
    elements.statsKpiSources.textContent = uniqueSources.toLocaleString();
    elements.statsKpiSocial.textContent = socialCount.toLocaleString();
  }

  /** Topic | Articles | % of total | vs. previous period — the "Trending
   * Topics" table, doubling as Share of Voice (the % of total column).
   * "Articles" counts can sum to more than items.length, same as the Top
   * Monitors chart above — one article can match several monitors. */
  function renderTrendingTopics(items, previousItems) {
    if (!elements.statsTrendingWrap) return;
    if (state.time === "all") {
      elements.statsTrendingWrap.innerHTML =
        '<p class="app-help-text">Pick a specific time range (not "All available data") to see a period-over-period comparison.</p>';
      return;
    }
    const previousCounts = new Map();
    previousItems.flatMap(relevantMonitorIdsFor).forEach((id) => {
      previousCounts.set(id, (previousCounts.get(id) || 0) + 1);
    });
    const currentCounts = topCounts(items.flatMap(relevantMonitorIdsFor), 15);
    if (currentCounts.length === 0) {
      elements.statsTrendingWrap.innerHTML = '<p class="app-help-text">No data for the current filters.</p>';
      return;
    }
    const rows = currentCounts.map(([id, count]) => {
      const previousCount = previousCounts.get(id) || 0;
      const percentOfTotal = items.length ? ((count / items.length) * 100).toFixed(1) : "0.0";
      let comparisonMarkup;
      if (previousCount === 0) {
        comparisonMarkup = count > 0 ? '<span class="app-badge">New</span>' : "—";
      } else {
        const change = ((count - previousCount) / previousCount) * 100;
        const direction = change > 0 ? "up" : change < 0 ? "down" : "flat";
        const arrow = direction === "up" ? "↗" : direction === "down" ? "↘" : "→";
        comparisonMarkup = `<span class="mm-trend" data-direction="${direction}">${arrow} ${Math.abs(change).toFixed(1)}%</span>`;
      }
      return `<tr>
        <td><button type="button" class="mm-monitor-name" data-button-kind="content" data-goto-monitor="${escapeHtml(id)}">${escapeHtml(monitorNameFor(id))}</button></td>
        <td>${count}</td>
        <td>${percentOfTotal}%</td>
        <td>${comparisonMarkup}</td>
      </tr>`;
    });
    elements.statsTrendingWrap.innerHTML = `
      <table>
        <thead>
          <tr>
            <th>Topic</th>
            <th>Articles</th>
            <th>% of total</th>
            <th>vs. previous period</th>
          </tr>
        </thead>
        <tbody>${rows.join("")}</tbody>
      </table>`;
  }

  function renderStats(items) {
    if (!state.data) return;

    renderStatsKpis(items);

    renderLineChart("timeline", elements.statsTimelineCanvas, buildTimeline(items));

    // News only — Top Sources sits under the News section now, so Bluesky
    // (sourceType "social") shouldn't count as a "source" here any
    // more than YouTube does; Top Social Accounts is their equivalent.
    const sourceCounts = topCounts(
      items
        .filter((item) => item.sourceType === "news" && !state.officialSourceIds.has(item.sourceId))
        .map((item) => item.source)
    );
    const monitorCounts = topCounts(items.flatMap(relevantMonitorIdsFor)).map(([id, count]) => [
      monitorNameFor(id),
      count,
    ]);

    renderBarChart("sources", elements.statsSourcesCanvas, sourceCounts);
    renderBarChart("monitors", elements.statsMonitorsCanvas, monitorCounts);

    const previousRange = previousPeriodRange();
    const previousItems = previousRange
      ? state.data.items.filter((item) => passesFilters(item, { includeSocial: true, timeRange: previousRange }))
      : [];
    renderTrendingTopics(items, previousItems);

    // "Journalists" means news bylines, not social handles — Bluesky alone
    // outnumbers direct-RSS by ~50x in practice (confirmed live), so
    // without this restriction the chart is just whichever Bluesky
    // accounts post the most, not reporters. sourceType "news" excludes
    // Bluesky (sourceType "social") and YouTube ("video").
    const authorCounts = topCounts(
      items
        .filter((item) => item.sourceType === "news" && item.author && item.author.trim())
        .map((item) => item.author)
    );
    renderBarChart("authors", elements.statsAuthorsCanvas, authorCounts);

    // Bluesky normalizes to sourceType "social" (see
    // build/normalize.js) — same author field Top Journalists uses above,
    // just the social side of that same split instead of the news side.
    const socialAccountCounts = topCounts(
      items
        .filter((item) => item.sourceType === "social" && item.author && item.author.trim())
        .map((item) => item.author)
    );
    renderBarChart("socialAccounts", elements.statsSocialCanvas, socialAccountCounts);

    const placeMonitorIds = new Set(
      state.data.monitors.filter((m) => m.place).map((m) => m.id)
    );
    const placeCounts = topCounts(
      items.flatMap((item) => item.matchedMonitors.filter((id) => placeMonitorIds.has(id)))
    ).map(([id, count]) => [monitorNameFor(id), count]);
    renderBarChart("places", elements.statsPlacesCanvas, placeCounts);
  }

  /** Chart.js draws its own text and grid, so give it the page's colors — its
   * default dark grey text is nearly invisible in dark mode. Charts are rebuilt
   * when the color scheme changes (existing charts keep their old colors). */
  function applyChartTheme() {
    if (typeof Chart === "undefined") return;
    Chart.defaults.color = getComputedStyle(document.querySelector("#latest")).color;
    const card = document.querySelector("#stats-grid .app-card");
    if (card) Chart.defaults.borderColor = getComputedStyle(card).borderTopColor;
  }

  /** PNG exports get the card's background, so light text in dark mode stays
   * readable on a white page or slide. */
  function chartImage(canvas) {
    const out = document.createElement("canvas");
    out.width = canvas.width;
    out.height = canvas.height;
    const context = out.getContext("2d");
    context.fillStyle = getComputedStyle(canvas.closest(".app-card")).backgroundColor;
    context.fillRect(0, 0, out.width, out.height);
    context.drawImage(canvas, 0, 0);
    return out;
  }

  /** Canvas charts have no text content of their own — a screen reader
   * sees an empty image unless given something to say. Rebuilt from
   * data-chart-title (the static heading, set once in index.html) plus a
   * plain-text summary of what's actually plotted, recomputed every
   * render so it never goes stale as filters change. */
  function describeChart(canvas, summary) {
    if (!canvas) return;
    const title = canvas.dataset.chartTitle || "Chart";
    canvas.setAttribute("aria-label", summary ? `${title}. ${summary}` : title);
  }

  function renderLineChart(key, canvas, { granularity, buckets }) {
    if (!canvas || typeof Chart === "undefined") return;
    const labelFormat =
      granularity === "hour" ? { hour: "numeric" } : { month: "short", day: "numeric" };
    const labels = buckets.map(([t]) => new Date(t).toLocaleString([], labelFormat));
    const counts = buckets.map(([, count]) => count);
    const total = counts.reduce((sum, count) => sum + count, 0);
    const peakIndex = total > 0 ? counts.indexOf(Math.max(...counts)) : -1;
    describeChart(
      canvas,
      total === 0
        ? "No mentions in the selected period."
        : `${total} total, peaking at ${counts[peakIndex]} on ${labels[peakIndex]}.`
    );
    const data = {
      labels,
      datasets: [{ data: counts, borderColor: "#0777cf", backgroundColor: "#0777cf", tension: 0 }],
    };
    if (state.statsCharts[key]) {
      state.statsCharts[key].data = data;
      state.statsCharts[key].update();
      return;
    }
    applyChartTheme();
    state.statsCharts[key] = new Chart(canvas, {
      type: "line",
      data,
      options: {
        responsive: true,
        plugins: { legend: { display: false } },
        scales: { y: { ticks: { precision: 0 }, beginAtZero: true } },
      },
    });
  }

  function renderBarChart(key, canvas, entries) {
    if (!canvas || typeof Chart === "undefined") return;
    describeChart(
      canvas,
      entries.length === 0
        ? "No data for the current filters."
        : `Top: ${entries[0][0]} with ${entries[0][1]}, of ${entries.length} shown.`
    );
    const data = {
      labels: entries.map(([label]) => label),
      datasets: [{ data: entries.map(([, count]) => count), backgroundColor: "#0777cf" }],
    };
    if (state.statsCharts[key]) {
      state.statsCharts[key].data = data;
      state.statsCharts[key].update();
      return;
    }
    applyChartTheme();
    state.statsCharts[key] = new Chart(canvas, {
      type: "bar",
      data,
      options: {
        indexAxis: "y", // horizontal bars read best for a ranked list with long text labels
        responsive: true,
        plugins: { legend: { display: false } },
        scales: { x: { ticks: { precision: 0 } } },
      },
    });
  }

  /** Build both clipboard flavors from the currently filtered items — the
   * exact list renderFeed() last showed on screen, same order. `text/html`
   * renders nicely when pasted into a rich-text email body; `text/plain`
   * is the fallback for plain-text clients. Mirrors what's on the cards
   * (source, time, title, snippet, link) — no matched-monitor/term detail,
   * to stay consistent with the cards themselves. */
  function matchedMonitorNames(item) {
    return item.matchedMonitors.map((id) => state.data.monitors.find((m) => m.id === id)?.name || id);
  }

  // Order (per request): heading, then date + source (date first), then
  // description, then which monitors matched.
  // "(Past 3 days)" — reuses the Time dropdown's own option text, so this
  // always matches what the sidebar and the line above the list say, for a
  // bounded time filter. "(since Aug 3, 2026)" for "All available data",
  // where there's no fixed window to name — derived from the oldest item
  // actually in the digest.
  function digestRangeLabel(items) {
    if (state.time !== "all") {
      const label = timeLabel();
      return `(${label || state.time})`;
    }
    if (!items.length) return "";
    const oldest = items.reduce((min, item) => Math.min(min, new Date(item.publishedAt).getTime()), Infinity);
    return `(since ${new Date(oldest).toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" })})`;
  }

  const DIGEST_EMOJI = "\u{1F514}"; // 🔔
  const COUNT_EMOJI = "\u{1F4A5}"; // 💥
  const TAG_EMOJI = "\u{1F3F7}\u{FE0F}"; // 🏷️
  const TITLE_EMOJI = "\u{1F7E2}"; // 🟢
  const RELEASE_EMOJI = "\u{1F4E3}"; // 📣

  function attributedRelease(item) {
    const releaseId = state.clippedItems.get(item.id)?.releaseId;
    if (!releaseId) return null;
    return state.releases.find((release) => release.id === releaseId) || null;
  }

  function digestMonitorsLine() {
    if (state.selectedMonitors.size === 0) return "";
    return monitorFacets()
      .map((facet) => [facet.label, facet.members.filter((m) => state.selectedMonitors.has(m.id)).map((m) => m.name)])
      .filter(([, names]) => names.length)
      .map(([label, names]) => `${TAG_EMOJI} ${label}: ${names.join(", ")}`)
      .join("\n");
  }

  /** One mention's plain-text digest block — "🟢 heading", byline, optional
   * snippet/release/monitors, then the url — shared by buildDigest() (the
   * main toolbar Copy button's format) and each card's own "copy contents"
   * button, so a single article's copy matches the digest format exactly. */
  function buildItemTextBlock(item) {
    const heading = item.title || item.text?.slice(0, 120) || item.source;
    const when = new Date(item.publishedAt).toLocaleString([], {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
    const monitors = matchedMonitorNames(item);
    const release = attributedRelease(item);
    const lines = [`${TITLE_EMOJI} ${heading}`, `${when} — ${item.source}`];
    if (item.title && item.text) lines.push(truncate(item.text, 220));
    if (release) {
      lines.push(`${RELEASE_EMOJI} Release: ${release.title} — ${release.url}`);
    }
    if (monitors.length) lines.push(`${TAG_EMOJI} ${monitors.join(", ")}`);
    lines.push(item.url);
    return lines.join("\n");
  }

  // Gmail/Outlook/etc. paste-sanitizers routinely strip inline margin/
  // padding from pasted HTML, which silently ate the spacing here before
  // (div margins and an empty spacer div both vanished on paste). <br> is
  // structural content, not styling, so it survives — use it for every
  // gap that has to actually show up once pasted, not CSS margins. <i>/<b>
  // are plain inline formatting, not layout, so they survive too.
  function buildItemHtmlBlock(item) {
    const heading = item.title || item.text?.slice(0, 120) || item.source;
    const when = new Date(item.publishedAt).toLocaleString([], {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
    const monitors = matchedMonitorNames(item);
    const release = attributedRelease(item);
    const fieldLines = [
      `<b>${TITLE_EMOJI} <a href="${escapeHtml(item.url)}">${escapeHtml(heading)}</a></b>`,
      `<i>${escapeHtml(when)}</i> &mdash; ${escapeHtml(item.source)}`,
    ];
    if (item.title && item.text) fieldLines.push(escapeHtml(truncate(item.text, 220)));
    if (release) {
      fieldLines.push(
        `${RELEASE_EMOJI} Release: <a href="${escapeHtml(release.url)}">${escapeHtml(release.title)}</a>`
      );
    }
    if (monitors.length) fieldLines.push(`${TAG_EMOJI} ${escapeHtml(monitors.join(", "))}`);
    return fieldLines.join("<br>");
  }

  function buildDigest(items) {
    const now = new Date();
    const generatedDate = now.toLocaleString([], { month: "short", day: "numeric", year: "numeric" });
    const headerLine1 = `${DIGEST_EMOJI} Marin Mentions — ${generatedDate}`;
    const headerLine2 = `${COUNT_EMOJI} ${items.length} mention${items.length === 1 ? "" : "s"} ${digestRangeLabel(items)}`;
    const monitorsLine = digestMonitorsLine();

    const textBlocks = items.map(buildItemTextBlock);
    const text = [headerLine1, headerLine2, ...(monitorsLine ? [monitorsLine] : []), "", textBlocks.join("\n\n")].join(
      "\n"
    );

    const htmlBlocks = items.map(buildItemHtmlBlock);
    const htmlHeaderLine1 = `${DIGEST_EMOJI} Marin Mentions — <i>${escapeHtml(generatedDate)}</i>`;
    const html =
      `<div><b>${htmlHeaderLine1}</b><br>${escapeHtml(headerLine2)}` +
      `${monitorsLine ? `<br>${escapeHtml(monitorsLine)}` : ""}<br><br>` +
      `${htmlBlocks.join("<br><br>")}</div>`;

    return { text, html };
  }

  /** "Releases + news": one release header per attributed release, followed
   * by every clipped story attributed to it (heading + byline only, no
   * per-story link/monitors — those collapse into one shared tags line per
   * group instead of repeating per story). Items with no attributed release
   * trail at the end as their own plain entries, same shape as buildDigest's. */
  function buildReleasesFirstDigest(items) {
    const now = new Date();
    const generatedDate = now.toLocaleString([], { month: "short", day: "numeric", year: "numeric" });
    const headerLine1 = `${DIGEST_EMOJI} Marin Mentions — ${generatedDate}`;
    const headerLine2 = `${COUNT_EMOJI} ${items.length} mention${items.length === 1 ? "" : "s"} ${digestRangeLabel(items)}`;
    const monitorsLine = digestMonitorsLine();

    const byRelease = new Map(); // releaseId -> { release, items: [] }
    const ungrouped = [];
    items.forEach((item) => {
      const release = attributedRelease(item);
      if (!release) {
        ungrouped.push(item);
        return;
      }
      if (!byRelease.has(release.id)) byRelease.set(release.id, { release, items: [] });
      byRelease.get(release.id).items.push(item);
    });
    // state.releases is already newest-first — walk it instead of byRelease's
    // insertion order so groups come out newest-release-first regardless of
    // which order the items happened to be clipped in.
    const groups = state.releases.filter((release) => byRelease.has(release.id)).map((release) => byRelease.get(release.id));

    function groupMonitorNames(groupItems) {
      const names = new Set();
      groupItems.forEach((item) => matchedMonitorNames(item).forEach((name) => names.add(name)));
      return [...names];
    }

    function storyLines(item) {
      const heading = item.title || item.text?.slice(0, 120) || item.source;
      const when = new Date(item.publishedAt).toLocaleString([], {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      });
      const lines = [`${TITLE_EMOJI} ${heading}`, `${when} — ${item.source}`];
      if (item.title && item.text) lines.push(truncate(item.text, 220));
      return lines;
    }

    const textSections = groups.map(({ release, items: groupItems }) => {
      const lines = [`${RELEASE_EMOJI} Release: ${release.title}`, ""];
      groupItems.forEach((item) => lines.push(...storyLines(item)));
      const tags = groupMonitorNames(groupItems);
      if (tags.length) lines.push(`${TAG_EMOJI} ${tags.join(", ")}`);
      return lines.join("\n");
    });
    if (ungrouped.length) {
      textSections.push(
        ...ungrouped.map((item) => {
          const lines = storyLines(item);
          const monitors = matchedMonitorNames(item);
          if (monitors.length) lines.push(`${TAG_EMOJI} ${monitors.join(", ")}`);
          lines.push(item.url);
          return lines.join("\n");
        })
      );
    }
    const text = [
      headerLine1,
      headerLine2,
      ...(monitorsLine ? [monitorsLine] : []),
      "",
      textSections.join("\n\n"),
    ].join("\n");

    function storyHtmlLines(item) {
      const heading = item.title || item.text?.slice(0, 120) || item.source;
      const when = new Date(item.publishedAt).toLocaleString([], {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      });
      const lines = [
        `<b>${TITLE_EMOJI} <a href="${escapeHtml(item.url)}">${escapeHtml(heading)}</a></b>`,
        `<i>${escapeHtml(when)}</i> &mdash; ${escapeHtml(item.source)}`,
      ];
      if (item.title && item.text) lines.push(escapeHtml(truncate(item.text, 220)));
      return lines;
    }

    const htmlSections = groups.map(({ release, items: groupItems }) => {
      const lines = [`<b>${RELEASE_EMOJI} Release: <a href="${escapeHtml(release.url)}">${escapeHtml(release.title)}</a></b>`, ""];
      groupItems.forEach((item) => lines.push(...storyHtmlLines(item)));
      const tags = groupMonitorNames(groupItems);
      if (tags.length) lines.push(`${TAG_EMOJI} ${escapeHtml(tags.join(", "))}`);
      return lines.join("<br>");
    });
    if (ungrouped.length) {
      htmlSections.push(
        ...ungrouped.map((item) => {
          const lines = storyHtmlLines(item);
          const monitors = matchedMonitorNames(item);
          if (monitors.length) lines.push(`${TAG_EMOJI} ${escapeHtml(monitors.join(", "))}`);
          return lines.join("<br>");
        })
      );
    }
    const htmlHeaderLine1 = `${DIGEST_EMOJI} Marin Mentions — <i>${escapeHtml(generatedDate)}</i>`;
    const html =
      `<div><b>${htmlHeaderLine1}</b><br>${escapeHtml(headerLine2)}` +
      `${monitorsLine ? `<br>${escapeHtml(monitorsLine)}` : ""}<br><br>` +
      `${htmlSections.join("<br><br>")}</div>`;

    return { text, html };
  }

  const nothingTo = (verb) => Object.assign(new Error(`Nothing to ${verb}`), { marinMessage: `No mentions to ${verb} \u2014 adjust the filters first.` });

  // Clipping is purely additive: with nothing clipped, Copy and CSV mean everything currently filtered. Once at least
  // one item is clipped, they narrow to just those.
  function exportItems(verb) {
    const allFiltered = state.lastFilteredItems || [];
    const items = state.clippedItems.size > 0 ? allFiltered.filter((item) => state.clippedItems.has(item.id)) : allFiltered;
    if (items.length === 0) throw nothingTo(verb);
    return items;
  }

  // The order chosen with the settings button: by story, or with the stories under the County release each is about.
  function listDigest() {
    const items = exportItems("copy");
    return state.copyOrder === "releases" ? buildReleasesFirstDigest(items) : buildDigest(items);
  }

  elements.copySettings?.addEventListener("click", (event) => {
    const choice = event.target.closest("[data-copy-order]");
    if (!choice) return;
    state.copyOrder = choice.dataset.copyOrder;
    elements.copySettings.querySelectorAll("[data-copy-order]").forEach((one) => one.setAttribute("aria-pressed", String(one === choice)));
    announce(`Copy order: ${choice.textContent.trim()}.`);
  });

  const LIST_FORMATS = {
    text: () => listDigest().text,
    html: () => listDigest().html,
    // The Markdown is made from the same HTML as the rich text.
    markdown: () => { const holder = document.createElement("div"); holder.innerHTML = listDigest().html; return window.marinContentFormats(holder).markdown; },
    csv: () => toCsv(exportItems("download")),
  };

  /** Filesystem-safe date matching the digest header's own date format
   * ("Sep 22, 2026") — every downloaded filename uses it, so exports read
   * consistently with the in-app "Marin Mentions — {date}" heading. */
  function filenameDate() {
    return new Date().toLocaleString([], { month: "short", day: "numeric", year: "numeric" });
  }

  /** RFC 4180: quote a field (doubling any embedded quote) whenever it
   * contains a comma, quote, or newline; leave everything else bare. */
  function csvField(value) {
    const text = String(value ?? "");
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  }

  function toCsv(items) {
    const header = ["Title", "Source", "Published", "Type", "Subjects", "URL"];
    const rows = items.map((item) => [
      item.title || item.text?.slice(0, 120) || item.source,
      item.source,
      new Date(item.publishedAt).toISOString(),
      CONTENT_TYPE_GROUP_LABELS[item.sourceType] || item.sourceType,
      matchedMonitorNames(item).join("; "),
      item.url,
    ]);
    return [header, ...rows].map((row) => row.map(csvField).join(",")).join("\r\n");
  }

  // Shared by buildStatsSummaryText()/
  // buildStatsSummaryHtml() below — every canvas-based chart on the Stats
  // page (Trending Topics is a table, not a canvas, so it's not part of
  // this list; the KPI row likewise has nothing to export as an image).
  const STATS_CHART_KEYS = ["timeline", "sources", "monitors", "authors", "socialAccounts", "places"];

  /** describeChart() sets aria-label to "{title}. {summary}" (or just
   * "{title}" if there's nothing to summarize) — strip the leading title
   * back off so it isn't repeated under a bold heading that already shows
   * it, for both the plain-text and HTML flavors below. */
  function chartSummaryOnly(canvas) {
    const title = canvas?.dataset.chartTitle || "";
    const label = canvas?.getAttribute("aria-label") || "";
    return label.startsWith(`${title}.`) ? label.slice(title.length + 1).trim() : "";
  }

  function buildStatsSummaryText() {
    const monitorsLine = digestMonitorsLine();
    const lines = [`${DIGEST_EMOJI} Marin Mentions Stats — ${filenameDate()}`, ...(monitorsLine ? [monitorsLine] : []), ""];
    STATS_CHART_KEYS.map((key) => state.statsCharts[key]?.canvas).forEach((canvas) => {
      if (!canvas) return;
      lines.push(canvas.dataset.chartTitle || "Chart");
      const summary = chartSummaryOnly(canvas);
      if (summary) lines.push(summary);
      lines.push("");
    });
    return lines.join("\n").trim();
  }

  /** Same header treatment as the news digest's own HTML flavor
   * (buildDigest()) — bold "Marin Mentions — {date}", <br> for every gap
   * that has to survive a paste-sanitizer (see buildDigest()'s comment on
   * why <br> instead of CSS margins) — plus a bold heading per chart,
   * matching how each news item's own headline is bold there.
   *
   * The chart image itself is embedded per-chart, as a base64 <img>
   * (canvas.toDataURL(), synchronous — no Promise/Blob timing to manage),
   * not written as a separate competing "image/png" clipboard flavor. An
   * earlier version tried the ClipboardItem multi-flavor route (image/png
   * + text/html as siblings); paste targets that accept both consistently
   * picked text/html and discarded the image, so what pasted was text and
   * a chart's alt text, never a picture. Embedding the image inside the
   * HTML itself removes that choice — wherever text/html renders, the
   * picture renders with it, the same way copyRichTextToClipboard() below
   * already reliably copies the news digest's images-and-all HTML. */
  function buildStatsSummaryHtml() {
    const htmlHeaderLine = `${DIGEST_EMOJI} Marin Mentions Stats — <i>${escapeHtml(filenameDate())}</i>`;
    const monitorsLine = digestMonitorsLine();
    const chartBlocks = STATS_CHART_KEYS.map((key) => state.statsCharts[key]?.canvas)
      .filter(Boolean)
      .map((canvas) => {
        const title = canvas.dataset.chartTitle || "Chart";
        const summary = chartSummaryOnly(canvas);
        // width/height as HTML attributes, not a style="max-width:100%"
        // rule — inline style gets stripped by paste-sanitizers (same
        // lesson as buildDigest()'s <br>-not-margin comment above), which
        // let each chart's embedded image fall back to its full native
        // pixel size (Chart.js renders at devicePixelRatio, often larger
        // than the on-screen CSS size) with nothing constraining it —
        // exactly the "last chart doesn't wrap like the others" symptom
        // this fixes. clientWidth/clientHeight is the actual on-screen
        // size, not the raw (possibly 2x+) canvas pixel buffer.
        return (
          `<b>${escapeHtml(title)}</b>` +
          (summary ? `<br>${escapeHtml(summary)}` : "") +
          `<br><img src="${chartImage(canvas).toDataURL("image/png")}" alt="${escapeHtml(title)}" width="${canvas.clientWidth}" height="${canvas.clientHeight}">`
        );
      });
    return (
      `<div><b>${htmlHeaderLine}</b>` +
      `${monitorsLine ? `<br>${escapeHtml(monitorsLine)}` : ""}<br><br>` +
      `${chartBlocks.join("<br><br>")}</div>`
    );
  }

  // Rebuild charts when the color scheme changes so their text and grid follow it.
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener?.("change", () => {
    Object.values(state.statsCharts).forEach((chart) => chart?.destroy());
    state.statsCharts = {};
    renderFeed();
  });

  // Delegated: #media-feed's cards are fully re-rendered on every filter
  // change, so listeners are attached once here rather than per-card.
  elements.feed?.addEventListener("click", (event) => {
    const badge = event.target.closest("[data-filter-monitor]");
    if (!badge) return;
    selectOnlyMonitor(badge.dataset.filterMonitor);
  });

  // Clipping and release attribution: toggle just the affected card's
  // release dropdown in place rather than a full renderFeed(), since a
  // single checkbox/select change doesn't affect which items match the
  // current filters.
  elements.feed?.addEventListener("change", (event) => {
    const checkbox = event.target.closest("[data-clip-id]");
    if (checkbox) {
      const id = checkbox.dataset.clipId;
      const releaseWrap = checkbox.closest(".mm-card")?.querySelector(".mm-card__release");
      if (checkbox.checked) {
        if (!state.clippedItems.has(id)) state.clippedItems.set(id, { releaseId: null });
        if (releaseWrap) {
          const select = releaseWrap.querySelector("select");
          if (select && select.options.length === 1) select.insertAdjacentHTML("beforeend", releaseOptions(id, null));
          releaseWrap.hidden = false;
        }
      } else {
        state.clippedItems.delete(id);
        if (releaseWrap) {
          releaseWrap.hidden = true;
          const select = releaseWrap.querySelector("select");
          if (select) select.value = "";
        }
      }
      return;
    }

    const select = event.target.closest("[data-release-for]");
    if (select) {
      const clip = state.clippedItems.get(select.dataset.releaseFor);
      if (clip) clip.releaseId = select.value || null;
    }
  });

  // Delegated for the same reason as #media-feed above — renderMonitorsList()
  // and renderSourceTableRows() redraw their lists from scratch on every
  // data refresh/sort.
  elements.monitorsList?.addEventListener("click", (event) => {
    const button = event.target.closest("[data-goto-monitor]");
    if (!button) return;
    goToLatestFilteredBy(() => selectOnlyMonitor(button.dataset.gotoMonitor));
  });

  // Same pattern as #monitors-list above, for Trending Topics' own
  // per-row "jump to this filter" buttons — a separate container, rebuilt
  // from scratch on every renderStats(), so this needs its own delegated
  // listener rather than sharing #monitors-list's.
  elements.statsTrendingWrap?.addEventListener("click", (event) => {
    const button = event.target.closest("[data-goto-monitor]");
    if (!button) return;
    goToLatestFilteredBy(() => selectOnlyMonitor(button.dataset.gotoMonitor));
  });

  elements.sourcesWrap?.addEventListener("click", (event) => {
    const button = event.target.closest("[data-goto-feed-source]");
    if (!button) return;
    goToLatestFilteredBy(() => selectOnlyFeedSource(button.dataset.gotoFeedSource));
  });

  // The tabs. The same row opens each section; Latest, Reports and Stats are three views of the Latest section.
  function currentTab() {
    const hash = window.location.hash.slice(1);
    if (hash === "monitors" || hash === "sources") return hash;
    return state.reportsView ? "reports" : state.statsView ? "stats" : "latest";
  }

  function syncTabs() {
    const current = currentTab();
    document.querySelectorAll(".mm-tabs [data-view]").forEach((link) => {
      if (link.dataset.view === current) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    });
  }

  /** Shows the list, the report builder or the charts. The filters stay as they are. */
  function openView(view) {
    const wasReports = state.reportsView;
    state.reportsView = view === "reports";
    state.statsView = view === "stats";
    syncUrlFromState(); // so a copied link opens the same view
    renderFeed();
    // Chart.js sizes a canvas when it is created, which may have been while the charts were hidden.
    if (state.statsView) Object.values(state.statsCharts).forEach((chart) => chart?.resize());
    if (state.reportsView && !wasReports) {
      if (window.ReportsUI) window.ReportsUI.focusStart();
      else state.focusReports = true; // focused once the builder has loaded
    }
  }

  /** The tab row that was pressed goes away with its section, so focus moves to the same tab in the one now showing. */
  function focusTab(view) {
    if (view === "reports") return; // the builder takes focus itself
    Array.from(document.querySelectorAll(`.mm-tabs [data-view="${view}"]`)).find((link) => !link.closest("[hidden]"))?.focus({ preventScroll: true });
  }

  function chooseTab(view) {
    const section = view === "monitors" || view === "sources" ? view : "latest";
    const show = () => {
      if (section === "latest") openView(view);
      syncTabs();
      focusTab(view);
      window.scrollTo({ top: 0, behavior: "instant" });
    };
    const shown = window.location.hash.slice(1) || "latest";
    if (shown === section) { show(); return; }
    // The shell shows the section on hashchange, so the view is drawn after it: a chart needs a visible canvas.
    window.addEventListener("hashchange", show, { once: true });
    window.location.hash = section;
  }

  elements.tabRows.forEach((row) => row.addEventListener("click", (event) => {
    const link = event.target.closest("[data-view]");
    if (!link || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return; // a new tab or window is the browser's
    event.preventDefault();
    chooseTab(link.dataset.view);
  }));
  window.addEventListener("hashchange", () => { syncTabs(); drawOpenTab(); });
  syncTabs();

  elements.sort?.addEventListener("marin-sort", () => renderFeed());

  // Every change in the filter column (search, time, subjects, sources, Reset) lands here. Reset also
  // leaves Stats for Latest; the column says "Filters reset." itself.
  elements.column?.addEventListener("marin-filter-change", (event) => {
    if (event.detail.source === "reset") {
      state.statsView = false;
    }
    readColumn();
    syncUrlFromState();
    renderFeed();
  });

  elements.filtersForm?.addEventListener("submit", (event) => {
    event.preventDefault();
    loadData({ isRefresh: true });
  });

  elements.moreButton?.addEventListener("click", showMore);

  elements.selectAllCheckbox?.addEventListener("change", () => {
    const items = state.lastFilteredItems || [];
    if (elements.selectAllCheckbox.checked) {
      items.forEach((item) => {
        if (!state.clippedItems.has(item.id)) state.clippedItems.set(item.id, { releaseId: null });
      });
    } else {
      items.forEach((item) => state.clippedItems.delete(item.id));
    }
    renderFeed();
  });

  // Clicking a tab link (About/Updates in the header #app-nav) should always show that
  // tab from the top. Without this, clicking a tab while already on it but
  // scrolled down does nothing — the hash doesn't change, so no hashchange
  // event fires and the page stays wherever it was scrolled. Scroll on
  // click itself instead of on hashchange so the same-hash case is covered
  // too, not just an actual tab switch. The header icon/title link doesn't
  // need this — it's a real href="./" navigation (see index.html), so the
  // browser already loads a fresh page at the top on its own.
  function scrollToTopOnTabClick(nav) {
    nav?.addEventListener("click", (event) => {
      if (event.target.closest("a[href^='#']")) window.scrollTo({ top: 0, behavior: "instant" });
    });
  }
  scrollToTopOnTabClick(document.querySelector("#app-nav"));

  holdFirstCards();
  document.getElementById("results-toolbar")?.setAttribute("data-ready", ""); // its buttons are drawn: assets/app.css stops holding their space
  loadData();
});
