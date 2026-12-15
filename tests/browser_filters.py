#!/usr/bin/env python3
"""Browser test of the collapsible filter panels over HTTP. Needs Playwright for Python. It serves tests/fixtures/data.json
as /data.json, so it needs no live data and no network. Run: python3 tests/browser_filters.py"""
from __future__ import annotations

from datetime import datetime, timezone
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import subprocess
from pathlib import Path
import sys
import tempfile
from threading import Thread

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
FIXTURE = ROOT / "tests" / "fixtures" / "data.json"


def results_line(page):
    """The line above the list as it reads on screen ("24 results / Past week"), or its loading words."""
    return page.evaluate("document.getElementById('results-line').lineText() || document.querySelector('#results-line .results-line').textContent")

def fresh_fixture() -> Path:
    """The fixture with its dates moved up to now, so the default time range (past 24 hours) has mentions in it."""
    data = json.loads(FIXTURE.read_text(encoding="utf-8"))
    parse = lambda text: datetime.fromisoformat(text.replace("Z", "+00:00"))
    shift = datetime.now(timezone.utc) - max(parse(item["publishedAt"]) for item in data["items"])
    stamp = lambda when: when.isoformat(timespec="milliseconds").replace("+00:00", "Z")
    data["generatedAt"] = stamp(datetime.now(timezone.utc))
    for item in data["items"]:
        item["publishedAt"] = stamp(parse(item["publishedAt"]) + shift)
    path = Path(tempfile.mkdtemp()) / "data.json"
    path.write_text(json.dumps(data), encoding="utf-8")
    return path


SERVED = fresh_fixture()  # served as /data.json
LOOK = "el => { const c = getComputedStyle(el); return [c.borderTopWidth, c.borderTopColor, c.borderRadius]; }"


class Handler(SimpleHTTPRequestHandler):
    def translate_path(self, path):
        if path.split("?", 1)[0] == "/data.json":
            return str(SERVED)
        return super().translate_path(path)

    def log_message(self, *args):
        pass


def require(condition, message):
    if not condition:
        raise AssertionError(message)


def mentions(page):
    return page.locator("#media-feed > li").count()


def batches(base, page):
    """A long list is drawn a batch at a time, and a release menu holds its choices only once its story is clipped."""
    data = json.loads(SERVED.read_text(encoding="utf-8"))
    first = next(item for item in data["items"] if item["sourceType"] == "news")
    data["items"] = [{**first, "id": f"many-{n}", "url": f"https://example.org/{n}", "title": f"Story {n}"} for n in range(250)]
    page.route("**/data.json*", lambda route: route.fulfill(status=200, content_type="application/json", body=json.dumps(data)))
    page.goto(base + "?time=all")
    page.wait_for_selector("#media-feed > li")
    require(mentions(page) == 100, f"The first batch is 100: {mentions(page)}")
    require("250 results" in results_line(page), "The count is of every match")
    require(page.inner_text("#more-button").strip() == "Show more (100 of 150 left)", page.inner_text("#more-button"))
    require(page.locator("#more-button svg").count() == 1, "The button keeps its icon")
    page.click("#more-button")
    page.click("#more-button")
    require(mentions(page) == 250 and not page.is_visible("#more-button"), "Show more reaches the last story, then goes")
    # The story links to another site, so the shell adds "(external site)" to its name (App Shell 2.20.0).
    require(page.evaluate("document.activeElement.textContent") == "Story 200 (external site)", "Focus moves to the first story of the last batch")
    page.check("#select-all-checkbox")
    require(page.locator("#media-feed [data-card-select]:checked").count() == 250, "Select all keeps the batches open and clips every match")
    page.unroute("**/data.json*")


