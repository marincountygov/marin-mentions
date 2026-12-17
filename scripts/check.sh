#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
SHELL_DIR="$ROOT_DIR/../marin-app-shell"
RUN_BROWSER=0
case "${1:-}" in
  '') ;;
  --browser) RUN_BROWSER=1 ;;
  -h|--help)
    printf 'Usage: bash scripts/check.sh [--browser]\n'
    exit 0
    ;;
  *) printf 'Unknown option: %s\n' "$1" >&2; exit 2 ;;
esac
command -v python3 >/dev/null 2>&1 || { printf 'ERROR: Python 3 is required.\n' >&2; exit 1; }

bash -n "$ROOT_DIR/scripts/check.sh"
# Every page must carry the content and referrer policy that security.json declares.
python3 "$ROOT_DIR/scripts/sync-security-meta.py" --check
python3 "$ROOT_DIR/tests/test_security_meta.py"
if [[ -f "$SHELL_DIR/scripts/install.py" ]]; then
  python3 "$SHELL_DIR/scripts/install.py" --check "$ROOT_DIR"
else
  printf 'SKIP: marin-app-shell is not next to this repo; shell integrity was not checked.\n' >&2
fi
# The button audit ships with the shell release; use the installed copy so it matches the installed shell.
python3 "$ROOT_DIR/vendor/marinos/audit-buttons.py" "$ROOT_DIR" --fail
# Lists copy, download, file reading and upload code the app does itself; it must list nothing.
python3 "$ROOT_DIR/vendor/marinos/audit-shared-helpers.py" "$ROOT_DIR" --fail
# The filter columns must come from filters.json and the shell, with no hand-written markup.
python3 "$ROOT_DIR/vendor/marinos/audit-filter-column.py" "$ROOT_DIR" --fail
# An h1 has one of two sizes (Marin UI 1.41.0); this lists app CSS that sets its own size and must list nothing.
python3 "$ROOT_DIR/vendor/marinos/audit-h1.py" "$ROOT_DIR" --fail
# Outside code must be on the approved list (marin-digital-standards/security/dependencies.md). GitHub runs this on every pull request too.
if [[ -f "$ROOT_DIR/../marin-app-shell/scripts/audit-dependencies.py" && -f "$ROOT_DIR/../marin-digital-standards/security/approved-dependencies.json" ]]; then
  python3 "$ROOT_DIR/../marin-app-shell/scripts/audit-dependencies.py" "$ROOT_DIR" --fail
else
  printf 'SKIP: marin-app-shell and marin-digital-standards are not next to this repo; outside code was not checked.\n' >&2
fi
python3 "$ROOT_DIR/vendor/marinos/audit-footer.py" "$ROOT_DIR" --fail
python3 "$ROOT_DIR/vendor/marinos/audit-header.py" "$ROOT_DIR" --fail
python3 "$ROOT_DIR/vendor/marinos/audit-links.py" "$ROOT_DIR" --fail
python3 "$ROOT_DIR/vendor/marinos/audit-actions.py" "$ROOT_DIR" --fail
python3 "$ROOT_DIR/vendor/marinos/audit-descriptions.py" "$ROOT_DIR" --fail
# No chart library: the shell draws every chart (App Shell 3.13.0).
python3 "$ROOT_DIR/vendor/marinos/audit-charts.py" "$ROOT_DIR" --fail
# Every MarinOS address comes from the catalog (App Shell 3.14.0); this lists one written by hand and must list nothing.
python3 "$ROOT_DIR/vendor/marinos/audit-hosts.py" "$ROOT_DIR" --fail
# The line above the list is the shell's <marin-results> (App Shell 3.6.0); this lists a line the app writes itself and must list nothing.
python3 "$ROOT_DIR/vendor/marinos/audit-results.py" "$ROOT_DIR" --fail
# Card styles come from Marin UI (1.42.0); this lists copies and redrawn card surfaces and must list nothing.
python3 "$ROOT_DIR/vendor/marinos/audit-cards.py" "$ROOT_DIR" --fail
# Heading levels, form field names and the main landmark (App Shell 2.11.0); it must list no problems.
python3 "$ROOT_DIR/vendor/marinos/audit-a11y.py" "$ROOT_DIR" --fail
# Install and offline files (App Shell 3.16.0): sw.js, the manifest and icons must match marin.yml pwa: and the pages.
python3 "$ROOT_DIR/vendor/marinos/audit-pwa.py" "$ROOT_DIR" --fail
# Every filter file the page names must be staged by the deploy, or the live site cannot load its filters.
for filter_file in $(grep -o 'data-filter-column="[^"]*"' "$ROOT_DIR/index.html" | cut -d'"' -f2); do
  grep -q "$filter_file" "$ROOT_DIR/.github/workflows/build-and-deploy.yml" || { printf 'FAIL: %s is not staged in build-and-deploy.yml\n' "$filter_file" >&2; exit 1; }
done
# Every file marin-data gives this app is a copy. Skipped when marin-data is not next to this repo.
if [[ -f "$ROOT_DIR/../marin-data/scripts/sync_copies.py" ]]; then
  python3 "$ROOT_DIR/../marin-data/scripts/sync_copies.py" "$ROOT_DIR" --check
else
  printf 'SKIP: marin-data is not next to this repo; its copies were not checked.\n' >&2
fi
if command -v node >/dev/null 2>&1; then
  node --check "$ROOT_DIR/assets/app.js"
  (cd "$ROOT_DIR" && node --test tests/match.test.js tests/reports.test.js tests/org-links.test.js tests/place-links.test.js tests/event-links.test.js tests/person-links.test.js tests/place-districts.test.js tests/place-aliases.test.js tests/project-monitors.test.js tests/monitor-data.test.js tests/exclude.test.js tests/first-cards.test.js tests/feeds.test.js)
else
  printf 'SKIP: Node is unavailable; JavaScript syntax and unit tests were not run.\n' >&2
fi

if [[ "$RUN_BROWSER" == 1 ]]; then
  python3 "$ROOT_DIR/tests/browser_filters.py"
  python3 "$ROOT_DIR/tests/browser_filter_column.py"
  python3 "$ROOT_DIR/tests/browser_reports.py"
  # Install, offline and updates, shared by every app (App Shell 3.16.2). axe-core comes from the shell next to this repo.
  # An empty array is "unbound" under set -u in bash 3.2 (the bash macOS ships), so it is expanded only when it has items.
  PWA_ARGS=()
  AXE="$ROOT_DIR/../marin-app-shell/tests/vendor/axe-core/axe.min.js"
  [[ -f "$AXE" ]] && PWA_ARGS+=(--axe "$AXE")
  python3 "$ROOT_DIR/vendor/marinos/browser-pwa.py" "$ROOT_DIR" ${PWA_ARGS[@]+"${PWA_ARGS[@]}"}
else
  printf 'SKIP: Browser tests not requested; run with --browser to include them.\n'
fi
printf 'Requested checks completed successfully.\n'
