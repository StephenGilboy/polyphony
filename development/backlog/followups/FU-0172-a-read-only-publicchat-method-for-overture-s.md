---
id: FU-172
picked_up_by: "CAD-0011"
status: "done (CAD-0011: `readPage` reads only the listed Panel kinds, `fugue.latest` and `fugue.read` among them, with the chat's Public Scopes, no model and its own limit; the pages that use it are FUG-0010's)"
---

A read-only `PublicChat` method for Overture's pages that calls only `fugue.latest` and `fugue.read` with the Public scope set, runs no model and counts against its own rate limit, not the chat's cap (D-117).
