---
id: FU-819
picked_up_by: "REP (after v1)"
status: "open"
---

REP-0003 (plan "Link loads" and Risks, 2026-12-20): the Lessons that supersede a Lesson are capped, lowest `from_id` first: 58 for `repertoire.read` and 2 per hit for `repertoire.search`, so one call stays within `MAX_RECORDS_PER_CALL` (64). Linkers past the cap are not shown and there is no way to page to them. Hidden linkers never take a slot (Audience-filtered before the cap), so this is a completeness gap, not a leak.

Fix candidates: a cursor argument on `read` for the incoming list (`from_id` after the last one shown), or a count of further visible linkers in the answer so a caller knows to ask; either keeps the Audience filter before the cap and the byte-identical tests.
