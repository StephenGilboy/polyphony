---
id: FU-746
picked_up_by: "Its own fix PR (D-379)"
status: "done: this PR (D-379: Fermata and Cadence offer, grant and accept only live Motifs' Scopes)"
---

CAD-0005 after-deploy steps (2026-12-17): Counterpoint's `publicScopes()` is the whole Public scope set, and it feeds Cadence's protected-resource metadata (`scopes_supported`), Fermata's authorization-server metadata (`scopesSupported`) and the default Grant when a client names no scope. So production advertises and grants antiphon:send, arpeggio:read, echo:read, fugue:read and fugue:respond, though only Tonic is live there. Harmless (no Tool answers to those scopes) but misleading. Proposed: Cadence and Fermata read the environment's live-components list (`{{live-components}}` from POLYPHONY_LIVE_COMPONENTS, as Overture does, OVT-0009) and offer and grant only the Public scopes of live Motifs. Touches token granting, so it needs a decision record and the Owner's merge (wrangler config).
