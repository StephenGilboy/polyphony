---
id: FU-769
picked_up_by: "OVT-0007 (PR 1 registers /chat in the testkit and commits its snapshots; the release PR closes this with a nightly run, D-380)"
status: "done: OVT-0007 PR 4. Nightly a11y run 50644486003 (workflow_dispatch on main 480d4c5, 2026-12-20, after FU-808 and FU-810) passed every /chat test: chat.spec.ts (5), axe, the keyboard walk, layout, the ARIA snapshot and the chat announcements in Overture and the testkit (32 in all). Its one red is `/` in WebKit at 320 px (an accent button reported focus-obscured), not the chat's"
release: OVT-0007
---

OVT-0006 built `/chat` while D-354 paused every browser step, so three of its proofs have run only in the builder's own session. Before the chat's production release (OVT-0007), with the a11y step turned back on (FU-724), all three must run green in the gate: (1) `edge/workers/overture/test/browser/chat.spec.ts`, the only proof of OVT-0006's security line "no inline script, no eval and no third-party script but Turnstile's runs, and Trusted Types refuse any HTML sink", and of streaming, Stop and focus in a real browser; (2) axe on `/chat` in light and dark and at phone width, with its ARIA snapshot committed; (3) the virtual screen reader's announcement sequence for a streamed answer (D-122: "Answering", each Tool call in Glossary words, each finished paragraph, "Answer complete", nothing more often than once a second). Fix or file whatever they find before the release.

Amended by OVT-0007's plan (D-380): "the gate" here is the nightly a11y check on `main` (D-378), which runs all three once `/chat` is registered as a `ChatCase` (FU-198) with its ARIA snapshots committed. D-380 says a red nightly doesn't hold a release by rule; this follow-up does: the chat's production approval waits for a nightly run in which the `/chat` tests pass, cited by run id when this closes.
