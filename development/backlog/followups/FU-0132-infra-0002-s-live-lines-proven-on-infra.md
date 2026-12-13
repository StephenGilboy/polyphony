---
id: FU-132
picked_up_by: "INFRA-0004"
status: "open"
---

INFRA-0002's live lines, proven on INFRA-0004's first approved run: `tofu plan` reports no changes for each root against the account; a second apply changes nothing and says so; staging's state credential is refused on production's and shared's buckets; R2 locking (`use_lockfile`) holds under two writers; the shared root imports the three state buckets; and the zone-facts data sources return what `zone-facts.mjs` reads (`always_use_https` value, ruleset `kind` values `zone` and `root`). Expect a Bulk Redirect rule (`http.request.full_uri in $list`) on the account to fail the zone check, since it can never be proven safe; remove it or move it out of Polyphony's hosts before the first run.
