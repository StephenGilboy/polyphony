---
group: "2026-12-09 Publishing the Profile (TON-0003)"
---

### D-260 Every exact page route has an exact `.md` twin route [PROPOSED 2026-12-09; written by OVT-0001; amends D-44's and D-80's path lists]
- For each exact page route in D-44's table, the table gains the same path with `.md` as an exact row for the same Worker; `/` maps to `/index.md`. Pages under a prefix the Worker already owns (`/connect.md`, `/chat.md`) need no row.
- The story that adds the page adds its row, in the same PR, everywhere D-44's table is kept: the testkit's `ROUTE_TABLE` (and its route test), the good environments fixture and the zone check's path list (`development/scripts/infra/lib/zone-assert.mjs`). OVT-0001 adds `/index.md`; OVT-0009 adds `/privacy.md` and `/terms.md`; ACC-0005 adds `/accessibility.md`.
- `Accept: text/markdown` on the page's own path answers the twin as well, with `Vary: Accept`.
*Why:* D-80 puts every page's twin "at the same path with `.md`", but an exact route such as `/` catches nothing else, so without a row `/index.md` never reaches Overture.
*Alternatives:* twins of exact pages only through `Accept: text/markdown` (an agent that fetches the `.md` path, as D-80 promises, gets someone else's 404); a prefix route for `/` (takes the whole host, against D-44).
