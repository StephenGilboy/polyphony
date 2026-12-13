---
id: FU-272
picked_up_by: "OPS-0007"
status: "open"
---

Rotating production's and the shared root's state passphrases: re-encrypting the state with a new key. Staging's passphrase and read-only state credential are rotated by `bootstrap.sh --rotate staging-state` (OPS-0009, D-317), which also covers the 2026-12-07 exposure; OPS-0007 can reuse its state-rotate job for the other roots.
