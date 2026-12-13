---
group: "2026-12-12 Grants page (FER-0005)"
---

### D-329 The privacy notice and the retention job read one table; the page lists what the deploy deploys [PROPOSED 2026-12-12; written by OVT-0009; applies D-143, D-39, D-104, D-280]
- D-39's retention periods live once, as data, in Counterpoint's `retention.rs`, exported as committed JSON with a drift test. Overture's `/privacy` reads the JSON; FER-0010's daily job reads the same table (FU-645).
- The components `/privacy` lists in an environment are the ones that environment's deploy deploys, without never-production Workers (D-280), filled in by the deploy. A listed component without data facts refuses the config, so the page never says less than is collected.
*Why:* D-143 asks that the page can't disagree with the code; one table and the deploy's own list are the two places that disagreement would come from.
