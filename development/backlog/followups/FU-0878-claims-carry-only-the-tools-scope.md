---
id: FU-878
picked_up_by: "CTR-0011"
status: "done (CTR-0011 PR 1: claims carry only the Scope the called Tool requires)"
---

Design review of the call path (2026-12-22): the claims Cadence signs for a call carry every Scope the token holds for that Motif (`claims_for_routed` in `crates/counterpoint/src/calls.rs`), not only the one the called Tool requires. Claims issued for a read therefore also allow that Motif's writes, for their 30 seconds, when the token holds a write Scope. The threat model accepts replay to the same Motif; this makes what a replay can do smaller.

Sign only the Tool's required Scope. The Motif side needs no change: `authorize_call` asks for that Scope alone, and no Motif's Worker reads the rest (checked on `main`, 2026-12-22; check again when building). Two scenarios in `crates/counterpoint/tests/calls_behaviour.rs` pin today's wider set and change with it, as do step 3 of `claims_for_call`'s docs, the Glossary's "Claims for a call" and the threat model's accepted risk. Add a security scenario: given a token with a read and a write Scope, when claims are built for a read Tool, then a write Tool of the same Motif refuses them.

This does not stop an exact replay, or another Tool that needs the same Scope (FU-879).
