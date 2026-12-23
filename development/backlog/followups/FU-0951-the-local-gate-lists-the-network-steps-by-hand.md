---
id: FU-951
picked_up_by: "Platform backlog"
status: "open"
---

FU-926's review (2026-12-23): `local-gate.sh` names the network steps it runs first (`pins`, `fetch`, `tools`, `browsers`), and nothing ties them to `NETWORK_STEPS` in `check.sh`. A network step added there would be skipped by both halves of a local run. Take the list from `check.sh` (what `--list` prints that `--after-fetch --list` doesn't), or add a scenario that fails when the two differ, as CI's list has.