def first_cards_page() -> str:
    """index.html as the build deploys it: the newest cards already in the page (build/first-cards.js)."""
    script = ("const fs=require('fs');const {injectFirstCards}=require('./build/first-cards.js');"
              f"const data=JSON.parse(fs.readFileSync({json.dumps(str(SERVED))},'utf8'));"
              "process.stdout.write(injectFirstCards(fs.readFileSync('index.html','utf8'),data));")
    return subprocess.run(["node", "-e", script], cwd=ROOT, capture_output=True, text=True, check=True).stdout


def first_cards(base, browser):
    """The newest mentions are in the page before any data has loaded; what needs every mention waits, and a link with filters, or a
    page built without them, has none."""
    data = json.loads(SERVED.read_text(encoding="utf-8"))
    since = datetime.now(timezone.utc).timestamp() - 24 * 60 * 60
    news = [item for item in data["items"] if item["sourceType"] != "social"
            and datetime.fromisoformat(item["publishedAt"].replace("Z", "+00:00")).timestamp() >= since]
    built = first_cards_page()
    held = []

    def serve(page, html):
        page.route("**/index.html", lambda route: route.fulfill(status=200, content_type="text/html", body=html))
        page.route("**/data.json*", lambda route: held.append(route))

    # A phone width.
    # Tokyo, whatever the machine's own zone is: the built cards say Pacific time, so the page has to show the visitor's time on a card it keeps.
    context = browser.new_context(viewport={"width": 390, "height": 900}, timezone_id="Asia/Tokyo")
    page = context.new_page()
    serve(page, built)
    page.goto(base + "index.html")
    page.wait_for_selector("#media-feed > li")
    first_title = page.inner_text("#media-feed > li >> nth=0 >> .app-card__title")
    require(page.locator("#media-feed > li").count() == min(100, len(news)), "The page holds the newest mentions before any data has loaded")
    require("Loading the rest" in results_line(page), f"The cards say they are the newest only: {results_line(page)}")
    page.wait_for_function("() => document.querySelector('#filters .search-side').inert")
    for selector in ("#filters .search-side", "#latest .mm-tabs", "#results-toolbar", "#select-all-field"):
        require(page.eval_on_selector(selector, "e => e.inert") is True, f"{selector} is held until the full list is in")
    require(page.locator("#media-feed .app-card__title a").first.is_enabled(), "A story can still be opened from the first cards")
    top = "() => document.querySelector('#media-feed').getBoundingClientRect().top"
    require(page.locator("#list-actions [data-marin-action]").count() >= 6, "Every toolbar button is drawn before the data, so the row does not grow when it arrives")
    page.evaluate("() => document.fonts.ready.then(() => true)")
    before = page.evaluate(top)
    page.evaluate("() => { window.firstCardsBefore = Array.from(document.querySelectorAll('#media-feed > li')); window.firstCardsTimeBefore = document.querySelector('#media-feed > li time').textContent; }")
    while not held:
        page.wait_for_timeout(50)
    held.pop().fulfill(status=200, content_type="application/json", body=json.dumps(data))
    page.wait_for_function("() => !document.querySelector('#filters .search-side').inert")
    page.wait_for_function("() => !document.querySelector('#results-line .results-line').textContent.includes('Loading the rest')")
    require(abs(page.evaluate(top) - before) <= 30, f"The cards stay where they are when the full list arrives (one line of text may wrap): {before} then {page.evaluate(top)}")
    require(page.inner_text("#media-feed > li >> nth=0 >> .app-card__title") == first_title, "The full list starts with the same story as the first cards")
    built_time = page.evaluate("() => window.firstCardsTimeBefore")
    require(page.evaluate("() => document.querySelector('#media-feed > li time').textContent") != built_time, "A kept card shows the time in the visitor's zone")
    require(page.evaluate("() => window.firstCardsBefore.every((card, i) => document.querySelectorAll('#media-feed > li')[i] === card)"),
            "The first cards stay on the page when the full list arrives, so they are not drawn a second time (a second largest paint)")
    require("result" in results_line(page), "The count is of every mention once the full list is in")
    context.close()
    # A link with filters cannot use the first cards: they are gone at once, not left on screen.
    context = browser.new_context(viewport={"width": 1280, "height": 1000})
    page = context.new_page()
    held.clear()
    serve(page, built)
    page.goto(base + "index.html?time=all")
    page.wait_for_function("() => document.querySelector('#media-feed') && document.querySelector('#media-feed').children.length === 0")
    require(not page.eval_on_selector("#latest .mm-tabs", "e => e.inert"), "A link with filters holds nothing")
    context.close()
    # A page built without the first cards (npm run dev) draws everything from data.json and holds nothing.
    context = browser.new_context(viewport={"width": 1280, "height": 1000})
    page = context.new_page()
    page.route("**/data.json*", lambda route: route.fulfill(status=200, content_type="application/json", body=json.dumps(data)))
    page.goto(base)
    page.wait_for_selector("#media-feed > li")
    require(not page.eval_on_selector("#latest .mm-tabs", "e => e.inert"), "Without first cards there is nothing to hold")
    # Sources and Subjects are drawn when they are opened, from a tab or a link, not with the list.
    page.wait_for_function("() => document.querySelector('#app-status-message').textContent === 'Loaded.'")
    require(page.locator("#sources-table-wrap table, #monitors-list article").count() == 0, "The hidden tabs are not drawn with the list")
    page.locator('#latest .mm-tabs [data-view="sources"]').click()
    page.wait_for_selector("#sources-table-wrap tbody tr")
    page.locator('#sources .mm-tabs [data-view="monitors"]').click()
    page.wait_for_selector("#monitors-list article")
    for tab, drawn in (("sources", "#sources-table-wrap tbody tr"), ("monitors", "#monitors-list article")):
        page.goto("about:blank")
        page.goto(base + "#" + tab)
        page.wait_for_selector(drawn)
    context.close()


