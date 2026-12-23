---
group: "2026-12-06 Overture"
---

### D-86 Pages are rendered by pure functions; model output is built as text, never HTML [PROPOSED 2026-12-06; applies D-30, D-38]
- Every page is server-rendered: a pure function turns a page model into HTML (and Markdown, D-80), with escaping on by default. Static assets ship with the Worker (Workers static assets).
- **Headers** come from one module: a CSP with no inline script or style and no `eval` (`default-src 'self'`; Turnstile's origin only where the chat needs it; `require-trusted-types-for 'script'` so the browser itself refuses `innerHTML`-style sinks), `frame-ancestors 'none'`, HSTS, `nosniff`, a strict referrer policy and a narrow permissions policy.
- **The chat page** is one ES module, no framework. Answers stream as Server-Sent Events of plain text. The page builds what it shows with DOM nodes and `textContent` only, never `innerHTML`, from a small Markdown subset (paragraphs, lists, emphasis, inline and block code, links). A link becomes live only if its host is on the allowlist in config and it is `https`; anything else shows as text. No images, ever.
- **Accessibility is a gate:** WCAG 2.2 AA, axe on every page in light and dark and at phone width, streamed answers announced through a polite live region, every colour pair contrast-tested.
*Why:* D-38 says rendering is where injected text could become active; building nodes from text closes that by construction, and pure render functions are testable without a browser.
*Extended 2026-12-23 by D-436:* the Owner's own pages carry no script at all.
