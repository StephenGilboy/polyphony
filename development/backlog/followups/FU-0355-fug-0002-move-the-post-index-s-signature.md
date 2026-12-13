---
id: FU-355
picked_up_by: "FUG-0003, FUG-0004"
status: "closed: FUG-0003 (`fugue-post-index-v1` envelope; `verifyPostIndex` checks the signature with Web Crypto, then Rust accepts the payload; `acceptVerifiedPostIndex` is no longer exported)"
---

FUG-0002: move the Post index's signature-envelope check into `@polyphony/fugue` (Web Crypto per D-25, then Rust), after which `acceptVerifiedPostIndex` is no longer exported.
