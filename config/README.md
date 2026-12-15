# Settings

The build reads these JSON files on every run. JSON has no comments, so the notes for each file live here. A note about one source goes in that source's `comment` field, which the build ignores. Its `note` field is different: the Sources page shows it.

The other JSON files in this folder (`places.json`, `people.json`, `events.json`, `organizations.json`, `projects.json`, `services.json` and `topics.json`) are copies from marin-data. Never edit them here. Run `python3 ../marin-data/scripts/sync_copies.py .` to refresh them.

## sources.json

Every source the build reads, in the `sources` list. Sources are listed by area: San Francisco and the region, the East Bay, the Peninsula and South Bay, Marin and the North Bay, national outlets, YouTube channels, Google News searches and free APIs.

- `type` is one of `rss`, `google-news`, `youtube`, `youtube-rss`, `bluesky` or `nextdoor`.
- `youtube` is a keyword search through the YouTube Data API. It needs `YOUTUBE_API_KEY` and costs quota.
- `youtube-rss` is a channel's own free feed at `https://www.youtube.com/feeds/videos.xml?channel_id=<channelId>`. It needs no key and no quota, only a checked `channelId`.
- `region` is free text. It only groups sources on the Sources page.
- Every `rss` source was checked by hand with a direct request (`curl` with a real browser name) on 2026-09-17: it gave HTTP 200, a valid RSS or Atom feed, and stories from that day. README.md's "Verified sources" keeps the full log, including outlets that were turned down and why.
- An outlet that answered a direct request with 401, 403 or 404 (usually bot protection, not a missing feed) is not an `rss` source. A `google-news` source with a `site:` search covers it instead. Never scrape.

Nextdoor is left out of the list, not only turned off, because a turned-off source still showed as "Disabled" on the Sources page with no way to turn it on. Nextdoor has no public, self-serve search API: its published APIs (Creator and Ads, Local Deals) do not cover neighborhood posts. `build/connectors/nextdoor.js` is a stub. README.md's "Nextdoor" section says what turning it on would take. To bring it back, add this entry:

```json
{
  "id": "nextdoor",
  "name": "Nextdoor",
  "type": "nextdoor",
  "region": "bay-area",
  "enabled": false,
  "costCategory": "approval-required",
  "note": "Nextdoor has no public, self-serve content/search API. Its published APIs (Creator/Ads, Local Deals) don't cover keyword monitoring of neighborhood posts. Left disabled with a connector stub — see README.md \"Nextdoor\" section for what activation would require."
}
```

## monitors.json

Monitors written here, in the `monitors` list. Nothing is listed now. Every monitor comes from marin-data (places, facilities, events, people, organizations, services and topics) or from the shared list of projects. To watch something new, add it to marin-data (see its README), where its names and search hints are kept. An entry written here still works for a monitor that marin-data does not describe.

Each monitor is a named set of `include` and `exclude` phrases. A monitor matches a story if any `include` entry is found and no `exclude` entry is found. Matching ignores case and evens out spaces and punctuation (see `build/match.js`). It is plain phrase matching, not language analysis.

- An entry is usually one phrase. It can also be a list of phrases that must all be present, for a term too general to use alone: `["word:MCA", "Marin"]` matches only when both "MCA" and "Marin" appear.
- A `word:` prefix on a term matches it as a whole word only. `word:MCA` matches "MCA" but not "MCAL" (the Marin County Athletic League, a real false match). A term without the prefix matches inside longer words, which some monitors rely on ("Marin Fire" matches "Marin Fire Department").
- `group` only sets where the monitor shows in the sidebar and on the Monitors page. It has no effect on matching. The order of the groups is set by `MONITOR_GROUP_ORDER` in `assets/app.js`. A group left out of that list sorts after the listed ones, A to Z.
- A monitor that marin-data describes takes its group and name from there, so leave out its `group` and `name`. The build stops if one written here disagrees with marin-data. The group is the plural name of its kind (marin-data's `place-kinds.json`), Divisions or Departments for an organization, or what `match-options.json` says.
- Do not add monitors for projects here. Each project in `projects.json` with a `mentions` entry gets a monitor in the Projects group, named `project-` plus the project id.

## match-options.json

What only Marin Mentions needs to know about a place, facility, event, person or organization that marin-data describes, listed by monitor id. Names, other names and search hints live in marin-data and are not repeated here.

- `youtubeSearch: true` also searches YouTube for the name, not only the channels already followed.
- `sourceMethods` looks for it only in these kinds of source: `rss`, `google-news`, `youtube` or `bluesky`.

## context.json

Rules for loose, high-volume sources, now only Bluesky. Bluesky's search returns any post with a word in it, so a place name pulls in every other Inverness (Scotland), Almonte (Spain), Novato (Portuguese for "rookie") and Olema (Estonian for "to be"). Most of what Bluesky returned was like this. These rules narrow it without changing the other sources.

How it works (see `build/match.js`):

1. A post from a blocked author is dropped.
2. A post from a trusted author, or one that mentions anything in `context`, is matched as usual.
3. Any other post still matches, but only through terms not in `ambiguousTerms`, and monitors not in `ambiguousGroups`.

A list entry such as `["word:Marin", "Fallon"]` carries its own context and is never treated as ambiguous. Matching ignores case, and a `word:` prefix matches a whole word only (`word:CA` does not match "can"). Run `npm run report:bluesky` to see which terms are noisy before changing this file.

- `sourceMethods`: the sources these rules apply to.
- `context`: a post that mentions any of these is clearly about this area.
- `ambiguousTerms`: place and group names that mean something else elsewhere. They count only when the post has context or comes from a trusted author.
- `ambiguousGroups`: every term of a monitor in these groups is treated as ambiguous. People's names are common, so a bare name needs context.
- `trustedAuthors`: local Bluesky accounts whose posts skip the context rule. They still have to match a monitor.
- `blockedAuthors`: accounts whose posts are never kept, such as feeds from far away and bots that kept matching. Review them now and then with `npm run report:bluesky`.

## exclude.json

- `excludeTitles`: stories whose title contains any of these phrases are left out of the app and its feeds. Matching ignores case. The rule runs on every build, over new stories and the ones already kept, so a new phrase also clears what is stored.
- `excludeSites`: stories from these sites are left out too. They are matched by the story's link, the outlet's home page or the outlet's name. Google News links point to Google, so the name catches those.
