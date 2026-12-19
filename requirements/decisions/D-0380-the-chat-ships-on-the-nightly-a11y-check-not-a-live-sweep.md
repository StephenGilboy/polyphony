---
group: "2026-12-19 Chat release gate without the live a11y sweep"
---

### D-380 The chat ships on the nightly a11y check, not a live sweep; ACC-0004 moves after launch [DECIDED by Stephen 2026-12-19 ("Yes" to dropping the live sweep requirement and relying on the nightly); amends OVT-0007's a11y gate (D-121's live-sweep layer for Overture's release); follows D-354 and D-378]
- **The gate.** OVT-0007 no longer depends on ACC-0004, and staging's live checks no longer run axe or block promotion on an accessibility sweep. The a11y signal for Overture's pages, `/chat` included, is the nightly check on `main` (D-378), which runs the testkit offline against every page in `edge/workers/overture/src/domain/pages.ts`. A red nightly is fixed like any red run on `main`; it doesn't hold a release by rule.
- **ACC-0004 stays** as an after-launch story, unchanged, and isn't built to unblock a release. It waits with the rest of FU-724 (D-354's pause on the local gate and pull requests) until Stephen turns those back on.
- **Unchanged:** OVT-0007's other live checks (pages open, a chat through Turnstile's test keys, one Tool question per callable model, the attacker suite), the human pass with a screen reader and keyboard on staging before production (D-125), and the chat's production release as its own approval.
*Why:* building ACC-0004 is new a11y gate work, which D-354 still pauses outside the nightly, so OVT-0007 couldn't start by the backlog's own rules, or an agent would build ACC-0004 against that pause. The nightly already covers `/chat` at no cost to anyone's gate.
*Alternatives:* build ACC-0004 first (new a11y gate work while it's paused, and it delays the chat); keep the sweep as a non-blocking live check (still needs ACC-0004 built).
