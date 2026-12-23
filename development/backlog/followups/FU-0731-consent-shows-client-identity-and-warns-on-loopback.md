---
id: FU-731
picked_up_by: "FER-0014 PR 1 (done: both pages say where the app's name comes from and show a box when access goes to this device, edge/workers/fermata/src/domain/oauth/client_identity.ts)"
status: "done"
---

FER-0006 finding 2 (medium). Fermata's consent page and the Owner code page show the client's label and the redirect host, which meets MCP 2026-07-28's "MUST clearly display the redirect URI hostname". They don't yet meet two of its SHOULDs: (a) warn when every redirect URI of the client is a loopback one (`localhost`, `127.0.0.1`, `[::1]`): a Client ID Metadata Document proves its domain, not which local process listens, so anyone can borrow a real client's `client_id` and its name with a loopback redirect; (b) show where the client's identity comes from: for a CIMD client, the `client_id` URL's host; for a dynamically registered client, that its name is self-chosen and unverified. Add both, in plain text, with tests in the pages' suite.
