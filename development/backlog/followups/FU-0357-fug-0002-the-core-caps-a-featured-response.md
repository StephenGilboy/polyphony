---
id: FU-357
picked_up_by: "FUG-0007"
status: "open"
---

FUG-0002: the core caps a featured Response row's size but not how many there are. Add a core count limit on featured Responses per Post or list (a `MAX_*` constant, or a config count under one), so that `fugue-wasm`'s `WIRE_FEATURED_ROWS`, today a stopgap ceiling equal to `MAX_PAGE_SIZE`, derives from it.
