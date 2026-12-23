---
id: FU-952
picked_up_by: "Its own fix PR"
status: "done: this PR"
---

`suites (1)` failed on `main` at 0c322ebf (2026-12-23): `local-gate/local-gate.test.sh`, "a running gate's status shows its step", with `running: start` where it expects `running: edge-test`. The test starts a run, sleeps 1.5 seconds and reads its status. On a busy runner the watchdog had not yet read the step's line. Two more scenarios in the file trust a one-second sleep the same way. Wait for the step to show in the status, with a limit, instead of sleeping. The local gate itself is right: it doesn't change.
