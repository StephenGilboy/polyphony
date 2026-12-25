---
group: "2026-12-25 The home page's times in code (OVT-0011)"
---

### D-452 Composed pages' times are constants in code, and `PAGES` is only a switch [PROPOSED 2026-12-25; written by OVT-0011; amends D-402; extends D-384]
- **The times are in the repo (amends D-402's "The times are the Owner's config, never in the repo").** How long a page waits, how long its reads and a late refresh may take, how long a saved copy shows without a read, how old one may be, and how long a failed read rests are constants in Overture (`PAGE_TIMES`), the same in every environment. A saved copy shows without a read for 60 seconds, and may stand in for a failing Motif for one day.
- **`PAGES` is `on` in staging and production, in Overture's `wrangler.jsonc`.** Only `on` turns composed pages on. There is no Owner variable, no bootstrap run and no pre-flight for them. Turning them off is a pull request that changes that word.
- **The limit on page reads stays private (D-06, D-428, D-442).** It guards against a flood, so its numbers never go in the repo. The times guard nothing: anyone can measure them from outside.
*Why:* a value that needs no secrecy shouldn't need an environment variable and a bootstrap run to change. In code it is reviewed, tested against its rules, and can't be missing or malformed when a deploy runs.
*What it costs:* changing a time takes a pull request and a release, and staging can't try other times than production.
*Alternatives:* an Owner variable, as D-402 had it (one more thing to set in three environments before a merge); settings kept in the app (no store for them exists, and nothing needs these changed between releases).
