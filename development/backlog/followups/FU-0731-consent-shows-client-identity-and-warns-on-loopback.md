---
id: FU-731
picked_up_by: "A FER story after CAD-0005, or the next change to Fermata's consent and Owner code pages"
status: "open"
---

FER-0006 finding 2 (medium). Fermata's consent page and the Owner code page show the client's label and the redirect host, which meets MCP 2026-07-28's "MUST clearly display the redirect URI hostname". They don't yet meet two of its SHOULDs: (a) warn when every redirect URI of the client is a loopback one (`localhost`, `127.0.0.1`, `[::1]`): a Client ID Metadata Document proves its domain, not which local process listens, so anyone can borrow a real client's `client_id` and its name with a loopback redirect; (b) show where the client's identity comes from: for a CIMD client, the `client_id` URL's host; for a dynamically registered client, that its name is self-chosen and unverified. Add both, in plain text, with tests in the pages' suite.
