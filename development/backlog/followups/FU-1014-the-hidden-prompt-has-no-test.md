---
id: FU-1014
picked_up_by: "Its own fix PR"
status: "open"
---

The Backblaze account's master key is typed into `development/scripts/backup/outside-store.sh` through the bootstrap's `askHidden`, which reads from the terminal without showing what is typed. No test fails if it starts to show it, so B26 in `development/threat-proofs.toml` has an `unproven` entry. Test `askHidden` in a made-up terminal: the typed words come back to the caller and never appear on the screen. Then name that test. The bootstrap reads other secrets the same way.