def cards_and_toolbar(base, page):
    """Cards carry no pictures, the toolbar holds only Sort and the action buttons, and Last updated is plain text."""
    page.goto(base + "?time=all")
    page.wait_for_selector("#media-feed > li")
    require(page.locator("#media-feed img").count() == 0, "A card has no photo and no site icon")
    require(page.evaluate("[...document.getElementById('results-toolbar').children].map(e => e.localName).join()") == "marin-sort,marin-actions,div" and page.locator("#results-toolbar select, #results-toolbar input").count() == 0, "Only Sort, the action buttons and the settings button are in the toolbar")
    require(results_line(page).endswith(" / All available data") and results_line(page).split()[1] == "results", results_line(page))
    page.fill("#filter-search", "zzzzzz")
    page.wait_for_function("() => document.querySelector('#results-line .results-line').textContent.startsWith('0 results')")
    require(page.locator("#latest .search-results button:visible", has_text="Reset").count() == 0, "Reset is only in the filter column")
    require(page.locator("#results-line em, #results-line i, #results-line strong, #results-line b").count() == 0 and page.eval_on_selector("#results-line time", "e => getComputedStyle(e).fontStyle") == "normal", "Last updated is not italic")


def rss(base, page):
    """The RSS button is the feed of what is chosen, also when a link opens with filters; with no such feed it is left out."""
    for query, feed in (("?time=all", "feeds/all.xml"), ("?time=all&monitors=marin-county", "feeds/monitor-marin-county.xml"), ("?time=all&q=marin", None)):
        page.goto(base + query)
        page.wait_for_selector("#media-feed > li")
        link = page.locator("#list-actions [data-marin-action=rss]")
        found = link.get_attribute("href") if link.count() else None
        require((found is None) if feed is None else bool(found and found.endswith(feed)), f"RSS for {query}: {found}")


