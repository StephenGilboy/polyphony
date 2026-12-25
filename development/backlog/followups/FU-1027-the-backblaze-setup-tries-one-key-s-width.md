---
id: FU-1027
picked_up_by: "Its own fix PR"
status: "open"
---

`tryKeys` in `development/scripts/backup/lib/outside-store.mjs` compares what a key may do for the adding key only, and compares no key's bucket or prefix. If Backblaze handed back a listing or reading key that can do more, or an adding key for every bucket or without its prefix, the setup would store it. B26 in `development/threat-model.md` says that the setup "stores none that isn't as narrow as asked", so B26 in `development/threat-proofs.toml` has an `unproven` entry. Compare each key's capabilities, bucket and prefix with what was asked for, test each one, and name the tests. If the setup is left as it is, correct the threat model's sentence instead.
