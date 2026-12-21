---
id: FU-836
picked_up_by: "A CTR story"
status: "open"
---

`readRetry` checks `inputResponses` against `MAX_RETRY_BYTES` before copying into WASM but not `requestState`, which Rust refuses past `MAX_REQUEST_STATE_BYTES` (512) only after the copy. Check the request state's length in the package first (it is attacker-controlled; Motifs pass it as received). REP-0005 bounds every call argument at 64 KiB before this, so the gap is a copy, not a crash. Found by CTR-0010 PR 2's code review (non-blocking).
