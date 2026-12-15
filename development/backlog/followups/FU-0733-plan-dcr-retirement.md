---
id: FU-733
picked_up_by: "OPS-0002's research refresh, or a FER story once MCP clients use CIMD"
status: "open"
---

FER-0006 finding 4 (low). MCP 2026-07-28 deprecates Dynamic Client Registration in favour of Client ID Metadata Documents. Fermata still serves `/oauth/register` (open, rate limited per network by D-359, each registration stored in KV until the library's unused-client expiry). Watch which clients still register; when the clients that matter use CIMD, propose a decision to turn registration off (the library's `clientRegistrationEndpoint` left unset), which removes an unauthenticated write and the self-chosen client names behind FU-731 (b).