def tabs(base, page):
    """One tab row, in every section; focus follows the tab that was pressed."""
    page.goto(base + "?time=all&monitors=marin-county")
    page.wait_for_selector("#media-feed > li")
    require(page.locator("#latest .mm-tabs a").all_inner_texts() == ["Latest", "Subjects", "Sources", "Reports", "Stats"], "The tabs")
    current = lambda: page.evaluate("[...document.querySelectorAll('.mm-tabs a[aria-current]')].filter(a => a.offsetWidth).map(a => a.dataset.view).join()")
    require(current() == "latest", current())
    for frm, to in (("latest", "monitors"), ("monitors", "sources"), ("sources", "stats")):
        page.click(f".mm-tabs:visible [data-view={to}]")
        page.wait_for_function(f"() => document.activeElement?.dataset.view === '{to}' && document.activeElement.offsetWidth > 0")
        require(current() == to, f"{frm} to {to}: {current()}")
    page.wait_for_selector("#stats-grid .marin-chart svg rect")
    require(page.locator("#stats-grid .marin-chart svg").first.evaluate("c => c.getBoundingClientRect().width") > 100, "Charts opened from another section have a size")
    page.click("#latest [data-view=latest]")
    require(page.is_visible("#media-feed") and "monitors=marin-county" in page.url and "view=" not in page.url, f"Latest brings the list back and keeps the filters: {page.url}")


STATS_CHARTS = ("Mentions over time", "Top subjects", "Coverage by town and district", "Top sources", "Top journalists", "Top social accounts")


def stats_charts(page):
    """Every Stats chart comes from the shared component: no canvas and no Chart.js, a sentence made from its numbers,
    a Data table that holds them, and the page's Copy gathering them all."""
    page.wait_for_function(f"() => document.querySelectorAll('#stats-grid .marin-chart').length === {len(STATS_CHARTS)}")
    require(page.locator("#stats-grid canvas").count() == 0 and page.evaluate("typeof window.Chart") == "undefined", "No Chart.js")
    charts = page.evaluate("""[...document.querySelectorAll('#stats-grid .marin-chart')].map(el => ({
        title: el.marinChart.data?.title, labels: el.marinChart.data?.labels.length, sentence: el.querySelector('.marin-chart__summary').textContent,
        rows: el.querySelectorAll('.marin-chart__data tbody tr').length, named: el.querySelector('svg').getAttribute('aria-label') }))""")
    require(sorted(c["title"] for c in charts) == sorted(STATS_CHARTS), [c["title"] for c in charts])
    for chart in charts:
        require(chart["labels"] and chart["rows"] == chart["labels"] and chart["sentence"] and chart["named"] == chart["title"], chart)
    offers = page.evaluate("(() => { const g = document.querySelector('#stats-timeline-card marin-actions'); return [g.formatList('copy'), g.formatList('download')]; })()")
    require(all(f in offers[1] for f in ("png", "svg", "csv", "json")) and "image" in offers[0], f"A chart's own buttons offer its picture and data: {offers}")
    # Every chart has the full set of buttons, beside its heading, as on Marin UI's charts.html.
    groups = page.evaluate("""[...document.querySelectorAll('#stats-grid marin-actions[context=chart]')].map(g => {
        const h = g.closest('.app-card').querySelector('h3').getBoundingClientRect(), r = g.getBoundingClientRect();
        return { buttons: [...g.querySelectorAll('button')].filter(b => b.offsetWidth).length, beside: r.top < h.bottom && r.left > h.left } })""")
    require(len(groups) == len(STATS_CHARTS) and all(g == {"buttons": 3, "beside": True} for g in groups), f"Copy, Download and Fullscreen beside each heading: {groups}")
    page.click("#stats-sources-card marin-actions button[aria-label='Fullscreen']")
    page.wait_for_function("() => document.querySelector('#stats-sources-card').matches(':fullscreen, [data-expanded], .is-expanded') || document.fullscreenElement")
    page.keyboard.press("Escape")
    page.wait_for_function("() => !document.fullscreenElement && !document.querySelector('#stats-sources-card[data-expanded], #stats-sources-card.is-expanded')")
    # A redraw (fonts arriving, a scrollbar appearing as the charts fill in) closes the readout, so let the page settle
    # first, and try again if a late redraw still closed it.
    page.wait_for_function("() => [...document.querySelectorAll('#stats-grid .marin-chart')].every(c => !c.marinChart.data || c.querySelector('svg *'))")
    page.evaluate("() => document.fonts.ready.then(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))")
    timeline = page.locator("#stats-timeline-chart .marin-chart__plot")
    opened = False
    for _ in range(3):
        timeline.focus()
        page.keyboard.press("End")
        try:
            page.wait_for_selector("#stats-timeline-chart .marin-chart__readout", state="visible", timeout=2000)
            opened = True
            break
        except Exception:
            page.wait_for_timeout(300)
    require(opened, "The arrow keys open the readout")
    page.keyboard.press("Escape")
    require(not page.is_visible("#stats-timeline-chart .marin-chart__readout"), "Escape closes it")
    text = page.evaluate("""(async () => {
        const group = document.getElementById('list-actions');
        return [await group.produce('text'), await group.formats.html('html')]; })()""")
    for title in STATS_CHARTS:
        require(title in text[0] and title in text[1], f"The page's Copy holds {title}")
    require(text[1].count('<img src="data:image/png;base64,') == len(STATS_CHARTS), "Each chart's picture is in the copied HTML")


