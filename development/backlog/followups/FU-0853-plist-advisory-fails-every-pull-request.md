---
id: FU-853
picked_up_by: "Its own fix PR"
status: "done (fix PR: a reviewed exception that expires 2027-01-31)"
---

2026-12-21: GitHub published GHSA-rwwr-mcmf-whxp (high, uncontrolled recursion in plist's binary property-list parser, every version below 5.0.1) after `main`'s last green gate (d5c46f6). `edge/pnpm-lock.yaml` resolves plist 4.0.0 through `@guidepup/guidepup` (the dev-only screen-reader tests), so the `advisories` step failed on every pull request whatever it changed.

The fix is an `ignores.toml` entry (D-185) that expires 2027-01-31, because plist 4.0.0 has no binary parser (it came in 5.0.0) and no Guidepup release accepts a patched plist. FU-854 removes the entry. Done when merged and the `advisories` step passes on `main`.
