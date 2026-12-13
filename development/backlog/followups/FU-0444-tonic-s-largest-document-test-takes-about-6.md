---
id: FU-444
picked_up_by: "TON-0004, FER-0002"
status: "open: FER-0002 (PR #83) added the Sign-in link life equal to the Owner's Grant case to `lifetime_behaviour.rs`; the Tonic test timing half is TON-0004's"
---

Tonic's largest-document test takes about 6 s against Vitest's 5 s limit in CI (run 48340520686) and timed out under load; make it cheaper or give that one test an explicit, justified timeout, without weakening what it checks. Found in FER-0001's code review. Also from that review: add a test where the Sign-in link's life equals the Owner's Grant (`crates/counterpoint/src/lifetime.rs` `>=` boundary).