def run(base, page):
    page.goto(base)
    page.evaluate("localStorage.clear()")
    page.goto(base + "?time=all")
    page.wait_for_selector("#media-feed > li")
    # Icon only, first in the column, white, and open on wide screens.
    require(page.inner_text("#latest-filter-panel-toggle").strip() == "", "The Filters button shows an icon and no text")
    require(page.get_attribute("#latest-filter-panel-toggle", "aria-label") == "Filter, 1 active", page.get_attribute("#latest-filter-panel-toggle", "aria-label"))  # the time range is not the default
    require(page.evaluate("document.querySelector('#filters .search-side').firstElementChild.id") == "latest-filter-panel-toggle", "The button is first in the filter column")
    require(page.is_visible("#latest-filter-panel") and page.get_attribute("#latest-filter-panel-toggle", "aria-expanded") == "true", "Filters start open on wide screens")
    require(page.is_visible("#latest-filter-panel-toggle [data-filter-icon=open]") and not page.is_visible("#latest-filter-panel-toggle [data-filter-icon=closed]"), "Open filters show the panel-right-open icon")
    require(abs(page.evaluate("document.getElementById('latest-filter-panel-toggle').getBoundingClientRect().right - document.getElementById('latest-filter-panel').getBoundingClientRect().right")) < 1,
            "Open, the button sits at the right edge of the filter column")
    require(page.locator("#latest-filter-panel-toggle").evaluate(LOOK) == page.locator("#media-feed .action-button").first.evaluate(LOOK),
            "Same border and radius as the card buttons")

    # An active filter is counted in the name, and hiding the panel keeps it applied.
    page.fill("#filter-search", "marin")
    page.wait_for_timeout(600)
    require(page.get_attribute("#latest-filter-panel-toggle", "aria-label") == "Filter, 2 active", page.get_attribute("#latest-filter-panel-toggle", "aria-label"))
    shown, summary, width_open = mentions(page), results_line(page), page.evaluate("document.querySelector('#filters .search-results').offsetWidth")
    page.focus("#latest-filter-panel-toggle")
    page.keyboard.press("Enter")
    require(not page.is_visible("#latest-filter-panel") and page.get_attribute("#latest-filter-panel-toggle", "aria-expanded") == "false", "Enter hides the filters")
    require(page.is_visible("#latest-filter-panel-toggle") and page.evaluate("document.activeElement.id") == "latest-filter-panel-toggle", "The button stays and keeps focus")
    require(page.is_visible("#latest-filter-panel-toggle [data-filter-icon=closed]") and not page.is_visible("#latest-filter-panel-toggle [data-filter-icon=open]"), "Hidden filters show the panel-left-open icon")
    require(page.evaluate("document.getElementById('latest-filter-panel-toggle').getBoundingClientRect().left") < 40, "Hidden, the button sits at the left edge")
    require(mentions(page) == shown and results_line(page) == summary, "Hiding the filters does not change what is shown")
    require(page.evaluate("document.querySelector('#filters .search-results').offsetWidth") > width_open, "The results use the freed width")
    page.reload()
    page.wait_for_selector("#media-feed > li")
    require(not page.is_visible("#latest-filter-panel"), "The collapsed choice is remembered")
    page.click("#latest-filter-panel-toggle")
    require(page.is_visible("#latest-filter-panel"), "The button opens the panel again")

    # The chart code and the report builder are fetched when Stats or Reports first opens, not with the page.
    page.reload()
    page.wait_for_selector("#media-feed > li")
    loaded = lambda: page.evaluate("performance.getEntriesByType('resource').map(r => new URL(r.name).pathname.split('/').slice(-2).join('/'))")
    later = ("marinos/marincharts.js", "reports/core.js", "reports/render.js", "reports/ui.js")
    require(not any(name in loaded() for name in later), f"Loaded with the page: {[n for n in loaded() if n in later]}")
    with page.expect_response(lambda r: "/marincharts.js" in r.url):
        page.click("#latest [data-view=stats]")
    page.wait_for_selector("#stats-grid .marin-chart svg rect")
    require("marinos/marincharts.js" in loaded() and "reports/ui.js" not in loaded(), "Stats fetches the chart code and only that")
    stats_charts(page)
    page.click("#latest [data-view=reports]")
    page.wait_for_selector("#reports-root h3")
    page.wait_for_selector("#rp-heading:focus")
    page.click("#latest [data-view=latest]")

    # Stats still draws and resizes with the panel.
    page.click("#latest [data-view=stats]")
    page.wait_for_selector("#stats-grid .marin-chart svg")
    page.click("#latest-filter-panel-toggle")
    page.wait_for_timeout(300)
    require(page.locator("#stats-grid .marin-chart svg").first.evaluate("c => c.getBoundingClientRect().width") > 100, "Charts keep their size when the panel is hidden")
    page.click("#latest-filter-panel-toggle")
    page.click("#latest [data-view=latest]")

    # Sources has its own panel and its own remembered choice.
    page.goto(base + "#sources")
    page.wait_for_selector("#sources-filter-panel-toggle")
    require(page.is_visible("#sources-filter-panel"), "The Sources filter starts open")
    page.click("#sources-filter-panel-toggle")
    require(not page.is_visible("#sources-filter-panel") and page.is_visible("#sources-filter-panel-toggle"), "The Sources filter hides")
    page.goto(base)
    page.wait_for_selector("#media-feed > li")
    require(page.is_visible("#latest-filter-panel"), "Hiding the Sources filter does not hide the Latest filter")

    # Narrow screens: the button stays, the panel starts closed, and nothing overflows.
    page.evaluate("localStorage.clear()")
    page.set_viewport_size({"width": 360, "height": 740})
    page.goto(base)
    page.wait_for_selector("#media-feed > li")
    require(page.is_visible("#latest-filter-panel-toggle") and not page.is_visible("#latest-filter-panel"), "Narrow screens start with the filters closed")
    require(page.evaluate("document.getElementById('latest-filter-panel-toggle').getBoundingClientRect().left") < 40, "Narrow, the button is at the left")
    page.click("#latest-filter-panel-toggle")
    require(page.is_visible("#latest-filter-panel") and page.evaluate("document.getElementById('latest-filter-panel-toggle').getBoundingClientRect().bottom <= document.getElementById('latest-filter-panel').getBoundingClientRect().top"),
            "The narrow button opens the filters below itself")
    require(not page.evaluate("document.documentElement.scrollWidth > document.documentElement.clientWidth"), "No horizontal scroll at 360 px")
    page.set_viewport_size({"width": 1280, "height": 1000})
    page.wait_for_timeout(200)
    require(page.is_visible("#latest-filter-panel"), "Wide screens go back to the remembered choice")
    page.evaluate("localStorage.clear()")

    # Copy and Download use the shell's helpers: the copied digest is clean HTML (no page styles), and the CSV starts with a
    # byte-order mark so Excel reads accents and apostrophes.
    page.goto(base + "?time=all")
    page.wait_for_selector("#media-feed > li")
    status = "document.querySelector('#list-actions .action-status')"
    page.click("#list-actions [data-marin-action=copy]")
    page.click("#list-actions [data-marin-action=copy] + .menu-panel button[data-format=text]")
    page.wait_for_function(f"() => /Copied/.test({status}?.textContent || '')")
    html = page.evaluate("""async () => { const [item] = await navigator.clipboard.read(); return await (await item.getType('text/html')).text(); }""")
    require("style=" not in html, f"The copied digest carries no page styles: {html[:200]}")
    for choice, marker in (("html", "<"), ("markdown", "](")):
        page.evaluate(f"{status}.textContent = ''")
        page.click("#list-actions [data-marin-action=copy]")
        page.click(f"#list-actions [data-marin-action=copy] + .menu-panel button[data-format={choice}]")
        page.wait_for_function(f"() => /Copied/.test({status}?.textContent || '')")
        copied = page.evaluate("navigator.clipboard.readText()")
        require(marker in copied, f"Copy as {choice} puts {choice} on the clipboard: {copied[:200]}")
        line = page.evaluate("document.getElementById('results-line').lineText()")
        require(line in copied.split("\n")[0], f"Copy as {choice} starts with the results line ({line}): {copied[:120]}")
    # A story checked and matched to a release: the two orders differ, in every format.
    page.check("#media-feed [data-card-select] >> nth=0")
    # With one story picked, Copy's line counts the one it copies.
    page.evaluate(f"{status}.textContent = ''")
    page.click("#list-actions [data-marin-action=copy]")
    page.click("#list-actions [data-marin-action=copy] + .menu-panel button[data-format=markdown]")
    page.wait_for_function(f"() => /Copied/.test({status}?.textContent || '')")
    require(page.evaluate("navigator.clipboard.readText()").startswith("1 result"), "Copy of one picked story says 1 result")
    choices = page.locator("#media-feed .app-card__choice select >> nth=0")
    if choices.locator("option").count() > 1:
        choices.select_option(index=1)
        for kind in ("text", "html", "markdown"):
            copied = []
            for order in ("news", "releases"):
                page.click("#copy-settings .menu-toggle")
                page.click(f"#copy-settings [data-copy-order={order}]")
                require(page.get_attribute(f"#copy-settings [data-copy-order={order}]", "aria-pressed") == "true" and page.is_hidden("#copy-settings-panel"), "The order is chosen and the menu closes")
                page.evaluate(f"{status}.textContent = ''")
                page.click("#list-actions [data-marin-action=copy]")
                page.click(f"#list-actions [data-marin-action=copy] + .menu-panel button[data-format={kind}]")
                page.wait_for_function(f"() => /Copied/.test({status}?.textContent || '')")
                copied.append(page.evaluate("navigator.clipboard.readText()"))
            require("Release:" in copied[0] and copied[1].index("Release:") < copied[1].index("🟢") and copied[0].index("Release:") > copied[0].index("🟢"), f"The two {kind} orders: {copied}")
    page.uncheck("#media-feed [data-card-select] >> nth=0")
    require(page.locator("#list-actions .menu-panel:not([hidden])").count() == 0, "The Copy menu closes after a choice")
    described = page.locator("#media-feed > li:has(.app-card__text)")
    require(page.locator("#media-feed > li marin-actions [data-marin-action=copy]").count() == described.count() > 0, "A Copy button on every card with a description")
    require(page.locator("#media-feed > li [data-marin-action=share]").count() == page.locator("#media-feed > li").count(), "A Share button on every card")
    described.first.locator("[data-marin-action=copy]").click()
    said = described.first.locator("marin-actions .action-status[role=status]")
    page.wait_for_function("e => /^Copied /.test(e.textContent)", arg=said.element_handle())
    copied = page.evaluate("navigator.clipboard.readText()")
    require("🟢" in copied and "http" in copied, f"A card copies the story as the list does: {copied}")
    # The card is the shared one: no subject buttons, and a Release menu only on a clipped story.
    require(page.locator("#media-feed [data-filter-monitor], #media-feed .mm-terms").count() == 0, "No subject buttons on a card")
    require(page.locator("#media-feed .app-card__choice:visible").count() == 0, "No Release menu until a story is clipped")
    with page.expect_download() as info:
        page.click("#list-actions [data-marin-action=download]")
    require(Path(info.value.path()).read_bytes().startswith(b"\xef\xbb\xbf"), "The CSV download starts with a byte-order mark")


