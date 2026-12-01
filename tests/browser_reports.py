#!/usr/bin/env python3
"""Browser test of the Reports builder over HTTP. Needs Playwright for Python. It serves tests/fixtures/data.json
as /data.json, so it needs no live data and no network. Run: python3 tests/browser_reports.py"""
from __future__ import annotations

from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import json
import sys
import tempfile
from threading import Thread

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
FIXTURE = ROOT / "tests" / "fixtures" / "data.json"  # served as /data.json


class Handler(SimpleHTTPRequestHandler):
    def do_GET(self):
        # The page asks for the small first file (data-recent.json); these tests have only the one fixture, so say there is none.
        if self.path.split("?", 1)[0] == "/data-recent.json":
            self.send_response(204)
            self.end_headers()
            return
        super().do_GET()

    def translate_path(self, path):
        if path.split("?", 1)[0] == "/data.json":
            return str(FIXTURE)
        return super().translate_path(path)

    def log_message(self, *args):
        pass


def require(condition, message):
    if not condition:
        raise AssertionError(message)


def run(base, context, page, problems):
    page.goto(base + "?view=reports&time=all")
    page.wait_for_selector("#reports-root h3")
    toggles = page.locator("#content-tab-row > button").all_inner_texts()
    require(toggles == ["Reports", "Stats"], f"Reports must sit left of Stats: {toggles}")
    require(page.get_attribute("#reports-toggle", "aria-pressed") == "true", "Reports toggle not pressed")
    require(page.is_hidden("#media-feed") and page.is_hidden("#stats-grid"), "List and Stats should be hidden")
    require(page.locator("#reports-root h3").first.inner_text() == "Create a report", "Start screen missing")
    require(page.locator("#reports-root .app-card h4").all_inner_texts()[:2] == ["Media coverage report", "Custom report"], "Templates missing")

    # Create the media coverage report; defaults follow the example report.
    page.get_by_role("button", name="Create media coverage report").click()
    require(page.input_value("#reports-root input[type=text] >> nth=0") == "Marin Media Coverage and Outreach Report", "Default title")
    require(page.get_by_label("Start date").input_value() != "" and page.get_by_label("End date").input_value() != "", "Start and end dates")
    page.select_option("#reports-root select", "last-30")
    require("Reporting period:" not in page.inner_text("#reports-root"), "No repeated period line")
    require(page.get_by_label("Notes (optional)").input_value() == "", "Notes start empty")

    # Coverage: releases and items follow the sidebar filters and the period.
    page.get_by_role("button", name="Next: coverage").click()
    require(page.locator("#reports-root h3").inner_text() == "Choose coverage", "Coverage stage")
    # Previous: a solid, icon-only button with a left arrow; it goes back and Next returns.
    previous = page.get_by_role("button", name="Previous: details")
    require(previous.evaluate("el => el.classList.contains('action-button') && !el.classList.contains('primary') && el.textContent.trim() === '' && !!el.querySelector('svg')"),
            "Previous should be a quiet icon-only action button with an arrow")
    previous.click()
    require(page.locator("#reports-root h3").inner_text() == "Report details", "Previous did not go back")
    page.get_by_role("button", name="Next: coverage").click()
    require(page.locator("#reports-root h3").inner_text() == "Choose coverage", "Next did not return to coverage")
    # Releases tab: a card per release with a checkbox; checking one adds it to the report.
    require(page.get_by_role("tab", name="Releases", exact=False).count() == 1, "Releases tab")
    page.get_by_role("tab", name="Releases").click()
    require(page.locator("#rp-cov-panel table").count() == 0, "Releases are cards, not a table")
    release_boxes = page.locator("#rp-cov-panel li.mm-card input[type=checkbox]")
    require(release_boxes.count() > 0, "No County releases listed for the period")
    release_boxes.first.check()
    require("In report" not in page.inner_text("#reports-root"), "No In report badge or message")
    # Find coverage after a release switches to the Coverage tab, limited to that date.
    page.get_by_role("button", name="Find coverage after:").first.click()
    require(page.get_by_role("tab", name="Coverage").get_attribute("aria-selected") == "true", "Find coverage opens Coverage")
    require("on or after" in page.inner_text("#reports-root"), "Release date shown in the Showing line")
    page.get_by_role("button", name="Show coverage from all dates").click()
    require("on or after" not in page.inner_text("#reports-root"), "Release date filter cleared")
    # Coverage tab: cards, type tabs, tri-state select all.
    require(page.get_by_role("tab", name="News and video").get_attribute("aria-selected") == "true", "Default type tab")
    boxes = page.locator("#rp-cov-panel li.mm-card input[type=checkbox]")
    total = boxes.count()
    require(total >= 4, f"Expected coverage cards, found {total}")
    for i in range(3):
        boxes.nth(i).check()
    require("In report" not in page.inner_text("#reports-root").replace("Reports", ""), "No In report message")
    require(page.evaluate("document.querySelector('#rp-select-all').indeterminate"), "Select all is partly checked")
    page.get_by_label("Selected only").check()
    require(page.locator("#rp-cov-panel li.mm-card").count() == 3, "Selected only shows the picked items")
    page.get_by_label("Selected only").uncheck()
    page.get_by_role("button", name="Add coverage by hand").click()
    page.fill("dialog input[type=text] >> nth=0", "Offline radio interview")
    page.fill("dialog input[type=text] >> nth=1", "KWMR")
    page.get_by_role("button", name="Save", exact=True).click()

    # Organize: place, order, rename, hide, add, delete.
    page.get_by_role("button", name="Next: organize").click()
    require(page.locator("#pool-title").inner_text() == "Not yet placed (4)", page.locator("#pool-title").inner_text())
    pool_selects = page.locator("section[aria-labelledby=pool-title] select")
    require(pool_selects.count() == 4, "A destination menu per unplaced item")
    options = pool_selects.first.locator("option").all_inner_texts()
    require("Other Coverage Not Prompted by County Outreach" in options, f"Destinations: {options}")
    require(any(o.startswith("Coverage of:") for o in options), "A release should be a destination for coverage")
    pool_selects.first.select_option(label=next(o for o in options if o.startswith("Coverage of:")))
    page.locator("section[aria-labelledby=pool-title] select").first.select_option(label="Other Coverage Not Prompted by County Outreach")
    page.locator("section[aria-labelledby=pool-title] select").first.select_option(label="Opinion Pieces About County-Related Work / Priorities")
    require(page.locator("#pool-title").inner_text() == "Not yet placed (1)", "Three items placed")
    # Reorder with buttons (no dragging).
    opinion = page.locator("section[aria-labelledby=sec-opinion-title]")
    require(opinion.get_by_role("button", name="Move up").count() >= 1, "Move up button")
    page.get_by_role("button", name="Move section up: Opinion Pieces About County-Related Work / Priorities").click()
    titles = page.locator("section.mm-rp-section > h4").all_inner_texts()
    require(titles.index("Opinion Pieces About County-Related Work / Priorities") < titles.index("Other Coverage Not Prompted by County Outreach"), f"Section order: {titles}")
    # Rename and hide.
    upcoming = "section[aria-labelledby=sec-upcoming-title]"
    page.fill(upcoming + " input[type=text]", "Coming up")
    page.dispatch_event(upcoming + " input[type=text]", "change")
    require(page.locator(upcoming + " > h4").inner_text() == "Coming up", "Section was not renamed")
    page.locator("section[aria-labelledby=sec-upcoming-title] input[type=checkbox]").uncheck()
    # Manual table row and a custom section.
    page.get_by_role("button", name="Add a row").click()
    page.fill("dialog input[type=text] >> nth=1", "DPW")
    page.fill("dialog input[type=text] >> nth=2", "Road work update")
    page.get_by_role("button", name="Save", exact=True).click()
    add_box = "div.app-card:has(> h4:text('Add a section'))"
    page.select_option(add_box + " select", "highlights")
    page.fill(add_box + " input[type=text]", "Key takeaways")
    page.get_by_role("button", name="Add section").click()
    require("Key takeaways" in page.locator("section.mm-rp-section > h4").all_inner_texts(), "Custom section added")

    # One Stats box: tick the stats to include; it moves like the other sections.
    stats_card = page.locator("section[aria-labelledby=stats-title]")
    require(stats_card.locator("> h4").inner_text() == "Stats", "Stats box title")
    require(stats_card.locator("fieldset input[type=checkbox]").count() == 7, "A box for each stat")
    require("Stats" not in page.locator("section.mm-rp-section > h4").all_inner_texts(), "No Stats section until one is ticked")
    stats_card.get_by_label("Totals").check()
    stats_card.get_by_label("Top news sources").check()
    stats_card.get_by_label("Top subjects").check()
    stats_card.get_by_label("Top subjects").uncheck()
    require(page.locator("section[aria-labelledby=stats-title]").count() == 1, "Still one Stats box")
    titles = page.locator("section.mm-rp-section > h4").all_inner_texts()
    require(titles[0] == "Stats", f"Stats starts at the top: {titles}")
    page.get_by_role("button", name="Move section down: Stats").click()
    titles = page.locator("section.mm-rp-section > h4").all_inner_texts()
    require(titles.index("Stats") == 1, f"Stats moves like other sections: {titles}")

    # Report: preview is a clean document.
    page.get_by_role("button", name="Next: report").click()
    require(page.get_by_role("button", name="Previous: organize").count() == 1, "The report step has a Previous button")
    doc = page.locator("#report-document")
    require(doc.locator("h1").inner_text() == "Marin Media Coverage and Outreach Report", "Preview title")
    require(doc.locator("h2").count() >= 5, "Preview sections")
    require(doc.locator("table th[scope=col]").count() > 0, "Tables have header cells")
    require(doc.locator("button, input, select, textarea").count() == 0, "No controls inside the report")
    require("Coming up" not in doc.inner_text(), "Hidden section leaked into the report")
    require(doc.locator("a[href^='http']").count() >= 3, "Links preserved")
    stat_headings = doc.locator("h3").all_inner_texts()
    require(stat_headings[:1] == ["Totals"] and "Top news sources" in stat_headings and "Top subjects" not in stat_headings, f"Stats charts: {stat_headings}")

    # Copy for Word puts HTML and plain text on the clipboard, with a message under the button.
    page.get_by_role("button", name="Copy for Word").click()
    page.locator("[data-status-for=copy-report]").filter(has_text="Report copied. Paste it into Word.").wait_for()
    clip = page.evaluate("""async () => { const items = await navigator.clipboard.read(); const out = {};
        for (const item of items) for (const type of item.types) out[type] = await (await item.getType(type)).text(); return out; }""")
    require("text/html" in clip and "text/plain" in clip, f"Clipboard flavors: {list(clip)}")
    require("<h1>" in clip["text/html"] and '<table border="1"' in clip["text/html"], "Clipboard HTML structure")
    require("class=" not in clip["text/html"] and "style=" not in clip["text/html"], "Clipboard HTML has no classes or styles")
    require("<button" not in clip["text/html"].lower() and "Copy for Word" not in clip["text/html"], "Controls leaked into the clipboard")
    require("Marin Media Coverage and Outreach Report" in clip["text/plain"], "Plain text fallback")
    require(page.get_by_text("Copy one section").count() == 0, "The Copy one section list should be gone")
    require(page.get_by_text("PDF is not available").count() == 0, "No PDF note")
    require(page.get_by_text("open through Google News").count() == 0, "No Google News notice")
    page.mouse.move(0, 0)  # leave the button and drop focus, so hover and focus colors do not count
    page.evaluate("document.activeElement.blur()")
    page.wait_for_timeout(300)
    colors = page.evaluate("""() => ['Copy for Word', 'Download HTML', 'Download report file'].map((label) => {
        const b = [...document.querySelectorAll('#reports-root button')].find((x) => x.textContent === label);
        const cs = getComputedStyle(b); return cs.backgroundColor + '|' + cs.color; })""")
    require(len(set(colors)) == 1, f"Copy for Word should match the other buttons: {colors}")

    # Downloads: HTML and the report file.
    with page.expect_download() as info:
        page.get_by_role("button", name="Download HTML").click()
    html_text = Path(info.value.path()).read_text(encoding="utf-8")
    require(html_text.startswith("<!doctype html>") and "Reports" not in html_text.split("<body>")[1][:200], "Standalone HTML")
    with page.expect_download() as info:
        page.get_by_role("button", name="Download report file").click()
    saved = Path(info.value.path())
    data = json.loads(saved.read_text(encoding="utf-8"))
    require(data["schemaVersion"] == "1.0" and data["period"]["end"] == "2026-10-13", "Report file contents")
    kept = Path(tempfile.gettempdir()) / "mentions-report-test.json"
    kept.write_text(saved.read_text(encoding="utf-8"), encoding="utf-8")

    # Close, then reopen from the file: the report comes back with its snapshots.
    page.get_by_role("button", name="Close report").click()
    page.set_input_files("#reports-root input[type=file]", str(kept))
    page.locator("#reports-root h3", has_text="Organize the report").wait_for()
    page.get_by_role("button", name="Report", exact=False).filter(has_text="4. Report").click()
    require(page.locator("#report-document h1").inner_text() == "Marin Media Coverage and Outreach Report", "Reopened report")
    require(page.locator("#report-document a[href^='http']").count() >= 3, "Reopened links")

    # A bad file gives a plain message, and an unsafe link is dropped.
    bad = Path(tempfile.gettempdir()) / "mentions-report-bad.json"
    bad.write_text("{not json", encoding="utf-8")
    page.get_by_role("button", name="Close report").click() if page.get_by_role("button", name="Close report").count() else None
    page.get_by_role("button", name="4. Report").click() if False else None
    page.set_input_files("#reports-root input[type=file]", str(bad))
    page.get_by_role("alert").filter(has_text="not valid JSON").wait_for()
    evil = json.loads(kept.read_text(encoding="utf-8"))
    evil["sections"][2]["items"] = [{"kind": "coverage", "headline": "x", "url": "javascript:alert(1)", "date": "2026-10-02"}]
    evil_path = Path(tempfile.gettempdir()) / "mentions-report-evil.json"
    evil_path.write_text(json.dumps(evil), encoding="utf-8")
    page.set_input_files("#reports-root input[type=file]", str(evil_path))
    page.locator("#reports-root h3", has_text="Organize the report").wait_for()
    page.get_by_role("button", name="4. Report").click()
    require(page.locator("#report-document a[href^='javascript']").count() == 0, "Unsafe link was kept")

    # A saved draft is offered after a reload.
    page.goto(base + "?view=reports&time=all")
    page.wait_for_selector("#reports-root h3")
    require(page.get_by_role("button", name="Continue your saved draft").count() == 1, "Draft was not saved")
    require(page.get_by_role("button", name="Continue your saved draft").inner_text() == "Continue", "Continue button text")
    require(page.get_by_role("button", name="Discard your saved draft").inner_text() == "Discard", "Discard button text")
    cont = page.get_by_role("button", name="Continue your saved draft").bounding_box()
    disc = page.get_by_role("button", name="Discard your saved draft").bounding_box()
    gap = max(disc["y"] - (cont["y"] + cont["height"]), disc["x"] - (cont["x"] + cont["width"]))
    require(gap >= 6, f"Continue and Discard need space between them: {gap}")
    require(page.get_by_text("Create reports using media coverage").count() == 0, "Start text should be gone")

    # Pressing Reports while in Reports stays in Reports.
    page.click("#reports-toggle")
    require(page.get_attribute("#reports-toggle", "aria-pressed") == "true" and page.is_visible("#reports-panel"), "Reports toggled itself off")
    require("view=reports" in page.url, "URL lost the Reports view")

    # Leaving Reports brings back the list, and Stats still works.
    page.click("#content-tabs [data-content-type=all]")
    require(page.is_visible("#media-feed") and page.is_hidden("#reports-panel"), "List did not come back")
    page.click("#stats-toggle")
    require(page.is_visible("#stats-grid") and page.is_hidden("#reports-panel"), "Stats did not open")
    page.click("#reports-toggle")
    require(page.is_visible("#reports-panel") and page.is_hidden("#stats-grid"), "Reports did not open from Stats")
    require("view=reports" in page.url, "URL does not record the Reports view")

    # Narrow screens do not scroll sideways.
    page.set_viewport_size({"width": 390, "height": 900})
    page.goto(base + "?view=reports&time=all")
    page.wait_for_selector("#reports-root h3")
    require(page.evaluate("document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1"), "Horizontal scroll at 390px")
    require(not problems, f"Console errors: {problems}")


def main():
    require(FIXTURE.exists(), f"Missing {FIXTURE.relative_to(ROOT)}")
    server = ThreadingHTTPServer(("127.0.0.1", 0), partial(Handler, directory=str(ROOT)))
    Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_port}/"
    problems = []
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            context = browser.new_context(viewport={"width": 1280, "height": 1000}, accept_downloads=True)
            context.grant_permissions(["clipboard-read", "clipboard-write"], origin=base.rstrip("/"))
            page = context.new_page()
            page.route(lambda url: not url.startswith(base), lambda route: route.fulfill(status=200, content_type="image/png", body=b""))  # no network
            page.clock.set_fixed_time("2026-10-13T12:00:00")
            page.on("pageerror", lambda e: problems.append(str(e)))
            page.on("console", lambda m: problems.append(m.text) if m.type == "error" and "lighthouse" not in m.text and "localhost:8935" not in m.text else None)
            run(base, context, page, problems)
            browser.close()
    finally:
        server.shutdown()
    print("Reports browser workflow: PASS")


if __name__ == "__main__":
    try:
        main()
    except AssertionError as error:
        print(f"ERROR: {error}", file=sys.stderr)
        sys.exit(1)
