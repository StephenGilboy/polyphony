---
id: FU-933
picked_up_by: "A later Fugue story"
status: "open"
---

FUG-0010's plan review: when Fugue refuses its own Post index, or a stored text is missing, `fugue.read` answers its not-found, while `fugue.latest` says unavailable. Overture then serves 404 for every Post and removes its Copy, where 503 is wanted. `fugue.page` has the same fault. Answer unavailable in both, without telling a caller which Posts exist.