def narrow(base, page):
    """320 px and 200% text, with letters a little wide (fonts are wider on some systems): no view scrolls sideways."""
    page.set_viewport_size({"width": 320, "height": 800})
    for path, ready in (("?time=all", "#media-feed [data-card]"), ("#monitors", "#monitors-list article"), ("#sources", "#sources-table-wrap table"),
                        ("?view=stats#latest", "#stats-grid .marin-chart svg"), ("?view=reports#latest", "#rp-heading")):
        page.goto("about:blank")
        page.goto(base + path)
        page.wait_for_selector(ready)
        if path == "?time=all":
            page.check("#media-feed [data-card-select] >> nth=0")  # opens its Release menu
            require(page.is_visible("#media-feed .app-card__choice >> nth=0"), "A clipped story has a Release menu")
        for size in ("100%", "200%"):
            page.evaluate("(size) => { document.documentElement.style.fontSize = size; document.body.style.letterSpacing = '0.05em'; }", size)
            page.wait_for_timeout(100)
            require(page.evaluate("document.documentElement.scrollWidth <= innerWidth"), f"{path} scrolls sideways at 320 px, {size} text")
    page.set_viewport_size({"width": 1280, "height": 1000})


def main():
    require(FIXTURE.exists(), f"Missing {FIXTURE.relative_to(ROOT)}")
    server = ThreadingHTTPServer(("127.0.0.1", 0), partial(Handler, directory=str(ROOT)))
    Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_port}/"
    problems = []
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            first_cards(base, browser)
            for scheme in ("light", "dark"):
                context = browser.new_context(color_scheme=scheme, viewport={"width": 1280, "height": 1000}, accept_downloads=True)
                context.grant_permissions(["clipboard-read", "clipboard-write"], origin=base.rstrip("/"))
                page = context.new_page()
                page.route(lambda url: not url.startswith(base), lambda route: route.fulfill(status=200, content_type="image/png", body=b""))  # no network
                page.on("pageerror", lambda e: problems.append(str(e)))
                page.on("console", lambda m: problems.append(m.text) if m.type == "error" and "lighthouse" not in m.text and "localhost:8050" not in m.text else None)
                run(base, page)
                batches(base, page)
                cards_and_toolbar(base, page)
                tabs(base, page)
                rss(base, page)
                narrow(base, page)
                context.close()
            browser.close()
    finally:
        server.shutdown()
    require(not problems, f"Console or page errors: {problems}")
    print("Filter panels browser workflow (light and dark): PASS")


if __name__ == "__main__":
    try:
        main()
    except AssertionError as error:
        print(f"ERROR: {error}", file=sys.stderr)
        sys.exit(1)
