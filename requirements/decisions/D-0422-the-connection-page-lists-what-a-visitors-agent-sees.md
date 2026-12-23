---
group: "2026-12-23 The connection page (OVT-0004)"
---

### D-422 The connection page lists what a Visitor's agent sees [PROPOSED 2026-12-23; written by OVT-0004; amends D-82; an exception to D-384 and to D-395, which Stephen decided; completes D-369]
- **A list, never a call.** Cadence's `PublicChat` gains a method that lists the Tools of the whole Public scope set, as `/mcp` lists them for a Visitor's Grant, writes included. It takes no Scopes, token or Subject, calls no Motif, and has its own limit key. Only `/connect` uses it. The chat model's set (D-91) doesn't change.
- **The list is kept for one `tools/list` lifetime, about a minute,** the time `/mcp` already lets every client keep it. For Tool names and descriptions, and for nothing else, that makes two exceptions:
  - *To D-384 (Lockdown and Disable win at once).* After Lockdown, new calls stop at once, and the page can show the Tools for up to one lifetime more. After one Motif is Disabled, calls to it stop when each of Cadence's isolates next reads the registry (D-392), as for `/mcp` today, and the page can show its Tools for up to one lifetime after that.
  - *To D-395 (nothing kept is shown while the gateway can't say what is off).* When Cadence or Fermata goes silent, a list read just before can show for up to one lifetime. After that the page says the list is unavailable, and never shows an older one.
- **Everything else on the page** needs no other Worker: the steps, the Scopes with their words, and how to end a connection. `/connect` answers 200 in every case.
- **Production serves `/connect`** and its Markdown twin once OVT-0004's last PR is released, and the home page and the chat link it. It names only agents whose sign-in and one Tool call finished against production.
*Why:* a page about what an agent can do has to show what it can send, which the chat's list leaves out. The names and descriptions are code in a public repository and hold nothing the Owner wrote, and seeing a name lets nobody call it, so a minute's delay reveals nothing.
*Alternatives:* ask Cadence on every page view (no delay of the page's own, but a flood of views becomes a flood of calls); the chat's list (leaves out the write Tools); a list written into the build (can't show what is Disabled, and drifts from a Motif deployed later).
