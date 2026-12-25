---
id: FU-976
picked_up_by: "Platform"
status: "open"
---

`development/scripts/threat-proofs.py` reads Vitest, `node:test`, Rust and live tests, and settings, but not a shell suite's scenarios or a tofu test's `run` blocks. Four guards are proven only there, so they are `unproven` in `development/threat-proofs.toml`: the secret scan (B8), the live checks' loopback proxy, never on GitHub Actions (B22, `development/scripts/tests/live/live.test.sh`), the agents' token staying out of what the deploy hands to a Worker (B22, `infra/modules/access/tests/access.tftest.hcl`), and the lock on each set of copies (B26, `infra/modules/storage/tests/storage.tftest.hcl`). Teach the check to read both kinds, refusing a skipped scenario as it does a skipped test, and name the four.
