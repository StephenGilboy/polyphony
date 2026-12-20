---
id: FU-808
picked_up_by: "Its own fix PR"
status: "done: this PR"
---

D-378 (2026-12-20): the nightly a11y run 50574728194 on main 92cd93e passed every a11y page check but failed all five tests in Overture's `test/browser/chat.spec.ts` with `net::ERR_INTERNET_DISCONNECTED`. The nightly runs `pnpm a11y` in a network namespace with even loopback down, and the spec served the chat page from a local HTTP server on 127.0.0.1, which nothing can reach there (pnpm's fail-fast then stopped Fermata's suite before it reported). Serve the spec through one Playwright route on a reserved origin, as the a11y testkit serves its pages (D-121), so it needs no socket, keeping the streaming proof (Tool line, first paragraph, Stop while an answer streams). No workflow change. FU-769 still closes with a green nightly.
