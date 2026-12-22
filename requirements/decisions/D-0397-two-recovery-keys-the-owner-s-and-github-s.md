---
group: "2026-12-22 Backups and restore (OPS-0005)"
---

### D-397 Two recovery keys, the Owner's and GitHub's [PROPOSED 2026-12-22 by OPS-0005; that GitHub holds one was chosen by Stephen 2026-12-22; reads D-46, D-47, D-142, D-374]
1. **Two keys open a copy.** The Owner's, one per environment, made by the bootstrap, shown once and stored nowhere. GitHub's, an environment secret that production's approved jobs alone can read, so a restore needs nothing pasted.
2. **Signing.** Each Worker signs the index of its copy with its own Ed25519 key, derived from the Owner's key through a root that only the environment's deploy holds. Jobs without approval hold public halves only: they can check a copy, never make or open one.
3. **The recovery file.** What exists only in a GitHub environment and can't be made again (the OpenTofu state passphrases, the Subject pepper, settings) is sealed to the Owner's key and kept beside the state. The Owner's key alone is enough to rebuild a lost GitHub environment.
4. **Rotation.** Either key can be replaced, and the old one opens older copies until they expire. After a leak the old key isn't accepted, and the data in any copy already taken is treated as read.
*Cost, accepted by Stephen:* whoever controls the GitHub repo and also gets the copies can read them, including the key the authenticator is sealed with.
*Why:* a restore that waits for a person to find and paste a key isn't "install it again and it's back". One key alone is a single loss away from copies nobody can open.
*Alternatives:* the Owner's key only (every restore needs it pasted); GitHub's only (losing the GitHub environment loses every copy).
