---
group: "2026-12-09 Publishing the Profile (TON-0003)"
---

### D-232 The publish key and KV token rotate together, in one cut-over; the pointer history is unsigned [PROPOSED 2026-12-09; written by TON-0003; Stephen's ruling via the orchestrator (one step, a short Unavailable window); applies D-37's 90-day cycle; accepted risk under D-47]
- **Rotation.** `bootstrap --rotate tonic-publish:<env>` replaces the key pair and the KV token (`--rotate tonic-publish-key:<env>` and `--rotate polyphony-tonic-publish-<env>` do one each), every 90 days and at once on a suspected leak: staging, then production. Then the content source runs `--rotate-key` in that environment, which re-signs the current version and pointer, and then a deploy sets Tonic's verifying keys to the new set only, so no older version can be served again. Tonic is Unavailable between `--rotate-key` and the deploy at most. A 401 or 403 from the KV API means the token expired or was revoked: rotate the token.
- Rotating staging's key rewrites production's copy of staging's public set in the same run. Until staging's `--rotate-key`, promotion to production refuses: that is expected.
- The content source's own verifying set keeps the previous key beside the new one, so `--rotate-key` can check what it re-signs; Tonic's set never does.
- **The pointer history** (`profile/history`) is unsigned and never read by Tonic; tampering with it moves prune timing only.
- **Shared account (D-47).** Staging's KV token is account-wide, so whoever can push to the content source's `main` can use it against `polyphony-tonic-production`: delete versions or the pointer (an outage), or point production at an older version still stored and signed by the production key (a rollback they chose). They can't make production serve words not signed by the production key: staging's job never holds it, and the environment is inside every signature. A production publish says when it replaces a pointer it can't verify. Remedy: rotate the production key, then publish the intended document; withdraw old versions early.
*Why:* one tested path, which compromise needs anyway; two-phase rotation with an overlap would be a second path used rarely.
*Alternatives:* two-phase rotation with both keys trusted for a while (no Unavailable window, two code paths); a signed history (Tonic never reads it).
