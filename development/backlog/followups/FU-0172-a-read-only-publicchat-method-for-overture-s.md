---
id: FU-172
picked_up_by: "CAD-0011"
status: "open"
---

A read-only `PublicChat` method for Overture's pages that calls only `fugue.latest` and `fugue.read` with the Public scope set, runs no model and counts against its own rate limit, not the chat's cap (D-117).
