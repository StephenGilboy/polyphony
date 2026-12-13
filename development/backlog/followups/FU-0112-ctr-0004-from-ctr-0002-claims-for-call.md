---
id: FU-112
picked_up_by: "CTR-0004"
status: "closed: CTR-0004 (PR #34) builds claims through `ClaimsFields` with a 30-second lifetime and took FU-024"
---

CTR-0004, from CTR-0002: `claims_for_call` builds claims through `ScopeClaims::new(ClaimsFields { .. })`, so an empty Scope set, a Scope outside the audience and a lifetime over 60 seconds are refused there too; issue with a lifetime of 30 seconds. FU-024 (`manifest.rs` wording, `visit_f64`, GLOSSARY's Tool call row) is still open; CTR-0004 does not list `manifest.rs` or GLOSSARY.md, so its plan adds them or a small chore takes it.
