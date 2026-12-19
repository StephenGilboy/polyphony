---
id: FU-769
picked_up_by: "OVT-0007 (which also changes the /chat staging live scenario to the configured state), with FU-724's fix PR"
status: "open"
release: OVT-0007
---

OVT-0006 built `/chat` while D-354 paused every browser step, so three of its proofs have run only in the builder's own session. Before the chat's production release (OVT-0007), with the a11y step turned back on (FU-724), all three must run green in the gate: (1) `edge/workers/overture/test/browser/chat.spec.ts`, the only proof of OVT-0006's security line "no inline script, no eval and no third-party script but Turnstile's runs, and Trusted Types refuse any HTML sink", and of streaming, Stop and focus in a real browser; (2) axe on `/chat` in light and dark and at phone width, with its ARIA snapshot committed; (3) the virtual screen reader's announcement sequence for a streamed answer (D-122: "Answering", each Tool call in Glossary words, each finished paragraph, "Answer complete", nothing more often than once a second). Fix or file whatever they find before the release.
