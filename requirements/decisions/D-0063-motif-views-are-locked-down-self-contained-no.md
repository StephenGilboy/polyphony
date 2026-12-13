---
group: "2026-12-06 Motif registry and Motif UIs"
---

### D-63 Motif views are locked down: self-contained, no outside origins, data only through Tools [PROPOSED 2026-12-06; applies D-38 and B6]
- **Fixed per deploy, and pinned.** A view's HTML is built from the repo at deploy time, like Tool descriptions. Nothing published (a Profile version, a Job Ranker row) changes a view's code. The manifest lists each view with the SHA-256 of its HTML, so the view is covered by the manifest digest (D-60), and Cadence refuses a view whose HTML doesn't match its listed hash.
- **Self-contained.** All script and style is inlined. The resource declares no `csp` domains (`connectDomains`, `resourceDomains`, `frameDomains`, `baseUriDomains` all empty), no `permissions` and no `domain`; Counterpoint refuses a resource that declares any. The HTML also carries its own CSP meta tag, tighter than the host's default (`default-src 'none'`, scripts and styles allowed only by hash, `connect-src 'none'`), so a view can't reach anywhere even on a lax host; Counterpoint's resource check requires that tag.
- **Data only through Tools.** A view gets data from the host's tool-result notifications and from `tools/call` on its own Motif's Tools, which Cadence Scope-checks like any call. Visibility `["app"]` hides a Tool from the model; it never makes a Tool trusted: an app-only Tool needs its Scope like any other, because any MCP client can call it directly.
- **Data is rendered as text.** Values go into the page through `textContent` and attributes set by property, never `innerHTML` or string-built markup; links open only through the host's `ui/open-link`, and only to hosts on the same allowlist as D-38.
- **Our views don't speak for the visitor.** Views don't use `ui/message` or `ui/update-model-context` in v1, so a view can't put text into the visitor's conversation or their model's context (B6). The shared view bridge (MUI-0001) doesn't expose them, and a test of each built view fails if it does.
- **Same quality bar as any page.** Views use no UI framework, meet WCAG 2.2 AA (axe in tests), follow the host's theme variables with readable fallbacks, and work at a phone width.
- Size and nesting limits for a view resource are Counterpoint constants, like `MAX_MANIFEST_BYTES`.
*Why:* a view is code running in someone else's client, next to their conversation. The fewer things it can reach or say, the less a bug, a compromised Motif or injected data can do with it.
